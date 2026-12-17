import { test, expect, runAsUser } from './fixtures';
import type { Browser, Page, TestInfo } from '@playwright/test';
import { DirectIssuePage } from './pages/DirectIssuePage';
import { AmendmentPage } from './pages/AmendmentPage';
import { ReviewAction, TransactionPage, notificationsFor, textOf } from './pages/TransactionPage';
import { needTx } from './helpers/transactionData';
import { ownTxData as txData, prepareTxData } from './helpers/reusableTxData';
import { approverAccount, requireApproverRoles } from './helpers/approverRoles';
import { withRoles } from './helpers/rotateRoles';
import { blocked } from './helpers/blocked';
import type { Role } from './helpers/roles';

// Test titles must start with the test case ID from the dashboard so it can map results.
// In-app notifications (user story SL-004, cases TC-321..TC-338; TC-794 is STS-40's sub-task STS-129). The encoder is the User role (mrap_test1), so the file
// runs on the saved User session; the Team Leader is the First Level Approver (mrap_test2), the Attorney / Head the Second
// Level Approver (mrap_test3). The transaction is a direct issue (saved, then printed: printing submits it) of the
// automation's reusable company and stockholders (helpers/reusableTxData.ts; TX_COMPANY / TX_STOCKHOLDERS win when set).
// A direct issue needs one approval, so the second approval cases use an amendment (AmendmentPage, Blocked until it is
// in Dev). The approvers are the test accounts that hold the First / Second Level Approver roles now (approverRoles.ts:
// the shared accounts' roles get changed in Dev); a case is Blocked when no account holds a role it needs.

runAsUser();
test.describe.configure({ timeout: 600_000 });
test.beforeAll(async ({ browser }) => {
  test.setTimeout(600_000);
  await prepareTxData(browser);
});

/** The notifications of a role, signed in in a fresh context. */
const notifications = (browser: Browser, role: Role) => DirectIssuePage.asRole(browser, role, (dp) => dp.notificationsText());
/** Approve / Return / Reject as the account holding the First Level Approver role (Team Leader). */
const reviewAs = async (browser: Browser, ref: string, action: ReviewAction, remarks: string) =>
  DirectIssuePage.reviewAs(browser, await approverAccount(browser, 'firstApprover'), ref, action, remarks);

/** A direct issue saved and submitted for approval by the encoder; returns its reference no. */
async function submitted(page: Page, testInfo: TestInfo) {
  const d = txData();
  needTx(d, { company: true, stockholders: 1 });
  return (await new DirectIssuePage(page).create(testInfo, d)).ref;
}

/** A company name amendment of the amendment company (AMENDMENT_COMPANY: the shared transaction company keeps its name). */
async function amendment(page: Page, testInfo: TestInfo) {
  return (await new AmendmentPage(page).submitNameChange(testInfo)).ref;
}

/** The encoder's own notifications (this page is the encoder's session). */
async function mine(page: Page) {
  const dp = new DirectIssuePage(page);
  await dp.openList();
  return dp.notificationsText();
}

test.describe('Notification triggers', () => {
  test('TC-321 Verify the Team Leader is notified when a transaction is submitted for approval', async ({ page, browser }, testInfo) => {
    await requireApproverRoles(browser);
    const ref = await submitted(page, testInfo);
    const text = await notifications(browser, await approverAccount(browser, 'firstApprover'));
    expect(text, `a notification for ${ref}`).toContain(ref);
    expect(notificationsFor(text, ref), 'needs their review or approval').toMatch(/review|approv/i);
  });

  test('TC-322 Verify the Attorney or Head is notified when a transaction reaches the second approval', async ({ page, browser }, testInfo) => {
    await requireApproverRoles(browser, ['firstApprover', 'secondApprover']);
    const ref = await amendment(page, testInfo);
    expect(await notifications(browser, await approverAccount(browser, 'secondApprover')), 'nothing for the second approver before the Team Leader approves').not.toContain(ref);
    await TransactionPage.reviewAs(browser, await approverAccount(browser, 'firstApprover'), ref, 'Approve', 'Endorsed for testing');
    const text = await notifications(browser, await approverAccount(browser, 'secondApprover'));
    expect(text, `a notification for ${ref}`).toContain(ref);
    expect(notificationsFor(text, ref), 'needs their approval').toMatch(/approv/i);
  });

  test('TC-323 Verify the encoder is notified when their transaction is approved', async ({ page, browser }, testInfo) => {
    await requireApproverRoles(browser);
    const ref = await submitted(page, testInfo);
    // A direct issue is Approved after the first level approval (TR-002 AC9).
    await reviewAs(browser, ref, 'Approve', 'Approved for testing');
    const text = await mine(page);
    expect(text, `a notification for ${ref}`).toContain(ref);
    expect(notificationsFor(text, ref), 'Approved').toMatch(/approved/i);
  });

  /** The Team Leader returns / rejects the encoder's direct issue; the encoder gets a notification saying so. */
  async function outcomeNotified(page: Page, browser: Browser, testInfo: TestInfo, action: ReviewAction, word: string, remarks: string) {
    await requireApproverRoles(browser);
    const ref = await submitted(page, testInfo);
    await reviewAs(browser, ref, action, remarks);
    const text = await mine(page);
    expect(text, `a notification for ${ref}`).toContain(ref);
    expect(notificationsFor(text, ref), word).toMatch(new RegExp(word, 'i'));
  }

  // Titles are written out (not built in a loop) so the dashboard finds the case IDs.
  test('TC-324 Verify the encoder is notified when their transaction is returned', async ({ page, browser }, testInfo) => {
    await outcomeNotified(page, browser, testInfo, 'Return', 'returned', 'Returned for correction');
  });

  test('TC-325 Verify the encoder is notified when their transaction is rejected', async ({ page, browser }, testInfo) => {
    await outcomeNotified(page, browser, testInfo, 'Reject', 'rejected', 'Rejected for testing');
  });
});

test.describe('Notification display', () => {
  test('TC-326 Verify a notification shows the transaction details and its purpose', async ({ page, browser }, testInfo) => {
    await requireApproverRoles(browser);
    const d = txData();
    const forApproval = await submitted(page, testInfo);
    const approved = await submitted(page, testInfo);
    await reviewAs(browser, approved, 'Approve', 'Approved for testing');
    const returned = await submitted(page, testInfo);
    await reviewAs(browser, returned, 'Return', 'Returned for correction');
    const own = await mine(page);
    const checks: Array<[string, string, RegExp]> = [
      [await notifications(browser, await approverAccount(browser, 'firstApprover')), forApproval, /for approval|review|approv/i],
      [own, approved, /approved/i],
      [own, returned, /returned/i],
    ];
    for (const [text, ref, purpose] of checks) {
      const line = notificationsFor(text, ref);
      expect.soft(line, `${ref}: reference no.`).toContain(ref);
      expect.soft(text, `${ref}: company or transaction type`).toMatch(new RegExp(`${d.company.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}|Direct issue`, 'i'));
      expect.soft(line, `${ref}: status / purpose`).toMatch(purpose);
    }
  });
});

test.describe('Notification recipients', () => {
  test('TC-327 Verify a user not involved in the transaction receives no notification', async ({ page, browser }, testInfo) => {
    await requireApproverRoles(browser);
    const ref = await submitted(page, testInfo);
    await reviewAs(browser, ref, 'Approve', 'Approved for testing');
    expect(await notifications(browser, 'viewer'), `the Viewer has no notification for ${ref}`).not.toContain(ref);
  });

  test("TC-328 Verify another encoder does not see notifications for someone else's transaction", async ({ page, browser }, testInfo) => {
    await requireApproverRoles(browser);
    const ref = await submitted(page, testInfo);
    await reviewAs(browser, ref, 'Approve', 'Approved for testing');
    const admin = await browser.newContext({ storageState: '.auth/user.json' });
    try {
      // Viewer stays ticked (the Edit dialog does not let it be cleared, seen 2026-10-28); User + Viewer is an allowed combination.
      await withRoles(await admin.newPage(), 'viewer', ['User', 'Viewer'], async ({ refused }) => {
        if (refused) blocked(`The Viewer test account could not be given the User role: ${refused}`);
        expect(await notifications(browser, 'viewer'), `the second encoder has no notification for ${ref}`).not.toContain(ref);
      });
    } catch (e) {
      // Seen 2026-10-28: the Edit user dialog shows the role checkboxes of the Viewer account disabled.
      if (/checkbox[\s\S]*element is not enabled/.test((e as Error).message)) {
        blocked('Needs a second encoder: Settings > Users & Roles > Edit user does not let the User role be ticked for the Viewer test account (role checkboxes disabled)');
      }
      throw e;
    } finally {
      await admin.close();
    }
  });

  test('TC-329 Verify the encoder does not receive the for-approval notification of their own submission', async ({ page }, testInfo) => {
    const ref = await submitted(page, testInfo);
    expect(notificationsFor(await mine(page), ref), 'no For approval notification for the encoder').not.toMatch(/for approval|review/i);
  });

  test('TC-330 Verify an approver does not receive the outcome notification meant for the encoder', async ({ page, browser }, testInfo) => {
    await requireApproverRoles(browser);
    const ref = await submitted(page, testInfo);
    await reviewAs(browser, ref, 'Return', 'Returned for correction');
    expect(notificationsFor(await notifications(browser, await approverAccount(browser, 'firstApprover')), ref), 'no Returned notification for the Team Leader').not.toMatch(/returned/i);
  });
});

test.describe('Notification interaction', () => {
  test('TC-331 Verify users can view notifications for their transactions and pending approvals', async ({ page, browser }, testInfo) => {
    await requireApproverRoles(browser);
    const pending = await submitted(page, testInfo);
    const approved = await submitted(page, testInfo);
    await reviewAs(browser, approved, 'Approve', 'Approved for testing');
    const returned = await submitted(page, testInfo);
    await reviewAs(browser, returned, 'Return', 'Returned for correction');
    expect(await notifications(browser, await approverAccount(browser, 'firstApprover')), 'the Team Leader sees the pending approval').toContain(pending);
    const own = await mine(page);
    expect(own, 'the encoder sees the approved transaction').toContain(approved);
    expect(own, 'the encoder sees the returned transaction').toContain(returned);
  });

  test('TC-332 Verify opening a notification follows the approved UI design', async ({ page, browser }, testInfo) => {
    await requireApproverRoles(browser);
    const ref = await submitted(page, testInfo);
    await reviewAs(browser, ref, 'Approve', 'Approved for testing');
    const tp = new DirectIssuePage(page);
    await tp.openList();
    if (!(await tp.notificationsButton.isVisible())) blocked('In-app notifications (SL-004) are not available in Dev yet: no Notifications button in the header');
    const label = await textOf(tp.notificationsButton); // "Notifications 9+"
    expect.soft(label, 'unread counter on the notification bell').toMatch(/\d/);
    await tp.notificationsButton.click();
    await page.waitForTimeout(1500);
    const item = page.getByRole('menuitem', { name: new RegExp(ref) }).or(page.getByRole('button', { name: new RegExp(ref) })).first();
    await expect(item, `the notification for ${ref}`).toBeVisible();
    expect.soft(await textOf(item), 'timestamp').toMatch(/\d{1,2}:\d{2}|ago|today|\d{4}/i);
    await item.click();
    await page.waitForTimeout(2000);
    expect(await tp.screenText(), 'opening it shows the related transaction').toContain(ref);
  });

  test('TC-794 Verify the return notification shows the reviewer and remarks and opens the transaction', async ({ page, browser }, testInfo) => {
    // STS-129 (sub-task of STS-40) scenarios 1 and 2.
    await requireApproverRoles(browser);
    const ref = await submitted(page, testInfo);
    const remarks = `Returned for correction ${ref}`;
    await reviewAs(browser, ref, 'Return', remarks);
    const dp = new DirectIssuePage(page);
    await dp.openList();
    if (!(await dp.notificationsButton.isVisible())) blocked('In-app notifications are not available in Dev: no Notifications button in the header');
    const unread = async () => (await textOf(dp.notificationsButton)).match(/(\d+)(\+?)/);
    const before = await unread();
    expect(before, 'unread count on the notification bell').toBeTruthy();
    /** The notification of ref under Unread (panel opened), or null when it is not there. */
    const unreadItem = async () => {
      await dp.notificationsButton.click();
      await page.waitForTimeout(1500);
      await page.getByRole('button', { name: /^Unread/ }).first().click().catch(() => undefined);
      await page.waitForTimeout(1500);
      const item = page.getByRole('menuitem', { name: new RegExp(ref) }).or(page.getByRole('button', { name: new RegExp(ref) })).first();
      return (await item.isVisible().catch(() => false)) ? item : null;
    };
    const item = await unreadItem();
    expect(item, `an unread notification for ${ref}`).toBeTruthy();
    const line = await textOf(item!);
    expect.soft(line, 'the action: Returned').toMatch(/return/i);
    expect.soft(line, 'the return remarks').toContain(remarks);
    expect.soft(line, 'the reviewer').toMatch(/\bby\b|reviewer|team leader|approver/i);
    await item!.click();
    await page.waitForTimeout(2500);
    expect(await dp.screenText(), 'opening it shows the returned transaction').toContain(ref);
    await dp.openList();
    expect(await unreadItem(), 'the notification is marked as read (not under Unread any more)').toBeNull();
    await page.keyboard.press('Escape');
    const after = await unread();
    if (before && !before[2] && after) expect.soft(Number(after[1]), 'the unread count went down').toBeLessThan(Number(before[1]));
    else testInfo.annotations.push({ type: 'note', description: `Unread count ${before?.[0]} -> ${after?.[0] ?? 'none'}: the decrease is not checked above 9+` });
  });

  test('TC-333 Verify notifications are sent in-app only with no email', async () => {
    blocked('Manual check: needs access to the mailboxes of the encoder and approver test accounts to confirm no email is received');
  });
});

test.describe('Amendment notifications', () => {
  test('TC-334 Verify the Team Leader is notified when an amendment is submitted for approval', async ({ page, browser }, testInfo) => {
    await requireApproverRoles(browser);
    const ref = await amendment(page, testInfo);
    const text = await notifications(browser, await approverAccount(browser, 'firstApprover'));
    expect(text, `a notification for ${ref}`).toContain(ref);
    expect(notificationsFor(text, ref), 'needs their review or approval').toMatch(/review|approv/i);
  });

  // An amendment needs the 1st-level approval only: the Team Leader's approval posts it (tester 2026-11-25).
  test("TC-335 Verify the Attorney or Head is not notified of an amendment, as the Team Leader's approval posts it", async ({ page, browser }, testInfo) => {
    await requireApproverRoles(browser, ['firstApprover', 'secondApprover']);
    const ref = await amendment(page, testInfo);
    const r = await AmendmentPage.asRole(browser, await approverAccount(browser, 'firstApprover'), (ap) => ap.decideOn(ref, 'Approve', 'Approved for testing'));
    expect(r.status, `${ref} is Posted after the Team Leader's approval`).toMatch(/Posted/i);
    const text = await notifications(browser, await approverAccount(browser, 'secondApprover'));
    expect(notificationsFor(text, ref), `no notification for ${ref} asking the Attorney / Head to approve`).not.toMatch(/approv/i);
  });

  test('TC-336 Verify the encoder is notified when their amendment is approved', async ({ page, browser }, testInfo) => {
    await requireApproverRoles(browser);
    const ref = await amendment(page, testInfo);
    await AmendmentPage.asRole(browser, await approverAccount(browser, 'firstApprover'), (ap) => ap.decideOn(ref, 'Approve', 'Approved for testing'));
    const text = await mine(page);
    expect(text, `a notification for ${ref}`).toContain(ref);
    expect(notificationsFor(text, ref), 'Approved').toMatch(/approved/i);
  });

  /** The Team Leader returns / rejects the encoder's amendment; the encoder gets a notification saying so. */
  async function amendmentOutcomeNotified(page: Page, browser: Browser, testInfo: TestInfo, action: ReviewAction, word: string, remarks: string) {
    await requireApproverRoles(browser);
    const ref = await amendment(page, testInfo);
    await TransactionPage.reviewAs(browser, await approverAccount(browser, 'firstApprover'), ref, action, remarks);
    const text = await mine(page);
    expect(text, `a notification for ${ref}`).toContain(ref);
    expect(notificationsFor(text, ref), word).toMatch(new RegExp(word, 'i'));
  }

  test('TC-337 Verify the encoder is notified when their amendment is returned', async ({ page, browser }, testInfo) => {
    await amendmentOutcomeNotified(page, browser, testInfo, 'Return', 'returned', 'Returned for correction');
  });

  test('TC-338 Verify the encoder is notified when their amendment is rejected', async ({ page, browser }, testInfo) => {
    await amendmentOutcomeNotified(page, browser, testInfo, 'Reject', 'rejected', 'Rejected for testing');
  });
});
