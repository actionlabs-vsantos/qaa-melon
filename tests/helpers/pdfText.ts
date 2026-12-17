import zlib from 'node:zlib';

// Text lines of the simple PDFs the app makes (STS-212 transaction PDF, seen 2026-11-05): Helvetica with WinAnsi
// encoding, every text a "x y Td (...) Tj" or "<hex> Tj" in a FlateDecode content stream. No PDF library needed: the
// streams are inflated, the strings decoded and grouped into lines by their y position (top to bottom, left to right).
// Not a general PDF reader (no TJ kerning arrays, no embedded or CID fonts).

/** The decompressed streams of a PDF (content streams; with objects, also the object streams holding /Info). */
function streams(pdf: Buffer, objects = false) {
  const text = pdf.toString('latin1');
  const out: string[] = [];
  const re = /\d+ \d+ obj\s*<<([^]*?)>>\s*stream\r?\n/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const length = Number(m[1].match(/\/Length (\d+)/)?.[1] ?? -1);
    if (length < 0) continue;
    const start = m.index + m[0].length;
    re.lastIndex = start + length; // skip the (binary) stream data
    if (/\/Type \/XRef/.test(m[1]) || /\/Type \/ObjStm/.test(m[1]) !== objects) continue;
    const raw = pdf.subarray(start, start + length);
    try {
      out.push(/\/FlateDecode/.test(m[1]) ? zlib.inflateSync(raw).toString('latin1') : raw.toString('latin1'));
    } catch { /* not a content stream */ }
  }
  return out;
}

/** A PDF string: "(literal \(escaped\))" or "<hex>" (WinAnsi bytes; 0xB7 is "·"). */
function decode(s: string) {
  if (s.startsWith('<')) return Buffer.from(s.slice(1, -1), 'hex').toString('latin1');
  return s.slice(1, -1)
    .replace(/\\([nrtbf()\\]|[0-7]{1,3})/g, (_, e: string) => (/^[0-7]/.test(e) ? String.fromCharCode(parseInt(e, 8)) : ({ n: '\n', r: '\r', t: '\t', b: '\b', f: '\f' } as Record<string, string>)[e] ?? e));
}

/** The text lines of a PDF, top to bottom; the texts of one line are joined with a space. */
export function pdfLines(pdf: Buffer): string[] {
  const items = pdfItems(pdf);
  const rows = new Map<number, typeof items>();
  for (const item of items) {
    const key = [...rows.keys()].find((k) => Math.abs(k - item.y) < 2) ?? item.y;
    rows.set(key, [...(rows.get(key) ?? []), item]);
  }
  return [...rows.entries()]
    .sort(([a], [b]) => b - a)
    .map(([, row]) => row.sort((a, b) => a.x - b.x).map((i) => i.text.trim()).filter(Boolean).join(' '))
    .filter(Boolean);
}

/** The document Title ("Transfer Transaction - TRF-000018"): what a browser's PDF viewer shows as the tab title. */
export function pdfTitle(pdf: Buffer) {
  for (const s of [pdf.toString('latin1'), ...streams(pdf, true)]) {
    const m = s.match(/\/Title\s*(\((?:\\.|[^\\)])*\)|<[0-9A-Fa-f\s]*>)/);
    if (m) return decode(m[1]);
  }
  return '';
}

/** Straight lines drawn in a PDF ("x1 y1 m x2 y2 l ... S"), e.g. the table rules of a report (STS-52 reports, 2026-11-21). */
export function pdfRules(pdf: Buffer): Array<{ x1: number; y1: number; x2: number; y2: number }> {
  const out: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
  for (const content of streams(pdf)) {
    for (const m of content.matchAll(/([-\d.]+)\s+([-\d.]+)\s+m\s+([-\d.]+)\s+([-\d.]+)\s+l\b/g)) {
      out.push({ x1: Number(m[1]), y1: Number(m[2]), x2: Number(m[3]), y2: Number(m[4]) });
    }
  }
  return out;
}

/** The text items of a PDF with their position (PDF points, y from the bottom). */
export function pdfItems(pdf: Buffer): Array<{ x: number; y: number; text: string }> {
  const items: Array<{ x: number; y: number; text: string }> = [];
  for (const content of streams(pdf)) {
    for (const block of content.matchAll(/BT([^]*?)ET/g)) {
      let x = 0;
      let y = 0;
      for (const op of block[1].matchAll(/([-\d.]+)\s+([-\d.]+)\s+Td|(\((?:\\.|[^\\)])*\)|<[0-9A-Fa-f\s]*>)\s*Tj/g)) {
        if (op[1] !== undefined) { x += Number(op[1]); y += Number(op[2]); continue; }
        items.push({ x, y, text: decode(op[3]) });
      }
    }
  }
  return items;
}

/** The whole text of a PDF, one line per PDF line. */
export const pdfText = (pdf: Buffer) => pdfLines(pdf).join('\n');
