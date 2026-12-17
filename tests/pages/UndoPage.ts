import { Browser, expect } from '@playwright/test';
import { TransactionPage, escapeRe } from './TransactionPage';
import { openAsRole } from '../helpers/roles';
import type { Role } from '../helpers/testUsers';
import { enableFlutterSemantics, gotoWithRetry, typeInto } from '../helpers/flutter';

// Undo / correction request of a posted transaction (user story TR-016, Jira STS-45), as built in Dev (seen 2026-10-29).
// How Dev works:
// - Entry: "Undo / Correction Request" on the transaction page /transactions/<ref> (header card), shown only while the
//   transaction is Posted, to the User, First and Second Level Approver. The list's Actions > View dialog has no such
//   button, so the page is opened by its route. Subscriptions have no page (/transactions/SUB-x: "Transaction not found").
// - Dialog "Raise Undo / Correction Request": "Reason for Undo / Correction (Required)" (free text), Cancel, Submit Request
//   (disabled while the reason is blank or spaces only).
// - Submit Request sends POST /transactions/<ref>/void-request {reason}: a Void transaction VOID-000nnn (voidOption Batch,
//   targetRefNumber = the original) in Pending 1st-Level Review, no Submit for approval step. The original stays Posted
//   with the banner "Undo / correction request VOID-000nnn is pending approval" and no Undo button.
// - The VOID goes through Approvals (Team Leader Endorse / Reject / Return, then Attorney Approve / Reject / Return).
//   Approved: VOID Posted, original Voided (void date and void reason on its page). Rejected: the Undo button is back.

export const UNDO_TEXT = {
  button: 'Undo / Correction Request',
  dialogTitle: 'Raise Undo / Correction Request',
  reason: 'Reason for Undo / Correction (Required)',
  pending: (voidRef: string) => `Undo / correction request ${voidRef} is pending approval`,
};

export class UndoPage extends TransactionPage {
  get undoButton() { return this.page.getByRole('button', { name: UNDO_TEXT.button, exact: true }); }
  get dialog() { return this.page.getByRole('alertdialog').or(this.page.getByRole('dialog')).last(); }
  get reasonBox() { return this.dialog.getByRole('textbox').first(); }
  get submitRequest() { return this.dialog.getByRole('button', { name: 'Submit Request', exact: true }); }
  override get cancelButton() { return this.dialog.getByRole('button', { name: 'Cancel', exact: true }); }
  pendingBanner(voidRef: string) { return this.page.getByText(UNDO_TEXT.pending(voidRef)).first(); }

  /** Opens the transaction page (title "DIR-000124 ·", "VOID-000014 · Void"). */
  async openTransaction(ref: string) {
    await gotoWithRetry(this.page, `/transactions/${ref}`);
    await enableFlutterSemantics(this.page);
    await expect(this.header(ref), `${ref} page`).toBeVisible({ timeout: 30_000 });
    await this.page.waitForTimeout(2000);
  }

  /** The page's header card: a group "DIR-000217 · Status: Posted Company ..." when it has a button, plain text otherwise. */
  header(ref: string) {
    const name = new RegExp(`^${escapeRe(ref)} ·`);
    return this.page.getByRole('group', { name }).or(this.page.getByText(name)).first();
  }

  /** The open transaction page as text (header, banner, tables, Approval history). */
  async pageText() { return (await this.page.locator('body').ariaSnapshot()).replace(/\s+/g, ' '); }

  /** Is Undo / Correction Request offered on the transaction page? */
  async offersUndo(ref: string) {
    await this.openTransaction(ref);
    return this.undoButton.isVisible().catch(() => false);
  }

  /** Opens the Raise Undo / Correction Request dialog of a posted transaction. */
  async openDialog(ref: string) {
    await this.openTransaction(ref);
    await expect(this.undoButton, `${ref}: ${UNDO_TEXT.button}`).toBeVisible();
    await this.undoButton.click();
    await expect(this.reasonBox, `the ${UNDO_TEXT.dialogTitle} dialog`).toBeVisible({ timeout: 10_000 });
    await this.page.waitForTimeout(800);
  }

  async typeReason(text: string) {
    await typeInto(this.page, this.reasonBox, text);
    await this.page.waitForTimeout(600);
  }

  /** Clicks Submit Request; returns the VOID no. and the reply of POST /transactions/<ref>/void-request. */
  async submitUndo(ref: string) {
    const sent = this.page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith(`/transactions/${ref}/void-request`), { timeout: 20_000 });
    await this.submitRequest.click();
    const res = await sent;
    const body = (await res.json().catch(() => ({}))) as { id?: string; status?: string; targetRefNumber?: string; voidReason?: string; reason?: string };
    expect(res.status(), `undo / correction request on ${ref}: ${JSON.stringify(body).slice(0, 300)}`).toBeLessThan(300);
    expect(body.id, 'the request\'s VOID no.').toMatch(/^VOID-\d+$/);
    await this.page.waitForTimeout(2500);
    return { voidRef: body.id!, body };
  }

  /** Raises an undo / correction request on a posted transaction; returns the VOID no. */
  async raise(ref: string, reason: string) {
    await this.openDialog(ref);
    await this.typeReason(reason);
    return this.submitUndo(ref);
  }

  /** Signs in as a role and runs body (on the Transactions list). */
  static async asRole<T>(browser: Browser, role: Role, body: (up: UndoPage) => Promise<T>): Promise<T> {
    const { page, close } = await openAsRole(browser, role);
    try {
      const up = new UndoPage(page);
      await up.openTransactions();
      return await body(up);
    } finally {
      await close();
    }
  }
}
