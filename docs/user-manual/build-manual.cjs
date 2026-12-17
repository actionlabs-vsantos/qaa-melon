// Builds docs/user-manual/STS_User_Manual.docx from outline.cjs (structure and texts), steps/*.json (recorded
// procedures) and screenshots/ (recorded images). Run from anywhere: node docs/user-manual/build-manual.cjs
const fs = require('node:fs');
const path = require('node:path');
const {
  Document, Packer, Paragraph, TextRun, HeadingLevel, ImageRun, Table, TableRow, TableCell, WidthType, ShadingType,
  AlignmentType, LevelFormat, PageBreak, TableOfContents, Header, Footer, PageNumber, BorderStyle, TabStopType,
} = require('docx');
const outline = require('./outline.cjs');

const ROOT = __dirname;
const OUT = path.join(ROOT, process.argv[2] || 'STS_User_Manual.docx');

const FONT = 'Calibri';
const BRAND = '2E3192'; // the app's indigo
const ACCENT = 'E11D48';
const PAGE_W = 11906; // A4, DXA
const MARGIN = 1080; // 0.75 in
const TEXT_W = PAGE_W - 2 * MARGIN; // 9746 DXA = 6.77 in
const IMG_W = 620; // px at 96 dpi (6.46 in)

const missing = [];

// ------------------------------------------------------------ text helpers

/** "Click **Save**." -> runs with bold parts. */
function runs(text, base = {}) {
  const out = [];
  const parts = String(text).split(/(\*\*[^*]+\*\*)/g).filter(Boolean);
  for (const p of parts) {
    if (p.startsWith('**') && p.endsWith('**')) out.push(new TextRun({ text: p.slice(2, -2), bold: true, ...base }));
    else out.push(new TextRun({ text: p, ...base }));
  }
  return out;
}

const para = (text, opts = {}) => new Paragraph({ children: runs(text, opts.run), spacing: { after: 120 }, ...opts.p });
const bullet = (text) => new Paragraph({ children: runs(text), numbering: { reference: 'bullets', level: 0 }, spacing: { after: 60 } });

function image(rel, caption) {
  const file = path.join(ROOT, 'screenshots', rel);
  if (!fs.existsSync(file)) { missing.push(rel); return []; }
  const data = fs.readFileSync(file);
  // JPEG size from the SOF marker.
  let w = 1440, h = 900;
  for (let i = 2; i < data.length - 9; ) {
    if (data[i] !== 0xff) { i++; continue; }
    const m = data[i + 1];
    if (m >= 0xc0 && m <= 0xc3) { h = data.readUInt16BE(i + 5); w = data.readUInt16BE(i + 7); break; }
    i += 2 + data.readUInt16BE(i + 2);
  }
  const out = [new Paragraph({
    alignment: AlignmentType.CENTER,
    spacing: { before: 80, after: caption ? 40 : 200 },
    keepLines: true,
    children: [new ImageRun({ type: 'jpg', data, transformation: { width: IMG_W, height: Math.round((IMG_W * h) / w) },
      altText: { title: caption || rel, description: caption || rel, name: rel } })],
  })];
  if (caption) out.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 200 }, children: [new TextRun({ text: caption, italics: true, size: 18, color: '555555' })] }));
  return out;
}

const cellBorder = { style: BorderStyle.SINGLE, size: 4, color: 'BFC3D9' };
const borders = { top: cellBorder, bottom: cellBorder, left: cellBorder, right: cellBorder };

function table(headers, rows, widths) {
  const total = widths.reduce((a, b) => a + b, 0);
  const cell = (text, header, w) => new TableCell({
    borders, width: { size: w, type: WidthType.DXA },
    shading: header ? { fill: 'E8E9F5', type: ShadingType.CLEAR, color: 'auto' } : undefined,
    margins: { top: 60, bottom: 60, left: 100, right: 100 },
    children: [new Paragraph({ children: runs(text, header ? { bold: true, size: 20 } : { size: 20 }) })],
  });
  return new Table({
    width: { size: total, type: WidthType.DXA }, columnWidths: widths,
    rows: [new TableRow({ tableHeader: true, children: headers.map((h, i) => cell(h, true, widths[i])) }),
      ...rows.map((r) => new TableRow({ cantSplit: true, children: r.map((c, i) => cell(c, false, widths[i])) }))],
  });
}

function whoBox(text) {
  return new Paragraph({
    spacing: { before: 60, after: 160 },
    shading: { fill: 'EEF0FA', type: ShadingType.CLEAR, color: 'auto' },
    border: { left: { style: BorderStyle.SINGLE, size: 24, color: BRAND, space: 6 } },
    children: [new TextRun({ text: 'Who does this: ', bold: true, color: BRAND }), ...runs(text)],
  });
}

function noteBox(text, kind = 'Note') {
  const color = kind === 'Important' ? ACCENT : '0F766E';
  return new Paragraph({
    spacing: { before: 80, after: 160 },
    shading: { fill: kind === 'Important' ? 'FDECEF' : 'E6F4F1', type: ShadingType.CLEAR, color: 'auto' },
    border: { left: { style: BorderStyle.SINGLE, size: 24, color, space: 6 } },
    children: [new TextRun({ text: `${kind}: `, bold: true, color }), ...runs(text)],
  });
}

// ------------------------------------------------------------ steps

let stepList = 0;
function procedure(id, opts = {}) {
  const file = path.join(ROOT, 'steps', `${id}.json`);
  if (!fs.existsSync(file)) { missing.push(`steps/${id}.json`); return [noteBox('This procedure has not been captured yet.', 'Important')]; }
  const s = JSON.parse(fs.readFileSync(file, 'utf8'));
  opts = { ...((outline.stepOptions || {})[id] || {}), ...opts };
  const drop = new Set(opts.drop || []);
  const rename = opts.rename || {};
  const out = [];
  const ref = `steps${++stepList}`;
  numberingConfigs.push({ reference: ref, levels: [{ level: 0, format: LevelFormat.DECIMAL, text: '%1.', alignment: AlignmentType.LEFT,
    style: { paragraph: { indent: { left: 400, hanging: 400 } }, run: { bold: true, color: BRAND } } }] });
  const numbered = (children) => new Paragraph({ children, numbering: { reference: ref, level: 0 }, spacing: { before: 120, after: 60 }, keepNext: true });
  s.steps.forEach((st, i) => {
    if (drop.has(i)) return;
    let text = rename[i] ?? st.text;
    if (st.kind === 'fill') {
      // opts.fields[i]: the field names of fill step i in order (null keeps the recorded name, '-' leaves the row out).
      const names = (opts.fields || {})[i] || [];
      const fields = st.fields.map((f, k) => ({ ...f, label: names[k] ?? f.label })).filter((f) => f.label !== '-' && !(opts.hideFields || []).includes(f.label));
      if (!fields.length) return;
      out.push(numbered(runs(rename[i] ?? (fields.length === 1 ? `Enter **${fields[0].label}**: ${fields[0].value}` : 'Fill in the fields (example values used in this manual):'))));
      if (fields.length > 1) out.push(table(['Field', 'Example'], fields.map((f) => [f.label, f.value]), [3600, TEXT_W - 3600 - 400]));
    } else if (text.startsWith('>')) {
      out.push(new Paragraph({ children: runs(text.slice(1), { italics: true }), spacing: { before: 120, after: 60 }, indent: { left: 400 }, keepNext: true }));
    } else {
      out.push(numbered(runs(text)));
    }
    if (st.image && !(opts.noImage || []).includes(i)) out.push(...image(st.image));
  });
  return out;
}

// ------------------------------------------------------------ outline -> document

const numberingConfigs = [
  { reference: 'bullets', levels: [{ level: 0, format: LevelFormat.BULLET, text: '•', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 400, hanging: 260 } } } }] },
];

function block(b) {
  if (typeof b === 'string') return [para(b)];
  switch (b.type) {
    case 'bullets': return b.items.map(bullet);
    case 'table': return [table(b.headers, b.rows, b.widths || b.headers.map(() => Math.floor(TEXT_W / b.headers.length))), new Paragraph({ spacing: { after: 120 }, children: [] })];
    case 'note': return [noteBox(b.text, b.kind)];
    case 'who': return [whoBox(b.text)];
    case 'h3': return [new Paragraph({ heading: HeadingLevel.HEADING_3, children: [new TextRun(b.text)] })];
    case 'image': return image(b.file, b.caption);
    case 'steps': return procedure(b.id, b);
    case 'manualSteps': {
      // Steps written by hand (screens that cannot be captured, e.g. the company sign-in portal): { text, image?, note? }.
      const ref = `steps${++stepList}`;
      numberingConfigs.push({ reference: ref, levels: [{ level: 0, format: LevelFormat.DECIMAL, text: '%1.', alignment: AlignmentType.LEFT,
        style: { paragraph: { indent: { left: 400, hanging: 400 } }, run: { bold: true, color: BRAND } } }] });
      return b.steps.flatMap((st) => [
        new Paragraph({ children: runs(st.text), numbering: { reference: ref, level: 0 }, spacing: { before: 120, after: 60 }, keepNext: true }),
        ...(st.image ? image(st.image) : []),
        ...(st.note ? [noteBox(st.note)] : []),
      ]);
    }
    default: throw new Error(`unknown block ${b.type}`);
  }
}

/** One section per captured report (steps/21-report-*.json, in the order of their number). */
function reportSections() {
  const dir = path.join(ROOT, 'steps');
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /^21-report-.*\.json$/.test(f)).sort() : [];
  if (!files.length) return [{ title: 'Reports', content: [{ type: 'note', kind: 'Important', text: 'The reports have not been captured yet.' }] }];
  return files.map((f) => {
    const s = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    const intro = (s.intro || '').replace(/\s*Blocked:.*$/, '').trim();
    return { title: s.title, who: s.role || 'All users', content: [...(intro ? [intro] : []), { type: 'steps', id: s.id, drop: [0],
      rename: { 1: `In the side menu, open **Reports** and click **${s.title}**.` } }] };
  });
}

function build() {
  const body = [];
  // Cover
  body.push(
    new Paragraph({ spacing: { before: 2400 }, children: [] }),
    new Paragraph({ children: [new TextRun({ text: 'AP Stock Transfer System', bold: true, size: 56, color: BRAND, font: FONT })] }),
    new Paragraph({ spacing: { after: 240 }, children: [new TextRun({ text: 'User Manual', size: 44, color: '333333', font: FONT })] }),
    new Paragraph({ border: { bottom: { style: BorderStyle.SINGLE, size: 12, color: BRAND, space: 4 } }, spacing: { after: 240 }, children: [] }),
    para(outline.subtitle, { run: { size: 24, color: '555555' } }),
    new Paragraph({ spacing: { before: 2400 }, children: [new TextRun({ text: `Version ${outline.version}  ·  ${outline.date}`, size: 22, color: '555555' })] }),
    para(outline.environmentNote, { run: { size: 20, color: '777777' } }),
    new Paragraph({ children: [new PageBreak()] }),
    new Paragraph({ spacing: { after: 200 }, children: [new TextRun({ text: 'Contents', bold: true, size: 36, color: BRAND })] }),
    new TableOfContents('Contents', { hyperlink: true, headingStyleRange: '1-2' }),
    para('(If the page numbers are missing, right-click the table of contents in Word and choose Update Field.)', { run: { italics: true, size: 18, color: '777777' } }),
  );
  let chapterNo = 0;
  for (const part of outline.parts) {
    body.push(new Paragraph({ children: [new PageBreak()] }));
    body.push(new Paragraph({ spacing: { before: 1800, after: 120 }, children: [new TextRun({ text: part.label.toUpperCase(), bold: true, size: 24, color: ACCENT })] }));
    body.push(new Paragraph({ heading: HeadingLevel.TITLE, children: [new TextRun(part.title)] }));
    for (const b of part.intro || []) body.push(...block(b));
    const chapters = part.chapters === 'ROLES' ? require('./roles.cjs') : part.chapters;
    for (const ch of chapters) {
      if (ch.sections === 'REPORTS') ch.sections = reportSections();
      chapterNo++;
      body.push(new Paragraph({ children: [new PageBreak()] }));
      body.push(new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun(`${chapterNo}. ${ch.title}`)] }));
      for (const b of ch.intro || []) body.push(...block(b));
      let sec = 0;
      for (const s of ch.sections || []) {
        sec++;
        body.push(new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun(`${chapterNo}.${sec} ${s.title}`)] }));
        if (s.who) body.push(whoBox(s.who));
        for (const b of s.content || []) body.push(...block(b));
      }
    }
  }

  const doc = new Document({
    creator: outline.author,
    title: 'AP Stock Transfer System - User Manual',
    description: 'Step-by-step user manual with screenshots',
    features: { updateFields: true },
    styles: {
      default: { document: { run: { font: FONT, size: 22 } } },
      paragraphStyles: [
        { id: 'Title', name: 'Title', basedOn: 'Normal', next: 'Normal', run: { font: FONT, size: 52, bold: true, color: BRAND }, paragraph: { spacing: { before: 0, after: 240 }, keepNext: true } },
        { id: 'Heading1', name: 'Heading 1', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { font: FONT, size: 36, bold: true, color: BRAND }, paragraph: { spacing: { before: 120, after: 200 }, keepNext: true, outlineLevel: 0 } },
        { id: 'Heading2', name: 'Heading 2', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { font: FONT, size: 28, bold: true, color: '1F2937' }, paragraph: { spacing: { before: 360, after: 120 }, keepNext: true, outlineLevel: 1 } },
        { id: 'Heading3', name: 'Heading 3', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { font: FONT, size: 24, bold: true, color: '374151' }, paragraph: { spacing: { before: 240, after: 80 }, keepNext: true, outlineLevel: 2 } },
      ],
    },
    numbering: { config: numberingConfigs },
    sections: [{
      properties: { page: { size: { width: PAGE_W, height: 16838 }, margin: { top: MARGIN, bottom: MARGIN, left: MARGIN, right: MARGIN } } },
      headers: { default: new Header({ children: [new Paragraph({ alignment: AlignmentType.RIGHT, children: [new TextRun({ text: 'AP Stock Transfer System · User Manual', size: 16, color: '888888' })] })] }) },
      footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ children: ['Page ', PageNumber.CURRENT, ' of ', PageNumber.TOTAL_PAGES], size: 16, color: '888888' })] })] }) },
      children: body,
    }],
  });
  return doc;
}

const doc = build();
Packer.toBuffer(doc).then((buf) => {
  fs.writeFileSync(OUT, buf);
  console.log(`Wrote ${OUT} (${(buf.length / 1024 / 1024).toFixed(1)} MB)`);
  if (missing.length) console.log(`Missing (${missing.length}):\n  ${[...new Set(missing)].join('\n  ')}`);
});
