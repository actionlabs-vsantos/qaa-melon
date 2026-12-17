import { Locator, Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

// Records the user manual's step-by-step procedures while the suite's page objects drive the STS app.
//
// Every Locator.click / fill and keyboard.type made while a section is open becomes a step: a click on a button, tab,
// menu item... is a "click" step with a screenshot in which the element is outlined in red (taken just before the click);
// typing into fields and picking dropdown values are gathered into one "fill" step (a field / value table) with a
// screenshot of the filled form. Nothing is recorded on other hosts (PingOne sign-in), so no credentials are captured.
//
// Output: docs/user-manual/steps/<section>.json and docs/user-manual/screenshots/<section>/NN.jpg, read by build-manual.cjs.

export const ROOT = path.resolve(__dirname, '..');
const STEPS = path.join(ROOT, 'steps');
const SHOTS = path.join(ROOT, 'screenshots');

export interface Field { label: string; value: string }
export type Step =
  | { kind: 'click'; role: string; label: string; text: string; image?: string }
  | { kind: 'fill'; fields: Field[]; text?: string; image?: string }
  | { kind: 'note'; text: string; image?: string };

interface Section { id: string; title: string; role: string; intro: string; steps: Step[]; shots: number }

interface Target { role: string; label: string; above?: string; box: { x: number; y: number; width: number; height: number } | null; page: Page }

/** Labels that are never steps of their own (scrolling helpers, loaders...). */
const IGNORE = /^(Collapse sidebar|Expand sidebar|Enable accessibility)$/i;

class Recorder {
  private section?: Section;
  private paused = 0;
  private fields: Field[] = [];
  private fieldPage?: Page;
  /** The last field clicked, waiting to see whether typing or a menu pick follows. */
  private pendingField?: { label: string; typed: string; kind: 'text' | 'dropdown'; target: Target; image?: string };
  host = '';

  begin(id: string, title: string, opts: { role?: string; intro?: string } = {}) {
    this.end();
    this.section = { id, title, role: opts.role ?? '', intro: opts.intro ?? '', steps: [], shots: 0 };
    fs.rmSync(path.join(SHOTS, id), { recursive: true, force: true });
    fs.mkdirSync(path.join(SHOTS, id), { recursive: true });
  }

  async endAsync() { await this.flushFields(); this.end(); }

  end() {
    const s = this.section;
    if (!s) return;
    this.commitPendingField();
    if (this.fields.length) this.section!.steps.push({ kind: 'fill', fields: this.fields });
    this.fields = [];
    fs.mkdirSync(STEPS, { recursive: true });
    fs.writeFileSync(path.join(STEPS, `${s.id}.json`), JSON.stringify({ id: s.id, title: s.title, role: s.role, intro: s.intro, steps: s.steps }, null, 2));
    this.section = undefined;
  }

  setIntro(text: string) { if (this.section) this.section.intro = text; }

  get active() { return !!this.section && this.paused === 0; }

  /** Runs body without recording (data set-up, checks, sign-ins). */
  async quiet<T>(body: () => Promise<T>): Promise<T> {
    await this.flushFields();
    this.paused++;
    try { return await body(); } finally { this.paused--; }
  }

  /** A step written by hand, optionally with a screenshot (and an element outlined). */
  async say(text: string, page?: Page, highlight?: Locator | Locator[]) {
    if (!this.section) return;
    await this.flushFields();
    const image = page ? await this.shot(page, await boxesOf(highlight)) : undefined;
    this.section.steps.push({ kind: 'note', text, image });
  }

  /** A screenshot of the current screen without a step number (shown as "The screen shows ..."). */
  async show(text: string, page: Page, highlight?: Locator | Locator[]) { await this.say(`>${text}`, page, highlight); }

  /** Replaces the label of the next recorded step (for controls without a readable name). */
  nextLabel?: string;

  private onApp(page: Page) { return !this.host || page.url().includes(this.host); }

  async shot(page: Page, boxes: Array<Target['box']> = []): Promise<string> {
    const s = this.section!;
    const file = `${String(++s.shots).padStart(2, '0')}.jpg`;
    await page.waitForTimeout(250);
    const marks = boxes.filter(Boolean) as NonNullable<Target['box']>[];
    if (marks.length) {
      await page.evaluate((list) => {
        for (const b of list) {
          const d = document.createElement('div');
          d.className = '__manual_mark';
          Object.assign(d.style, {
            position: 'fixed', left: `${b.x - 4}px`, top: `${b.y - 4}px`, width: `${b.width + 8}px`, height: `${b.height + 8}px`,
            border: '3px solid #e11d48', borderRadius: '6px', zIndex: '2147483647', pointerEvents: 'none', boxShadow: '0 0 0 3px rgba(225,29,72,.25)',
          });
          document.body.appendChild(d);
        }
      }, marks);
    }
    await page.screenshot({ path: path.join(SHOTS, s.id, file), type: 'jpeg', quality: 72 });
    if (marks.length) await page.evaluate(() => document.querySelectorAll('.__manual_mark').forEach((e) => e.remove()));
    return `${s.id}/${file}`;
  }

  // ------------------------------------------------------------ hooks

  async beforeClick(loc: Locator): Promise<(() => void) | undefined> {
    if (!this.active) return undefined;
    const page = loc.page();
    if (!this.onApp(page)) return undefined;
    const t = await describe(loc);
    if (!t || IGNORE.test(t.label)) return undefined;
    const label = this.nextLabel ?? t.label;
    this.nextLabel = undefined;

    // A pick in an open menu completes the dropdown (or type-ahead) field clicked just before.
    if ((t.role === 'menuitem' || t.role === 'option') && this.pendingField) {
      const f = this.pendingField;
      this.pendingField = undefined;
      return () => this.addField(f.label, f.typed && f.kind === 'text' ? `${label} (type "${f.typed}", then pick it)` : label, page);
    }
    this.commitPendingField();

    if (t.role === 'textbox' || isDropdown(t)) {
      // A field: wait for typing / a menu pick; if none follows it becomes a click step (date pickers, ...).
      const image = await this.shot(page, [t.box]);
      const name = t.role === 'textbox' ? label : (t.above && !/\*/.test(label) ? t.above : label.split('*')[0]);
      this.pendingField = { label: fieldLabel(name), typed: '', kind: t.role === 'textbox' ? 'text' : 'dropdown', target: { ...t, label }, image };
      return undefined;
    }

    // A click right after filled fields: its screenshot (button outlined, form filled) also stands for the fields.
    this.flushFieldsSync();
    const image = await this.shot(page, [t.box]);
    const step: Step = { kind: 'click', role: t.role, label, text: clickText(t.role, label), image };
    return () => this.section?.steps.push(step);
  }

  onType(page: Page, text: string) {
    if (!this.active || !this.onApp(page)) return;
    if (this.pendingField) this.pendingField.typed += text;
    else this.addField('(the selected field)', text, page);
  }

  onFill(loc: Locator, text: string, label: string) {
    if (!this.active || !this.onApp(loc.page())) return;
    this.commitPendingField();
    this.addField(fieldLabel(label), text, loc.page());
  }

  onFile(page: Page, files: string[]) {
    if (!this.active || !this.onApp(page)) return;
    this.commitPendingField();
    this.addField('File', files.map((f) => path.basename(f)).join(', '), page);
  }

  private addField(label: string, value: string, page: Page) {
    // The same field typed again with the same text (a page object retrying) is one entry.
    const last = this.fields[this.fields.length - 1];
    if (!last || last.label !== label || last.value !== value) this.fields.push({ label, value });
    this.fieldPage = page;
  }

  private commitPendingField() {
    const f = this.pendingField;
    if (!f || !this.section) return;
    this.pendingField = undefined;
    if (f.typed) this.addField(f.label, f.typed, f.target.page);
    else {
      // Clicked but nothing typed or picked: a plain click (e.g. a date field that opens a calendar).
      this.flushFieldsSync();
      this.section.steps.push({ kind: 'click', role: f.target.role, label: f.target.label, text: clickText('field', f.label), image: f.image });
    }
  }

  private flushFieldsSync() {
    if (!this.fields.length || !this.section) return;
    this.section.steps.push({ kind: 'fill', fields: this.fields });
    this.fields = [];
  }

  async flushFields() {
    this.commitPendingField();
    if (!this.fields.length || !this.section) return;
    const page = this.fieldPage;
    const image = page && !page.isClosed() ? await this.shot(page).catch(() => undefined) : undefined;
    this.section.steps.push({ kind: 'fill', fields: this.fields, image });
    this.fields = [];
  }
}

export const rec = new Recorder();

// ------------------------------------------------------------ describing elements

async function describe(loc: Locator): Promise<Target | null> {
  try {
    await loc.waitFor({ state: 'visible', timeout: 15_000 });
    const info = await loc.evaluate((el) => {
      let role = el.getAttribute('role') || el.tagName.toLowerCase();
      if (['input', 'textarea'].includes(role)) role = 'textbox';
      const own = (el.getAttribute('aria-label') || '').trim() || (el.childElementCount === 0 ? (el.textContent || '').trim() : '')
        || ((el as HTMLInputElement).placeholder || '').trim();
      // The field's label: the nearest text drawn just above it (Flutter draws labels as separate text nodes; a text
      // field's own name is usually its placeholder, e.g. "e.g. December 31").
      const r = el.getBoundingClientRect();
      let above = '';
      let bestD = 46;
      document.querySelectorAll('flt-semantics').forEach((n) => {
        if (n.childElementCount > 0 || n === el || el.contains(n)) return;
        const t = (n.textContent || n.getAttribute('aria-label') || '').trim();
        if (!t || t.length > 60) return;
        const q = n.getBoundingClientRect();
        const d = r.top - q.bottom;
        if (d >= -6 && d < bestD && q.left < r.right && q.right > r.left - 10 && q.left > r.left - 40) { above = t; bestD = d; }
      });
      const label = (role === 'textbox' ? above || own : own || (el.textContent || '').trim() || above).replace(/\s+/g, ' ');
      return { role, label, above: above.replace(/\s+/g, ' '), hint: own };
    });
    const box = await loc.boundingBox();
    return { role: info.role, label: tidy(info.label), above: info.above, box, page: loc.page() };
  } catch {
    return null;
  }
}

/** Boxes to outline; several elements are outlined together as one box around all of them. */
async function boxesOf(h?: Locator | Locator[]) {
  const list = h ? (Array.isArray(h) ? h : [h]) : [];
  const boxes: NonNullable<Target['box']>[] = [];
  for (const l of list) {
    const b = await l.first().boundingBox({ timeout: 5000 }).catch(() => null);
    if (b) boxes.push(b);
  }
  if (boxes.length < 2) return boxes;
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return [{ x, y, width: Math.max(...boxes.map((b) => b.x + b.width)) - x, height: Math.max(...boxes.map((b) => b.y + b.height)) - y }];
}

/** "Stock Types Stock Types" -> "Stock Types"; drops counters and long tails. */
export function tidy(label: string) {
  let s = label.trim();
  const words = s.split(' ');
  if (words.length % 2 === 0) {
    const half = words.length / 2;
    if (words.slice(0, half).join(' ') === words.slice(half).join(' ')) s = words.slice(0, half).join(' ');
  }
  s = s.replace(/^Notifications \d+\+?$/, 'Notifications');
  return s.length > 90 ? `${s.slice(0, 87)}...` : s;
}

/** Buttons that open a pick list: comboboxes, "Stock type * Common" (label with the required star), "Select ...", "All ...". */
const isDropdown = (t: { role: string; label: string }) => t.role === 'combobox'
  || (t.role === 'button' && !/date/i.test(t.label) && (/\*/.test(t.label) || /^(Select|Choose) |^All (types|stock types|companies|statuses)$|^(Active|Inactive)$/i.test(t.label)));

/** "Company code *" -> "Company code". */
const fieldLabel = (label: string) => label.replace(/\s*\*\s*$/, '').replace(/\s+(Select|Type|Enter)\b.*$/i, '').trim() || 'Field';

function clickText(role: string, label: string) {
  if (role === 'menuitem' || role === 'option') return `Select **${label}**.`;
  if (role === 'tab') return `Open the **${label}** tab.`;
  if (role === 'checkbox') return `Tick **${label}**.`;
  if (role === 'radio') return `Choose **${label}**.`;
  if (role === 'row') return `Click the row **${label}**.`;
  if (role === 'field') return `Click the **${label}** field.`;
  return `Click **${label}**.`;
}

// ------------------------------------------------------------ patching Playwright

let patched = false;
export function installRecorder(page: Page, host: string) {
  rec.host = host;
  if (patched) return;
  patched = true;
  const L = Object.getPrototypeOf(page.locator('body'));
  const click = L.click;
  L.click = async function (this: Locator, ...args: unknown[]) {
    const commit = await rec.beforeClick(this);
    const r = await click.apply(this, args);
    commit?.();
    return r;
  };
  const fill = L.fill;
  L.fill = async function (this: Locator, value: string, ...args: unknown[]) {
    const t = rec.active ? await describe(this) : null;
    const r = await fill.apply(this, [value, ...args]);
    if (t) rec.onFill(this, value, t.label);
    return r;
  };
  const K = Object.getPrototypeOf(page.keyboard);
  const type = K.type;
  K.type = async function (this: { _page?: Page }, text: string, ...args: unknown[]) {
    const r = await type.apply(this, [text, ...args]);
    const p = (this as unknown as { _page: Page })._page ?? page;
    rec.onType(p, text);
    return r;
  };
  const insert = K.insertText;
  K.insertText = async function (this: unknown, text: string) {
    const r = await insert.apply(this, [text]);
    rec.onType((this as { _page: Page })._page ?? page, text);
    return r;
  };
  // File choosers: FileChooser.setFiles
  page.on('filechooser', (fc) => {
    const proto = Object.getPrototypeOf(fc);
    if (proto.__manualPatched) return;
    proto.__manualPatched = true;
    const set = proto.setFiles;
    proto.setFiles = async function (this: { page(): Page }, files: string | string[], ...args: unknown[]) {
      const r = await set.apply(this, [files, ...args]);
      rec.onFile(this.page(), Array.isArray(files) ? files : [files]);
      return r;
    };
  });
}
