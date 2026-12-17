import { Page, expect } from '@playwright/test';
import { enableFlutterSemantics, fieldValue, gotoWithRetry, pickMenuItem, typeInto } from '../helpers/flutter';
import { pdfLines } from '../helpers/pdfText';

/**
 * Inquiry > Stock Certificate History (STS-51 / IR-002, /inquiry/certificate-history), as seen in Dev 2026-11-21:
 * - Heading "Stock Certificate History", subtext "Enter search parameters, then generate a PDF of the certificate history."
 * - Parameter group "Company code * Company name Certificate no. * Stock type": Company code is a type-ahead (placeholder
 *   "e.g. CO-001"; GET /api/companies?status=ACTIVE&...&q=<text>, suggestions "<code> · <name>"); Company name (placeholder
 *   "Fills in from company code", grey, filled when a company is picked); Certificate no. (placeholder "Search certificate
 *   no.", lists "CERTIFICATES IN <COMPANY>" from GET /api/inquiry/certificate-history/certificates?companyCode=); Stock
 *   type dropdown ("All types" + every stock type name); Search (disabled until company and certificate no. are filled).
 * - Search: GET /api/inquiry/certificate-history?companyCode=&certificateNo=[&stockType=] ->
 *   { outcome: "FOUND", summary { certificateNumber, originalStockholderName/Code, originalShares, dateIssued, status,
 *   sharesNowHeldIn[] }, company, stockType, transactions [{ dateOfTransfer, transactionLabel, referenceNo, fromCertificate,
 *   toBreakdown [{ certificateNumber, holderName, shares, balance }], shares }], replacedByCertificateNumber, replacementRef,
 *   replacementDate, reasonLabel }. Screen: "Certificate summary" group (Generate PDF) and the table "Certificate <no> and
 *   where its shares went · N transactions, oldest first" (DATE OF TRANSFER, TRANSACTION, REF NO., FROM CERTIFICATE,
 *   TO CERTIFICATE · BREAKDOWN, SHARES). Not found: "No certificate <no> in <company> Check the number, or change the company."
 * - Generate PDF: GET /api/inquiry/certificate-history/pdf?<same params>, opened in a new tab (blob).
 * Like the report type-aheads, the company suggestion list only stays open with Flutter semantics off (see pickCompany).
 */
export interface HistoryLine {
  dateOfTransfer: string; transactionLabel: string; referenceNo: string; fromCertificate: string; shares: number;
  toBreakdown: Array<{ certificateNumber: string; holderName: string; shares: number; balance: boolean }>;
}
export interface CertificateHistory {
  outcome: string;
  summary?: { certificateNumber: string; originalStockholderName: string; originalStockholderCode: string; originalShares: number; dateIssued: string; status: string; sharesNowHeldIn: unknown[] };
  company?: { code: string; name: string };
  stockType?: string;
  transactions?: HistoryLine[];
  replacedByCertificateNumber?: string | null; replacementRef?: string | null; replacementDate?: string | null; reasonLabel?: string | null;
}

export class CertificateHistoryPage {
  constructor(readonly page: Page) {}

  get companyCode() { return this.page.getByRole('textbox', { name: 'e.g. CO-001' }); }
  get companyName() { return this.page.getByRole('textbox', { name: 'Fills in from company code' }); }
  get certificateNo() { return this.page.getByRole('textbox', { name: 'Search certificate no.' }); }
  get searchButton() { return this.page.getByRole('button', { name: 'Search', exact: true }); }
  get generatePdf() { return this.page.getByRole('button', { name: 'Generate PDF' }); }
  get summary() { return this.page.getByRole('group', { name: /^Certificate summary/ }); }
  get historyTable() { return this.page.getByRole('group', { name: /and where its shares went/ }); }
  get historyRows() { return this.historyTable.getByRole('row').filter({ has: this.page.getByRole('cell') }); }

  async open() {
    await gotoWithRetry(this.page, '/inquiry/certificate-history');
    await enableFlutterSemantics(this.page);
    await expect(this.page.getByText('Stock Certificate History', { exact: true }).last()).toBeVisible({ timeout: 30_000 });
    await expect(this.companyCode).toBeVisible({ timeout: 30_000 });
    await this.page.waitForTimeout(1500);
  }

  /**
   * Picks a company in the Company code type-ahead. The page is reloaded without semantics (the suggestion list closes
   * at once with semantics on), the code is typed and the first suggestion, drawn just below the field, is clicked;
   * then semantics is switched on again. Call it right after open() (the reload resets the form).
   */
  async pickCompany(code: string) {
    const b = (await this.companyCode.boundingBox())!;
    await gotoWithRetry(this.page, '/inquiry/certificate-history');
    await this.page.locator('flt-semantics-placeholder').waitFor({ state: 'attached', timeout: 30_000 });
    await this.page.waitForTimeout(5000);
    const lookup = this.page.waitForResponse((r) => /\/api\/companies\?.*q=/.test(r.url()), { timeout: 20_000 }).catch(() => null);
    const certs = this.page.waitForResponse((r) => /\/api\/inquiry\/certificate-history\/certificates\?companyCode=/.test(r.url()), { timeout: 30_000 }).catch(() => null);
    await this.page.mouse.click(b.x + b.width / 3, b.y + b.height / 2);
    await this.page.waitForTimeout(800);
    await this.page.keyboard.type(code, { delay: 30 });
    await lookup;
    await this.page.waitForTimeout(1500);
    await this.page.mouse.click(b.x + b.width / 3, b.y + b.height + 30);
    const picked = !!(await certs);
    await this.page.waitForTimeout(1500);
    await enableFlutterSemantics(this.page);
    await this.page.waitForTimeout(1500);
    return picked;
  }

  /** Types the certificate no. (the suggestion list is closed again, the typed number stays). */
  async enterCertificate(no: string) {
    await typeInto(this.page, this.certificateNo, no);
    await this.page.waitForTimeout(1500);
    await this.page.keyboard.press('Escape');
    await this.page.waitForTimeout(800);
  }

  /** The current Stock type button (its name is the selected value, "All types" at first). */
  stockType(current: string | RegExp = 'All types') { return this.page.getByRole('button', { name: current }).first(); }

  /**
   * The Stock type menu: its first item and which of the wanted names it offers. Flutter only builds the items on
   * screen, so the menu is scrolled down to the end, noting every name seen.
   */
  async stockTypeOptions(wanted: string[], current: string | RegExp = 'All types') {
    await this.stockType(current).click();
    const items = this.page.getByRole('menuitem');
    await items.first().waitFor();
    const read = () => items.evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()));
    const first = (await read())[0];
    const seen = new Set<string>();
    const menu = this.page.getByRole('menu').last();
    let last = '';
    for (let i = 0; i < 40; i++) {
      const now = await read();
      now.forEach((n) => seen.add(n));
      if (now.join('|') === last) break; // the end of the menu
      last = now.join('|');
      const box = await menu.boundingBox();
      if (box) await this.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await this.page.mouse.wheel(0, 300);
      await this.page.waitForTimeout(250);
    }
    await this.page.keyboard.press('Escape');
    await this.page.waitForTimeout(500);
    return { first, offered: wanted.filter((w) => seen.has(w)), all: [...seen] };
  }

  async chooseStockType(name: string, current: string | RegExp = 'All types') {
    await this.stockType(current).click();
    await pickMenuItem(this.page, name);
    await this.page.waitForTimeout(800);
  }

  /** Clicks Search and returns the inquiry reply (and the URL it was asked with). */
  async search(): Promise<{ url: string; history: CertificateHistory }> {
    const res = this.page.waitForResponse((r) => /\/api\/inquiry\/certificate-history(\/certificates\/replacement)?\?/.test(r.url()) && !/\/certificates\?/.test(r.url()), { timeout: 30_000 });
    await expect(this.searchButton, 'Search is enabled').toBeEnabled();
    await this.searchButton.click();
    const r = await res;
    await this.page.waitForTimeout(2500);
    // A certificate that is not found is looked up again among replacements: wait for the main reply when that comes first.
    // A replaced certificate: the screen asks /certificates/replacement and shows "Certificate <no> was replaced".
    if (/\/certificates\/replacement/.test(r.url())) {
      const rep = (await r.json().catch(() => ({}))) as Record<string, string>;
      if (rep.replacedByCertificateNumber) {
        return { url: r.url(), history: { outcome: 'REPLACED', stockType: rep.stockType, replacedByCertificateNumber: rep.replacedByCertificateNumber, replacementRef: rep.replacementTransactionNo, replacementDate: rep.replacementDate, reasonLabel: rep.replacementReason } };
      }
      return { url: r.url(), history: { outcome: 'NOT_FOUND' } };
    }
    const body = await r.json().catch(() => ({ outcome: `HTTP ${r.status()}` }));
    return { url: r.url(), history: body as CertificateHistory };
  }

  /**
   * Company, stock type (when given) and number entered, then Search. The stock type goes first: choosing a stock type
   * clears the Certificate no. (seen in Dev 2026-11-21).
   */
  async find(company: string, certificate: string, stockType?: string) {
    await this.open();
    await this.pickCompany(company);
    if (stockType) await this.chooseStockType(stockType);
    await this.enterCertificate(certificate);
    return this.search();
  }

  /** The Company name field: the 2nd text field of the parameters (its placeholder name is gone once it holds a name). */
  get companyNameField() { return this.page.getByRole('textbox').nth(1); }

  /**
   * The text of the Company name field. It is read-only, so it cannot take focus (Flutter only puts a field's text into
   * the DOM while it has focus): read the semantics node (its input, label or text), else '' (placeholder shown).
   */
  async companyNameValue() {
    const v = await this.companyNameField.evaluate((el) => (el.querySelector('input,textarea') as HTMLInputElement | null)?.value || el.getAttribute('aria-valuetext') || el.textContent || '', undefined, { timeout: 5000 }).catch(() => '');
    const label = (await this.companyNameField.getAttribute('aria-label', { timeout: 5000 }).catch(() => '')) ?? '';
    return (v || (label === 'Fills in from company code' ? '' : label)).trim();
  }

  /** Can the Company name field be typed into (it gets a focused text input when clicked)? */
  async companyNameEditable() {
    await this.companyNameField.click({ force: true, timeout: 5000 }).catch(() => undefined);
    await this.page.waitForTimeout(500);
    const focused = await this.page.evaluate(() => ['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName ?? '') && !(document.activeElement as HTMLInputElement).readOnly);
    if (!focused) return false;
    const before = await fieldValue(this.page, this.companyNameField);
    await this.page.keyboard.type('XYZ');
    await this.page.waitForTimeout(300);
    return (await this.page.evaluate(() => (document.activeElement as HTMLInputElement | null)?.value ?? '')) !== before;
  }
  async summaryText() { return ((await this.summary.getAttribute('aria-label').catch(() => '')) ?? '').replace(/\s+/g, ' '); }
  async historyTitle() { return (await this.historyTable.getAttribute('aria-label').catch(() => '')) ?? ''; }
  async rowCells(): Promise<string[][]> {
    const out: string[][] = [];
    const n = await this.historyRows.count();
    for (let i = 0; i < n; i++) {
      out.push(await this.historyRows.nth(i).getByRole('cell').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').replace(/\s+/g, ' ').trim())));
    }
    return out;
  }
  /** Visible text of the result area (not-found message, replacement notes). */
  async screenText() { return (await this.page.locator('body').ariaSnapshot()).replace(/\s+/g, ' '); }

  /** Generate PDF: returns the PDF reply (status, content type, file name) and its text lines. */
  async pdf() {
    const pdf = this.page.waitForResponse((r) => /\/api\/inquiry\/certificate-history\/pdf\?/.test(r.url()), { timeout: 60_000 });
    const popup = this.page.context().waitForEvent('page', { timeout: 30_000 }).catch(() => null);
    // Dev 2026-11-22 (run #81) no longer opened a tab: the file may also come as a download.
    const download = this.page.waitForEvent('download', { timeout: 30_000 }).then((d) => d.suggestedFilename()).catch(() => '');
    await this.generatePdf.click();
    const res = await pdf;
    const body = await res.body();
    const [tab, downloaded] = await Promise.all([popup, download]);
    const tabUrl = tab?.url() ?? '';
    await tab?.close();
    return { status: res.status(), type: res.headers()['content-type'] ?? '', disposition: res.headers()['content-disposition'] ?? '', size: body.length, lines: pdfLines(body), tabUrl, downloaded, url: res.url() };
  }
}

/** "2026-11-21" -> "21-Nov-2026" (the date format of the screen). */
export function screenDate(iso: string) {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00`);
  return `${String(d.getDate()).padStart(2, '0')}-${d.toLocaleString('en-US', { month: 'short' })}-${d.getFullYear()}`;
}
