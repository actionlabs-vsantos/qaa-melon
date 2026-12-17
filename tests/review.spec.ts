import { test, expect, runAsUser } from './fixtures';
import type { Browser, Page, TestInfo } from '@playwright/test';
import { STORAGE_STATE } from '../playwright.config';
import { DirectIssuePage, SUPPORTING_FILE } from './pages/DirectIssuePage';
import { printTransfer } from './helpers/printTransactionData';
import { AmendmentPage } from './pages/AmendmentPage';
import { CertificatePrintingPage } from './pages/CertificatePrintingPage';
import { SubscriptionPage } from './pages/SubscriptionPage';
import { CompanyPage } from './pages/CompanyPage';
import { TransactionPage, STATUS, escapeRe, textOf } from './pages/TransactionPage';
import { UndoPage } from './pages/UndoPage';
import { VoidPage } from './pages/VoidPage';
import { TxData, needTx } from './helpers/transactionData';
import { ownTxData, prepareTxData } from './helpers/reusableTxData';
import { openAsRole } from './helpers/roles';
import type { Role } from './helpers/roles';
import { blocked } from './helpers/blocked';
import { typeInto } from './helpers/flutter';
import { asAdminOnly } from './helpers/roleAccess';
import { withRoles } from './helpers/rotateRoles';
import { anyDialog } from './helpers/dialogs';

// Test titles must start with the test case ID from the dashboard so it can map results.
// Transaction endorsement & review (user story SL-007, Jira STS-40 and its sub-tasks STS-130 / STS-131, cases TC-502..TC-521,
// TC-695 and TC-790..TC-793; the STS-129 notification case TC-794 is in notifications.spec.ts). The encoder is the User role
// (mrap_test1, the saved User session), the Team Leader the First Level Approver (mrap_test2), the Attorney / Head the
// Second Level Approver (mrap_test3); the transaction under review is a direct issue of the reusable company
// (helpers/reusableTxData.ts), saved and printed, which sends it for approval. Self-review uses the tester's admin
// account (STS_USERNAME, .auth/user.json), which holds all five system roles.
// Dev (2026-11-05): Approvals > "For my approval" lists the items of the user's level (REF NO., TYPE, COMPANY, FROM > TO,
// CERTS, DATE, STATUS "For 1st Approval"); "Review →" opens the Review transaction dialog (Approval trail, Comments,
// Close / Reject / Return to encoder / Approve). Approve takes the comment as its reason; Return to encoder and Reject ask
// for mandatory remarks. A returned transaction is corrected with Actions > Edit and sent back with Submit for approval on
// its page (/transactions/<ref>), whose Approval history lists every decision (level, role, decision, actor id, reason).
// UI wording / layout differences from the story are followed as Dev built them (behaviour is what is tested).

runAsUser();
test.describe.configure({ timeout: 900_000 });
test.beforeAll(async ({ browser }) => {
  test.setTimeout(600_000);
  await prepareTxData(browser);
});

const ENDORSED = 'Endorsed for testing';
const RETURNED = 'Returned for correction';
const REJECTED = 'Rejected for testing';
const DECIDE = /^(Approve|Endorse|Return|Reject)/i;

type Who = Role | 'admin';

function data(): TxData {
  const d = ownTxData();
  needTx(d, { company: true, stockholders: 1 });
  return d;
}

/** A direct issue saved and printed by the encoder: Pending 1st-Level Review. */
async function submitted(page: Page, testInfo: TestInfo, d = data(), remarks?: string) {
  return (await new DirectIssuePage(page).create(testInfo, d, { shares: 100, remarks })).ref;
}

/** Signs in as a role, or opens the tester's admin session (all five system roles). */
async function openAs(browser: Browser, who: Who): Promise<{ page: Page; close: () => Promise<void> }> {
  if (who !== 'admin') return openAsRole(browser, who);
  const context = await browser.newContext({ storageState: STORAGE_STATE });
  return { page: await context.newPage(), close: () => context.close() };
}

async function asWho<T>(browser: Browser, who: Who, body: (tp: TransactionPage) => Promise<T>): Promise<T> {
  const { page, close } = await openAs(browser, who);
  try {
    const tp = new TransactionPage(page);
    await tp.openTransactions();
    return await body(tp);
  } finally {
    await close();
  }
}

/** The row of a reference no. in an Approvals tab ("For my approval" by default) as text; '' when not listed. */
async function approvalsRow(tp: TransactionPage, ref: string, tab: RegExp = /^For my approval/) {
  await tp.approvalsMenu.click();
  await tp.page.waitForTimeout(2500);
  await tp.page.getByRole('button', { name: tab }).first().click().catch(() => undefined);
  await tp.page.waitForTimeout(2500);
  const row = tp.page.getByRole('row', { name: new RegExp(escapeRe(ref)) }).first();
  for (let p = 0; p < 15 && !(await row.isVisible().catch(() => false)); p++) {
    const next = tp.page.getByRole('button', { name: /^Next/ });
    if (!(await next.isEnabled().catch(() => false))) break;
    await next.click();
    await tp.page.waitForTimeout(2000);
  }
  return (await row.isVisible().catch(() => false)) ? textOf(row) : '';
}

/** Is the reference no. waiting in the role's "For my approval" queue? ('' when not, or when the user has no Approvals.) */
const inQueue = (browser: Browser, who: Who, ref: string) => asWho(browser, who, async (tp) => {
  if (!(await tp.approvalsMenu.isVisible().catch(() => false))) return '';
  return approvalsRow(tp, ref);
});

/** Opens a reference no. from an Approvals tab (Review →) and runs body on the Review transaction dialog. */
const inReview = <T>(browser: Browser, who: Who, ref: string, body: (tp: TransactionPage) => Promise<T>, tab?: RegExp) =>
  asWho(browser, who, async (tp) => {
    if (tab) {
      expect(await approvalsRow(tp, ref, tab), `${ref} in the ${tab.source} tab`).toContain(ref);
      await tp.page.getByRole('row', { name: new RegExp(escapeRe(ref)) }).first().getByRole('button').first().click();
      await expect(tp.reviewDialog, `${ref}: Review transaction dialog`).toBeVisible({ timeout: 20_000 });
    } else {
      await tp.openApproval(ref);
    }
    return body(tp);
  });

const dialogButtons = (tp: TransactionPage) => tp.reviewDialog.getByRole('button').evaluateAll((els) =>
  els.map((e) => `${(e.getAttribute('aria-label') || e.textContent || '').trim()}${e.getAttribute('aria-disabled') === 'true' ? ' [disabled]' : ''}`).filter(Boolean));

/** The transaction page (/transactions/<ref>) as text: header with the status, tables, Approval history. */
async function pageText(page: Page, ref: string) {
  const up = new UndoPage(page);
  await up.openTransaction(ref);
  return up.pageText();
}

/** Approve / Endorse / Return / Reject buttons on the transaction page. */
async function decisionsOnPage(page: Page, ref: string) {
  await new UndoPage(page).openTransaction(ref);
  return (await page.getByRole('button').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()))).filter((n) => DECIDE.test(n));
}

/** The encoder's "Submit for approval" on the transaction page (a corrected Returned transaction); returns the reply. */
async function resubmit(page: Page, ref: string) {
  await new UndoPage(page).openTransaction(ref);
  const sent = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith(`/transactions/${ref}/submit`), { timeout: 20_000 });
  await page.getByRole('button', { name: /^Submit for approval/ }).click();
  const confirm = anyDialog(page).getByRole('button', { name: /^(Submit|Confirm|Yes)/i }).last();
  if (await confirm.isVisible({ timeout: 2000 }).catch(() => false)) await confirm.click();
  const res = await sent;
  expect(res.status(), `submitting ${ref} for approval again: ${(await res.text().catch(() => '')).slice(0, 300)}`).toBeLessThan(300);
  return (await res.json().catch(() => ({}))) as { id?: string; status?: string; remarks?: string };
}

/** Status of a direct issue as the encoder's Direct issue list shows it. */
async function listStatus(page: Page, ref: string) {
  const dp = new DirectIssuePage(page);
  await dp.findInList(ref);
  return textOf(dp.listRow(ref));
}

const parsed = (reply: string) => { try { return JSON.parse(reply) as { status?: string; approvals?: Array<{ level: number; decision: string; reason: string | null }> }; } catch { return {}; } };

/** Blocks the case when the admin account cannot reach Approvals (needed to act as an approver). */
async function adminApprovals(browser: Browser) {
  const ok = await asWho(browser, 'admin', async (tp) => tp.approvalsMenu.isVisible().catch(() => false));
  if (!ok) blocked('The admin account (all five system roles) has no Approvals menu, so it cannot act as the Team Leader for the segregation of duties check');
}

/**
 * An amendment submitted by the encoder (company name change of the amendment company, AMENDMENT_COMPANY, so the shared
 * transaction company keeps its name); Blocked while Dev does not offer Amendments.
 */
async function amendment(page: Page, testInfo: TestInfo, _d: TxData) {
  return new AmendmentPage(page).submitNameChange(testInfo);
}

test.describe('Review queue', () => {
  test('TC-502 Verify the Team Leader sees transactions pending first level review', async ({ page, browser }, testInfo) => {
    const d = data();
    const ref = await submitted(page, testInfo, d);
    const row = await inQueue(browser, 'firstApprover', ref);
    expect(row, `${ref} in the Team Leader's "For my approval"`).toContain(ref);
    // Dev's row: REF NO., TYPE, COMPANY, FROM > TO, CERTS, DATE, STATUS (no encoder column: the encoder is in the trail).
    expect.soft(row, 'transaction type').toMatch(/Direct ?issue/i);
    expect.soft(row, 'company').toMatch(new RegExp(escapeRe(d.company), 'i'));
    expect.soft(row, 'submitted date').toMatch(/today|\d{4}-\d{2}-\d{2}|[A-Z][a-z]{2} \d{1,2}/);
    expect(row, 'status pending first level review').toMatch(/For 1st Approval|Pending 1st-Level Review/i);
    const trail = await inReview(browser, 'firstApprover', ref, (tp) => tp.reviewText());
    expect.soft(trail, 'encoder and submitted date in the Approval trail').toMatch(/Submitted By \S+ · \d{4}-\d{2}-\d{2}/);
  });

  test('TC-503 Verify approved, returned and rejected transactions are not in the review queue', async ({ page, browser }, testInfo) => {
    const d = data();
    const refs: Array<[string, 'Approve' | 'Return' | 'Reject']> = [];
    for (const action of ['Approve', 'Return', 'Reject'] as const) {
      const ref = await submitted(page, testInfo, d);
      await TransactionPage.reviewAs(browser, 'firstApprover', ref, action, `${action} for testing`);
      refs.push([ref, action]);
    }
    for (const [ref, action] of refs) {
      expect.soft(await inQueue(browser, 'firstApprover', ref), `${action}: ${ref} no longer pending review`).toBe('');
    }
  });

  test('TC-504 Verify a User or Viewer has no Endorse, Return or Reject actions', async ({ page, browser }, testInfo) => {
    const ref = await submitted(page, testInfo);
    const tp = new TransactionPage(page);
    await tp.openTransactions();
    expect.soft(await tp.approvalsMenu.isVisible(), 'the encoder (User) has no Approvals menu').toBe(false);
    expect(await decisionsOnPage(page, ref), 'the encoder has no review actions on the transaction').toEqual([]);
    const viewer = await openAsRole(browser, 'viewer').catch((e: Error) => e);
    if (viewer instanceof Error) blocked(`The Viewer test account cannot sign in to STS (${viewer.message.split('\n')[0].slice(0, 160)}); the encoder has no review actions`);
    try {
      const vt = new TransactionPage(viewer.page);
      await vt.openTransactions();
      expect.soft(await vt.approvalsMenu.isVisible(), 'the Viewer has no Approvals menu').toBe(false);
      expect(await decisionsOnPage(viewer.page, ref).catch(() => [] as string[]), 'the Viewer has no review actions').toEqual([]);
    } finally {
      await viewer.close();
    }
  });

  test('TC-695 Verify the Admin has no Approvals and cannot review transactions', async ({ page, browser }, testInfo) => {
    const ref = await submitted(page, testInfo);
    // Admin only = the Viewer test account set to Admin only (asAdminOnly), so it must be able to sign in.
    const probe = await openAsRole(browser, 'viewer').catch((e: Error) => e);
    if (probe instanceof Error) blocked(`The Viewer test account (used as the Admin-only account) cannot sign in to STS (${probe.message.split('\n')[0].slice(0, 160)})`);
    await probe.close();
    const admin = await openAs(browser, 'admin');
    try {
      await asAdminOnly(admin.page, browser, async (p) => {
        const tp = new TransactionPage(p);
        await tp.openTransactions();
        expect.soft(await tp.approvalsMenu.isVisible(), 'the Admin has no Approvals menu').toBe(false);
        expect(await decisionsOnPage(p, ref).catch(() => [] as string[]), 'the Admin has no Approve / Return / Reject').toEqual([]);
      });
    } finally {
      await admin.close();
    }
  });

  test('TC-790 Verify the Approvals queue shows an empty state when nothing awaits review', async ({ browser }) => {
    // STS-131 business rule 2 / Dev TC-REV-009. The shared Dev queues are seldom empty: checked for whichever approver has
    // nothing pending ("For my approval (0)"), Blocked when both still have items.
    const pending: string[] = [];
    for (const who of ['firstApprover', 'secondApprover'] as const) {
      const checked = await asWho(browser, who, async (tp) => {
        await tp.approvalsMenu.click();
        await tp.page.waitForTimeout(2500);
        const tab = tp.page.getByRole('button', { name: /^For my approval/ }).first();
        const count = Number(/\((\d+)\)/.exec(await textOf(tab))?.[1] ?? NaN);
        if (count !== 0) { pending.push(`${who}: ${Number.isNaN(count) ? 'count not shown' : count} pending`); return false; }
        await tab.click();
        await tp.page.waitForTimeout(2000);
        await expect(tp.page.getByText('No transactions currently awaiting your review.'), `${who}: empty state message`).toBeVisible();
        expect(await tp.page.getByRole('row', { name: /^[A-Z]{3}-\d+/ }).count(), `${who}: no rows`).toBe(0);
        return true;
      });
      if (checked) return;
    }
    blocked(`No approver has an empty review queue in Dev (${pending.join('; ')}), so the empty state cannot be shown`);
  });
});

test.describe('Endorse', () => {
  test('TC-505 Verify the Team Leader can endorse a transaction with remarks', async ({ page, browser }, testInfo) => {
    const ref = await submitted(page, testInfo);
    const reply = parsed(await TransactionPage.reviewAs(browser, 'firstApprover', ref, 'Approve', ENDORSED));
    expect(reply.approvals?.find((a) => a.level === 1 && a.decision === 'Approved')?.reason, 'the remarks are saved with the endorsement').toBe(ENDORSED);
    expect(await inQueue(browser, 'firstApprover', ref), 'no longer pending first level review').toBe('');
    const trail = await inReview(browser, 'firstApprover', ref, (tp) => tp.reviewText(), /^Approved by me/);
    // STS-130: the trail records the Team Leader (Dev: user id) and the date and time of the endorsement.
    expect.soft(trail, 'endorsement in the Approval trail with the approver, date and time').toMatch(/1st Level Approver \S+ · Approved · \d{4}-\d{2}-\d{2}T\d{2}:\d{2}/);
  });

  test('TC-506 Verify an endorsed standard transaction is Approved without second level approval', async ({ page, browser }, testInfo) => {
    const d = data();
    // The standard types Dev can send for approval here: the direct issue always, the subscription when Dev offers it.
    // Transfer and Redemption need posted certificates; their routing is checked in their own specs (TC-469, TC-402).
    const refs: Array<[string, string]> = [['Direct issue', await submitted(page, testInfo, d)]];
    // A saved subscription would be sent with Submit for approval on its page; Dev (2026-11-06) has no workflow page for
    // subscriptions ("Transaction not found: SUB-..."), so then only the direct issue is checked.
    const sub = await new SubscriptionPage(page).create(testInfo, d, { shares: 10 })
      .then(async (r) => ((await resubmit(page, r.ref)).status === 'PendingFirstApproval' ? r.ref : ''))
      .catch(() => '');
    if (sub) refs.push(['Subscription', sub]);
    else testInfo.annotations.push({ type: 'note', description: 'No subscription could be sent for approval (Dev has no workflow page / Submit for approval for subscriptions): checked on the direct issue only' });
    for (const [type, ref] of refs) {
      const reply = parsed(await TransactionPage.reviewAs(browser, 'firstApprover', ref, 'Approve', ENDORSED));
      expect.soft(reply.status, `${type} ${ref}: Approved after the Team Leader's approval`).toBe('Approved');
      expect.soft(reply.approvals?.some((a) => a.level === 2), `${type} ${ref}: no second level step`).toBe(false);
      expect.soft(await inQueue(browser, 'secondApprover', ref), `${type} ${ref}: not listed for the Attorney / Head`).toBe('');
    }
  });

  test('TC-507 Verify an encoder cannot endorse their own transaction', async ({ browser }, testInfo) => {
    await adminApprovals(browser);
    const admin = await openAs(browser, 'admin');
    let ref = '';
    try {
      ref = await submitted(admin.page, testInfo); // the admin account holds the User role too
    } finally {
      await admin.close();
    }
    await inReview(browser, 'admin', ref, async (tp) => {
      const buttons = await dialogButtons(tp);
      expect(buttons, 'Approve is disabled on the own transaction').toContain('Approve [disabled]');
      expect.soft(buttons.filter((b) => /^(Return|Reject)/.test(b)), 'no Return / Reject on the own transaction').toEqual([]);
      await tp.reviewDialog.getByRole('button', { name: 'Approve' }).hover();
      await tp.page.waitForTimeout(1200);
      expect.soft(await tp.page.locator('body').ariaSnapshot(), 'the reason is shown').toMatch(/cannot approve a transaction you encoded/i);
    });
    expect(await inQueue(browser, 'firstApprover', ref), 'still pending for another Team Leader').toContain(ref);
  });
});

test.describe('Return and reject', () => {
  test('TC-508 Verify the Team Leader can return a transaction with remarks', async ({ page, browser }, testInfo) => {
    const ref = await submitted(page, testInfo);
    await TransactionPage.reviewAs(browser, 'firstApprover', ref, 'Return', RETURNED);
    expect(await listStatus(page, ref), 'status Returned').toMatch(STATUS.returned);
    const text = await pageText(page, ref);
    expect(text, 'the encoder sees the return remarks (Approval history)').toContain(RETURNED);
    expect.soft(text, 'Returned in the header').toMatch(/Status: Returned/);
  });

  test('TC-509 Verify a transaction cannot be returned without remarks', async ({ page, browser }, testInfo) => {
    const ref = await submitted(page, testInfo);
    await inReview(browser, 'firstApprover', ref, async (tp) => {
      let decided = false;
      tp.page.on('response', (r) => { if (r.request().method() !== 'GET' && r.url().includes(ref)) decided = true; });
      await tp.reviewDialog.getByRole('button', { name: /^Return/ }).click();
      const dialog = anyDialog(tp.page).last();
      await expect(dialog, 'the Return to encoder dialog asks for remarks').toBeVisible({ timeout: 5000 });
      const confirm = dialog.getByRole('button', { name: /^(Confirm return|Return|Confirm)/i }).last();
      await expect(confirm, 'Confirm return stays disabled without remarks').toBeDisabled();
      await typeInto(tp.page, dialog.getByRole('textbox').first(), '   ');
      await tp.page.waitForTimeout(800);
      expect.soft(await confirm.isEnabled(), 'spaces only are not remarks').toBe(false);
      await dialog.getByRole('button', { name: 'Cancel' }).click();
      await tp.page.waitForTimeout(1000);
      expect(decided, 'nothing was sent').toBe(false);
    });
    expect(await inQueue(browser, 'firstApprover', ref), 'the transaction stays pending').toContain(ref);
  });

  test('TC-510 Verify the encoder can correct and resubmit a returned transaction', async ({ page, browser }, testInfo) => {
    const ref = await submitted(page, testInfo);
    await TransactionPage.reviewAs(browser, 'firstApprover', ref, 'Return', RETURNED);
    const corrected = `Corrected ${ref}`;
    const saved = await new DirectIssuePage(page).correct(ref, corrected);
    expect.soft(saved.remarks, 'the correction is saved').toBe(corrected);
    const reply = await resubmit(page, ref);
    expect(reply.status, 'pending first level review again').toBe('PendingFirstApproval');
    expect(reply.id ?? ref, 'same reference no.').toBe(ref);
    expect(await inQueue(browser, 'firstApprover', ref), 'listed for the Team Leader again').toContain(ref);
    // The Review dialog's "Remarks / Return Note" keeps showing the return remarks; the corrected remarks are in the
    // transaction's header (/transactions/<ref>), which the Team Leader can open.
    const shown = await asWho(browser, 'firstApprover', (tp) => pageText(tp.page, ref));
    expect(shown, 'with the corrected detail').toContain(`Remarks: ${corrected}`);
  });

  test('TC-791 Verify only the original encoder can correct and resubmit a returned transaction', async ({ page, browser }, testInfo) => {
    // STS-130 scenario 4. The other user is the Viewer test account given the User role only (withRoles puts the Viewer
    // role back); when that account cannot sign in, the tester's admin account (holds the User role too) is used.
    const ref = await submitted(page, testInfo);
    await TransactionPage.reviewAs(browser, 'firstApprover', ref, 'Return', RETURNED);
    const resubmitButton = (p: Page) => p.getByRole('button', { name: /^Submit for approval/ });
    expect((await new CertificatePrintingPage(page).menuActions(ref)).some((n) => /^Edit/i.test(n)), 'the encoder has Edit').toBe(true);
    await new UndoPage(page).openTransaction(ref);
    await expect(resubmitButton(page), 'the encoder has Submit for approval').toBeVisible();

    /** Edit / Submit for approval as the other user; when Submit is offered, tries it and expects a refusal. */
    const asOtherUser = async (p: Page, who: string) => {
      const offered = await new CertificatePrintingPage(p).menuActions(ref);
      expect.soft(offered.filter((n) => /^Edit/i.test(n)), `${who}: no Edit on the returned transaction`).toEqual([]);
      await new UndoPage(p).openTransaction(ref);
      if (!(await resubmitButton(p).isVisible().catch(() => false))) return;
      expect.soft(true, `${who}: Submit for approval is offered on someone else's returned transaction`).toBe(false);
      const sent = p.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith(`/transactions/${ref}/submit`), { timeout: 20_000 });
      await resubmitButton(p).click();
      const confirm = anyDialog(p).getByRole('button', { name: /^(Submit|Confirm|Yes)/i }).last();
      if (await confirm.isVisible({ timeout: 2000 }).catch(() => false)) await confirm.click();
      const res = await sent;
      expect(res.status(), `${who}: resubmitting someone else's returned transaction is refused (${(await res.text().catch(() => '')).slice(0, 200)})`).toBeGreaterThanOrEqual(400);
    };
    const admin = await openAs(browser, 'admin');
    try {
      await withRoles(admin.page, 'viewer', ['User'], async ({ refused }) => {
        const other = refused ? refused : await openAsRole(browser, 'viewer').catch((e: Error) => e.message.split('\n')[0].slice(0, 160));
        if (typeof other === 'string') {
          testInfo.annotations.push({ type: 'note', description: `Viewer account as a second User not available (${other}): checked with the admin account (User + other roles)` });
          await asOtherUser(admin.page, 'another User (admin account)');
          return;
        }
        try { await asOtherUser(other.page, 'another User'); } finally { await other.close(); }
      });
    } finally {
      await admin.close();
    }
  });

  test('TC-511 Verify the Team Leader can reject a transaction with remarks', async ({ page, browser }, testInfo) => {
    const ref = await submitted(page, testInfo);
    await inReview(browser, 'firstApprover', ref, async (tp) => {
      await tp.reviewDialog.getByRole('button', { name: 'Reject', exact: true }).click();
      const dialog = anyDialog(tp.page).last();
      await expect(dialog, 'the Reject dialog asks for remarks').toBeVisible({ timeout: 5000 });
      await expect.soft(dialog.getByRole('button', { name: 'Reject', exact: true }), 'Reject stays disabled without remarks').toBeDisabled();
      await dialog.getByRole('button', { name: 'Cancel' }).click();
    });
    await TransactionPage.reviewAs(browser, 'firstApprover', ref, 'Reject', REJECTED);
    expect(await listStatus(page, ref), 'status Rejected').toMatch(STATUS.rejected);
    const text = await pageText(page, ref);
    expect(text, 'the remarks are shown').toContain(REJECTED);
    await expect.soft(page.getByRole('button', { name: /^Submit for approval/ }), 'a rejected transaction cannot be resubmitted').toHaveCount(0);
    const offered = (await new CertificatePrintingPage(page).menuActions(ref)).filter((n) => /^(Print|Reprint|Post|Edit)/i.test(n));
    expect(offered, 'cannot be edited, printed or posted').toEqual([]);
  });
});

/** Shares debited / credited of the Review dialog's "Net share breakdown" (NaN when not shown). */
const breakdown = (text: string, what: 'debited' | 'credited') => Number((new RegExp(`shares ${what}\\s*([\\d,]+)`, 'i').exec(text)?.[1] ?? 'NaN').replace(/,/g, ''));

/** Fields of the Review dialog that can be typed in or chosen, other than the Comments box (should be none: read-only). */
const editableFields = async (tp: TransactionPage) =>
  (await tp.reviewDialog.getByRole('textbox').count()) - 1
  + (await tp.reviewDialog.getByRole('combobox').count())
  + (await tp.reviewDialog.getByRole('spinbutton').count());

test.describe('Review details', () => {
  test('TC-792 Verify the Review shows the details of a share transfer read-only', async ({ page, browser }, testInfo) => {
    // STS-131 scenario 2 / Dev TC-REV-002: a Sale of half of a fresh posted certificate of stockholder 1 to stockholder 2,
    // saved and printed (helpers/printTransactionData.ts reuses the pending one while it is still pending).
    const d = ownTxData();
    needTx(d, { company: true, stockholders: 2 });
    const t = await printTransfer(page, browser, testInfo, d, 'pending');
    await inReview(browser, 'firstApprover', t.ref, async (tp) => {
      const text = (await textOf(tp.reviewDialog)).replace(/\s+/g, ' ');
      testInfo.attach('review-dialog.txt', { body: text, contentType: 'text/plain' }).catch(() => undefined);
      expect.soft(text, 'company').toContain(d.company);
      expect.soft(text, 'stock type').toMatch(new RegExp(escapeRe(d.stockType), 'i'));
      expect.soft(text, 'transfer type').toMatch(/\bSale\b/i);
      expect.soft(text, 'date').toMatch(/\d{4}-\d{2}-\d{2}|[A-Z][a-z]{2} \d{1,2}, \d{4}/);
      expect.soft(text, 'SRF no. field').toMatch(/SRF NO/i);
      expect.soft(text, 'source certificate').toContain(t.certificate);
      expect.soft(text, 'source / destination lines are shown').not.toMatch(/No certificate line records/i);
      expect.soft(text, 'shares transferred').toMatch(new RegExp(`\\b${t.transfer.toLocaleString('en-US').replace(/,/g, ',?')}\\b`));
      expect.soft(breakdown(text, 'debited'), 'net share breakdown: shares debited').toBe(t.transfer);
      expect.soft(breakdown(text, 'credited'), 'net share breakdown: shares credited').toBe(t.transfer);
      expect.soft(text, 'balanced').toMatch(/Balanced/);
      expect(await editableFields(tp), 'details are read-only (only the Comments box can be typed in)').toBe(0);
    });
  });

  test('TC-793 Verify the Review shows the certificates, shares and documents of a direct issue', async ({ page, browser }, testInfo) => {
    const d = data();
    const { ref, certificate } = await new DirectIssuePage(page).create(testInfo, d, { shares: 100 });
    await inReview(browser, 'firstApprover', ref, async (tp) => {
      const text = (await textOf(tp.reviewDialog)).replace(/\s+/g, ' ');
      testInfo.attach('review-dialog.txt', { body: text, contentType: 'text/plain' }).catch(() => undefined);
      expect.soft(text, 'company').toContain(d.company);
      expect.soft(text, 'stock type').toMatch(new RegExp(escapeRe(d.stockType), 'i'));
      expect.soft(text, 'the certificate lines are shown').not.toMatch(/No certificate line records/i);
      if (certificate) expect.soft(text, 'the new certificate').toContain(certificate);
      expect.soft(breakdown(text, 'credited'), 'net share breakdown: 100 shares credited').toBe(100);
      expect.soft(text, "the encoder's document").toContain(SUPPORTING_FILE);
      expect.soft(text, 'no documents the encoder did not attach').not.toMatch(/deed-of-sale|surrendered-certs/i);
      expect(await editableFields(tp), 'details are read-only (only the Comments box can be typed in)').toBe(0);
    });
  });
});

test.describe('Two-level approval', () => {
  test('TC-512 Verify an endorsed amendment goes to the second level approver', async ({ page, browser }, testInfo) => {
    const { ref } = await amendment(page, testInfo, data());
    const reply = parsed(await TransactionPage.reviewAs(browser, 'firstApprover', ref, 'Approve', ENDORSED));
    expect(reply.status, 'pending second level approval, not Approved').toBe('PendingSecondApproval');
    expect(await inQueue(browser, 'secondApprover', ref), 'listed for the Attorney / Head').toContain(ref);
  });

  test('TC-513 Verify an amendment takes effect only after second level approval', async ({ page, browser }, testInfo) => {
    const d = data();
    const { ref, name } = await amendment(page, testInfo, d);
    await TransactionPage.reviewAs(browser, 'firstApprover', ref, 'Approve', ENDORSED);
    const co = new CompanyPage(page);
    await co.openCompanies();
    await co.search(d.company);
    expect(await co.viewText(d.company), 'before the second level approval: old name').not.toContain(name);
    await TransactionPage.reviewAs(browser, 'secondApprover', ref, 'Approve', 'Approved for testing');
    await co.openCompanies();
    await co.search(d.company);
    expect(await co.viewText(d.company), 'after: the new name').toContain(name);
  });

  test('TC-514 Verify a correction of a posted transaction needs both approvals', async ({ page, browser }, testInfo) => {
    // Undo / correction request (TR-016, tests/pages/UndoPage.ts): a VOID-xxxxxx request on the posted transaction's page.
    const d = data();
    const { ref } = await DirectIssuePage.posted(page, browser, testInfo, d);
    const { voidRef } = await new UndoPage(page).raise(ref, 'Encoding error correction');
    const status = () => listStatus(page, ref);
    await TransactionPage.reviewAs(browser, 'firstApprover', voidRef, 'Approve', ENDORSED);
    expect(await status(), 'not applied after the Team Leader endorses it').toMatch(STATUS.posted);
    await TransactionPage.reviewAs(browser, 'secondApprover', voidRef, 'Approve', 'Approved for testing');
    expect(await status(), 'after the second level approval the reversal is applied (Voided)').toMatch(/Voided/);
  });

  test('TC-515 Verify voiding a posted certificate needs both approvals', async ({ page, browser }, testInfo) => {
    // Voiding request (TR-014, tests/pages/VoidPage.ts): Dev Posts the void request after the second approval.
    const d = data();
    const { certificate } = await DirectIssuePage.posted(page, browser, testInfo, d, { shares: 100 });
    const vp = new VoidPage(page);
    const ref = await vp.requestAndSend({ company: d.company, certificate, stockType: d.stockType, remarks: 'Pre-printed error' });
    await TransactionPage.reviewAs(browser, 'firstApprover', ref, 'Approve', ENDORSED);
    expect(await vp.voidRowText(ref), 'not voided after the Team Leader endorses it').toMatch(/Pending (2nd-Level Review|Final Approval)/i);
    await TransactionPage.reviewAs(browser, 'secondApprover', ref, 'Approve', 'Approved for testing');
    expect(await vp.voidRowText(ref), 'voided (void request Posted) after the second level approval').toMatch(/Status: Posted/);
  });

  test('TC-516 Verify the second level approver cannot act before the Team Leader endorses', async ({ page, browser }, testInfo) => {
    const { ref } = await amendment(page, testInfo, data());
    expect(await inQueue(browser, 'secondApprover', ref), 'not pending for the Attorney / Head').toBe('');
  });

  test('TC-517 Verify the second level approver can return an amendment with remarks', async ({ page, browser }, testInfo) => {
    const d = data();
    const { ref, name } = await amendment(page, testInfo, d);
    await TransactionPage.reviewAs(browser, 'firstApprover', ref, 'Approve', ENDORSED);
    await TransactionPage.reviewAs(browser, 'secondApprover', ref, 'Return', RETURNED);
    expect(await pageText(page, ref), 'Returned with the remarks').toMatch(new RegExp(`Status: Returned[\\s\\S]*${escapeRe(RETURNED)}`));
    const co = new CompanyPage(page);
    await co.openCompanies();
    await co.search(d.company);
    expect(await co.viewText(d.company), 'the amendment does not take effect').not.toContain(name);
  });
});

test.describe('Print & post gate', () => {
  test('TC-518 Verify a pending, returned or rejected transaction cannot be printed or posted', async ({ page, browser }, testInfo) => {
    const d = data();
    const pending = await submitted(page, testInfo, d);
    const returned = await submitted(page, testInfo, d);
    await TransactionPage.reviewAs(browser, 'firstApprover', returned, 'Return', RETURNED);
    const rejected = await submitted(page, testInfo, d);
    await TransactionPage.reviewAs(browser, 'firstApprover', rejected, 'Reject', REJECTED);
    // Each was printed when it was submitted (Dev 2026-10-29). Pending and Rejected: no print, no post; Returned: may be
    // printed again to resubmit it (TC-564), never posted.
    const cp = new CertificatePrintingPage(page);
    for (const [status, ref, forbidden] of [['Pending', pending, /^(Print certificate|Post transaction)/i], ['Returned', returned, /^Post transaction/i], ['Rejected', rejected, /^(Print certificate|Post transaction)/i]] as const) {
      const offered = (await cp.menuActions(ref)).filter((n) => forbidden.test(n));
      expect.soft(offered, `${status} ${ref}: encoder`).toEqual([]);
    }
    await DirectIssuePage.asRole(browser, 'firstApprover', async (dp) => {
      const cp1 = new CertificatePrintingPage(dp.page);
      for (const [status, ref] of [['Pending', pending], ['Returned', returned], ['Rejected', rejected]]) {
        expect.soft((await cp1.menuActions(ref)).filter((n) => /^Post transaction/i.test(n)), `${status} ${ref}: no Post transaction for the Team Leader`).toEqual([]);
      }
    });
  });

  test('TC-519 Verify a transaction is printed before approval and posted after approval', async ({ page, browser }, testInfo) => {
    const d = data();
    const cp = new CertificatePrintingPage(page);
    const { ref } = await cp.create(testInfo, d); // saved and printed: Pending 1st-Level Review
    expect((await cp.menuActions(ref)).filter((n) => /^Post\b/i.test(n)), 'encoder: Post is not offered').toEqual([]);
    await DirectIssuePage.reviewAs(browser, 'firstApprover', ref, 'Approve', 'Approved for testing');
    await DirectIssuePage.asRole(browser, 'firstApprover', (approver) => approver.postTransaction(ref));
    expect(await cp.rowText(ref), 'status Posted').toMatch(STATUS.posted);
    expect((await cp.menuActions(ref)).some((n) => /^Reprint certificate/i.test(n)), 'the encoder is offered Reprint certificate(s)').toBe(true);
  });
});

test.describe('Audit trail', () => {
  test('TC-520 Verify each workflow action is logged in the audit trail', async ({ page, browser }, testInfo) => {
    const ref = await submitted(page, testInfo);
    await TransactionPage.reviewAs(browser, 'firstApprover', ref, 'Return', RETURNED);
    await new DirectIssuePage(page).correct(ref, `Corrected ${ref}`);
    await resubmit(page, ref);
    await TransactionPage.reviewAs(browser, 'firstApprover', ref, 'Approve', ENDORSED);
    // Dev's Approval history (transaction page): Level | Required role | Decision | Actor (user id) | Reason, one row per
    // decision, no submit / resubmit rows and no date; the Review dialog's Approval trail has "Submitted By <id> · <date>"
    // and the approver with the decision time. Logged as Dev built it (UI not judged); every decision must be there.
    const history = await pageText(page, ref);
    expect(history, 'return logged with role, actor and remarks').toMatch(new RegExp(`row "1 T1_APPROVER Returned \\S+ ${escapeRe(RETURNED)}`));
    expect(history, 'endorsement logged with role, actor and remarks').toMatch(new RegExp(`row "1 T1_APPROVER Approved \\S+ ${escapeRe(ENDORSED)}`));
    const trail = await inReview(browser, 'firstApprover', ref, (tp) => tp.reviewText(), /^Approved by me/);
    expect.soft(trail, 'submission logged with the encoder and date').toMatch(/Submitted By \S+ · \d{4}-\d{2}-\d{2}/);
    expect.soft(trail, 'endorsement logged with date and time').toMatch(/1st Level Approver \S+ · Approved · \d{4}-\d{2}-\d{2}T\d{2}:\d{2}/);
    expect.soft(`${history} ${trail}`, 'the resubmission is logged').toMatch(/Resubmit|Submitted[\s\S]*Submitted/i);
    // Amendment part (submit, endorse, second level approval): only while Dev offers Amendments.
    const am = await amendment(page, testInfo, data()).catch(() => null);
    if (!am) testInfo.annotations.push({ type: 'note', description: 'Amendments are not available in Dev: the second level approval part was not checked here (see TC-515 / TC-694 for a two-level trail)' });
  });

  test('TC-521 Verify audit trail entries cannot be edited or deleted', async ({ page, browser }, testInfo) => {
    const ref = await submitted(page, testInfo);
    await TransactionPage.reviewAs(browser, 'firstApprover', ref, 'Return', RETURNED);
    const editControls = async (p: Page) => {
      await pageText(p, ref);
      const history = p.getByRole('group', { name: 'Approval history' });
      await expect(history, 'Approval history').toBeVisible();
      return history.getByRole('button').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()));
    };
    expect(await editControls(page), 'encoder: no edit / delete in the Approval history').toEqual([]);
    expect(await asWho(browser, 'firstApprover', (tp) => editControls(tp.page)), 'Team Leader: no edit / delete in the Approval history').toEqual([]);
    expect(await asWho(browser, 'admin', (tp) => editControls(tp.page)), 'Admin: no edit / delete in the Approval history').toEqual([]);
    const trailButtons = await inReview(browser, 'firstApprover', ref, (tp) => dialogButtons(tp), /^Returned by me/);
    expect(trailButtons.filter((b) => /^(Edit|Delete|Remove)/i.test(b)), 'Team Leader: no edit / delete in the Approval trail').toEqual([]);
  });
});
