import { Page, expect } from '@playwright/test';
import { enableFlutterSemantics, gotoWithRetry, pickMenuItem } from '../helpers/flutter';
import { pdfLines } from '../helpers/pdfText';

/**
 * Reports menu (STS-52 standard reports, /reports/<report>), as seen in Dev 2026-11-20:
 * - Each report: breadcrumb "› <Title>", heading, a subtext line, a parameter group (its name lists the parameter labels,
 *   e.g. "Company * Stock type Date range"), Clear and Print, then the preview table ("N results Showing 1 to 20 of N
 *   record(s)"). Reports with a required parameter show the banner "Blocked: Export/Print unlocks once the preview loads."
 *   and keep Print disabled until a preview is loaded.
 * - Company is either a dropdown ("All companies", items "<name> (<code>)"; Company Listing and Direct Issue had it until
 *   2026-11-23, now the type-ahead; use pickCompany for both) or
 *   a type-ahead "Search by company code or name" (GET /api/companies?status=ACTIVE&...&q=<text>, suggestions
 *   "<code> · <name>"). The suggestion list only stays open with Flutter semantics off - see searchAndSelect (same for
 *   the stockholder type-ahead). Stock type is a dropdown ("All stock types" + every stock type name, with duplicates).
 * - The preview comes from GET /api/reports/<report>?<params> (company filter: companyCode=<code>); Print fetches
 *   GET /api/reports/<report>/pdf?<same params> and opens the PDF in a new tab.
 * The page also reads the reports through that backend with the Authorization header the app itself sends.
 */
export class ReportsPage {
  private auth = '';
  private apiBase = '';

  constructor(readonly page: Page) {
    page.on('request', (r) => {
      const h = r.headers().authorization;
      if (h && /\/api\//.test(r.url())) {
        this.auth = h;
        this.apiBase = r.url().replace(/\/api\/.*/, '/api');
      }
    });
  }

  get print() { return this.page.getByRole('button', { name: 'Print', exact: true }); }
  get blockedBanner() { return this.page.getByText('Blocked: Export/Print unlocks once the preview loads.'); }
  get companySearch() { return this.page.getByRole('textbox', { name: 'Search by company code or name' }); }
  get stockholderSearch() { return this.page.getByRole('textbox', { name: 'Search by stockholder code or name' }); }
  /** Data rows of the preview (the header row only has column headers). */
  get rows() { return this.page.getByRole('row').filter({ has: this.page.getByRole('cell') }); }

  async open(path: string) {
    await gotoWithRetry(this.page, `/reports/${path}`);
    await enableFlutterSemantics(this.page);
    await expect(this.page.getByRole('heading', { level: 2 })).toBeVisible({ timeout: 30_000 });
    await this.page.waitForTimeout(3000);
  }

  /** Item names of the Reports group of the sidebar. */
  async menuItems(): Promise<string[]> {
    await gotoWithRetry(this.page, '/reports');
    await enableFlutterSemantics(this.page);
    const group = this.page.getByRole('group', { name: 'Reports', exact: true });
    await expect(group).toBeVisible({ timeout: 30_000 });
    if (!(await this.page.getByRole('button', { name: 'Activity Audit Trail', exact: true }).isVisible().catch(() => false))) {
      await group.getByRole('button').first().click();
    }
    await expect(this.page.getByRole('button', { name: 'Activity Audit Trail', exact: true })).toBeVisible();
    // The items are not children of the group in the semantics tree: take the sidebar buttons between Reports and Settings.
    const names = await this.page.getByRole('button').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()));
    const from = names.indexOf('Stock Certificate History') + 1 || names.findIndex((n) => /Listing/.test(n));
    return names.slice(from, names.indexOf('Activity Audit Trail') + 1).filter(Boolean);
  }

  async title() { return ((await this.page.getByRole('heading', { level: 2 }).textContent()) ?? '').trim(); }

  /** The text line right under the heading. */
  async subtext() {
    const lines = (await this.page.locator('body').ariaSnapshot()).split('\n');
    const i = lines.findIndex((l) => /- heading ".*" \[level=2\]/.test(l));
    return (lines[i + 1] ?? '').replace(/^\s*- text:\s*/, '').replace(/^"|"$/g, '').trim();
  }

  /** The parameter labels, from the name of the parameter group (e.g. "Company * Stock type Date range"). */
  async parameterLabels() {
    return (await this.page.getByRole('group', { name: /Stock type|Status|Date range/ }).first().getAttribute('aria-label')) ?? '';
  }

  async headers() {
    return this.page.getByRole('columnheader').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()));
  }

  async rowCells(): Promise<string[][]> {
    const out: string[][] = [];
    const n = await this.rows.count();
    for (let i = 0; i < n; i++) {
      const cells = await this.rows.nth(i).getByRole('cell').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()));
      // Some reports (Amendment Report, Dev 2026-11-21) give a cell its text twice: "<text>\n<text>".
      out.push(cells.map((c) => { const [a, b, ...rest] = c.split('\n'); return !rest.length && a === b ? a : c; }));
    }
    return out;
  }

  /** "N results ..." of the preview (0 when empty). */
  async total() {
    const list = this.page.getByRole('button', { name: /results/ }).or(this.page.getByRole('group', { name: /results/ })).first();
    if (!(await list.waitFor({ timeout: 5000 }).then(() => true, () => false))) return 0; // "No data to be previewed"
    const label = (await list.getAttribute('aria-label')) ?? '';
    return Number(label.match(/([\d,]+) results?/)?.[1].replace(/,/g, '') ?? 0);
  }

  /** Goes to the last page of the preview (20 rows a page; the GRAND TOTAL row is only on the last page). */
  async lastPage() {
    const last = Math.ceil((await this.total()) / 20);
    if (last <= 1) return;
    const pageButton = this.page.getByRole('button', { name: String(last), exact: true });
    if (await pageButton.isVisible().catch(() => false)) await pageButton.click();
    else for (let i = 1; i < last; i++) { await this.page.getByRole('button', { name: /Next/ }).click(); await this.page.waitForTimeout(400); }
    await this.page.waitForTimeout(2000);
  }

  /** Picks an item of a parameter dropdown (named after its current value) and waits for the new preview. */
  async choose(current: string | RegExp, item: string | RegExp) {
    const answer = this.page.waitForResponse((r) => /\/api\/reports\//.test(r.url()) && !/\/pdf/.test(r.url()), { timeout: 30_000 });
    await this.page.getByRole('button', { name: current }).first().click();
    await pickMenuItem(this.page, item);
    const res = await answer;
    await this.page.waitForTimeout(2000);
    return res.url();
  }

  async menuOptions(current: string | RegExp) {
    await this.page.getByRole('button', { name: current }).first().click();
    const items = this.page.getByRole('menuitem');
    await items.first().waitFor();
    const names = await items.evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()));
    await this.page.keyboard.press('Escape');
    await this.page.waitForTimeout(500);
    return names;
  }

  /**
   * Search and select in a type-ahead (company or stockholder). With Flutter semantics on, the field loses focus right
   * after typing and the suggestion list closes before it is drawn (seen 2026-11-20; by hand it works). So the page is
   * reloaded without semantics, the code is typed into the field (position taken from the semantics tree first) and the
   * first suggestion, drawn just below the field, is clicked; then semantics is switched on again. Call it right after
   * open(): other parameters are reset by the reload. Returns whether the preview was reloaded for that code.
   */
  async searchAndSelect(kind: 'company' | 'stockholder', code: string) {
    const field = kind === 'company' ? this.companySearch : this.stockholderSearch;
    const b = (await field.boundingBox())!;
    await gotoWithRetry(this.page, this.page.url());
    await this.page.locator('flt-semantics-placeholder').waitFor({ state: 'attached', timeout: 30_000 });
    await this.page.waitForTimeout(5000);
    const lookup = this.page.waitForResponse((r) => new RegExp(`/api/${kind === 'company' ? 'companies' : 'stockholders'}\\?.*q=`).test(r.url()), { timeout: 20_000 }).catch(() => null);
    await this.page.mouse.click(b.x + b.width / 3, b.y + b.height / 2);
    await this.page.waitForTimeout(800);
    await this.page.keyboard.type(code, { delay: 30 });
    await lookup;
    await this.page.waitForTimeout(1500);
    // The company preview sends companyCode=<code>; the Stockholder Listing preview does not send the stockholder code
    // (run #81, 2026-11-22: filtered to the picked stockholder without it), so any preview reload counts there.
    const preview = this.page.waitForResponse((r) => /\/api\/reports\//.test(r.url()) && !/\/pdf/.test(r.url())
      && (kind === 'stockholder' || r.url().includes(`companyCode=${code}`)), { timeout: 15_000 }).catch(() => null);
    await this.page.mouse.click(b.x + b.width / 3, b.y + b.height + 30);
    const ok = !!(await preview);
    await enableFlutterSemantics(this.page);
    await this.page.waitForTimeout(2000);
    return ok;
  }

  /**
   * Selects a company in either kind of Company parameter: the "All companies" dropdown (items "<name> (<code>)") or the
   * type-ahead (Company Listing and Direct Issue moved from the dropdown to the type-ahead, Dev 2026-11-24). Call it right
   * after open(). Returns whether the preview was reloaded for that company.
   */
  async pickCompany(code: string) {
    if (await this.page.getByRole('button', { name: 'All companies' }).count()) {
      return !!(await this.choose('All companies', new RegExp(`\\(${code}\\)$`)).catch(() => ''));
    }
    return this.searchAndSelect('company', code);
  }

  // ---- backend (same session as the screen)

  async ensureApi() {
    if (!this.auth) await this.page.waitForRequest((r) => !!r.headers().authorization && /\/api\//.test(r.url()), { timeout: 30_000 });
    return { base: this.apiBase, headers: { authorization: this.auth } };
  }

  /** GET /api/reports/<report>?<query> (the request the preview sends). */
  async data<T = Record<string, unknown>>(report: string, query: Record<string, string> = {}): Promise<T[]> {
    const { base, headers } = await this.ensureApi();
    const qs = new URLSearchParams({ stockType: 'All stock types', ...query }).toString();
    const res = await this.page.request.get(`${base}/reports/${report}?${qs}`, { headers });
    expect(res.status(), `GET /api/reports/${report}?${qs}`).toBe(200);
    const body = await res.json();
    return Array.isArray(body) ? body : body.content ?? body.items ?? body.rows ?? [];
  }

  /** Sum of the "Subscribed shares" of a company's Company Share records (GET /api/company-shares), the figure the Company Listing shows. */
  async subscribedShares(companyCode: string) {
    const { base, headers } = await this.ensureApi();
    const res = await this.page.request.get(`${base}/company-shares?companyCode=${companyCode}&size=200`, { headers });
    expect(res.status(), 'GET /api/company-shares').toBe(200);
    const body = await res.json();
    const list: { companyCode: string; subscribedShares: number }[] = Array.isArray(body) ? body : body.content ?? [];
    return list.filter((r) => r.companyCode === companyCode).reduce((s, r) => s + r.subscribedShares, 0);
  }

  /** Clicks Print and returns the text lines of the PDF it fetches (GET /api/reports/<report>/pdf). */
  async printPdf(button: string | RegExp = 'Print') {
    const pdf = this.page.waitForResponse((r) => /\/api\/reports\/[^?]+\/pdf/.test(r.url()), { timeout: 60_000 });
    const popup = this.page.context().waitForEvent('page', { timeout: 30_000 }).catch(() => null);
    await this.page.getByRole('button', { name: button, exact: typeof button === 'string' }).click();
    const res = await pdf;
    expect(res.status(), res.url()).toBe(200);
    expect(res.headers()['content-type']).toContain('application/pdf');
    const body = await res.body();
    const lines = pdfLines(body);
    const tab = await popup;
    await tab?.close();
    return { url: res.url(), lines, body };
  }
}

/** Total rows of a preview: "Total" per company and the last "GRAND TOTAL:" row. */
export const isTotal = (cells: string[]) => cells.some((c) => /^(Total|GRAND TOTAL:?)$/i.test(c));

/** "₱4,000,093.00" / "1,000" / "90.4255%" -> number. */
export const num = (s: string) => Number(String(s).replace(/[^\d.-]/g, '')) || 0;
