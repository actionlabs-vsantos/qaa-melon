import fs from 'node:fs';
import type { Browser, Page, TestInfo } from '@playwright/test';
import { test, expect, runAsUser } from './fixtures';
import { CompanyPage, keepCompany, newCompanyData } from './pages/CompanyPage';
import { ShareClassesPage } from './pages/MaintenancePage';
import { DI_MESSAGES, DirectIssuePage } from './pages/DirectIssuePage';
import { SUBSCRIPTION_MESSAGES, SubscriptionPage } from './pages/SubscriptionPage';
import { TransactionPage, shares } from './pages/TransactionPage';
import { TransferPage } from './pages/TransferPage';
import { ReplacementPage } from './pages/ReplacementPage';
import { VoidPage } from './pages/VoidPage';
import { AmendmentPage } from './pages/AmendmentPage';
import { TxData, needTx } from './helpers/transactionData';
import { ownTxData as txData, prepareTxData } from './helpers/reusableTxData';
import { shareRecordOf, availableOf } from './helpers/shareRecords';
import { requireApproverRoles } from './helpers/approverRoles';
import { anyDialog } from './helpers/dialogs';
import { blocked } from './helpers/blocked';

// Test titles must start with the test case ID from the dashboard so it can map results.
// Available Shares (Jira STS-374, cases TC-1104..TC-1117; STS-375 / STS-381 overlap): Available = Authorized - Subscribed
// (not yet issued) - Issued per company and stock type, the same on the Subscription form, the Direct issue form and the
// company share record (Maintenance > Company Shares), never negative; the shares checks use it; released shares (rejected
// or voided) are given back; transfers and replacements do not change it. TC-1083 (STS-363 / STS-375): the Issued shares of
// a Company Shares amendment.
// One fresh company (Common + the other stock type, 1,000,000 authorized each; kept as test data) runs the cases in order,
// so each case starts from the figure the previous one left (serial). Dev messages (2026-12-15): Direct issue "Paid shares
// exceed the shares available for this stock type", Subscription "Cannot exceed the available shares (n)". They differ from
// the Jira AC4 wording "Shares can't exceed available shares ([available shares])"; the tester accepted Dev's (2026-12-16).

runAsUser();
test.describe.configure({ timeout: 1_800_000 });
test.beforeAll(async ({ browser }) => {
  test.setTimeout(600_000);
  await prepareTxData(browser);
});

const AUTHORIZED = 1_000_000;

/** Closes an open transaction form (Cancel, then Discard when asked). */
async function closeForm(page: Page) {
  const dialog = anyDialog(page).last();
  if (!(await dialog.isVisible().catch(() => false))) return;
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).last().click().catch(() => page.keyboard.press('Escape'));
  const discard = page.getByRole('button', { name: 'Discard' });
  if (await discard.isVisible({ timeout: 2500 }).catch(() => false)) await discard.click();
  await page.waitForTimeout(1000);
}

/** Available shares of the stock type on the three screens (Direct issue form, Subscription form, share record). */
async function availableEverywhere(page: Page, d: TxData, stockType = d.stockType) {
  const dp = new DirectIssuePage(page);
  await dp.openForm();
  await dp.chooseCompany(d.company);
  const di = (await dp.available(stockType)).authorized;
  await closeForm(page);
  const sp = new SubscriptionPage(page);
  const sub = await sp.figuresFor({ ...d, stockType });
  await closeForm(page);
  const r = await shareRecordOf(page, d.company, stockType);
  // The record's own AVAILABLE AUTHORIZED SHARES (what the screen shows). Calculating Authorized - Subscribed - Issued from
  // the other fields misses saved / pending transactions, which the screen does deduct (tester 2026-12-16, run 131).
  const record = r.availableAuthorizedShares ?? availableOf(r);
  return { di, sub: sub.available, subscribedShown: sub.subscribed, record, r };
}

type Figures = Awaited<ReturnType<typeof availableEverywhere>>;

/**
 * Reads the three screens again and checks each one moved by delta from its own earlier figure. The two forms are the
 * hard check (what the user works with). Run 130 (2026-12-15) found the share record lagging: it does not count a saved
 * (Draft / pending) subscription or direct issue, so it is checked on its own (soft) and compared with the forms in TC-1108.
 */
async function expectMoved(page: Page, d: TxData, before: Figures, delta: number, why: string) {
  const a = await availableEverywhere(page, d);
  expect.soft(a.record, `share record ${why} (before ${shares(before.record)}; record: subscribed ${a.r.totalSubscribedShares}, issued ${a.r.totalIssuedShares})`).toBe(before.record + delta);
  expect.soft(a.sub, `Subscription form ${why}`).toBe(before.sub + delta);
  expect(a.di, `Direct issue form ${why}`).toBe(before.di + delta);
  return a;
}

/** A fresh company with share records of both stock types (kept as test data: it carries the case results). */
async function freshCompany(page: Page, d: TxData, authorized = AUTHORIZED, stockTypes = [d.stockType, d.otherStockType]) {
  const data = newCompanyData();
  const co = new CompanyPage(page);
  await co.openCompanies();
  await co.create(data);
  keepCompany(data.code);
  const sc = new ShareClassesPage(page);
  await sc.openList();
  for (const stockType of stockTypes) await sc.create(data.code, { stockType, authorized: String(authorized), par: '1' });
  return { ...d, company: data.code } as TxData;
}

// State of the shared company, kept in a file for a few hours: a failed case restarts the worker (module state is lost),
// and the next cases continue on the same company instead of stopping (no serial mode, which would skip them all).
const FILE = '.auth/available-shares-test-data.json';
const KEEP_MS = 6 * 3600_000;
interface State { at?: number; d?: TxData; issued?: { ref: string; certificate: string }; sub?: { ref: string }; saved?: string; avail?: number }
const s: State = (() => {
  try { const x = JSON.parse(fs.readFileSync(FILE, 'utf8')) as State; return Date.now() - (x.at ?? 0) < KEEP_MS && !process.env.AVAILABLE_FRESH ? x : {}; } catch { return {}; }
})();
const save = (patch: Partial<State>) => { Object.assign(s, patch, { at: Date.now() }); fs.mkdirSync('.auth', { recursive: true }); fs.writeFileSync(FILE, JSON.stringify(s, null, 2)); };
const need = () => { expect(s.d, 'the shared company of TC-1104 (run it first)').toBeTruthy(); return s.d!; };
const note = (testInfo: TestInfo, text: string) => testInfo.annotations.push({ type: 'note', description: text });
const approvers = (browser: Browser) => requireApproverRoles(browser, ['firstApprover', 'secondApprover']);

test.describe('Available shares (STS-374)', () => {
  test('TC-1104 Verify shares issued by a direct issue are deducted from the Available Shares on the Direct issue form', async ({ page, browser }, testInfo) => {
    await approvers(browser);
    const base = txData();
    needTx(base, { stockholders: 2 });
    const d = await freshCompany(page, base);
    save({ d, issued: undefined, sub: undefined, saved: undefined, avail: undefined });
    note(testInfo, `company ${d.company}`);
    const { ref, certificate } = await DirectIssuePage.posted(page, browser, testInfo, d, { shares: 5000, remarks: 'STS-374 issued shares' });
    save({ issued: { ref, certificate: String(certificate) } });
    note(testInfo, `${ref} posted, certificate ${certificate} (5,000 ${d.stockType})`);
    const dp = new DirectIssuePage(page);
    await dp.openForm();
    await dp.chooseCompany(d.company);
    const shown = await dp.available(d.stockType);
    await closeForm(page);
    expect(shown.authorized, `${d.stockType} available on the Direct issue form (${shown.text})`).toBe(AUTHORIZED - 5000);
  });

  test('TC-1105 Verify shares issued by a direct issue are deducted from the Available Shares on the Subscription form', async ({ page }) => {
    const d = need();
    const f = await new SubscriptionPage(page).figuresFor(d);
    await closeForm(page);
    expect(f.available, `Subscription form Available (authorized ${shares(f.authorized)}, subscribed ${shares(f.subscribed)})`).toBe(AUTHORIZED - 5000);
  });

  test('TC-1106 Verify Available Shares deducts both subscribed (not yet issued) and issued shares', async ({ page }, testInfo) => {
    const d = need();
    const { ref } = await new SubscriptionPage(page).create(testInfo, d, { shares: 500, remarks: 'STS-374 subscribed not issued' });
    save({ sub: { ref } });
    note(testInfo, `${ref}: 500 ${d.stockType} subscribed (fully paid, not issued)`);
    const a = await availableEverywhere(page, d);
    expect.soft(a.record, `share record (authorized ${a.r.authorizedShares}, subscribed ${a.r.totalSubscribedShares}, issued ${a.r.totalIssuedShares}); same screens: TC-1108`).toBe(AUTHORIZED - 500 - 5000);
    expect.soft(a.sub, 'Subscription form').toBe(AUTHORIZED - 500 - 5000);
    expect(a.di, 'Direct issue form').toBe(AUTHORIZED - 500 - 5000);
  });

  test('TC-1108 Verify the Subscription form, the Direct issue form and Company Shares show the same Available Shares', async ({ page }) => {
    const d = need();
    const a = await availableEverywhere(page, d);
    save({ avail: a.di });
    expect.soft(a.di, 'Direct issue form = Subscription form').toBe(a.sub);
    expect(a.record, `share record = forms (record: subscribed ${a.r.totalSubscribedShares}, issued ${a.r.totalIssuedShares})`).toBe(a.di);
  });

  test('TC-1110 Verify subscription shares above the Available Shares (net of issued shares) are rejected', async ({ page }) => {
    const d = need();
    const sp = new SubscriptionPage(page);
    const { available: avail } = await sp.figuresFor(d);
    await sp.setShares(avail + 1);
    await sp.expectNotSubmitted(`${shares(avail + 1)} shares (available ${shares(avail)})`);
    await sp.expectSharesMessage(SUBSCRIPTION_MESSAGES.exceedsAvailable, 'message under Number of shares').catch(() => undefined);
    const text = await sp.screenText();
    const m = text.match(SUBSCRIPTION_MESSAGES.exceedsAvailable);
    await closeForm(page);
    expect(m, `${shares(avail + 1)} shares: "Cannot exceed the available shares (n)" blocks it (available ${shares(avail)})`).toBeTruthy();
    expect(m![1].replace(/,/g, ''), 'the message names the available shares net of the issued shares').toBe(String(avail));
  });

  test('TC-1111 Verify direct issue shares above the Available Shares (net of issued shares) are rejected', async ({ page }) => {
    const d = need();
    const dp = new DirectIssuePage(page);
    await dp.openForm();
    await dp.chooseCompany(d.company);
    const avail = (await dp.available(d.stockType)).authorized;
    await dp.fillLine(0, { stockholder: d.stockholders[0], stockType: d.stockType, shares: avail + 1 });
    await dp.fillIssuanceDates();
    await dp.expectNotSubmitted(`${shares(avail + 1)} shares (available ${shares(avail)})`);
    const text = await dp.screenText();
    await closeForm(page);
    expect(text, 'the shares message is shown').toContain(DI_MESSAGES.exceedsAvailable);
  });

  test('TC-1114 Verify a saved transaction is deducted from the Available Shares of the next form at once', async ({ page }, testInfo) => {
    const d = need();
    const before = await availableEverywhere(page, d);
    const dp = new DirectIssuePage(page);
    await dp.prepare(testInfo, d, { shares: 1000, remarks: 'STS-374 saved only' });
    const { ref } = await dp.save();
    save({ saved: ref });
    note(testInfo, `${ref} saved (not printed), 1,000 ${d.stockType}`);
    await expectMoved(page, d, before, -1000, `after saving ${ref} (1,000)`);
  });

  test('TC-1115 Verify the shares of a rejected direct issue are given back to the Available Shares', async ({ page, browser }, testInfo) => {
    const d = need();
    const ref = s.saved;
    expect(ref, 'the saved direct issue of TC-1114').toBeTruthy();
    const dp = new DirectIssuePage(page);
    await dp.submitForApproval(ref!);
    const before = await availableEverywhere(page, d);
    // STS-290 (Correction): approvers keep Return and lose Reject. Without a Reject action the case is Blocked.
    const decided = await DirectIssuePage.reviewAs(browser, (await approvers(browser)).firstApprover, ref!, 'Reject', 'STS-374 released shares').then(() => true, (e) => {
      note(testInfo, `Reject not possible: ${String(e).split('\n')[0]}`);
      return false;
    });
    if (!decided) blocked(`No Reject action for ${ref} in Dev (approvers only Return since STS-290), so a rejected direct issue cannot be made; available stays ${shares(before.di)} while it is pending`);
    await expectMoved(page, d, before, 1000, `after rejecting ${ref} (1,000 given back)`);
  });

  test('TC-1107 Verify an issued and posted subscription is deducted from the Available Shares only once', async ({ page, browser }, testInfo) => {
    const d = need();
    const sp = new SubscriptionPage(page);
    const sub = s.sub?.ref;
    expect(sub, 'the subscription of TC-1106').toBeTruthy();
    await sp.submitAndApprove(browser, sub!);
    const before = await availableEverywhere(page, d);
    const dp = new DirectIssuePage(page);
    await dp.prepare(testInfo, d, { kind: 'Fully Paid Subscription', remarks: `STS-374 issue of ${sub}` });
    const { ref } = await dp.save();
    await dp.submitForApproval(ref);
    await DirectIssuePage.reviewAs(browser, (await approvers(browser)).firstApprover, ref, 'Approve', 'Approved for testing');
    await DirectIssuePage.asRole(browser, (await approvers(browser)).firstApprover, (a) => a.postTransaction(ref));
    note(testInfo, `${sub} issued by ${ref} and posted`);
    await expectMoved(page, d, before, 0, `after ${sub} is issued by ${ref} and posted (the 500 shares are not deducted again)`);
  });

  test('TC-1117 Verify a share transfer and a replacement do not change the Available Shares', async ({ page, browser }, testInfo) => {
    const d = need();
    const before = await availableEverywhere(page, d);
    const tp = new TransferPage(page);
    await tp.prepare(d.company, d.stockType, 'Sale');
    await tp.addSourceCertificate(0, s.issued!.certificate, () => 1000);
    await tp.addTransferee(0, d.stockholders[1], 1000);
    await tp.attachDocument(testInfo);
    const { ref } = await tp.save();
    const certs = await tp.printApproveAndPost(browser, ref, await approvers(browser));
    note(testInfo, `${ref} posted: ${JSON.stringify(certs)}`);
    const afterTransfer = await availableEverywhere(page, d);
    expect.soft(afterTransfer.di, `Direct issue form after transfer ${ref}`).toBe(before.di);
    const transferee = (certs as Array<{ number: string; holderStockholderCode?: string }>).find((c) => c.holderStockholderCode === d.stockholders[1]);
    expect(transferee, 'the transferee certificate of the transfer').toBeTruthy();
    const rp = new ReplacementPage(page);
    const r = await rp.replaceAndPrint(d.company, transferee!.number, testInfo, { reason: 'Lost/Destroyed', remarks: 'STS-374 replacement' });
    await ReplacementPage.approveAndPost(browser, r.id, (await approvers(browser)).firstApprover);
    note(testInfo, `${r.id} posted: certificate ${transferee!.number} -> ${r.newCertificateNumber}`);
    await expectMoved(page, d, before, 0, `after transfer ${ref} and replacement ${r.id}`);
  });

  test('TC-1116 Verify the shares of a voided certificate are given back to the Available Shares', async ({ page, browser }, testInfo) => {
    const d = need();
    // A posted certificate of its own (1,000 shares), so the voided shares are known.
    const { ref, certificate } = await DirectIssuePage.posted(page, browser, testInfo, d, { shares: 1000, remarks: 'STS-374 to void' });
    const before = await availableEverywhere(page, d);
    const vp = new VoidPage(page);
    const voidRef = await vp.requestAndSend({ company: d.company, certificate: String(certificate), stockType: d.stockType, remarks: 'STS-374 voided shares' });
    await TransactionPage.approveAllLevels(browser, await approvers(browser), voidRef);
    note(testInfo, `${voidRef} voids certificate ${certificate} of ${ref}`);
    await expectMoved(page, d, before, 1000, `after voiding certificate ${certificate} (1,000 given back)`);
  });

  test('TC-1113 Verify several direct issue lines of one stock type cannot exceed the Available Shares in total', async ({ page }, testInfo) => {
    const d = need();
    const dp = new DirectIssuePage(page);
    await dp.openForm();
    await dp.chooseCompany(d.company);
    const avail = (await dp.available(d.stockType)).authorized;
    const first = Math.floor(avail / 2);
    // Pick the kind before the lines, as every two-line direct issue that saves does (prepare(), TC-563, approval-status):
    // without it the first line lost its stockholder in runs 131 and 132.
    await dp.chooseKind('New');
    await dp.fillLine(0, { stockholder: d.stockholders[0], stockType: d.stockType, shares: first });
    await dp.fillLine(1, { stockholder: d.stockholders[1], stockType: d.stockType, shares: avail - first + 1 });
    await dp.fillIssuanceDates();
    await dp.expectNotSubmitted(`${shares(first)} + ${shares(avail - first + 1)} > ${shares(avail)} available`);
    await dp.expectMessage(DI_MESSAGES.exceedsAvailable, 'message for the total of the lines');
    // Step 3 on a clean form: after the blocked save the first line loses its stockholder (run 131), so re-entering
    // only the second line would not save.
    await closeForm(page);
    await dp.openForm();
    await dp.chooseCompany(d.company);
    await dp.chooseKind('New');
    await dp.fillLine(0, { stockholder: d.stockholders[0], stockType: d.stockType, shares: first });
    await dp.fillLine(1, { stockholder: d.stockholders[1], stockType: d.stockType, shares: avail - first });
    await dp.fillIssuanceDates();
    await dp.attachDocument(testInfo);
    const { ref } = await dp.save();
    note(testInfo, `${ref}: two lines = all ${shares(avail)} available shares (saved)`);
    expect(ref, 'lines totalling exactly the available shares are saved').toMatch(/^DIR-\d+$/);
  });
});

test.describe('Available shares on other data', () => {
  test('TC-1109 Verify the Available Shares on the company share record is never negative', async ({ page }) => {
    const d = { ...txData(), company: 'TESTCO1028143328' } as TxData;
    for (const stockType of ['Common', 'Redeemable Preferred']) {
      const a = await availableEverywhere(page, d, stockType);
      expect.soft(a.record, `${stockType}: never negative`).toBeGreaterThanOrEqual(0);
      expect.soft(a.di, `${stockType}: Direct issue form = record`).toBe(a.record);
      expect.soft(a.sub, `${stockType}: Subscription form = record`).toBe(a.record);
    }
  });

  test('TC-1112 Verify shares equal to the Available Shares (net of issued shares) are accepted', async ({ page, browser }, testInfo) => {
    // Issues every available share, so it uses its own company: 20,000 authorized, 10,000 issued.
    const base = txData();
    needTx(base, { stockholders: 1 });
    const d = await freshCompany(page, base, 20_000, [base.stockType]);
    await DirectIssuePage.posted(page, browser, testInfo, d, { shares: 10_000, remarks: 'STS-374 boundary' });
    const dp = new DirectIssuePage(page);
    await dp.prepare(testInfo, d, { shares: 10_000, remarks: 'STS-374 exactly the available shares' });
    expect((await dp.available(d.stockType)).authorized, 'available 20,000 - 10,000 issued').toBe(10_000);
    expect(await dp.screenText(), 'no shares message for exactly the available shares').not.toContain(DI_MESSAGES.exceedsAvailable);
    const { ref } = await dp.save();
    note(testInfo, `${d.company}: ${ref} issues the remaining 10,000 shares`);
    expect(ref).toMatch(/^DIR-\d+$/);
  });

  test('TC-1083 Verify the Issued shares on a Company Shares amendment equal the issued shares of the stock type', async ({ page, browser }, testInfo) => {
    // STS-363 / STS-375 / STS-381: own data, 20,000 authorized and 10,000 issued (posted).
    const base = txData();
    needTx(base, { stockholders: 1 });
    const d = await freshCompany(page, base, 20_000, [base.stockType]);
    const { ref } = await DirectIssuePage.posted(page, browser, testInfo, d, { shares: 10_000, remarks: 'STS-375 issued shares' });
    note(testInfo, `${d.company}: ${ref} posted 10,000 ${d.stockType}`);
    const ap = new AmendmentPage(page);
    await ap.shareClasses(d.company);
    await ap.openForm();
    await ap.chooseCompanyCode(d.company);
    await ap.tick('Company Shares');
    const lines = await ap.formLines();
    await closeForm(page);
    const at = lines.findIndex((l) => /^Issued shares/i.test(l));
    const around = lines.slice(Math.max(0, at - 8), at + 6).join(' | ');
    // The form lists the labels, then the values: "... Issued shares | New auth. capital stock | 1.00 | 10,000 | 20,000.00".
    const values = lines.slice(at + 1, at + 6);
    expect(at, 'the amendment form shows Issued shares').toBeGreaterThanOrEqual(0);
    expect(values, `Issued shares = 10,000 posted shares, not more than the 20,000 authorized (${around})`).toContain('10,000');
    expect(values, `not doubled (${around})`).not.toContain('40,000');
  });
});
