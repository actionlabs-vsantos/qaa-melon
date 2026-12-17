import { Locator, Page, expect } from '@playwright/test';
import { enableFlutterSemantics, gotoWithRetry, typeInto } from '../helpers/flutter';
import { apiGet } from '../helpers/certificateRecords';
import { pdfLines } from '../helpers/pdfText';

/**
 * Inquiry > Transaction History (STS-50 / IR-001, /inquiry/transaction-history), as seen in Dev 2026-11-23:
 * - Heading "Transaction History", subtext "Search a company's transactions by type, stockholder or certificate no.
 *   Results are read-only." Parameter group "Company * Stockholder Certificate no. TRANSACTION TYPE": Company type-ahead
 *   ("Select a company", suggestions "<code> · <name>"), Stockholder type-ahead ("Search code or name"), Certificate no.
 *   ("Search certificate no."), Clear, Search (disabled until a company is picked), 7 type checkboxes ("Subscription
 *   Subscription", "Direct issue Direct issue"...). Before a search: "No company selected Pick a company to see its transactions."
 * - Search: GET /api/inquiry/transaction-history?companyCode=[&stockholder=][&certificateNo=][&types=Transfer&types=DirectIssue]
 *   &page=0&size=20 -> { content [{ id, type, transactionDate, certificateNumbers[], stockholderCode, stockholderName,
 *   stockholderNames[], shares, status }], totalElements, totalPages }. The ticked types only apply on Search.
 * - Results: "<types> · N results" (a button, or a group when there are no rows: "No transactions match your filters."),
 *   "Generate report (PDF) · <types>", table DATE, REF NO., TYPE, CERTIFICATE NO., STOCKHOLDER, SHARES, STATUS ("Status:
 *   Posted"), ACTIONS (menu "View details" -> dialog "Transaction detail" with a "Read only" badge and Close).
 * - Generate report: GET /api/inquiry/transaction-history/pdf?companyCode=[&types=], opened in a new tab (blob).
 * Like the report type-aheads, the company suggestion list only stays open with Flutter semantics off (see pickCompany).
 */
export const TYPES = ['Subscription', 'Direct issue', 'Transfer', 'Replacement', 'Redemption', 'Amendment', 'Voiding'] as const;
export type TxType = typeof TYPES[number];
/** The API name of each screen type (types=... and the "type" of a result). */
export const API_TYPE: Record<TxType, string> = {
  Subscription: 'Subscription', 'Direct issue': 'DirectIssue', Transfer: 'Transfer', Replacement: 'Replacement',
  Redemption: 'Redemption', Amendment: 'Amendment', Voiding: 'Void',
};

export interface HistoryRow {
  id: string; type: string; transactionDate: string; certificateNumbers: string[]; stockholderCode: string;
  stockholderName: string; stockholderNames: string[]; shares: number; status: string;
}
export interface HistoryReply { content: HistoryRow[]; totalElements: number; totalPages: number }

const PATH = '/inquiry/transaction-history';
const SEARCH = /\/api\/inquiry\/transaction-history\?/;

export class TransactionHistoryPage {
  constructor(readonly page: Page) {}

  get company() { return this.page.getByRole('textbox', { name: 'Select a company' }); }
  get stockholder() { return this.page.getByRole('textbox', { name: 'Search code or name' }); }
  get certificateNo() { return this.page.getByRole('textbox', { name: 'Search certificate no.' }); }
  get searchButton() { return this.page.getByRole('button', { name: 'Search', exact: true }); }
  /** The form's Clear (the company / stockholder / certificate fields each have their own small "Clear" before it). */
  get clearButton() { return this.page.getByRole('button', { name: 'Clear', exact: true }).last(); }
  get form() { return this.page.getByRole('group', { name: /^Company \* Stockholder/ }); }
  get generateReport() { return this.page.getByRole('button', { name: /^Generate report \(PDF\)/ }); }
  /** The results header: "<types> · N results ..." (a button with rows, a group without). */
  get results() { return this.page.getByRole('button', { name: / · \d+ results?/ }).or(this.page.getByRole('group', { name: / · \d+ results?/ })).first(); }
  get rows() { return this.page.getByRole('row').filter({ has: this.page.getByRole('cell') }); }
  get detail() { return this.page.getByRole('dialog').last(); }
  typeBox(type: TxType) { return this.page.getByRole('checkbox', { name: new RegExp(`^${type} `) }); }

  async open() {
    await gotoWithRetry(this.page, PATH);
    await enableFlutterSemantics(this.page);
    await expect(this.page.getByText('Transaction History', { exact: true }).last()).toBeVisible({ timeout: 30_000 });
    await expect(this.company).toBeVisible({ timeout: 30_000 });
    await this.page.waitForTimeout(1500);
  }

  /**
   * Picks a company in the Company type-ahead. The page is reloaded without semantics (the suggestion list closes at once
   * with semantics on), the code is typed and the first suggestion, drawn just below the field, is clicked; then
   * semantics is switched on again. Call it right after open() (the reload resets the form).
   */
  async pickCompany(code: string) {
    const b = (await this.company.boundingBox())!;
    await gotoWithRetry(this.page, PATH);
    await this.page.locator('flt-semantics-placeholder').waitFor({ state: 'attached', timeout: 30_000 });
    await this.page.waitForTimeout(5000);
    const lookup = this.page.waitForResponse((r) => /\/api\/companies\?.*q=/.test(r.url()), { timeout: 20_000 }).catch(() => null);
    await this.page.mouse.click(b.x + b.width / 3, b.y + b.height / 2);
    await this.page.waitForTimeout(800);
    await this.page.keyboard.type(code, { delay: 30 });
    await lookup;
    await this.page.waitForTimeout(1500);
    await this.page.mouse.click(b.x + b.width / 3, b.y + b.height + 30);
    await this.page.waitForTimeout(1500);
    await enableFlutterSemantics(this.page);
    await this.page.waitForTimeout(1500);
    // Flutter's input keeps the "Select a company" label after a pick; Search unlocks once a company is selected.
    await expect(this.searchButton, `company ${code} picked (Search enabled)`).toBeEnabled({ timeout: 15_000 });
  }

  /** Types into a type-ahead / text field and closes its suggestion list again (the typed text is searched). */
  private async enter(field: Locator, text: string) {
    await typeInto(this.page, field, text);
    await this.page.waitForTimeout(1500);
    await this.page.keyboard.press('Escape');
    await this.page.waitForTimeout(800);
  }
  enterStockholder(code: string) { return this.enter(this.stockholder, code); }
  enterCertificate(no: string) { return this.enter(this.certificateNo, no); }

  async tick(...types: TxType[]) {
    for (const t of types) {
      if (!(await this.typeBox(t).isChecked())) await this.typeBox(t).click();
      await this.page.waitForTimeout(300);
    }
  }
  async untick(...types: TxType[]) {
    for (const t of types) {
      if (await this.typeBox(t).isChecked()) await this.typeBox(t).click();
      await this.page.waitForTimeout(300);
    }
  }

  /** Clicks Search and returns the first results page of the reply (and the URL it was asked with). */
  async search(): Promise<{ url: string; reply: HistoryReply }> {
    const res = this.page.waitForResponse((r) => SEARCH.test(r.url()), { timeout: 30_000 });
    await expect(this.searchButton, 'Search is enabled').toBeEnabled();
    await this.searchButton.click();
    const r = await res;
    expect(r.status(), r.url()).toBe(200);
    this.session = { base: r.url().replace(/\/inquiry\/.*/, ''), headers: { authorization: (await r.request().allHeaders()).authorization ?? '' } };
    await this.page.waitForTimeout(2500);
    return { url: r.url(), reply: (await r.json()) as HistoryReply };
  }

  /** Company (and the given parameters) entered, then Search. */
  async find(company: string, o: { stockholder?: string; certificate?: string; types?: TxType[] } = {}) {
    await this.open();
    await this.pickCompany(company);
    if (o.stockholder) await this.enterStockholder(o.stockholder);
    if (o.certificate) await this.enterCertificate(o.certificate);
    if (o.types) await this.tick(...o.types);
    return this.search();
  }

  /** The API base and auth of the last search (apiGet would navigate away to Transactions to find them). */
  private session?: { base: string; headers: Record<string, string> };

  /** GET <api>/<path> with the session of the last search; the screen stays as it is. */
  async api<T>(path: string): Promise<T> {
    if (!this.session) return apiGet<T>(this.page, path);
    const res = await this.page.request.get(`${this.session.base}/${path}`, { headers: this.session.headers });
    expect(res.status(), `GET ${path}`).toBe(200);
    return (await res.json()) as T;
  }

  /** Every result of a search (all pages), read from the inquiry API with the same parameters the screen sends. */
  async all(url: string): Promise<HistoryRow[]> {
    const q = new URL(url).searchParams;
    q.delete('page'); q.delete('size');
    const out: HistoryRow[] = [];
    for (let p = 0; p < 100; p++) {
      const r = await this.api<HistoryReply>(`inquiry/transaction-history?${q.toString()}&page=${p}&size=100`);
      out.push(...r.content);
      if (p + 1 >= r.totalPages) break;
    }
    return out;
  }

  async resultsTitle() { return ((await this.results.getAttribute('aria-label').catch(() => '')) ?? '').replace(/\s+/g, ' '); }
  async headers() { return this.page.getByRole('columnheader').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim())); }
  async rowCells(): Promise<string[][]> {
    const out: string[][] = [];
    const n = await this.rows.count();
    for (let i = 0; i < n; i++) {
      out.push(await this.rows.nth(i).getByRole('cell').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').replace(/\s+/g, ' ').trim())));
    }
    return out;
  }
  async screenText() { return (await this.page.locator('body').ariaSnapshot()).replace(/\s+/g, ' '); }

  /** Opens the Actions menu of a result: returns its items (the menu stays open). */
  async actionsOf(ref: string) {
    await this.rows.filter({ hasText: ref }).getByRole('button', { name: 'Actions', exact: true }).click();
    const items = this.page.getByRole('menuitem');
    await items.first().waitFor({ timeout: 10_000 });
    return items.evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()));
  }

  /** Actions > View details of a result: returns the text of the Transaction detail dialog. */
  async viewDetails(ref: string) {
    await this.actionsOf(ref);
    await this.page.getByRole('menuitem', { name: 'View details' }).click();
    await expect(this.detail, 'Transaction detail dialog').toBeVisible({ timeout: 15_000 });
    await this.page.waitForTimeout(1500);
    return (await this.detail.ariaSnapshot()).replace(/\s+/g, ' ');
  }

  /** Generate report (PDF): returns the PDF reply (status, content type, file name) and its text lines. */
  async pdf() {
    const pdf = this.page.waitForResponse((r) => /\/api\/inquiry\/transaction-history\/pdf\?/.test(r.url()), { timeout: 60_000 });
    const popup = this.page.context().waitForEvent('page', { timeout: 30_000 }).catch(() => null);
    const download = this.page.waitForEvent('download', { timeout: 30_000 }).then((d) => d.suggestedFilename()).catch(() => '');
    await this.generateReport.click();
    const res = await pdf;
    const body = await res.body();
    const [tab, downloaded] = await Promise.all([popup, download]);
    const tabUrl = tab?.url() ?? '';
    await tab?.close();
    return { status: res.status(), type: res.headers()['content-type'] ?? '', disposition: res.headers()['content-disposition'] ?? '', size: body.length, lines: pdfLines(body), tabUrl, downloaded, url: res.url() };
  }
}
