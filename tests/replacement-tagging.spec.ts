import { test, expect, runAsUser } from './fixtures';
import type { Browser, Page, TestInfo } from '@playwright/test';
import { RedemptionPage, RedemptionType, needData, partialOf, redemptionData } from './pages/RedemptionPage';
import { TRANSFER_MESSAGES, TransferPage } from './pages/TransferPage';
import { DirectIssuePage } from './pages/DirectIssuePage';
import { TransactionPage } from './pages/TransactionPage';
import { UndoPage } from './pages/UndoPage';
import { ReplacementPage } from './pages/ReplacementPage';
import { spareWithIssuer } from './helpers/replacementData';
import { TxData, needTx } from './helpers/transactionData';
import { ownTxData as txData, prepareTxData } from './helpers/reusableTxData';
import { requireApproverRoles } from './helpers/approverRoles';
import { CertificateRecord, certificateRecord, certificatesOf, tagOf } from './helpers/certificateRecords';

// Test titles must start with the test case ID from the dashboard so it can map results.
// Replacement tagging (user story TR-005, Jira STS-30, cases TC-718..TC-728): the tag of a retired original certificate
// (Lost/Destroyed = Replaced, Buy-back = Cancelled, Transfer = Transferred), locked, and only corrected through an
// approved Undo / Correction Request (TR-016). The STO is the User role (mrap_test1), so the file runs on the saved User
// session; approver steps sign in as the accounts holding the approver roles.
// Dev (2026-11-06): the tag shows on no screen, so it is read from the certificate records of the issuing direct issue
// (helpers/certificateRecords.ts). TC-718 uses the Replacement transaction (STS-173, in Dev since 2026-11-09).
// Data: each retiring flow uses a new posted certificate of its own (a direct issue: save, print, approve, post), so no
// shared certificate is used up. Redemptions run on the redemption test company (it has a treasury stockholder,
// RedemptionPage.redemptionData); the transfer on the automation's reusable company. The cases that look at the same
// retirement share it (made once per run): the Reissuable redemption (TC-719, 724-727) and the Decrease in capital stock
// redemption (TC-720, 728). Playwright restarts the worker after a failed case, so a later case then makes its own.

runAsUser();
test.describe.configure({ timeout: 1_800_000 });
test.beforeAll(async ({ browser }) => {
  test.setTimeout(600_000);
  await prepareTxData(browser);
});

const SOURCE_SHARES = 5000;
const UNDO_REASON = 'Wrong certificate redeemed - correction of the Cancelled tag';
const REJECT_REASON = 'Correction request to be rejected';

interface Source { d: TxData; issuedBy: string; certificate: string }
interface Retired extends Source { ref: string }

/** The redemption test company as TxData (its stock type and the automation's stockholders) for a direct issue. */
function redemptionTx(): TxData {
  const rd = redemptionData();
  needData(rd, { company: true });
  const d = txData();
  needTx(d, { stockholders: 1 });
  return { ...d, company: rd.company, stockType: rd.stockType };
}

/** A new posted certificate (direct issue: save, print, approve, post); returns it with the direct issue that issued it. */
async function postedCertificate(page: Page, browser: Browser, testInfo: TestInfo, d: TxData, shares = SOURCE_SHARES): Promise<Source> {
  const { ref, certificate } = await DirectIssuePage.posted(page, browser, testInfo, d, { shares });
  expect(certificate, `${ref} printed a certificate`).toBeTruthy();
  return { d, issuedBy: ref, certificate };
}

/** Saves a partial redemption of the certificate (Submit transaction: status Submitted). */
async function submittedRedemption(page: Page, testInfo: TestInfo, s: Source, type: RedemptionType) {
  const rp = new RedemptionPage(page);
  await rp.prepare(s.d.company, s.d.stockType, type);
  await rp.addCertificateToRedeem(0, s.certificate, partialOf);
  await rp.attachBoardResolution(testInfo);
  const { ref } = await rp.submitRedemption();
  return { rp, ref };
}

/** A posted redemption of a new certificate (submit, Team Leader endorse, final approval, post). */
async function postedRedemption(page: Page, browser: Browser, testInfo: TestInfo, type: RedemptionType): Promise<Retired> {
  const approvers = await requireApproverRoles(browser, ['firstApprover', 'secondApprover']);
  const s = await postedCertificate(page, browser, testInfo, redemptionTx());
  const { rp, ref } = await submittedRedemption(page, testInfo, s, type);
  await rp.approveAndPost(browser, ref, approvers);
  expect(await rp.statusOf(ref), `${ref} is posted`).toMatch(/Posted/);
  return { ...s, ref };
}

// Retirements shared by several cases (made once per run, by the first case that needs them).
const shared = new Map<string, Promise<unknown>>();
function once<T>(key: string, make: () => Promise<T>): Promise<T> {
  if (!shared.has(key)) shared.set(key, make().catch((e) => { shared.delete(key); throw e; }));
  return shared.get(key) as Promise<T>;
}
const reissuable = (page: Page, browser: Browser, testInfo: TestInfo) => once('reissuable', () => postedRedemption(page, browser, testInfo, 'Reissuable'));
const decrease = (page: Page, browser: Browser, testInfo: TestInfo) => once('decrease', () => postedRedemption(page, browser, testInfo, 'Decrease in capital stock'));

/** A posted partial transfer (500 of 1,000 shares, Sale) of a new certificate to the second stockholder. */
const postedTransfer = (page: Page, browser: Browser, testInfo: TestInfo) => once('transfer', async () => {
  const approvers = await requireApproverRoles(browser, ['firstApprover', 'secondApprover']);
  const d = txData();
  needTx(d, { company: true, stockholders: 2 });
  const s = await postedCertificate(page, browser, testInfo, d, 1000);
  const tp = new TransferPage(page);
  await tp.prepare(d.company, d.stockType);
  const { transfer } = await tp.addSourceCertificate(0, s.certificate, (n) => Math.floor(n / 2));
  await tp.addTransferee(0, d.stockholders[1], transfer);
  await tp.attachDocument(testInfo);
  const { ref } = await tp.save();
  const printed = await tp.printApproveAndPost(browser, ref, approvers);
  return { ...s, ref, printed, transfer };
});

/** The undo / correction request on the Reissuable redemption, endorsed by the Team Leader (TC-726, then TC-727). */
const endorsedUndo = (page: Page, browser: Browser, testInfo: TestInfo) => once('undo', async () => {
  const approvers = await requireApproverRoles(browser, ['firstApprover', 'secondApprover']);
  const r = await reissuable(page, browser, testInfo);
  const { voidRef } = await new UndoPage(page).raise(r.ref, UNDO_REASON);
  const afterRequest = await certificateRecord(page, r.issuedBy, r.certificate);
  await TransactionPage.reviewAs(browser, approvers.firstApprover, voidRef, 'Approve', 'Endorsed for testing');
  return { ...r, voidRef, afterRequest, approvers };
});

const expectTag = (c: CertificateRecord, status: string, reason: string | null, what: string) => {
  expect.soft(c.status, `${what}: status (${tagOf(c)})`).toBe(status);
  expect(c.replacementReason, `${what}: retirement reason (${tagOf(c)})`).toBe(reason);
};
const isRetired = (c: CertificateRecord) => /^(Replaced|Cancelled|Transferred)$/i.test(c.status) || !!c.replacementReason;

test.describe('Lost / Destroyed', () => {
  test('TC-718 Verify a lost or destroyed certificate is tagged Replaced when its replacement is posted', async ({ page, browser }, testInfo) => {
    const rp = new ReplacementPage(page);
    await rp.ensureAvailable();
    const approvers = await requireApproverRoles(browser, ['firstApprover']);
    const d = txData();
    needTx(d, { company: true, stockholders: 1 });
    // The automation can only pick a certificate shown at the top of the Source certificate list (helpers/replacementData.ts).
    const s = await spareWithIssuer(rp, page, d.company, d.stockType);
    const r = await rp.replaceAndPrint(d.company, s.certificate, testInfo, { reason: 'Lost/Destroyed' });
    expect(isRetired(await certificateRecord(page, s.issuedBy, s.certificate)), `certificate ${s.certificate} is not tagged before posting`).toBe(false);
    await ReplacementPage.approveAndPost(browser, r.id, approvers.firstApprover);
    expectTag(await certificateRecord(page, s.issuedBy, s.certificate), 'Replaced', 'Lost/Destroyed', `certificate ${s.certificate} after ${r.id} was posted`);
    const fresh = await certificateRecord(page, r.id, r.newCertificateNumber!);
    expect(isRetired(fresh), `replacement certificate ${fresh.number} is not tagged as retired (${tagOf(fresh)})`).toBe(false);
  });
});

test.describe('Buy-back', () => {
  test('TC-719 Verify a certificate redeemed as Reissuable (treasury) is tagged Cancelled with the reason Buy-back', async ({ page, browser }, testInfo) => {
    const r = await reissuable(page, browser, testInfo);
    expectTag(await certificateRecord(page, r.issuedBy, r.certificate), 'Cancelled', 'Buy-back', `certificate ${r.certificate} after ${r.ref} was posted`);
  });

  test('TC-720 Verify a certificate redeemed as Decrease in capital stock is tagged Cancelled with the reason Buy-back', async ({ page, browser }, testInfo) => {
    const r = await decrease(page, browser, testInfo);
    expectTag(await certificateRecord(page, r.issuedBy, r.certificate), 'Cancelled', 'Buy-back', `certificate ${r.certificate} after ${r.ref} was posted`);
  });

  test('TC-721 Verify a certificate is not tagged while its redemption is not yet posted', async ({ page, browser }, testInfo) => {
    const approvers = await requireApproverRoles(browser, ['firstApprover']);
    const s = await postedCertificate(page, browser, testInfo, redemptionTx());
    const { rp, ref } = await submittedRedemption(page, testInfo, s, 'Reissuable');
    const saved = await certificateRecord(page, s.issuedBy, s.certificate);
    expect.soft(isRetired(saved), `certificate ${s.certificate} while ${ref} is Submitted: ${tagOf(saved)}`).toBe(false);
    await rp.submitForApproval(ref);
    await TransactionPage.reviewAs(browser, approvers.firstApprover, ref, 'Approve', 'Endorsed for testing');
    const pending = await certificateRecord(page, s.issuedBy, s.certificate);
    expect(isRetired(pending), `certificate ${s.certificate} after the Team Leader approved ${ref} (not posted): ${tagOf(pending)}`).toBe(false);
  });
});

test.describe('Transfer', () => {
  test('TC-722 Verify the source certificate of a posted transfer is tagged Transferred', async ({ page, browser }, testInfo) => {
    const t = await postedTransfer(page, browser, testInfo);
    expectTag(await certificateRecord(page, t.issuedBy, t.certificate), 'Transferred', 'Transferred', `source certificate ${t.certificate} after ${t.ref} was posted`);
  });

  test('TC-723 Verify the new certificates of a posted transfer are not tagged as retired', async ({ page, browser }, testInfo) => {
    const t = await postedTransfer(page, browser, testInfo);
    const issued = await certificatesOf(page, t.ref);
    expect(issued.map((c) => c.number).sort(), `${t.ref} issued the printed certificates`).toEqual(t.printed.map((c) => c.number).sort());
    expect(issued.length, 'a transferee and a balance certificate').toBeGreaterThanOrEqual(2);
    for (const c of issued) expect.soft(isRetired(c), `new certificate ${c.number} (${c.shares} shares): ${tagOf(c)}`).toBe(false);
  });
});

test.describe('Locked tag', () => {
  test('TC-724 Verify the retirement tag cannot be changed directly', async ({ page, browser }, testInfo) => {
    const r = await reissuable(page, browser, testInfo);
    const up = new UndoPage(page);
    await up.openTransaction(r.ref);
    const actions = await page.getByRole('button').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()).filter(Boolean));
    expect(actions.filter((a) => /\b(edit|change status|re-?tag|untag|update status)\b/i.test(a)), `no edit action on ${r.ref} (actions: ${actions.join(', ')})`).toEqual([]);
    await expect.soft(up.undoButton, 'the only way to change it: Undo / Correction Request').toBeVisible();
    expectTag(await certificateRecord(page, r.issuedBy, r.certificate), 'Cancelled', 'Buy-back', `certificate ${r.certificate}`);
  });

  test('TC-725 Verify a retired certificate cannot be used in a new transaction', async ({ page, browser }, testInfo) => {
    const r = await reissuable(page, browser, testInfo);
    expect.soft(await new RedemptionPage(page).isCertificateOffered(r.d.company, r.d.stockType, r.certificate), `retired certificate ${r.certificate} in the Redemption certificate search`).toBe(false);
    const tp = new TransferPage(page);
    await tp.prepare(r.d.company, r.d.stockType);
    await tp.enterCertificate(0, r.certificate);
    expect(await tp.sharesOnCert(0), `the Transfer form does not take retired certificate ${r.certificate} as a source`).toBe(0);
    expect.soft(await tp.shows(TRANSFER_MESSAGES.notPosted), `the message "${TRANSFER_MESSAGES.notPosted}"`).toBe(true);
  });
});

test.describe('Correction (Undo)', () => {
  test('TC-726 Verify the tag stays while an undo / correction request is pending', async ({ page, browser }, testInfo) => {
    const u = await endorsedUndo(page, browser, testInfo);
    expectTag(u.afterRequest, 'Cancelled', 'Buy-back', `certificate ${u.certificate} after ${u.voidRef} was raised`);
    expectTag(await certificateRecord(page, u.issuedBy, u.certificate), 'Cancelled', 'Buy-back', `certificate ${u.certificate} after the Team Leader endorsed ${u.voidRef}`);
  });

  test('TC-727 Verify the tag is corrected once the undo / correction request is approved', async ({ page, browser }, testInfo) => {
    const u = await endorsedUndo(page, browser, testInfo);
    await TransactionPage.reviewAs(browser, u.approvers.secondApprover, u.voidRef, 'Approve', 'Approved for testing');
    expect.soft(await new RedemptionPage(page).statusOf(u.ref), `${u.ref} after ${u.voidRef} was approved`).toMatch(/Voided/);
    const c = await certificateRecord(page, u.issuedBy, u.certificate);
    expect.soft(isRetired(c), `certificate ${u.certificate} is no longer tagged as retired after the undo (${tagOf(c)})`).toBe(false);
    expect(c.status, `certificate ${u.certificate} is back to an active status after the undo (${tagOf(c)})`).toMatch(/^(Issued|Posted)$/);
  });

  test('TC-728 Verify a rejected undo / correction request leaves the tag unchanged', async ({ page, browser }, testInfo) => {
    const approvers = await requireApproverRoles(browser, ['firstApprover', 'secondApprover']);
    const r = await decrease(page, browser, testInfo);
    const { voidRef } = await new UndoPage(page).raise(r.ref, REJECT_REASON);
    await TransactionPage.reviewAs(browser, approvers.firstApprover, voidRef, 'Reject', REJECT_REASON);
    expect.soft(await new RedemptionPage(page).statusOf(r.ref), `${r.ref} stays Posted`).toMatch(/Posted/);
    expectTag(await certificateRecord(page, r.issuedBy, r.certificate), 'Cancelled', 'Buy-back', `certificate ${r.certificate} after ${voidRef} was rejected`);
  });
});
