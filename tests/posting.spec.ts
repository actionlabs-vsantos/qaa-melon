import { test, expect, runAsUser } from './fixtures';
import type { Browser, Page, TestInfo } from '@playwright/test';
import { DirectIssuePage, PENDING } from './pages/DirectIssuePage';
import { TransferPage, TRANSFER_MESSAGES, TRANSFER_STATUS } from './pages/TransferPage';
import { SubscriptionPage } from './pages/SubscriptionPage';
import { TransactionPage } from './pages/TransactionPage';
import { TxData, needTx } from './helpers/transactionData';
import { ownTxData as txData, prepareTxData } from './helpers/reusableTxData';
import { freshCertificate } from './helpers/transferData';
import { blocked } from './helpers/blocked';
import { ReportsPage } from './pages/ReportsPage';

// Test titles must start with the test case ID from the dashboard so it can map results.
// Stock certificate posting (TR-013, Jira STS-37, TC-559..TC-572). Flow (tester, 2026-11-10): Submitted -> print
// certificate(s) -> 1st-level approval -> 2nd-level approval (if needed) -> Approved -> posted by a user with the posting
// permission (single posting here; batch posting is TR-011) -> Posted. Posting is NOT automatic. The certificates are
// posted together with the transaction (no certificate status; a print status is not implemented yet).
// Dev as probed on 2026-10-30 (tests/data-setup/posting-probe.ts):
// - Save -> Submitted; the User's Actions > Print certificate(s) prints the certificate(s) and sends the transaction for
//   approval (Pending 1st-Level Review); cancelling the print dialog leaves it Submitted with no certificate no.
// - Direct issue: the First Level Approver approves -> Approved (printed: true). Single posting: the First Level Approver's
//   Actions > Post transaction (POST /transactions/<ref>/mark-printed -> Posted, postedAt).
//   Transfer: T1 endorses, T2 approves (Approved), T1 "Mark printed → post".
// - Every row also offers Print transaction / Download PDF (STS-212); the checks below only look for Post / Reprint.
// - Returned: the User gets View / Edit / Print certificate(s) again; Rejected: View only; T1: View only on both.
// - A certificate's own status is not shown anywhere (Transactions > Certificates is "Coming soon", Inquiry / Reports are
//   placeholders). The Transfer form looks up posted certificates only ("No posted certificates match that number."):
//   that lookup tells whether a certificate is posted.

runAsUser();
test.describe.configure({ timeout: 900_000 });
test.beforeAll(async ({ browser }) => {
  test.setTimeout(600_000);
  await prepareTxData(browser);
});

const NOT_AUTO = 'stays Approved after its final approval until a user with the posting permission posts it (TR-013 AC1: no automatic posting)';
const status = (row: string) => row.match(/Status:\s*([A-Za-z0-9 -]+?)(?:\s+Actions|$)/)?.[1]?.trim() ?? row;

function data() {
  const d = txData();
  needTx(d, { company: true, stockholders: 2 });
  return d;
}

/** The Actions a role is offered on a direct issue of the list. */
async function actionsAs(browser: Browser, role: 'firstApprover' | 'secondApprover', ref: string) {
  return DirectIssuePage.asRole(browser, role, async (dp) => {
    await dp.findInList(ref);
    await dp.rowAction(ref, 'View'); // opens the menu (and closes it again when View is the only item it cannot find)
    const items = await dp.page.getByRole('menuitem').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()));
    await dp.page.keyboard.press('Escape');
    return items.filter(Boolean);
  });
}

async function userActions(dp: DirectIssuePage, ref: string) {
  await dp.findInList(ref);
  await dp.rowAction(ref, 'View');
  const items = await dp.page.getByRole('menuitem').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()));
  await dp.page.keyboard.press('Escape');
  return items.filter(Boolean);
}

/**
 * Is each certificate a posted certificate of the company / stock type? Looked up as a source certificate on the
 * Transfer form (the only Dev screen that knows a certificate's posted state); the form is cancelled afterwards.
 */
async function postedState(page: Page, d: TxData, certificates: string[]) {
  const tp = new TransferPage(page);
  await tp.prepare(d.company, d.stockType);
  const out: Record<string, boolean> = {};
  for (const c of certificates) {
    await tp.enterCertificate(0, c);
    out[c] = !(await tp.shows(TRANSFER_MESSAGES.notPosted)) && (await tp.sharesOnCert(0).catch(() => 0)) > 0;
  }
  await tp.cancel();
  return out;
}
const all = (certs: string[], posted: boolean) => Object.fromEntries(certs.map((c) => [c, posted]));

/** Saves a direct issue, prints it (sent for approval) and has the First Level Approver approve it. */
async function printedAndApproved(page: Page, browser: Browser, testInfo: TestInfo, d: TxData, remarks: string) {
  const dp = new DirectIssuePage(page);
  const { ref, certificate } = await dp.create(testInfo, d, { shares: 100, remarks });
  await DirectIssuePage.reviewAs(browser, 'firstApprover', ref, 'Approve', 'Approved for testing');
  return { dp, ref, certificate };
}

/** Single posting by the user with the posting permission (Dev: First Level Approver, Actions > Post transaction). */
async function post(browser: Browser, ref: string) {
  await DirectIssuePage.asRole(browser, 'firstApprover', (t1) => t1.postTransaction(ref));
}

/** The menu items that would post or reprint (other items, e.g. Print transaction / Download PDF, are not about posting). */
const postingItems = (items: string[]) => items.filter((i) => /Post|Reprint/i.test(i));

/**
 * Inquiry / Reports in Dev (2026-10-30: every sub-page shows one placeholder line): opens menu > item; blocks while the
 * page is still a placeholder, else fails so the case gets automated.
 */
async function needScreen(page: Page, menu: 'Inquiry' | 'Reports', item: string, what: string) {
  const tp = new TransactionPage(page);
  await tp.openTransactions();
  await page.getByRole('group', { name: menu }).getByRole('button').first().click();
  await page.getByRole('button', { name: item, exact: true }).first().click();
  await page.waitForTimeout(2500);
  const text = await page.locator('body').innerText();
  const placeholder = text.match(/[^\n]*(arrives in a later slice|export from the transaction detail view|Coming soon)[^\n]*/i)?.[0];
  if (placeholder) blocked(`${what} is not available in Dev yet (${menu} > ${item} shows "${placeholder.trim()}"), so there is nothing to search.`);
  throw new Error(`${menu} > ${item} is no longer a placeholder in Dev; automate this case against it. Screen: ${text.slice(0, 400)}`);
}

test.describe('Posting trigger', () => {
  test('TC-559 Verify an approved transaction is Posted when a user with the posting permission posts it', async ({ page, browser }, testInfo) => {
    const d = data();
    const { dp, ref } = await printedAndApproved(page, browser, testInfo, d, 'TR-013 TC-559 posting');
    await page.waitForTimeout(5000);
    expect(status(await dp.rowText(ref)), `${ref}: ${NOT_AUTO}`).toBe('Approved');
    expect(await actionsAs(browser, 'firstApprover', ref), 'the Team Leader is offered Post transaction').toContain('Post transaction');
    await post(browser, ref);
    expect(status(await dp.rowText(ref)), `${ref} after the Team Leader posts it`).toBe('Posted');
  });

  test('TC-560 Verify each standard transaction type can be Posted after its printing and final approval', async ({ page, browser }, testInfo) => {
    test.setTimeout(1_800_000);
    const d = data();
    testInfo.annotations.push({ type: 'not covered', description: 'Subscription: no Print certificate(s) in Dev (subscriptions go Draft > Submit for approval); Replacement / Redemption: not part of this run (Redemption needs its own data, Replacement has no form). Direct issue and Transfer are checked.' });
    // Direct issue: print (= submit), 1 approval level.
    const { dp, ref } = await printedAndApproved(page, browser, testInfo, d, 'TR-013 TC-560 direct issue');
    expect.soft(status(await dp.rowText(ref)), `Direct issue ${ref}: ${NOT_AUTO}`).toBe('Approved');
    await post(browser, ref);
    expect.soft(status(await dp.rowText(ref)), `Direct issue ${ref} after the Team Leader posts it`).toBe('Posted');
    // Transfer of a fresh posted certificate: print (= submit), T1 endorses, T2 approves.
    const certificate = await freshCertificate(page, browser, testInfo, d);
    const tp = new TransferPage(page);
    await tp.prepare(d.company, d.stockType);
    const { transfer } = await tp.addSourceCertificate(0, certificate, (n) => Math.floor(n / 2));
    await tp.addTransferee(0, d.stockholders[1], transfer);
    await tp.attachDocument(testInfo);
    const { ref: trf } = await tp.save();
    await tp.printCertificates(trf);
    expect(await tp.rowText(trf), `${trf} sent for approval by printing`).toMatch(TRANSFER_STATUS.pending);
    await TransactionPage.reviewAs(browser, 'firstApprover', trf, 'Approve', 'Endorsed for testing');
    await TransactionPage.reviewAs(browser, 'secondApprover', trf, 'Approve', 'Approved for testing');
    expect.soft(status(await tp.rowText(trf)), `Transfer ${trf}: ${NOT_AUTO}`).toBe('Approved');
    await TransactionPage.asRole(browser, 'firstApprover', async (t) => new TransferPage(t.page).post(trf));
    expect(status(await tp.rowText(trf)), `Transfer ${trf} after the Team Leader posts it`).toBe('Posted');
  });

  test('TC-561 Verify a transaction is not posted when printing is cancelled before it is completed', async ({ page, browser }, testInfo) => {
    const d = data();
    const dp = new DirectIssuePage(page);
    const { ref } = await dp.create(testInfo, d, { shares: 100, remarks: 'TR-013 TC-561 print cancelled', draft: true });
    let printed = false;
    page.on('request', (r) => { if (r.method() === 'POST' && /\/api\/certificates\/print$/.test(r.url())) printed = true; });
    await dp.openPrint(ref);
    await dp.printDialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.waitForTimeout(2000);
    expect(printed, 'no print request sent').toBe(false);
    expect(status(await dp.rowText(ref)), `${ref} stays Submitted`).toBe('Submitted');
    const details = await dp.detailsText(ref);
    await page.keyboard.press('Escape');
    expect(details, 'no certificate number assigned').not.toMatch(/CERTIFICATE NO\.[\s\S]*\b\d+\s*Issuance dates/);
    expect(await userActions(dp, ref), 'the STO can still print it').toContain('Print certificate(s)');
    const t1 = await actionsAs(browser, 'firstApprover', ref);
    expect(postingItems(t1), `not sent to the approver, nothing to post (${t1.join(', ')})`).toEqual([]);
  });
});

test.describe('Certificates posted with the transaction', () => {
  test('TC-562 Verify the certificate is posted together with its transaction', async ({ page, browser }, testInfo) => {
    const d = data();
    const { dp, ref, certificate } = await printedAndApproved(page, browser, testInfo, d, 'TR-013 TC-562 certificate posted');
    expect.soft(status(await dp.rowText(ref)), `${ref}: ${NOT_AUTO}`).toBe('Approved');
    await post(browser, ref);
    expect(status(await dp.rowText(ref)), `${ref} Posted`).toBe('Posted');
    expect(await postedState(page, d, [certificate]), `certificate #${certificate} of ${ref} is a posted certificate`).toEqual(all([certificate], true));
  });

  test('TC-563 Verify all certificates of a two-certificate transaction are posted together with the transaction', async ({ page, browser }, testInfo) => {
    const d = data();
    const dp = new DirectIssuePage(page);
    await dp.openForm();
    await dp.chooseCompany(d.company);
    await dp.type(dp.remarks, 'TR-013 TC-563 two certificates');
    await dp.chooseKind('New');
    await dp.fillLine(0, { stockholder: d.stockholders[0], stockType: d.stockType, shares: 100 });
    await dp.fillLine(1, { stockholder: d.stockholders[1], stockType: d.stockType, shares: 100 });
    await dp.fillIssuanceDates();
    await dp.attachDocument(testInfo);
    const { ref } = await dp.save();
    const certs = await dp.printCertificates(ref);
    expect(certs, `${ref}: one print gives both certificates`).toHaveLength(2);
    expect(await dp.rowText(ref), `${ref} sent for approval`).toMatch(PENDING);
    expect(await postedState(page, d, certs), 'printed, not approved: neither certificate is posted').toEqual(all(certs, false));
    await DirectIssuePage.reviewAs(browser, 'firstApprover', ref, 'Approve', 'Approved for testing');
    expect.soft(status(await dp.rowText(ref)), `${ref}: ${NOT_AUTO}`).toBe('Approved');
    expect(await postedState(page, d, certs), 'approved, not posted yet: neither certificate is posted').toEqual(all(certs, false));
    await post(browser, ref);
    expect(status(await dp.rowText(ref)), `${ref} Posted`).toBe('Posted');
    expect(await postedState(page, d, certs), 'both certificates are posted with the transaction').toEqual(all(certs, true));
  });
});

test.describe('No posting before approval', () => {
  test('TC-564 Verify pending, returned and rejected transactions are not posted', async ({ page, browser }, testInfo) => {
    test.setTimeout(1_500_000);
    const d = data();
    const dp = new DirectIssuePage(page);
    const made: Array<{ ref: string; certificate: string; want: RegExp; user: string[] }> = [];
    for (const [action, want, user] of [[null, PENDING, []], ['Return', /^Returned$/, ['Edit', 'Print certificate(s)']], ['Reject', /^Rejected$/, []]] as const) {
      const { ref, certificate } = await dp.create(testInfo, d, { shares: 100, remarks: `TR-013 TC-564 ${action ?? 'pending'}` });
      if (action) await DirectIssuePage.reviewAs(browser, 'firstApprover', ref, action, `${action}ed for testing`);
      made.push({ ref, certificate, want, user: [...user] });
    }
    for (const m of made) {
      expect.soft(status(await dp.rowText(m.ref)), `${m.ref} status`).toMatch(m.want);
      const sto = await userActions(dp, m.ref);
      expect.soft(postingItems(sto), `${m.ref}: no Post / Reprint for the STO (${sto.join(', ')})`).toEqual([]);
      for (const item of m.user) expect.soft(sto, `${m.ref}: the STO is offered ${item}`).toContain(item);
      if (!m.user.length) expect.soft(sto, `${m.ref}: no Print certificate(s) for the STO`).not.toContain('Print certificate(s)');
      expect.soft(postingItems(await actionsAs(browser, 'firstApprover', m.ref)), `${m.ref}: no Post transaction for the First Level Approver`).toEqual([]);
    }
    expect(await postedState(page, d, made.map((m) => m.certificate)), 'none of their certificates is posted').toEqual(all(made.map((m) => m.certificate), false));
  });

  test('TC-565 Verify a transaction is not approved or posted before its certificate is printed', async ({ page, browser }, testInfo) => {
    const d = data();
    const dp = new DirectIssuePage(page);
    const { ref } = await dp.create(testInfo, d, { shares: 100, remarks: 'TR-013 TC-565 not printed', draft: true });
    expect(status(await dp.rowText(ref)), `${ref} saved, not printed`).toBe('Submitted');
    const t1 = await actionsAs(browser, 'firstApprover', ref);
    expect(postingItems(t1), `the First Level Approver cannot post it (${t1.join(', ')})`).toEqual([]);
    expect(t1.filter((i) => /Approve|Review/i.test(i)), 'the First Level Approver cannot approve it from the list').toEqual([]);
    const queued = await DirectIssuePage.asRole(browser, 'firstApprover', async (a) => a.openApproval(ref).then(() => true, () => false));
    expect(queued, `${ref} is not in the First Level Approver's Approvals before it is printed`).toBe(false);
    expect(status(await dp.rowText(ref)), `${ref} still Submitted, not Posted`).toBe('Submitted');
  });

  test('TC-566 Verify a subscription that is not fully paid is not posted', async ({ page }, testInfo) => {
    const d = data();
    const sp = new SubscriptionPage(page);
    const { ref } = await sp.create(testInfo, d, { shares: 1000, price: '1.00', paid: 250 });
    const row = await sp.rowText(ref);
    expect.soft(row, 'Not fully paid').toMatch(/Status: Not fully paid/i);
    await sp.listRow(ref).getByRole('button', { name: 'Actions' }).click();
    await page.getByRole('menuitem', { name: 'View' }).waitFor({ timeout: 8000 }).catch(() => undefined);
    const items = await page.getByRole('menuitem').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()));
    await page.keyboard.press('Escape');
    expect.soft(items, 'no Print certificate(s) for a not fully paid subscription').not.toContain('Print certificate(s)');
    expect(row, `${ref} is not Posted (Dev list: Status: Draft)`).not.toMatch(/Posted/);
  });
});

test.describe('Inquiries and reports', () => {
  // TC-567 / TC-568 (transaction history inquiry) moved to transaction-history.spec.ts (STS-50, 2026-11-23).
  // TC-569 (posted transfer in the stock certificate history inquiry) moved to certificate-history.spec.ts (STS-51, 2026-11-21).

  test('TC-570 Verify a posted transaction is included in the reports and one that is not posted is not', async ({ page, browser }, testInfo) => {
    // Reports > Direct Issue Report / Certificate Listing (STS-52, Dev 2026-11-24; the old "Transaction Reports" item is gone).
    const d = data();
    const { ref: postedRef, certificate: postedCert } = await printedAndApproved(page, browser, testInfo, d, 'TR-013 TC-570 posted');
    await post(browser, postedRef);
    const dp = new DirectIssuePage(page);
    expect(status(await dp.rowText(postedRef)), `${postedRef} posted`).toBe('Posted');
    const { ref: pendingRef, certificate: pendingCert } = await dp.create(testInfo, d, { shares: 100, remarks: 'TR-013 TC-570 not posted' });
    expect(postedCert && pendingCert, 'both certificates printed').toBeTruthy();
    const rp = new ReportsPage(page);
    const has = (rows: Record<string, unknown>[], cert: string) => rows.some((r) => Object.values(r).map(String).includes(cert));
    const range = { fromDate: '1900-01-01', toDate: new Date().toISOString().slice(0, 10), page: '0', size: '2000' };
    for (const [path, report] of [['direct-issue', 'Direct Issue Report'], ['certificate-listing', 'Certificate Listing']] as const) {
      await rp.open(path);
      expect(await rp.pickCompany(d.company), `${report}: company ${d.company} selected`).toBe(true);
      const rows = await rp.data(path, { companyCode: d.company, ...range });
      expect.soft(has(rows, postedCert), `${report}: certificate ${postedCert} of the posted ${postedRef} is included`).toBe(true);
      expect.soft(has(rows, pendingCert), `${report}: certificate ${pendingCert} of ${pendingRef} (printed, pending approval) is not included`).toBe(false);
    }
  });
});

test.describe('Amendments', () => {
  /**
   * Blocks while the Amendment type of Add a company transaction is not implemented (Dev 2026-10-30: the chip shows "Not
   * available yet"); fails when it is, so the case gets automated.
   */
  async function needAmendments(page: Page) {
    const tp = new TransactionPage(page);
    await tp.openCompanyTransaction();
    const chip = tp.formTitle.getByRole('button', { name: /^Amendment/ }).first();
    if (!(await chip.isVisible().catch(() => false))) blocked('The Amendment transaction type is not available in Dev yet (Add a company transaction offers no Amendment; TR-009)');
    await chip.click();
    await page.waitForTimeout(2000);
    const text = await tp.formTitle.innerText();
    if (/not implemented yet|Not available yet/i.test(text)) blocked('The Amendment transaction type is not implemented in Dev yet (Add a company transaction > Amendment: "Not available yet. This transaction type is not implemented yet."; TR-009)');
    throw new Error('Add a company transaction > Amendment is implemented now: automate this case against the Dev Amendment form (TR-009).');
  }

  test('TC-571 Verify an amendment is posted after its final approval without printing', async ({ page }) => {
    await needAmendments(page);
  });

  test('TC-572 Verify a posted amendment is shown in the Amendment report and one not finally approved is not', async ({ page }) => {
    await needAmendments(page);
    await needScreen(page, 'Reports', 'Transaction Reports', 'The Amendment report (TR-010 / IR-003)');
  });
});
