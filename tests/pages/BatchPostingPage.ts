import { Browser, Locator, Page, expect } from '@playwright/test';
import { TransferPage } from './TransferPage';
import { textOf } from './TransactionPage';
import { scrollIntoView } from '../helpers/flutter';
import { openAsRole, Role } from '../helpers/roles';

// Batch posting (user story TR-011, Jira STS-35) on Transactions > Companies > Transfer, as built in Dev (seen 2026-11-06,
// tests/data-setup/batch-probe.ts):
// - Only the T1 Approver gets a checkbox column (header select-all + one per row); the User role has none. The checkboxes
//   are drawn by Flutter and expose no checked state: a row's first cell is labelled with the tooltip of a disabled
//   checkbox ("Cannot post: Transaction must be Approved.") and is unlabelled when the row can be selected. Since
//   2026-11-07 (tester) printing happens at submission, before the one T1 approval, so Approved is the only rule. The selection is read from the bar above the table:
//   "1 transaction selected" / "2 transactions selected", Clear, Post Batch (n).
// - The table scrolls inside a small box at the default 720px height, so the T1 page is made tall enough to show the
//   20 rows of a page without that inner scroll.
// - Post Batch (n) opens the confirmation dialog, redesigned to the Figma "Post <n> Transactions?" (STS-249, seen
//   2026-11-25, tests/data-setup/batch-probe.ts). Its title and subtitle (company name (code) · stock type · date) are not
//   exposed to the accessibility tree. Four cards TRANSACTIONS / SHARES TRANSFERRED / CERTIFICATES CANCELLED / NEW
//   CERTIFICATES, a table REF NO. / TRANSFEROR → TRANSFEREE / SHARES / CERTIFICATES · CANCELLED → NEW with rows
//   "TRF-000045 <transferor> → <transferees> 1,000 4 → 5, 6" and a Total row, the note "To reverse a posted transaction,
//   you need an Undo request approved by your Team Leader.", the confirmation checkbox, Cancel (the X is named Cancel too)
//   and "Post <n> Transactions", disabled until the checkbox is ticked. Cancel keeps the selection.
//   SHARES (row and card) is the shares of the cancelled source certificates, not the shares that changed hands.
// - The list data comes from GET /api/transactions/transfers?page=<n>&size=20 (reference, transactionDate, companyCode,
//   status, printed, certificateNumbers, totalShares): read here to know which rows can be batched.

export interface TransferRow {
  reference: string;
  transactionDate: string;
  companyCode: string;
  stockType: string;
  status: string;
  printed: boolean;
  totalShares: number;
  certificateNumbers: string[];
}

export const BATCH_MESSAGES = {
  notApproved: 'Cannot post: Transaction must be Approved.',
  company: /Company must match selected transactions/i,
  date: /Date must match selected transactions/i,
  confirm: /^I confirm the printed certificates match the numbers in the table\.?$/i,
  /** Figma copy since STS-249 (was "Posting is a point-of-no-return action. ..."). */
  warning: /To reverse a posted transaction, you need an Undo request approved by your Team Leader/i,
  /** "Batch posted successfully (Ref: BP-000001, 2 transactions)." */
  posted: /Batch posted successfully \(Ref: (BP-\d{6}), (\d+) transactions?\)\./,
};

/**
 * Can the row be batched? Approved (tester 2026-11-07: certificates are printed at submission, before the one T1
 * approval, so there is no separate printed status to check).
 */
export const eligible = (r: TransferRow) => r.status === 'Approved';

export class BatchPostingPage extends TransferPage {
  /** The rows of the list page last loaded (from the app's own list reply). */
  rows: TransferRow[] = [];

  constructor(page: Page) {
    super(page);
    page.on('response', async (r) => {
      if (r.request().method() !== 'GET' || !/\/api\/transactions\/transfers\?page=\d+/.test(r.url()) || !r.ok()) return;
      const body = await r.json().catch(() => null) as { content?: TransferRow[] } | null;
      if (body?.content) this.rows = body.content;
    });
  }

  /** Opens the Transfer list on a page tall enough to show all its rows. */
  override async openList() {
    await this.page.setViewportSize({ width: 1400, height: 1900 });
    const loaded = this.page.waitForResponse((r) => /\/api\/transactions\/transfers\?page=0/.test(r.url()), { timeout: 30_000 }).catch(() => null);
    await super.openList();
    await loaded;
    await this.page.waitForTimeout(1500);
  }

  row(ref: string) { return this.page.getByRole('row').filter({ has: this.page.getByRole('cell', { name: ref, exact: true }) }).first(); }
  /** The checkbox cell of a row (labelled with the tooltip when the checkbox is disabled). */
  checkboxCell(ref: string) { return this.row(ref).getByRole('cell').first(); }
  get headerCheckbox() { return this.page.getByRole('columnheader').first(); }
  /** The bar shown while rows are selected: the group named "<n> transaction(s) selected Showing ...". */
  get selectionBar() { return this.page.getByRole('group', { name: /^\d+ transactions? selected/ }).first(); }
  get postBatchButton() { return this.page.getByRole('button', { name: /^Post Batch \(\d+\)$/ }).first(); }
  /** Clear of the selection bar (the filter's Clear comes first on the page). */
  get clearSelectionButton() { return this.selectionBar.getByRole('button', { name: 'Clear', exact: true }); }

  /** Does the page show a checkbox column (header checkbox cell before REF NO.)? */
  async hasCheckboxes() {
    const headers = await this.page.getByRole('columnheader').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()));
    return headers.length > 0 && headers[0] === '' && headers[1] === 'REF NO.';
  }

  /** The tooltip of a row's checkbox ("" when it can be selected). */
  async tooltip(ref: string) {
    await expect(this.row(ref), `${ref} on the Transfer list page`).toBeVisible({ timeout: 20_000 });
    return ((await this.checkboxCell(ref).getAttribute('aria-label')) ?? (await this.checkboxCell(ref).innerText())).trim();
  }

  private async clickCenter(el: Locator) {
    await scrollIntoView(this.page, el);
    const b = (await el.boundingBox())!;
    await this.page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
    await this.page.waitForTimeout(1200);
  }

  /** Clicks a row's checkbox. */
  async toggle(ref: string) {
    await expect(this.row(ref), `${ref} on the Transfer list page`).toBeVisible({ timeout: 20_000 });
    await this.clickCenter(this.checkboxCell(ref));
  }

  async toggleHeader() { await this.clickCenter(this.headerCheckbox); }

  /** Number of selected rows from the bar (0 when the bar is gone). */
  async selectedCount() {
    if (!(await this.selectionBar.isVisible().catch(() => false))) return 0;
    const name = (await this.selectionBar.getAttribute('aria-label')) ?? (await textOf(this.selectionBar));
    return Number(name.match(/^(\d+) transactions? selected/)?.[1] ?? 0);
  }

  /** The bar's text ("2 transactions selected") and its Post Batch button name. */
  async barText() {
    const count = await this.selectedCount();
    const post = (await this.postBatchButton.isVisible().catch(() => false)) ? (await this.postBatchButton.innerText()).trim() : '';
    return { text: count ? `${count} transaction${count > 1 ? 's' : ''} selected` : '', post };
  }

  async clearSelection() {
    await this.clearSelectionButton.click();
    await this.page.waitForTimeout(1200);
  }

  /** Selects exactly these rows (clears any selection first). */
  async select(refs: string[]) {
    if (await this.selectedCount()) await this.clearSelection();
    for (const ref of refs) await this.toggle(ref);
  }

  // ------------------------------------------------------------ Confirm Batch Posting dialog

  get confirmDialog() { return this.page.getByRole('dialog').filter({ has: this.page.getByRole('checkbox', { name: BATCH_MESSAGES.confirm }) }).last(); }
  get confirmCheckbox() { return this.confirmDialog.getByRole('checkbox', { name: BATCH_MESSAGES.confirm }); }
  get dialogPostButton() { return this.confirmDialog.getByRole('button', { name: /^Post (\d+ transactions?|Batch)/i }).last(); }

  async openConfirm() {
    await this.postBatchButton.click();
    await expect(this.confirmDialog, 'the Confirm Batch Posting dialog').toBeVisible({ timeout: 15_000 });
    await this.page.waitForTimeout(800);
  }

  /**
   * The dialog's cards, transaction rows and Total row. company / date are '' since the redesign: the subtitle holding
   * them is not exposed to the accessibility tree (screenshot only).
   */
  async confirmContents() {
    const text = await this.confirmDialog.innerText();
    const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
    const num = (s = '') => Number(s.replace(/[^\d]/g, '') || NaN);
    const cards = ['TRANSACTIONS', 'SHARES TRANSFERRED', 'CERTIFICATES CANCELLED', 'NEW CERTIFICATES'];
    const at = (label: string) => lines[lines.indexOf(label) + cards.length] ?? ''; // the four headings come first, then the four values
    const list = (s = '') => s.split(',').map((c) => c.trim()).filter(Boolean);
    // "TRF-000045 <transferor> → <transferees> 1,000 4 → 5, 6"
    const rows = lines.filter((l) => /^TRF-\d+ /.test(l)).map((l) => {
      const m = l.match(/^(TRF-\d+) (.+) (\d{1,3}(?:,\d{3})*) ([\d, ]+?) → ([\d, ]+)$/);
      const cancelled = list(m?.[4]);
      const issued = list(m?.[5]);
      return { ref: m?.[1] ?? l, parties: m?.[2] ?? '', shares: num(m?.[3]), cancelled, issued, certificates: [...cancelled, ...issued] };
    });
    const total = lines.indexOf('Total');
    return {
      text,
      company: '',
      date: '',
      transactions: num(at('TRANSACTIONS')),
      totalShares: num(at('SHARES TRANSFERRED')),
      cancelledCount: num(at('CERTIFICATES CANCELLED')),
      newCount: num(at('NEW CERTIFICATES')),
      /** Total row: "2 transactions", "2,000", "2 cancelled · 4 new". */
      totalRow: total < 0 ? null : { transactions: num(lines[total + 1]), shares: num(lines[total + 2]), certificates: lines[total + 3] ?? '' },
      lines: rows,
    };
  }

  async tickConfirmation() {
    await this.confirmCheckbox.click();
    await this.page.waitForTimeout(800);
  }

  async cancelConfirm() {
    await this.confirmDialog.getByRole('button', { name: 'Cancel', exact: true }).last().click();
    await this.page.waitForTimeout(1500);
  }

  /**
   * Ticks the confirmation and posts; returns the posting reply, the message shown and the screen text right after.
   */
  async postBatch() {
    if (!(await this.confirmCheckbox.isChecked().catch(() => false))) await this.tickConfirmation();
    const reply = this.page.waitForResponse((r) => r.request().method() === 'POST' && /post|batch/i.test(r.url()), { timeout: 30_000 }).catch(() => null);
    await this.dialogPostButton.click();
    const res = await reply;
    const body = res ? await res.text().catch(() => '') : '';
    // The success message is a short-lived toast, exposed as a button's name: poll the page's accessibility tree for it.
    let message = '';
    for (let i = 0; i < 20 && !message; i++) {
      message = (await this.page.locator('body').ariaSnapshot().catch(() => '')).match(BATCH_MESSAGES.posted)?.[0] ?? '';
      if (!message) await this.page.waitForTimeout(300);
    }
    await this.page.waitForTimeout(2000);
    return { status: res?.status() ?? 0, url: res?.url() ?? '', body, message };
  }

  /** The rows of the list (reloaded). */
  async reloadRows() {
    await this.openList();
    return this.rows;
  }

  rowData(ref: string) { return this.rows.find((r) => r.reference === ref); }

  /** Pages through the list (up to `pages` pages) and returns every row seen. */
  async scan(pages = 5) {
    await this.openList();
    const all = [...this.rows];
    for (let p = 1; p < pages; p++) {
      const next = this.page.getByRole('button', { name: 'Next', exact: true });
      if (!(await next.isEnabled().catch(() => false))) break;
      const loaded = this.page.waitForResponse((r) => new RegExp(`/api/transactions/transfers\\?page=${p}`).test(r.url()), { timeout: 20_000 }).catch(() => null);
      await next.click();
      await loaded;
      await this.page.waitForTimeout(1500);
      all.push(...this.rows);
    }
    return all;
  }

  /** Goes to the list page that shows ref (pages with Next). */
  async showRow(ref: string) {
    await this.openList();
    for (let p = 0; p < 20 && !(await this.row(ref).count()); p++) {
      await this.page.getByRole('button', { name: 'Next', exact: true }).click();
      await this.page.waitForTimeout(2000);
    }
    await expect(this.row(ref), `${ref} in the Transfer list`).toBeVisible({ timeout: 20_000 });
  }

  /** Signs in as a role and runs body on its Transfer list. */
  static async asRole<T>(browser: Browser, role: Role, body: (bp: BatchPostingPage) => Promise<T>): Promise<T> {
    const { page, close } = await openAsRole(browser, role);
    try {
      const bp = new BatchPostingPage(page);
      await bp.openList();
      return await body(bp);
    } finally {
      await close();
    }
  }
}
