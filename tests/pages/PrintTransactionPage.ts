import fs from 'node:fs';
import { Page, expect } from '@playwright/test';
import { TransferPage } from './TransferPage';
import { escapeRe, textOf } from './TransactionPage';
import { pdfLines, pdfTitle } from '../helpers/pdfText';

// Transactions > Companies > Transfer: Print transaction (Jira STS-212, TR-003 AC12), as Dev works on 2026-11-05
// (tests/data-setup/print-transaction-probe.ts):
// - every transfer row's Actions menu has View, Print transaction and Download PDF (Submitted rows also Edit and
//   Print certificate(s)); Subscription and Direct issue rows have no print transaction, Redemption rows no Actions.
// - View and Print transaction both open the "Transaction detail" pop-up: "Reference no. TRF-000015 · Transfer · Sale",
//   Company, Transaction date (29-Oct-2026), Stock type, the status badge, Source / Destination certificates tables,
//   Documents to upload, "Print opens in a new tab" and the buttons Download PDF, Close and Print (Figma 2a opens the
//   PDF straight from the menu; the cases follow Dev).
// - Print fetches GET /api/transactions/transfers/<ref>/pdf and opens it as a blob tab titled "Transfer Transaction -
//   <ref>"; Download PDF saves Transfer_<ref>.pdf. The PDF is read with helpers/pdfText.ts.

/** What the Transaction detail's Print opened: the PDF tab and the PDF's text lines. */
export interface PrintedPdf { title: string; url: string; lines: string[] }
/** A saved transaction PDF: the suggested file name and its text lines. */
export interface SavedPdf { name: string; lines: string[] }

/** The PDF footer line: "Printed by Virgelio Santos · 05-Nov-2026 12:51 Page 1 of 1". */
export const PRINTED_BY = /^Printed by (.+?) · (\d{2}-[A-Z][a-z]{2}-\d{4}) (\d{2}):(\d{2})(?: (Page \d+ of \d+))?$/;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** A date as the app writes it: 07-Nov-2026. */
export const appDate = (d: Date) => `${String(d.getDate()).padStart(2, '0')}-${MONTHS[d.getMonth()]}-${d.getFullYear()}`;

/** The promise's value, or null when it fails or takes longer than ms. */
const within = <T>(p: Promise<T>, ms: number): Promise<T | null> =>
  Promise.race([p.catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), ms))]);

export class PrintTransactionPage extends TransferPage {
  constructor(page: Page) { super(page); }

  /**
   * The Transaction detail pop-up. Dev (2026-11-07) exposes only its body (fields, tables, documents) and buttons to the
   * accessibility tree: the title, the "Reference no. <ref> · Transfer · <kind>" line and the "Print opens in a new tab"
   * note are drawn only, so the pop-up is found by its Download PDF button.
   */
  get detail() {
    return this.page.getByRole('dialog').or(this.page.getByRole('alertdialog'))
      .filter({ has: this.page.getByRole('button', { name: 'Download PDF', exact: true }) }).last();
  }

  /** Is a text of the pop-up's drawn-only header / footer readable (in the accessibility tree) anywhere on the page? */
  async readable(text: string) {
    return (await this.page.getByText(text).count()) > 0 || (await this.page.getByRole('group', { name: new RegExp(escapeRe(text)) }).count()) > 0;
  }
  detailButton(name: 'Download PDF' | 'Close' | 'Print') {
    return this.detail.getByRole('button', { name: name === 'Print' ? /^Print$/ : new RegExp(`^${name}$`) }).last();
  }

  /** Opens the row's Actions menu and picks an item. */
  async rowAction(ref: string, item: 'View' | 'Print transaction' | 'Download PDF') {
    const items = await this.rowActions(ref);
    expect(items, `${ref}: Actions menu offers ${item}`).toContain(item);
    await this.page.getByRole('menuitem', { name: item, exact: true }).click();
  }

  /** Actions > Print transaction (or View): waits for the Transaction detail and returns its text. */
  async openDetail(ref: string, via: 'View' | 'Print transaction' = 'Print transaction') {
    await this.rowAction(ref, via);
    await expect(this.detail, `${ref}: the Transaction detail pop-up`).toBeVisible({ timeout: 15_000 });
    // The reference no. is drawn only (not readable); the tables come in a moment after the pop-up.
    await expect(this.detail.getByRole('row').nth(1), `${ref}: the pop-up's certificate tables`).toBeVisible({ timeout: 15_000 });
    await this.page.waitForTimeout(1000);
    return this.detailText();
  }

  /** The pop-up's readable content: fields, "Status: Approved", the table rows and the documents (its accessibility tree). */
  async detailText() { return this.detail.ariaSnapshot(); }

  /**
   * The certificate rows of the pop-up, source table first: "281 Dela Rosa, Marco, 10281007 1,000 1.00" (destination rows
   * of an unprinted transfer start with "Assigned at printing").
   */
  async detailRows() {
    const rows = [...(await this.detailText()).matchAll(/row "([^"]+)"/g)].map((m) => m[1]);
    const parsed = (heading: RegExp) => {
      const from = rows.findIndex((r) => heading.test(r));
      const to = rows.findIndex((r, i) => i > from && /^(CERT NO\.|NEW CERT)\b/.test(r));
      return rows.slice(from + 1, to < 0 ? undefined : to).map((r) => {
        const m = r.match(/^(Assigned at printing|\d+) (.+) ([\d,]+) (\d[\d,]*\.\d{2})$/);
        return { cert: m?.[1] ?? '', holder: m?.[2] ?? r, shares: m?.[3] ?? '', par: m?.[4] ?? '', text: r };
      });
    };
    return { source: parsed(/^CERT NO\./), destination: parsed(/^NEW CERT\b/) };
  }

  /**
   * The signed-in user's name. The header reads "VS USER Virgelio Santos" (initials, role codes, name) as one text in
   * Dev 2026-11-07, so AppShell.signedInUser (separate texts after "Notifications") does not find it.
   */
  async userName() {
    await this.openTransactions();
    const snapshot = await this.page.locator('body').ariaSnapshot();
    const line = snapshot.split('\n').map((l) => l.trim()).find((l, i, all) => /^- button "Notifications/.test(all[i - 1] ?? '') && l.startsWith('- text: ')) ?? '';
    const words = line.replace(/^- text: /, '').split(/\s+/);
    while (words.length && /^[A-Z0-9_,]+$/.test(words[0])) words.shift(); // initials and role codes
    return words.join(' ').replace(/\s*\(.*\)$/, '').trim();
  }

  /** The button names of the Transaction detail. */
  async detailButtons() {
    return this.detail.getByRole('button').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()).filter(Boolean));
  }

  /** Print in the Transaction detail: the new tab (closed afterwards) and the PDF it shows. */
  async printFromDetail(ref: string): Promise<PrintedPdf> {
    const fetched = this.page.waitForResponse((r) => r.url().includes(`/transfers/${ref}/pdf`) && r.request().method() === 'GET', { timeout: 30_000 }).catch(() => null);
    const popup = this.page.context().waitForEvent('page', { timeout: 30_000 });
    await this.detailButton('Print').click();
    const tab = await popup;
    // A PDF viewer tab may never fire its load event, and the navigation timeout is unlimited: bound every wait on the
    // tab (run 64 hung here for the whole 30-minute test timeout).
    await tab.waitForLoadState('load', { timeout: 15_000 }).catch(() => undefined);
    const res = await fetched;
    let pdf = res && res.ok() ? await within(res.body(), 30_000) : null;
    // The tab shows a blob: URL of the same file; read it there when the reply was not seen.
    if (!pdf && tab.url().startsWith('blob:')) {
      const b64 = await within(tab.evaluate(async (u) => {
        const bytes = new Uint8Array(await (await fetch(u)).arrayBuffer());
        let s = '';
        for (const b of bytes) s += String.fromCharCode(b);
        return btoa(s);
      }, tab.url()), 30_000);
      if (b64) pdf = Buffer.from(b64, 'base64');
    }
    await this.page.waitForTimeout(1500);
    const tabTitle = (await within(tab.title(), 10_000)) ?? '';
    const url = tab.url();
    await within(tab.close(), 10_000);
    expect(pdf, `${ref}: the PDF the Print tab shows (GET /transfers/${ref}/pdf)`).toBeTruthy();
    // Headless Chrome leaves a PDF tab's title empty; the viewer shows the PDF's own Title then.
    return { title: tabTitle || pdfTitle(pdf!), url, lines: pdfLines(pdf!) };
  }

  /** Waits for the download a click starts; returns its file name and PDF text. */
  private async saved(click: () => Promise<void>): Promise<SavedPdf> {
    const download = this.page.waitForEvent('download', { timeout: 30_000 });
    await click();
    const d = await download;
    const file = await d.path();
    return { name: d.suggestedFilename(), lines: pdfLines(fs.readFileSync(file)) };
  }

  /** Actions > Download PDF. */
  downloadFromMenu(ref: string) {
    return this.saved(() => this.rowAction(ref, 'Download PDF'));
  }

  /** Download PDF in the open Transaction detail. */
  downloadFromDetail() {
    return this.saved(() => this.detailButton('Download PDF').click());
  }

  async closeDetail() {
    await this.detailButton('Close').click();
    await expect(this.detail, 'the Transaction detail closes').toBeHidden({ timeout: 10_000 });
  }

  /** The list status of a transfer (the badge text of its row). */
  async statusOf(ref: string) {
    const row = await this.rowText(ref);
    return row.match(/(Submitted|Pending 1st-Level Review|Pending Final Approval|Approved|Posted|Voided|Returned|Rejected|Printed|Draft)/)?.[0] ?? row;
  }

  /**
   * One transfer per wanted status from the Transfer list (first pages, newest first): status -> reference no.
   * The row label reads "TRF-000018 ... Status: Pending 1st-Level Review Actions" (or just holds the badge text).
   */
  async refsByStatus(wanted: string[], pages = 6) {
    const found = new Map<string, string>();
    await this.openList();
    for (let p = 0; p < pages && found.size < wanted.length; p++) {
      // The rows' accessible names (computed from their cells; the DOM attributes do not always hold the text).
      const snapshot = await this.page.locator('body').ariaSnapshot().catch(() => '');
      const rows = [...snapshot.matchAll(/row "(TRF-\d+[^"]*)"/g)].map((m) => m[1]);
      for (const r of rows) {
        const ref = r.match(/TRF-\d+/)?.[0];
        const status = wanted.find((s) => new RegExp(`\\b${escapeRe(s)}\\b`).test(r));
        if (ref && status && !found.has(status)) found.set(status, ref);
      }
      const next = this.page.getByRole('button', { name: 'Next', exact: true });
      if (!(await next.isEnabled({ timeout: 1000 }).catch(() => false))) break;
      await next.click();
      await this.page.waitForTimeout(2000);
    }
    return found;
  }

  /** Transactions > Companies > <type>: the Actions menu items of the first row (null when the rows have no Actions). */
  async firstRowActions(type: 'Subscription' | 'Direct issue' | 'Redemption') {
    await this.openTransactions();
    await this.page.getByRole('button', { name: 'Companies', exact: true }).first().click();
    await this.page.waitForTimeout(2500);
    await this.page.getByRole('button', { name: new RegExp(`^${type}`) }).first().click();
    await this.page.waitForTimeout(3000);
    // The reference is the first column, except on Redemption (Stockholder, Cert no., New cert no., Ref no., ...).
    const row = this.page.getByRole('row', { name: /\b[A-Z]{3}-\d{6}\b/ }).first();
    await expect(row, `a ${type} transaction is listed`).toBeVisible({ timeout: 20_000 });
    const ref = (await textOf(row)).match(/[A-Z]{3}-\d+/)?.[0] ?? '?';
    const actions = row.getByRole('button', { name: 'Actions' });
    if (!(await actions.isVisible().catch(() => false))) return { ref, items: null };
    await actions.click();
    await this.page.getByRole('menuitem').first().waitFor({ timeout: 8000 }).catch(() => undefined);
    await this.page.waitForTimeout(800);
    const items = await this.page.getByRole('menuitem').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()));
    await this.page.keyboard.press('Escape');
    return { ref, items };
  }
}

/** The PDF lines without the footer (its time changes per print). */
export const withoutFooter = (lines: string[]) => lines.filter((l) => !PRINTED_BY.test(l));

/** The lines of a PDF section ("Source certificates", "Destination certificates", "Approval trail"). */
export function section(lines: string[], heading: string) {
  const from = lines.indexOf(heading);
  if (from < 0) return [];
  const headings = ['Source certificates', 'Destination certificates', 'Approval trail'];
  const to = lines.findIndex((l, i) => i > from && (headings.includes(l) || PRINTED_BY.test(l)));
  return lines.slice(from + 1, to < 0 ? undefined : to);
}

/** A "Label value" pair of the PDF header ("Status PendingFirstApproval", "Encoded by Jella Sabijon"). */
export function field(lines: string[], label: string, next: string[] = []) {
  for (const l of lines) {
    const at = l.indexOf(`${label} `);
    if (at < 0 || (at > 0 && l[at - 1] !== ' ')) continue;
    let value = l.slice(at + label.length + 1);
    for (const n of next) { const cut = value.indexOf(` ${n} `); if (cut >= 0) value = value.slice(0, cut); }
    return value.trim();
  }
  return undefined;
}
