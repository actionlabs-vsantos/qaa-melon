import { Page, Locator, expect } from '@playwright/test';
import { enableFlutterSemantics, gotoWithRetry, typeInto } from '../helpers/flutter';

/** One entry of the activity audit trail as the API returns it (GET /api/audit). */
export interface AuditEntry {
  id: string;
  actor: string;
  actorEmail: string | null;
  action: string;
  entityRef: string | null;
  before: unknown;
  after: unknown;
  timestamp: string;
  requestId: string | null;
  ipAddress: string | null;
  userAgent: string | null;
  clientVersion: string | null;
  outcome: string | null;
}

export type SearchIn = 'User' | 'Action' | 'Entity';
const FIELD: Record<SearchIn, string> = { User: 'actor', Action: 'action', Entity: 'entityRef' };

/** List columns in screen order (the last one, Actions, holds the row menu). */
export const COLUMNS = [
  'ID', 'OCCURRED AT', 'USER', 'ACTION', 'ENTITY', 'BEFORE', 'AFTER',
  'REQUEST ID', 'IP ADDRESS', 'USER AGENT', 'CLIENT VERSION', 'OUTCOME', 'ACTIONS',
] as const;
export const COL = { id: 0, occurredAt: 1, user: 2, action: 3, entity: 4, before: 5, after: 6, requestId: 7, ip: 8, userAgent: 9, clientVersion: 10, outcome: 11 };

/**
 * Reports > Activity Audit Trail (STS-167, /reports/audit-trail): list of every user's activity with Search + "Search in"
 * (User / Action / Entity), a From / To date range, Clear and Search; row action View opens "Audit Log Details".
 * The page also reads the trail through the backend (GET /api/audit), with the Authorization header the app itself sends.
 */
export class AuditTrailPage {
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

  get searchBox() { return this.page.getByRole('textbox', { name: 'Search by user, action or entity' }); }
  get dialog() { return this.page.getByRole('dialog').or(this.page.getByRole('group', { name: /^Audit Log Details/ })).first(); }
  /** "All activity · 8195 results Showing 1 to 20 of 8195 record(s) Page 1 of 410" */
  get listGroup() { return this.page.getByRole('group', { name: /results/ }).first(); }
  /** Data rows (the header row has no Actions button). */
  get rows() { return this.page.getByRole('row').filter({ has: this.page.getByRole('button', { name: 'Actions' }) }); }

  async open() {
    await gotoWithRetry(this.page, '/reports/audit-trail');
    await enableFlutterSemantics(this.page);
    await this.waitForList();
  }

  /** Opens the screen the way a user does: Reports > Activity Audit Trail in the sidebar. */
  async openFromMenu() {
    await gotoWithRetry(this.page, '/');
    await enableFlutterSemantics(this.page);
    const item = this.page.getByRole('button', { name: 'Activity Audit Trail', exact: true });
    if (!(await item.isVisible({ timeout: 15_000 }).catch(() => false))) {
      await this.page.getByRole('group', { name: 'Reports', exact: true }).getByRole('button').first().click();
    }
    await item.click();
    await expect(this.page).toHaveURL(/\/reports\/audit-trail/);
    await this.waitForList();
  }

  async waitForList() {
    await expect(this.page.getByText('Activity Audit Trail').first()).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => this.listLabel(), { timeout: 30_000 }).toMatch(/[\d,]+ results?/);
    await this.page.waitForTimeout(1000);
  }

  /** Total of the current list, from "· N results" (0 when the list is empty). */
  async total(): Promise<number> {
    const m = (await this.listLabel()).match(/([\d,]+) results?/);
    return m ? Number(m[1].replace(/,/g, '')) : 0;
  }

  /**
   * The list summary, e.g. "All activity · 8195 results Showing 1 to 20 of 8195 record(s) Page 1 of 410". With rows it is
   * the name of the list group; an empty list is plain text: "All activity · 0 results No activity matches your filters."
   */
  async listLabel() {
    if (await this.listGroup.isVisible().catch(() => false)) return (await this.listGroup.getAttribute('aria-label')) ?? '';
    return this.page.evaluate(() => {
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const t = (n.textContent || '').trim();
        if (/· [\d,]+ results?/.test(t)) return t;
      }
      return '';
    });
  }

  async setSearchIn(option: SearchIn) {
    // The dropdown button is named after the option currently picked.
    const current = this.page.getByRole('button', { name: /^(User|Action|Entity)$/ }).first();
    await current.click();
    await this.page.getByRole('menuitem', { name: option, exact: true }).click();
    await expect(this.page.getByRole('button', { name: option, exact: true })).toBeVisible();
  }

  /** Searches the list: "Search in" + text, then Search; waits for the API answer. */
  async search(text: string, field: SearchIn = 'User') {
    await this.setSearchIn(field);
    await typeInto(this.page, this.searchBox, text);
    await this.submit();
  }

  /** Clicks Search and waits for the list request. */
  async submit() {
    const answer = this.page.waitForResponse((r) => /\/api\/audit\?/.test(r.url()), { timeout: 20_000 });
    await this.page.getByRole('button', { name: 'Search', exact: true }).click();
    const res = await answer;
    await this.page.waitForTimeout(1500);
    return res.url();
  }

  async clear() {
    const answer = this.page.waitForResponse((r) => /\/api\/audit\?/.test(r.url()), { timeout: 20_000 }).catch(() => null);
    await this.page.getByRole('button', { name: 'Clear', exact: true }).click();
    await answer;
    await this.page.waitForTimeout(1500);
  }

  /** Picks a date with the From or To calendar (default: the day the calendar opens on, i.e. today) and confirms with OK. */
  async pickDate(which: 'From' | 'To', day?: number) {
    await this.page.getByRole('button', { name: which, exact: true }).first().click();
    const ok = this.page.getByRole('button', { name: 'OK', exact: true });
    await expect(ok).toBeVisible();
    if (day) await this.dayButton(day).click();
    await ok.click();
    await this.page.waitForTimeout(800);
  }

  /** A day of the open calendar. Flutter names day buttons e.g. "6, Friday, November 6, 2026" or just "6". */
  dayButton(day: number): Locator {
    return this.page.getByRole('button', { name: new RegExp(`^${day}(,|$)`) }).first();
  }

  /** Cell texts of every data row on the current page. */
  async rowCells(): Promise<string[][]> {
    const out: string[][] = [];
    const n = await this.rows.count();
    for (let i = 0; i < n; i++) {
      out.push(await this.rows.nth(i).getByRole('cell').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim())));
    }
    return out;
  }

  async headers() {
    return this.page.getByRole('columnheader').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()));
  }

  /** Opens the Actions menu of a row and returns the menu item names (the menu stays open). */
  async rowActionNames(row: Locator) {
    await row.getByRole('button', { name: 'Actions' }).click();
    const items = this.page.getByRole('menuitem');
    await items.first().waitFor();
    return items.evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()));
  }

  /** Opens View on a row; returns the "Audit Log Details" dialog. */
  async view(row: Locator) {
    await this.rowActionNames(row);
    await this.page.getByRole('menuitem', { name: 'View', exact: true }).click();
    await expect(this.page.getByText('Audit Log Details')).toBeVisible();
    // The title appears before Flutter adds the semantics of the detail rows: wait for them too.
    const dialog = this.page.getByRole('alertdialog').or(this.page.getByRole('dialog')).first();
    await expect(dialog.getByText('Occurred at', { exact: true })).toBeVisible();
    return this.page.getByText('Audit Log Details');
  }

  // ---- API (same session as the screen)

  async ensureApi() {
    if (!this.auth) {
      await this.page.waitForRequest((r) => !!r.headers().authorization && /\/api\//.test(r.url()), { timeout: 30_000 });
    }
    return { base: this.apiBase, headers: { authorization: this.auth } };
  }

  /** GET /api/audit with an optional "Search in" filter (newest first). */
  async entries(q = '', field: SearchIn | 'outcome' = 'User', size = 50): Promise<{ items: AuditEntry[]; total: number }> {
    const { base, headers } = await this.ensureApi();
    const f = field === 'outcome' ? 'outcome' : FIELD[field];
    const qs = `page=0&size=${size}&sort=timestamp&direction=desc${q ? `&q=${encodeURIComponent(q)}&field=${f}` : ''}`;
    const res = await this.page.request.get(`${base}/audit?${qs}`, { headers });
    expect(res.status(), `GET /api/audit?${qs}`).toBe(200);
    return res.json();
  }

  async entry(id: string) {
    const { base, headers } = await this.ensureApi();
    return this.page.request.get(`${base}/audit/${id}`, { headers });
  }

  /** Sends a change request for an entry (PUT / PATCH / DELETE) and returns the HTTP status. */
  async tryChange(method: 'PUT' | 'PATCH' | 'DELETE', id: string) {
    const { base, headers } = await this.ensureApi();
    const res = await this.page.request.fetch(`${base}/audit/${id}`, {
      method, headers: { ...headers, 'content-type': 'application/json' },
      data: method === 'DELETE' ? undefined : { action: 'tampered', entityRef: 'tampered', outcome: 'FAILURE' },
    });
    return res.status();
  }

  /** The signed-in account as the backend knows it (GET /api/auth/session). */
  async session(): Promise<Record<string, unknown>> {
    const { base, headers } = await this.ensureApi();
    const res = await this.page.request.get(`${base}/auth/session`, { headers });
    return res.ok() ? res.json() : {};
  }

  /** Polls until entries matching the filter and predicate exist (entries are written asynchronously). */
  async waitForEntries(q: string, field: SearchIn, match: (e: AuditEntry) => boolean, timeout = 30_000) {
    let found: AuditEntry[] = [];
    await expect.poll(async () => {
      found = (await this.entries(q, field, 100)).items.filter(match);
      return found.length;
    }, { timeout, message: `audit entries for ${field} "${q}"` }).toBeGreaterThan(0);
    return found;
  }
}
