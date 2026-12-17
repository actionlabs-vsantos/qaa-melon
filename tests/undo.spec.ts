import type { Browser, Page, TestInfo } from '@playwright/test';
import { test, expect, runAsUser } from './fixtures';
import { DirectIssuePage } from './pages/DirectIssuePage';
import { UndoPage } from './pages/UndoPage';
import { VoidPage } from './pages/VoidPage';
import { TransferPage } from './pages/TransferPage';
import { TransactionPage, notificationsFor, textOf } from './pages/TransactionPage';
import type { ShareRecord } from './pages/MaintenancePage';
import { TxData, needTx } from './helpers/transactionData';
import { ownTxData as txData, prepareTxData } from './helpers/reusableTxData';
import { freshCertificate } from './helpers/transferData';
import { shareRecordOf } from './helpers/shareRecords';
import { openAsRole } from './helpers/roles';
import { enableFlutterSemantics, gotoWithRetry, typeInto } from './helpers/flutter';
import { blocked } from './helpers/blocked';

// Test titles must start with the test case ID from the dashboard so it can map results.
// Undo / correction request of a posted transaction (user story TR-016, Jira STS-45, cases TC-573..TC-588, TC-670..TC-672;
// TC-514 of SL-007 is in review.spec.ts). The requester is the User role (mrap_test1), so the file runs on the saved User
// session; the Team Leader is the First Level Approver (mrap_test2), the Attorney the Second Level Approver (mrap_test3).
// How Dev works: tests/pages/UndoPage.ts. The posted transactions are direct issues of the reusable test company (printed,
// approved, posted), one per case that raises a request; the form-only cases share one that is never undone.
// Dev has no screen for a certificate's status or a stockholder's holdings yet: "certificates unchanged / restored" is
// checked on the void request's certificate list (posted, not voided certificates) and, for a transfer, on the Transfer
// form (the certificate's shares can be transferred again); share totals on Maintenance > Company Shares.

runAsUser();
test.describe.configure({ timeout: 900_000 });
test.beforeAll(async ({ browser }) => {
  test.setTimeout(600_000);
  await prepareTxData(browser);
});

const REASON = 'Encoding error';
const REJECT_REMARKS = 'Not an encoding error';
const RETURN_REMARKS = 'Please state which field was encoded wrongly';
const DECIDE = /^(Approve|Endorse|Return|Reject)/i;
const certItem = (no: string, stockType: string) => new RegExp(`^Cert #${no} .*· ${stockType} `);
const statusOf = (row: string) => row.match(/Status: ([^"']+?)(?= View|["']|$)/)?.[1]?.trim() ?? row;

interface Posted { d: TxData; ref: string; certificate: string }

function data(stockholders = 1): TxData {
  const d = txData();
  needTx(d, { company: true, stockholders });
  return d;
}

/** A new posted direct issue of the reusable company. */
async function posted(page: Page, browser: Browser, testInfo: TestInfo, shares = 100): Promise<Posted> {
  const d = data();
  const { ref, certificate } = await DirectIssuePage.posted(page, browser, testInfo, d, { shares });
  return { d, ref, certificate };
}

let formPosted: Promise<Posted> | undefined;
/** The posted direct issue the form-only cases look at (never undone; made once per run). */
function formRef(page: Page, browser: Browser, testInfo: TestInfo) {
  formPosted ??= posted(page, browser, testInfo).catch((e) => { formPosted = undefined; throw e; });
  return formPosted;
}

/** An undo / correction request raised by the User on a new posted direct issue (Pending 1st-Level Review). */
async function pendingUndo(page: Page, browser: Browser, testInfo: TestInfo, shares = 100) {
  const p = await posted(page, browser, testInfo, shares);
  const up = new UndoPage(page);
  const { voidRef, body } = await up.raise(p.ref, REASON);
  return { ...p, up, voidRef, body };
}

const endorse = (browser: Browser, voidRef: string) => TransactionPage.reviewAs(browser, 'firstApprover', voidRef, 'Approve', 'Endorsed for testing');
const approve = (browser: Browser, voidRef: string) => TransactionPage.reviewAs(browser, 'secondApprover', voidRef, 'Approve', 'Approved for testing');
const reject = (browser: Browser, role: 'firstApprover' | 'secondApprover', voidRef: string) => TransactionPage.reviewAs(browser, role, voidRef, 'Reject', REJECT_REMARKS);
const inApprovals = (browser: Browser, role: 'firstApprover' | 'secondApprover', ref: string) =>
  TransactionPage.asRole(browser, role, async (tp) => {
    await tp.approvalsMenu.click();
    await tp.page.waitForTimeout(3000);
    return tp.page.getByRole('row', { name: new RegExp(ref) }).first().isVisible().catch(() => false);
  });

/** The Direct issue list row of the original transaction ("... Posted ..."). */
async function diRow(page: Page, ref: string) {
  const dp = new DirectIssuePage(page);
  await dp.findInList(ref);
  return textOf(dp.listRow(ref));
}

/** The status of the request on the Void list (Transactions > Certificates > Voiding since 2026-11-10). */
const voidStatus = async (page: Page, voidRef: string) => statusOf(await new VoidPage(page).voidRowText(voidRef));

/** Is the certificate still a posted, not voided certificate of the company (Search Certificate of a voiding request)? */
async function certificateActive(page: Page, d: TxData, certificate: string) {
  const vp = new VoidPage(page);
  await vp.openForm();
  await vp.chooseCompany(d.company);
  const { names } = await vp.certificateList(certificate);
  await vp.closeForm();
  return names.some((n) => certItem(certificate, d.stockType).test(n));
}

type Totals = Pick<ShareRecord, 'authorizedShares' | 'subscribedShares' | 'issuedShares' | 'totalSubscribedShares' | 'totalIssuedShares'>;
/** The company share totals of the reusable company / stock type (Maintenance > Company Shares). */
async function totals(page: Page, d: TxData): Promise<Totals> {
  const r = await shareRecordOf(page, d.company, d.stockType);
  return { authorizedShares: r.authorizedShares, subscribedShares: r.subscribedShares, issuedShares: r.issuedShares, totalSubscribedShares: r.totalSubscribedShares, totalIssuedShares: r.totalIssuedShares };
}

/** Checks the original transaction is unchanged: still Posted, share totals and certificate as before. */
async function expectUnchanged(page: Page, p: Posted, before: Totals, when: string) {
  const row = await diRow(page, p.ref);
  expect(row, `${when}: ${p.ref} stays Posted`).toMatch(/Posted/);
  expect(row, `${when}: ${p.ref} is not Voided`).not.toMatch(/Voided/);
  expect(await totals(page, p.d), `${when}: share totals unchanged`).toEqual(before);
  expect.soft(await certificateActive(page, p.d, p.certificate), `${when}: certificate #${p.certificate} still active (posted, not voided)`).toBe(true);
}

test.describe('Request', () => {
  test('TC-573 Verify the user can raise an undo / correction request on a posted transaction', async ({ page, browser }, testInfo) => {
    const p = await posted(page, browser, testInfo);
    const up = new UndoPage(page);
    await up.openDialog(p.ref);
    await up.typeReason(REASON);
    const { voidRef, body } = await up.submitUndo(p.ref);
    expect.soft(body.targetRefNumber, 'the request targets the posted transaction').toBe(p.ref);
    await up.openTransaction(p.ref);
    await expect(up.pendingBanner(voidRef), 'pending request banner on the transaction page').toBeVisible();
    await up.openTransaction(voidRef);
    const text = await up.pageText();
    expect(text, 'the request shows the reference no. of the posted transaction').toContain(p.ref);
    expect(text, 'the request keeps the reason').toContain(REASON);
    expect(await voidStatus(page, voidRef), 'the request is Pending 1st-Level Review').toMatch(/Pending 1st-Level Review|Pending - Team Leader/i);
    expect(await inApprovals(browser, 'firstApprover', voidRef), `${voidRef} in the Team Leader's Approvals`).toBe(true);
  });

  test('TC-574 Verify an undo / correction request cannot be submitted without a reason', async ({ page, browser }, testInfo) => {
    const p = await formRef(page, browser, testInfo);
    const up = new UndoPage(page);
    let sent = false;
    page.on('request', (r) => { if (r.method() === 'POST' && r.url().endsWith(`/transactions/${p.ref}/void-request`)) sent = true; });
    await up.openDialog(p.ref);
    await expect.soft(up.reasonBox, 'the reason is shown as required').toHaveAccessibleName(/Required/);
    await expect(up.submitRequest, 'Submit Request with a blank reason').toBeDisabled();
    await up.typeReason('   ');
    await expect(up.submitRequest, 'Submit Request with spaces only').toBeDisabled();
    await up.submitRequest.click({ force: true }).catch(() => undefined);
    await page.waitForTimeout(1500);
    expect(sent, 'no request is created').toBe(false);
    await up.cancelButton.click();
  });

  test('TC-575 Verify the posted transaction is unchanged while the request is pending', async ({ page, browser }, testInfo) => {
    const p = await posted(page, browser, testInfo);
    const before = await totals(page, p.d);
    const up = new UndoPage(page);
    const { voidRef } = await up.raise(p.ref, REASON);
    await up.openTransaction(p.ref);
    await expect(up.pendingBanner(voidRef), 'pending request banner').toBeVisible();
    await expectUnchanged(page, p, before, 'request raised');
    await endorse(browser, voidRef);
    await up.openTransaction(p.ref);
    await expect(up.pendingBanner(voidRef), 'pending request banner after the endorsement').toBeVisible();
    await expectUnchanged(page, p, before, 'request endorsed by the Team Leader');
  });

  test('TC-670 Verify a second undo / correction request cannot be raised while one is pending', async ({ page, browser }, testInfo) => {
    const { ref, up, voidRef } = await pendingUndo(page, browser, testInfo);
    await up.openTransaction(ref);
    await expect(up.pendingBanner(voidRef), 'pending request banner').toBeVisible();
    await expect(up.undoButton, 'no Undo / Correction Request for the encoder').toHaveCount(0);
    for (const role of ['firstApprover', 'secondApprover'] as const) {
      const offered = await UndoPage.asRole(browser, role, (a) => a.offersUndo(ref));
      expect(offered, `no Undo / Correction Request for the ${role}`).toBe(false);
    }
  });
});

test.describe('Eligibility', () => {
  test('TC-576 Verify an undo / correction request cannot be raised on a transaction that is not posted', async ({ page, browser }, testInfo) => {
    test.setTimeout(1_800_000);
    const d = data();
    const dp = new DirectIssuePage(page);
    const pending = (await dp.create(testInfo, d)).ref;
    const returned = (await dp.create(testInfo, d)).ref;
    await TransactionPage.reviewAs(browser, 'firstApprover', returned, 'Return', 'Returned for correction');
    const rejected = (await dp.create(testInfo, d)).ref;
    await TransactionPage.reviewAs(browser, 'firstApprover', rejected, 'Reject', 'Rejected for testing');
    const { ref: approved } = await DirectIssuePage.approved(page, browser, testInfo, d);
    const up = new UndoPage(page);
    for (const [status, ref, re] of [['Pending 1st-Level Review', pending, /Pending/i], ['Returned', returned, /Returned/i], ['Rejected', rejected, /Rejected/i], ['Approved', approved, /Approved/i]] as const) {
      expect.soft(await diRow(page, ref), `${ref} is ${status}`).toMatch(re);
      expect.soft(await up.offersUndo(ref), `no Undo / Correction Request on the ${status} transaction ${ref}`).toBe(false);
    }
  });

  test('TC-577 Verify a Viewer cannot raise an undo / correction request', async ({ page, browser }, testInfo) => {
    const p = await formRef(page, browser, testInfo);
    const session = await openAsRole(browser, 'viewer').catch((e) =>
      blocked(`The Viewer test account (mrap_test4) cannot sign in: ${String(e).split('\n')[0].slice(0, 200)}`));
    try {
      const vp = session.page;
      await gotoWithRetry(vp, `/transactions/${p.ref}`);
      await enableFlutterSemantics(vp);
      await vp.waitForTimeout(5000);
      await expect(new UndoPage(vp).undoButton, 'no Undo / Correction Request for the Viewer').toHaveCount(0);
    } finally {
      await session.close();
    }
  });
});

test.describe('Two-Level Approval', () => {
  test('TC-578 Verify the Team Leader endorsement routes the request to the Attorney', async ({ page, browser }, testInfo) => {
    const { ref, up, voidRef } = await pendingUndo(page, browser, testInfo);
    await endorse(browser, voidRef);
    expect(await voidStatus(page, voidRef), 'the request is Pending Final Approval').toMatch(/Pending (Final Approval|2nd-Level Review)/i);
    expect(await inApprovals(browser, 'secondApprover', voidRef), `${voidRef} in the Attorney's Approvals`).toBe(true);
    await up.openTransaction(voidRef);
    const text = await up.pageText();
    expect(text, 'target reference no. on the request').toContain(ref);
    expect(text, 'void reason on the request').toContain(REASON);
  });

  test('TC-579 Verify the Attorney cannot act on the request before the Team Leader endorses it', async ({ page, browser }, testInfo) => {
    const { voidRef } = await pendingUndo(page, browser, testInfo);
    expect(await inApprovals(browser, 'secondApprover', voidRef), `${voidRef} not in the Attorney's Approvals`).toBe(false);
    const decisions = await UndoPage.asRole(browser, 'secondApprover', async (a) => {
      await a.openTransaction(voidRef);
      return (await a.page.getByRole('button').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()))).filter((n) => DECIDE.test(n));
    });
    expect(decisions, 'no Approve / Reject / Return on the request page for the Attorney').toEqual([]);
  });
});

test.describe('Rejection', () => {
  test('TC-580 Verify the posted transaction is unchanged when the Team Leader rejects the request', async ({ page, browser }, testInfo) => {
    const p = await posted(page, browser, testInfo);
    const before = await totals(page, p.d);
    const up = new UndoPage(page);
    const { voidRef } = await up.raise(p.ref, REASON);
    await reject(browser, 'firstApprover', voidRef);
    expect(await voidStatus(page, voidRef), 'the request is Rejected').toMatch(/Rejected/);
    await expectUnchanged(page, p, before, 'request rejected by the Team Leader');
    expect(await up.offersUndo(p.ref), 'Undo / Correction Request offered again').toBe(true);
  });

  test('TC-581 Verify the posted transaction is unchanged when the Attorney rejects the request', async ({ page, browser }, testInfo) => {
    const p = await posted(page, browser, testInfo);
    const before = await totals(page, p.d);
    const up = new UndoPage(page);
    const { voidRef } = await up.raise(p.ref, REASON);
    await endorse(browser, voidRef);
    await reject(browser, 'secondApprover', voidRef);
    expect(await voidStatus(page, voidRef), 'the request is Rejected').toMatch(/Rejected/);
    await expectUnchanged(page, p, before, 'request rejected by the Attorney');
  });

  test('TC-671 Verify the Team Leader can return an undo / correction request to the encoder', async ({ page, browser }, testInfo) => {
    const { ref, up, voidRef } = await pendingUndo(page, browser, testInfo);
    await TransactionPage.asRole(browser, 'firstApprover', async (tp) => {
      await tp.openApproval(voidRef);
      await tp.page.getByRole('button', { name: /^Return/i }).last().click();
      const dialog = tp.page.getByRole('alertdialog').or(tp.page.getByRole('dialog')).last();
      const box = dialog.getByRole('textbox').first();
      await box.waitFor({ timeout: 10_000 });
      const confirm = dialog.getByRole('button', { name: /^(Return|Confirm|Yes|Submit)/i }).last();
      await expect(confirm, 'Return cannot be confirmed without remarks').toBeDisabled();
      const decided = tp.page.waitForResponse((r) => r.request().method() !== 'GET' && r.url().includes(voidRef), { timeout: 20_000 });
      await typeInto(tp.page, box, RETURN_REMARKS);
      await expect(confirm, 'Return enabled with remarks').toBeEnabled();
      await confirm.click();
      expect((await decided).status(), `returning ${voidRef}`).toBeLessThan(300);
    });
    expect(await voidStatus(page, voidRef), 'the request is Returned').toMatch(/Returned/);
    await up.openTransaction(voidRef);
    await expect(page.getByRole('button', { name: /^Submit for approval/ }), 'the encoder can resubmit the request').toBeVisible();
    expect(await up.pageText(), 'return remarks shown to the encoder').toContain(RETURN_REMARKS);
    const row = await diRow(page, ref);
    expect(row, `${ref} stays Posted`).toMatch(/Posted/);
    expect(row, `${ref} is not Voided`).not.toMatch(/Voided/);
  });
});

test.describe('Reversal', () => {
  test('TC-582 Verify the reversal of a posted transfer restores the prior certificates and stockholdings', async ({ page, browser }, testInfo) => {
    test.setTimeout(2_400_000);
    const d = data(2);
    const source = await freshCertificate(page, browser, testInfo, d);
    const tp = new TransferPage(page);
    await tp.prepare(d.company, d.stockType);
    const { onCert, transfer } = await tp.addSourceCertificate(0, source, (n) => n);
    await tp.addTransferee(0, d.stockholders[1], transfer);
    await tp.attachDocument(testInfo);
    const { ref } = await tp.save();
    const printed = await tp.printApproveAndPost(browser, ref);
    const received = printed.find((c) => c.holderStockholderCode === d.stockholders[1])?.number;
    expect(received, `the transferee's new certificate (${JSON.stringify(printed)})`).toBeTruthy();
    /** Shares the Transfer form finds on a certificate (0 when it is not a posted certificate any more). */
    const sharesOn = async (certificate: string) => {
      await tp.prepare(d.company, d.stockType);
      await tp.enterCertificate(0, certificate);
      const n = await tp.sharesOnCert(0).catch(() => 0);
      await tp.cancel();
      return n;
    };
    expect(await sharesOn(source), `after the transfer: certificate #${source} is used up`).toBe(0);
    const up = new UndoPage(page);
    const { voidRef } = await up.raise(ref, REASON);
    await endorse(browser, voidRef);
    await approve(browser, voidRef);
    expect(await voidStatus(page, voidRef), 'the request is Posted (void list: Voided since 2026-11-10)').toMatch(/Posted|Voided/);
    expect.soft(await sharesOn(source), `the transferor's certificate #${source} holds its ${onCert} shares again`).toBe(onCert);
    expect.soft(await sharesOn(received!), `the transferee's certificate #${received} is no longer active`).toBe(0);
    // Stockholdings: Dev has no holdings screen yet (Inquiry > Stockholdings by Family Group "arrives in a later slice").
  });

  test('TC-583 Verify the reversal of a posted direct issue restores the share totals', async ({ page, browser }, testInfo) => {
    const d = data();
    const before = await totals(page, d);
    const { ref } = await DirectIssuePage.posted(page, browser, testInfo, d, { shares: 1000 });
    const afterPost = await totals(page, d);
    const changed = (Object.keys(before) as Array<keyof Totals>).filter((k) => afterPost[k] !== before[k]);
    expect(changed.length, `posting ${ref} changed the share totals (before ${JSON.stringify(before)}, after ${JSON.stringify(afterPost)})`).toBeGreaterThan(0);
    const { voidRef } = await new UndoPage(page).raise(ref, REASON);
    await endorse(browser, voidRef);
    await approve(browser, voidRef);
    expect(await voidStatus(page, voidRef), 'the request is Posted (void list: Voided since 2026-11-10)').toMatch(/Posted|Voided/);
    const after = await totals(page, d);
    expect(after.authorizedShares, 'Authorized unchanged').toBe(before.authorizedShares);
    for (const k of changed) expect.soft(after[k], `${k} back to the value before ${ref} (${before[k]}; after posting ${afterPost[k]})`).toBe(before[k]);
    // Stockholder holdings: no holdings screen in Dev yet (see the top of the file).
  });

  test('TC-584 Verify the original transaction stays in history after the reversal', async ({ page, browser }, testInfo) => {
    const { d, ref, up, voidRef } = await pendingUndo(page, browser, testInfo);
    await endorse(browser, voidRef);
    await approve(browser, voidRef);
    expect(await diRow(page, ref), `${ref} still listed`).toContain(ref);
    const dp = new DirectIssuePage(page);
    await dp.openDetails(ref);
    expect(await textOf(dp.detailsView), `${ref} details still shown`).toContain(ref);
    await page.keyboard.press('Escape');
    await up.openTransaction(ref);
    const text = await up.pageText();
    expect(text, 'the original keeps its details (company)').toContain(d.company);
    expect.soft(text, `the original's history shows the undo / correction request ${voidRef}`).toContain(voidRef);
  });

  test('TC-672 Verify the original transaction is tagged Voided after the undo / correction is approved', async ({ page, browser }, testInfo) => {
    const { d, ref, certificate, up, voidRef } = await pendingUndo(page, browser, testInfo);
    await endorse(browser, voidRef);
    await approve(browser, voidRef);
    await up.openTransaction(ref);
    const text = await up.pageText();
    expect(text, `${ref} is Voided`).toMatch(/Voided/);
    expect(text, 'void date shown').toMatch(/Void date/i);
    expect(text, 'void reason shown').toContain(REASON);
    expect(await voidStatus(page, voidRef), 'the request is Posted (void list: Voided since 2026-11-10)').toMatch(/Posted|Voided/);
    expect(await certificateActive(page, d, certificate), `certificate #${certificate} is no longer active`).toBe(false);
  });
});

test.describe('Audit Trail', () => {
  test('TC-585 Verify each undo / correction action is logged in the audit trail', async ({ page, browser }, testInfo) => {
    test.setTimeout(1_800_000);
    const first = await pendingUndo(page, browser, testInfo);
    await endorse(browser, first.voidRef);
    await approve(browser, first.voidRef);
    const second = await pendingUndo(page, browser, testInfo);
    await reject(browser, 'firstApprover', second.voidRef);
    const up = new UndoPage(page);
    await up.openTransaction(first.voidRef);
    const approved = await up.pageText();
    expect(approved, 'original reference no.').toContain(first.ref);
    expect(approved, 'reason kept').toContain(REASON);
    // Dev's Approval history: Level | Required role | Decision | Actor | Reason (seen on void requests, TC-624).
    expect(approved, 'endorsement logged').toMatch(/row "1 T1_APPROVER Approved/);
    expect(approved, 'approval logged').toMatch(/row "2 T2_APPROVER Approved/);
    expect.soft(approved, 'the request itself is logged').toMatch(/row "[^"]*(Request|Submit)/i);
    expect.soft(approved, 'entries show the date and time').toMatch(/row "1 T1_APPROVER Approved [^"]*\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/);
    expect.soft(approved, 'entries show the user by name, not an id').not.toMatch(/row "\d T\d_APPROVER Approved \d+ /);
    await up.openTransaction(second.voidRef);
    const rejected = await up.pageText();
    expect(rejected, 'original reference no.').toContain(second.ref);
    expect(rejected, 'rejection logged').toMatch(/T1_APPROVER Rejected/);
    expect(rejected, 'rejection remarks logged').toContain(REJECT_REMARKS);
  });

  test('TC-586 Verify undo / correction audit trail entries cannot be edited or deleted', async ({ page, browser }, testInfo) => {
    const { voidRef } = await pendingUndo(page, browser, testInfo);
    await endorse(browser, voidRef);
    for (const role of ['firstApprover', 'secondApprover', 'user'] as const) {
      const buttons = await UndoPage.asRole(browser, role, async (a) => {
        await a.openTransaction(voidRef);
        return a.page.getByRole('group', { name: 'Approval history' }).getByRole('button').count();
      });
      expect.soft(buttons, `no edit / delete control in the approval history for the ${role}`).toBe(0);
    }
    // Admin has no Transactions menu in Dev (lands on Settings), so it cannot reach the entries at all.
  });
});

test.describe('Notifications', () => {
  test('TC-587 Verify the approvers are notified of an undo / correction request', async ({ page, browser }, testInfo) => {
    const { ref, voidRef } = await pendingUndo(page, browser, testInfo);
    const leader = notificationsFor(await TransactionPage.notificationsOf(browser, 'firstApprover'), voidRef);
    expect(leader, `a notification for ${voidRef} to the Team Leader`).not.toBe('');
    expect.soft(leader, `the notification names the transaction ${ref}`).toContain(ref);
    await endorse(browser, voidRef);
    const attorney = notificationsFor(await TransactionPage.notificationsOf(browser, 'secondApprover'), voidRef);
    expect(attorney, `a notification for ${voidRef} to the Attorney after the endorsement`).not.toBe('');
  });

  test('TC-588 Verify the requester is notified when the undo / correction request is approved or rejected', async ({ page, browser }, testInfo) => {
    test.setTimeout(1_800_000);
    const approved = await pendingUndo(page, browser, testInfo);
    const rejected = await pendingUndo(page, browser, testInfo);
    await endorse(browser, approved.voidRef);
    await approve(browser, approved.voidRef);
    await reject(browser, 'firstApprover', rejected.voidRef);
    const tp = new TransactionPage(page);
    await tp.openTransactions();
    const text = await tp.notificationsText();
    for (const [what, r] of [['approved', approved.voidRef], ['rejected', rejected.voidRef]] as const) {
      expect.soft(notificationsFor(text, r), `notification: ${r} ${what}`).toMatch(new RegExp(what, 'i'));
    }
  });
});
