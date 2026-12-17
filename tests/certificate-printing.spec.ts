import { test, expect, runAsUser } from './fixtures';
import type { Browser, Page, TestInfo } from '@playwright/test';
import { CertificatePrintingPage, PRINT_MODE, PRINT_OPTIONS } from './pages/CertificatePrintingPage';
import { DirectIssuePage, PENDING } from './pages/DirectIssuePage';
import { TransactionPage } from './pages/TransactionPage';
import { VoidPage } from './pages/VoidPage';
import { AmendmentPage } from './pages/AmendmentPage';
import { SubscriptionPage } from './pages/SubscriptionPage';
import { approverAccount } from './helpers/approverRoles';
import { CompanyPage, CompanyData } from './pages/CompanyPage';
import { ShareClassesPage, StockholdersPage } from './pages/MaintenancePage';
import { RolesPage, newRoleName } from './pages/RolesPage';
import { PermissionMatrix } from './helpers/rolePermissions';
import { withRoles } from './helpers/rotateRoles';
import { openAsRole } from './helpers/roles';
import { TxData, needTx } from './helpers/transactionData';
import { ownTxData as txData, prepareTxData } from './helpers/reusableTxData';
import { blocked } from './helpers/blocked';
import { dateStamp } from './helpers/testData';

// Test titles must start with the test case ID from the dashboard so it can map results.
// Stock certificate printing (TR-017, TC-474..TC-501) and certificate number auto-assignment (TR-018, TC-522..TC-526, TC-558).
// Manual edit of a certificate number is not part of TR-018 (tester 2026-11-01: Jira STS-29), so it has no cases here.
// Dev 2026-10-29 (tests/pages/CertificatePrintingPage.ts): the certificate is printed BEFORE the approval, from the
// Direct issue list (Actions > Print certificate(s) on a Submitted direct issue); printing sends it for approval.
// The STO is the User role (mrap_test1), so the file runs on the saved User session. Each case saves its own direct issue
// of the automation's reusable company (helpers/reusableTxData.ts; TX_COMPANY / TX_STOCKHOLDERS win when set) or of a
// fresh company, without printing it.

runAsUser();
test.describe.configure({ timeout: 600_000 });
test.beforeAll(async ({ browser }) => {
  test.setTimeout(600_000);
  await prepareTxData(browser);
});

/** A saved (Submitted), not yet printed direct issue (of TX_COMPANY unless d names another company), with the list open. */
async function submittedForPrint(page: Page, testInfo: TestInfo, d: TxData, stockholder?: string) {
  const cp = new CertificatePrintingPage(page);
  const { ref } = await cp.create(testInfo, d, { stockholder, draft: true });
  await cp.openPrinting();
  return { cp, ref };
}

// Reading certificate numbers back (TR-018), Dev 2026-10-31: Settings > Certificate Numbering keeps showing Last issued "—"
// and Next number 1 after printing, and Transactions > Certificates is not available. A printed number is therefore
// checked by the next printing of the same share class (it must take the following number) and by Voiding request >
// Search Certificate, which lists a company's printed certificates ("Cert #n ... · <stock type>") before approval.
// Dev 2026-10-31: Search Certificate leaves out printed Redeemable Preferred certificates, so only Common is listed there.

/** A fresh share class has no certificates yet, so its system-assigned (next) number is 1. */
const FIRST = 1;

/** Saves a new direct issue of d's company and stock type, prints it and returns the certificate number. */
async function printOne(page: Page, testInfo: TestInfo, d: TxData) {
  const { cp, ref } = await submittedForPrint(page, testInfo, d);
  return Number((await cp.print(ref)).number);
}

/** Certificate numbers of a stock type that Voiding request > Search Certificate lists for a company (sorted). */
async function listedNumbers(page: Page, company: string, stockType: string) {
  const certs = await new VoidPage(page).voidableCertificates(company);
  return certs.filter((c) => c.stockType === stockType).map((c) => Number(c.number)).sort((a, b) => a - b);
}

/** A fresh company (deactivated by the shareEnv fixture) with Common and Preferred company share records, as TxData. */
async function freshCompany(env: { data: CompanyData; shares: ShareClassesPage }, d: TxData, other = d.otherStockType): Promise<TxData> {
  await env.shares.create(env.data.code, { stockType: d.stockType, authorized: '1000000', par: '1' });
  if (other) await env.shares.create(env.data.code, { stockType: other, authorized: '1000000', par: '1' });
  return { ...d, company: env.data.code };
}

/** A saved, unprinted direct issue of a fresh company, then a company name amendment of it (Pending 1st-Level Review). */
async function encodedThenAmended(page: Page, testInfo: TestInfo, env: { data: CompanyData; shares: ShareClassesPage }) {
  const d = await freshCompany(env, txData());
  needTx(d, { stockholders: 1 });
  const cp = new CertificatePrintingPage(page);
  const { ref } = await cp.create(testInfo, d, { draft: true });
  const ap = new AmendmentPage(page);
  const current = (await ap.company(d.company)).name;
  const amendment = await ap.submitNameChange(testInfo, d.company);
  testInfo.annotations.push({ type: 'data', description: `${ref} of ${d.company} (${current}); amendment ${amendment.ref} -> ${amendment.name}` });
  return { d, cp, ref, ap, current, amendment };
}

/** A New subscription of 1,000 shares at 1.00 (the fresh company's par value) with one payment; returns its ref and no. */
async function subscription(page: Page, testInfo: TestInfo, d: TxData, paid: number) {
  const saved = page.waitForResponse((r) => r.request().method() === 'POST' && /\/api\/subscriptions$/.test(r.url()), { timeout: 120_000 });
  const { ref } = await new SubscriptionPage(page).create(testInfo, d, { shares: 1000, price: '1.00', paid });
  const body = await (await saved).json();
  return { ref, no: String(body.subscriptionNumber) };
}

test.describe('Print start and options', () => {
  test('TC-474 Verify printing can be started for a Submitted transaction before approval', async ({ page }, testInfo) => {
    const d = txData();
    needTx(d, { company: true, stockholders: 1 });
    const { cp, ref } = await submittedForPrint(page, testInfo, d);
    expect(await cp.canStartPrint(ref), 'Actions offers Print certificate(s)').toBe(true);
    await cp.startPrint(ref);
    for (const o of PRINT_OPTIONS) await expect(cp.printOption(o), `print option ${o}`).toBeVisible();
    await cp.closeOptions();
  });

  test('TC-475 Verify printing is offered only for Submitted transactions', async ({ page, browser }, testInfo) => {
    test.setTimeout(1_800_000);
    const d = txData();
    needTx(d, { company: true, stockholders: 1 });
    const dp = new DirectIssuePage(page);
    const pending = (await dp.create(testInfo, d)).ref;
    const approved = (await DirectIssuePage.approved(page, browser, testInfo, d)).ref;
    const returned = (await dp.create(testInfo, d)).ref;
    await DirectIssuePage.reviewAs(browser, 'firstApprover', returned, 'Return', 'Returned for correction');
    const rejected = (await dp.create(testInfo, d)).ref;
    await DirectIssuePage.reviewAs(browser, 'firstApprover', rejected, 'Reject', 'Rejected for testing');
    const posted = (await DirectIssuePage.posted(page, browser, testInfo, d)).ref;
    const cp = new CertificatePrintingPage(page);
    for (const [status, ref] of [['Pending 1st-Level Review', pending], ['Approved', approved], ['Returned', returned], ['Rejected', rejected]]) {
      expect.soft(await cp.canStartPrint(ref), `${status} (${ref}): Print certificate(s) is not offered`).toBe(false);
    }
    const postedActions = await cp.menuActions(posted);
    expect.soft(postedActions.some((n) => /^Print certificate/i.test(n)), `Posted (${posted}): no Print certificate(s)`).toBe(false);
    expect.soft(postedActions.some((n) => /^Reprint certificate/i.test(n)), `Posted (${posted}): Reprint certificate(s) instead`).toBe(true);
  });

  test('TC-476 Verify the print options Pre-printed form and System template are offered', async ({ page }, testInfo) => {
    const d = txData();
    needTx(d, { company: true, stockholders: 1 });
    const { cp, ref } = await submittedForPrint(page, testInfo, d);
    await cp.startPrint(ref);
    await cp.chooseOption('Pre-printed form');
    expect(await cp.isSelected(cp.printOption('Pre-printed form')), 'Pre-printed form selected').toBe(true);
    await cp.chooseOption('System template');
    expect(await cp.isSelected(cp.printOption('System template')), 'System template selected').toBe(true);
    expect(await cp.isSelected(cp.printOption('Pre-printed form')), 'exactly one can be selected').toBe(false);
    await cp.closeOptions();
  });

  test('TC-477 Verify closing the print options does not print or log a certificate', async ({ page }, testInfo) => {
    const d = txData();
    needTx(d, { company: true, stockholders: 1 });
    const { cp, ref } = await submittedForPrint(page, testInfo, d);
    let printed = false;
    page.on('request', (r) => { if (r.method() === 'POST' && /\/certificates\/print$/.test(r.url())) printed = true; });
    await cp.startPrint(ref);
    await cp.closeOptions();
    expect(printed, 'nothing is printed').toBe(false);
    expect(await cp.rowText(ref), 'the transaction stays Submitted (not sent for approval)').toMatch(/Submitted/);
    expect(await cp.canStartPrint(ref), 'it can still be printed (no certificate number assigned)').toBe(true);
  });
});

test.describe('Pre-printed form', () => {
  test('TC-478 Verify the pre-printed form preview is pre-filled with company and stockholder details', async ({ page }, testInfo) => {
    const d = txData();
    needTx(d, { company: true, stockholders: 1 });
    const { cp, ref } = await submittedForPrint(page, testInfo, d);
    await cp.startPrint(ref);
    await cp.chooseOption('Pre-printed form');
    const { data, request } = await cp.preview();
    expect(request.mode, 'pre-printed form preview').toBe(PRINT_MODE['Pre-printed form']);
    await cp.closePrint();
    expect(data.companyName, 'company details').toBeTruthy();
    // The direct issue row shows the stockholder as "<name>, <code>"; the certificate the name part of it.
    expect(await cp.rowText(ref), 'stockholder name').toContain(data.holderName);
    expect(data.shares, 'number of shares').toBe(100);
    expect(data.stockType, 'type of shares').toBe(d.stockType);
  });

  test('TC-479 Verify the pre-printed form print lines up with the pre-printed stock paper', async () => {
    blocked('Manual check: needs a printer loaded with the pre-printed stock certificate paper to compare the printed positions; it cannot be automated');
  });

  test('TC-480 Verify fields can be edited in the pre-printed form preview and the edits are printed', async ({ page }, testInfo) => {
    const d = txData();
    needTx(d, { company: true, stockholders: 1 });
    const { cp, ref } = await submittedForPrint(page, testInfo, d);
    await cp.startPrint(ref);
    await cp.chooseOption('Pre-printed form');
    // TR-017 AC3: an editable preview. Dev 2026-10-29: the certificate details are read-only and the preview is view-only.
    const editable = await cp.infoEditable();
    await cp.closeOptions();
    expect(editable, 'the certificate details (e.g. Stockholder name) can be edited before printing').toBe(true);
  });
});

test.describe('System template', () => {
  test('TC-481 Verify the system template preview is pre-filled with company and stockholder details', async ({ page }, testInfo) => {
    const d = txData();
    needTx(d, { company: true, stockholders: 1 });
    const { cp, ref } = await submittedForPrint(page, testInfo, d);
    await cp.startPrint(ref);
    await cp.chooseOption('System template');
    const { data, request } = await cp.preview();
    expect(request.mode, 'system template preview').toBe(PRINT_MODE['System template']);
    await cp.closePrint();
    expect(data.companyName, 'company details').toBeTruthy();
    expect(await cp.rowText(ref), 'stockholder details').toContain(data.holderName);
    expect(data.shares, 'number of shares').toBe(100);
  });

  test('TC-482 Verify President and Corporate Secretary are auto-filled on the system template', async ({ page, shareEnv }, testInfo) => {
    const d = await freshCompany(shareEnv, txData());
    needTx(d, { stockholders: 1 });
    const { cp, ref } = await submittedForPrint(page, testInfo, d);
    await cp.startPrint(ref);
    await cp.chooseOption('System template');
    const { data } = await cp.preview();
    expect(data.presidentName, 'President from the Company Profile').toBe(shareEnv.data.president);
    expect(data.corporateSecretaryName, 'Corporate Secretary from the Company Profile').toBe(shareEnv.data.corporateSecretary);
    await cp.closePrint();
  });

  test('TC-483 Verify fields can be edited in the system template preview and the edits are printed', async ({ page }, testInfo) => {
    const d = txData();
    needTx(d, { company: true, stockholders: 1 });
    const { cp, ref } = await submittedForPrint(page, testInfo, d);
    await cp.startPrint(ref);
    await cp.chooseOption('System template');
    // TR-017 AC4: an editable preview. Dev 2026-10-29: the certificate details are read-only and the preview is view-only.
    const editable = await cp.infoEditable();
    await cp.closeOptions();
    expect(editable, 'the certificate details (e.g. Stockholder name) can be edited before printing').toBe(true);
  });
});

test.describe('Officer names', () => {
  /** The names a signatory field offers to select (Dev 2026-10-29: none, it is a text field). */
  async function officerNames(page: Page, testInfo: TestInfo, field: 'presidentField' | 'secretaryField') {
    const d = txData();
    needTx(d, { company: true, stockholders: 1 });
    const { cp, ref } = await submittedForPrint(page, testInfo, d);
    await cp.startPrint(ref);
    await cp.chooseOption('System template');
    // Dev 2026-10-29: the name is a text field filled in from the company's officers ("Auto-fills from role, or type a name").
    const names = await cp.optionsOf(cp[field]).catch(() => [] as string[]);
    await cp.closeOptions();
    return names;
  }

  test('TC-484 Verify the President name can be selected from a dropdown list', async ({ page }, testInfo) => {
    expect((await officerNames(page, testInfo, 'presidentField')).length, 'a dropdown list of President names').toBeGreaterThan(0);
  });

  test('TC-485 Verify the Corporate Secretary name can be selected from a dropdown list', async ({ page }, testInfo) => {
    expect((await officerNames(page, testInfo, 'secretaryField')).length, 'a dropdown list of Corporate Secretary names').toBeGreaterThan(0);
  });

  test('TC-486 Verify the selected President and Corporate Secretary are printed on the certificate', async ({ page }, testInfo) => {
    const d = txData();
    needTx(d, { company: true, stockholders: 1 });
    const { cp, ref } = await submittedForPrint(page, testInfo, d);
    await cp.startPrint(ref);
    await cp.chooseOption('System template');
    const president = (await cp.optionsOf(cp.presidentField).catch(() => [] as string[])).at(-1);
    const secretary = (await cp.optionsOf(cp.secretaryField).catch(() => [] as string[])).at(-1);
    if (!president || !secretary) {
      await cp.closeOptions();
      expect(president && secretary, 'the President and Corporate Secretary dropdowns offer names to select').toBeTruthy();
    }
    await cp.choose(cp.presidentField, president!);
    await cp.choose(cp.secretaryField, secretary!);
    const { data } = await cp.preview();
    expect(data.presidentName, 'preview: selected President').toBe(president);
    expect(data.corporateSecretaryName, 'preview: selected Corporate Secretary').toBe(secretary);
    const { request } = await cp.printNow();
    expect(request.signatories?.map((s) => s.name), 'printed with the selected names').toEqual(expect.arrayContaining([president, secretary]));
    await cp.closePrint();
  });
});

test.describe('Master data', () => {
  test('TC-487 Verify an approved company name amendment is shown on the certificate', async ({ page, browser, shareEnv }, testInfo) => {
    // A name amendment of a fresh company, approved by the Team Leader (1st level posts it, tester 2026-11-25) after encoding.
    const { d, cp, ref, ap, amendment } = await encodedThenAmended(page, testInfo, shareEnv);
    const approver = await approverAccount(browser, 'firstApprover');
    const r = await AmendmentPage.asRole(browser, approver, (a) => a.decideOn(amendment.ref, 'Approve', 'Approved for testing'));
    expect(r.status, `${amendment.ref} is Posted after the approval`).toMatch(/Posted|Approved/i);
    expect((await ap.company(d.company)).name, 'the company has the amended name').toBe(amendment.name);
    await cp.startPrint(ref);
    await cp.chooseOption('System template');
    const { data } = await cp.preview();
    expect(data.companyName, 'the amended and approved company name').toBe(amendment.name);
    await cp.closePrint();
  });

  test('TC-488 Verify a stockholder detail changed after encoding is shown on the certificate', async ({ page, ownedStockholder }, testInfo) => {
    const d = txData();
    needTx(d, { company: true });
    const cp = new CertificatePrintingPage(page);
    const { ref } = await cp.create(testInfo, d, { stockholder: ownedStockholder.code, draft: true });
    // The stockholder name is what the certificate shows (the address is not on it).
    const sp = new StockholdersPage(page);
    await sp.openTab();
    await sp.search(ownedStockholder.code);
    await sp.rowAction(ownedStockholder.code, 'Edit');
    const name = `${ownedStockholder.data.name} Jr ${dateStamp().slice(-4)}`;
    await sp.fillForm({ name });
    await sp.save();
    await cp.startPrint(ref);
    await cp.chooseOption('System template');
    const { data } = await cp.preview();
    expect(data.holderName, 'the current stockholder name').toContain(name);
    await cp.closePrint();
  });

  test('TC-489 Verify an amendment that is not approved yet is not used on the certificate', async ({ page, shareEnv }, testInfo) => {
    const { cp, ref, current, amendment } = await encodedThenAmended(page, testInfo, shareEnv);
    await cp.startPrint(ref);
    await cp.chooseOption('System template');
    const { data } = await cp.preview();
    expect(data.companyName, 'the current approved company name').toBe(current);
    expect(data.companyName, `not the pending amended name (${amendment.ref})`).not.toBe(amendment.name);
    await cp.closePrint();
  });

  test('TC-490 Verify an updated President and Corporate Secretary in the Company Profile are used at print time', async ({ page, shareEnv }, testInfo) => {
    const d = await freshCompany(shareEnv, txData());
    needTx(d, { stockholders: 1 });
    const cp = new CertificatePrintingPage(page);
    const { ref } = await cp.create(testInfo, d, { draft: true });
    const co = new CompanyPage(page);
    await co.openCompanies();
    await co.search(shareEnv.data.code);
    const president = `Ramon Garcia ${dateStamp().slice(-4)}`;
    const secretary = `Lourdes Tan ${dateStamp().slice(-4)}`;
    await co.edit(shareEnv.data.code, { 9: president, 10: secretary });
    await cp.startPrint(ref);
    await cp.chooseOption('System template');
    const { data } = await cp.preview();
    expect(data.presidentName, 'updated President').toBe(president);
    expect(data.corporateSecretaryName, 'updated Corporate Secretary').toBe(secretary);
    await cp.closePrint();
  });
});

test.describe('Print guardrail', () => {
  // A subscription certificate is issued and printed through a Fully Paid Subscription direct issue (Dev 2026-11-24, E2E-003):
  // the subscription itself has no Print action, and only a fully paid, approved one is offered as the Source subscription.
  test('TC-491 Verify printing is blocked for a subscription that is not fully paid', async ({ page, shareEnv }, testInfo) => {
    const d = await freshCompany(shareEnv, txData());
    needTx(d, { stockholders: 1 });
    const s = await subscription(page, testInfo, d, 400);
    const dp = new DirectIssuePage(page);
    await dp.openForm();
    await dp.chooseCompany(d.company);
    // The fresh company has no fully paid subscription, so the form shows no source picker: the offered list is read from
    // the reply chooseKind returns (as in E2E-003).
    const sources = (await dp.chooseKind('Fully Paid Subscription')) as Array<{ subscriptionNumber?: string; refNumber?: string }>;
    expect(sources.some((x) => x.refNumber === s.ref || String(x.subscriptionNumber) === s.no), `the not fully paid subscription no. ${s.no} (${s.ref}) is not offered as a source`).toBe(false);
    await dp.cancel();
  });

  test('TC-492 Verify printing is allowed once the subscription is fully paid and approved', async ({ page, browser, shareEnv }, testInfo) => {
    const d = await freshCompany(shareEnv, txData());
    needTx(d, { stockholders: 1 });
    const s = await subscription(page, testInfo, d, 1000);
    await new SubscriptionPage(page).submitForApproval(s.ref);
    await TransactionPage.reviewAs(browser, await approverAccount(browser, 'firstApprover'), s.ref, 'Approve', 'Approved for testing');
    const cp = new CertificatePrintingPage(page);
    await cp.prepare(testInfo, d, { kind: 'Fully Paid Subscription', source: s.no, remarks: `TR-017 TC-492 ${s.ref}` });
    const { ref } = await cp.save();
    await cp.openPrinting();
    expect(await cp.canStartPrint(ref), `${ref} (from ${s.ref}) offers Print certificate(s)`).toBe(true);
    await cp.startPrint(ref);
    for (const o of PRINT_OPTIONS) await expect(cp.printOption(o), `print option ${o}`).toBeVisible();
    await cp.closeOptions();
  });

  test('TC-493 Verify printing is blocked while only the first level approval is done', async () => {
    blocked('Printing comes before the approval since 2026-10-29 (TR-017 AC7 reworded): a two-level transaction is printed when Submitted, so this case needs to be reviewed against the new flow');
  });

  test('TC-494 Verify a Direct Issue is printed before its first level approval', async ({ page, browser }, testInfo) => {
    const d = txData();
    needTx(d, { company: true, stockholders: 1 });
    const { cp, ref } = await submittedForPrint(page, testInfo, d);
    await cp.print(ref);
    expect(await cp.rowText(ref), 'after printing: Pending 1st-Level Review').toMatch(PENDING);
    await DirectIssuePage.reviewAs(browser, 'firstApprover', ref, 'Approve', 'Approved for testing');
    expect(await cp.rowText(ref), 'after the first level approval: Approved').toMatch(/Approved/);
    const second = await TransactionPage.asRole(browser, 'secondApprover', (tp) => tp.actionsOf(ref).catch(() => [] as string[]));
    expect(second.filter((n) => /^(Approve|Endorse|Return|Reject)/i.test(n)), 'nothing to approve for the Second Level Approver').toEqual([]);
  });
});

test.describe('Print log', () => {
  test('TC-495 Verify a printed certificate is logged with the date and time and the user', async ({ page }, testInfo) => {
    const d = txData();
    needTx(d, { company: true, stockholders: 1 });
    const { cp, ref } = await submittedForPrint(page, testInfo, d);
    await cp.print(ref);
    const log = await cp.printLogText(ref);
    expect(log, 'the print is logged').toMatch(/Print/i);
    expect(log, 'with the date').toMatch(new RegExp(String(new Date().getFullYear())));
    expect(log, 'and the time').toMatch(/\d{1,2}:\d{2}/);
    expect(log, 'and the user (User role account)').toMatch(/virgelio\.santos_actionlabs\+admin|mrap_test1|Virgelio Santos/i);
  });

  test('TC-496 Verify the transaction status changes from Submitted to Pending 1st-Level Review after printing', async ({ page }, testInfo) => {
    const d = txData();
    needTx(d, { company: true, stockholders: 1 });
    const { cp, ref } = await submittedForPrint(page, testInfo, d);
    expect(await cp.rowText(ref)).toMatch(/Submitted/);
    await cp.startPrint(ref);
    const { number } = await cp.printNow();
    await expect(cp.printDialog.getByText(new RegExp(`Certificate number\\s*${number}`)).first(), `the dialog shows certificate number ${number}`).toBeVisible();
    await expect(cp.printButton, 'Print is disabled').toBeDisabled();
    await cp.closePrint();
    expect(await cp.rowText(ref), 'status Pending 1st-Level Review').toMatch(PENDING);
  });

  test('TC-497 Verify the print option used is recorded in the print log', async ({ page }, testInfo) => {
    const d = txData();
    needTx(d, { company: true, stockholders: 1 });
    const first = await submittedForPrint(page, testInfo, d);
    const second = await submittedForPrint(page, testInfo, d);
    expect((await first.cp.print(first.ref, 'Pre-printed form')).request.mode).toBe(PRINT_MODE['Pre-printed form']);
    expect((await second.cp.print(second.ref, 'System template')).request.mode).toBe(PRINT_MODE['System template']);
    expect(await first.cp.printLogText(first.ref), 'first: Pre-printed form').toMatch(/Pre-printed form/i);
    expect(await second.cp.printLogText(second.ref), 'second: System template').toMatch(/System template/i);
  });

  test('TC-498 Verify no notification is sent when a certificate is printed', async ({ page, browser }, testInfo) => {
    const d = txData();
    needTx(d, { company: true, stockholders: 1 });
    const { cp, ref } = await submittedForPrint(page, testInfo, d);
    const count = (text: string) => text.split(ref).length - 1;
    const before = {
      sto: count(await cp.notificationsText()),
      second: count(await TransactionPage.notificationsOf(browser, 'secondApprover')),
    };
    await cp.print(ref);
    await cp.openPrinting();
    expect(count(await cp.notificationsText()), 'STO: no new notification').toBe(before.sto);
    expect(count(await TransactionPage.notificationsOf(browser, 'secondApprover')), 'Second Level Approver: no new notification').toBe(before.second);
    const teamLeader = await TransactionPage.notificationsOf(browser, 'firstApprover');
    const forRef = teamLeader.split('\n').filter((l) => l.includes(ref)).join('\n');
    expect(forRef, 'Team Leader: the submission notification').toMatch(/approv|review/i);
    expect(forRef, 'Team Leader: nothing about the printing itself').not.toMatch(/print/i);
  });
});

test.describe('Access control', () => {
  // Roles are made as Admin; the printing permission name is a guess until Role Management lists it (TR-017 AC9).
  test.use({ storageState: '.auth/user.json' });
  const PRINTING: PermissionMatrix = { Certificates: ['List', 'View', 'Add'], Transactions: ['List', 'View'] }; // Certificates Add = "Print/issue certificates"

  /** A saved (Submitted) direct issue made by the User account in its own browser context. */
  async function submittedAsUser(browser: Browser, testInfo: TestInfo, d: TxData) {
    const user = await openAsRole(browser, 'user');
    try {
      return (await new DirectIssuePage(user.page).create(testInfo, d, { draft: true })).ref;
    } finally {
      await user.close();
    }
  }

  async function viewerCanPrint(browser: Browser, ref: string) {
    const viewer = await openAsRole(browser, 'viewer');
    try {
      return await new CertificatePrintingPage(viewer.page).canStartPrint(ref).catch(() => false);
    } finally {
      await viewer.close();
    }
  }

  async function newPrintRole(page: Page) {
    const rp = new RolesPage(page);
    const name = newRoleName('certprint');
    await rp.openRoles();
    await rp.create({ name, description: 'TR-017 automation (certificate printing access)', permissions: PRINTING });
    return name;
  }

  test('TC-499 Verify a user whose role grants the printing permission can print certificates', async ({ page, browser, roleCleanup }, testInfo) => {
    void roleCleanup;
    const d = txData();
    needTx(d, { company: true, stockholders: 1 });
    const ref = await submittedAsUser(browser, testInfo, d);
    const name = await newPrintRole(page);
    await withRoles(page, 'viewer', [name], async ({ refused }) => {
      expect(refused ?? '', 'the custom role can be assigned').toBe('');
      expect(await viewerCanPrint(browser, ref), 'the test user can start printing').toBe(true);
    });
  });

  test('TC-500 Verify a user without the printing permission cannot print certificates', async ({ browser }, testInfo) => {
    const d = txData();
    needTx(d, { company: true, stockholders: 1 });
    const ref = await submittedAsUser(browser, testInfo, d);
    expect(await viewerCanPrint(browser, ref), 'the Viewer is not offered printing').toBe(false);
  });

  test('TC-501 Verify removing the printing permission from a role removes access to printing', async ({ page, browser, roleCleanup }, testInfo) => {
    void roleCleanup;
    const d = txData();
    needTx(d, { company: true, stockholders: 1 });
    const ref = await submittedAsUser(browser, testInfo, d);
    const name = await newPrintRole(page);
    await withRoles(page, 'viewer', [name], async () => {
      expect(await viewerCanPrint(browser, ref), 'before: printing can be started').toBe(true);
      const rp = new RolesPage(page);
      await rp.openRoles();
      await rp.editPermissions(name, { Certificates: ['Add'] }); // each click toggles: unticks Print/issue
      expect(await viewerCanPrint(browser, ref), 'after: printing is no longer offered').toBe(false);
    });
  });
});

test.describe('Certificate number assignment', () => {
  test('TC-522 Verify the system assigns the next certificate number of the share class when a certificate is printed', async ({ page, shareEnv }, testInfo) => {
    const d = await freshCompany(shareEnv, txData());
    needTx(d, { stockholders: 1 });
    const n = await printOne(page, testInfo, d);
    const { cp, ref } = await submittedForPrint(page, testInfo, d);
    const { number } = await cp.print(ref);
    expect(Number(number), `the next ${d.stockType} certificate gets ${n} + 1`).toBe(n + 1);
    expect(await listedNumbers(page, d.company, d.stockType), 'Voiding request > Search Certificate lists both numbers').toEqual([n, n + 1]);
  });

  test('TC-523 Verify the first certificate printed for a new share class gets number 1', async ({ page, shareEnv }, testInfo) => {
    const d = await freshCompany(shareEnv, txData(), '');
    needTx(d, { stockholders: 1 });
    expect(await listedNumbers(page, d.company, d.stockType), 'new share class: no certificates listed').toEqual([]);
    expect(await printOne(page, testInfo, d), 'the first certificate gets number 1').toBe(1);
    expect(await listedNumbers(page, d.company, d.stockType), 'Search Certificate lists Cert #1').toEqual([1]);
    expect(await printOne(page, testInfo, d), 'the next certificate of the share class gets number 2').toBe(2);
  });

  test("TC-524 Verify printing under one share class does not change the other share classes' numbering", async ({ page, shareEnv }, testInfo) => {
    const d = await freshCompany(shareEnv, txData());
    needTx(d, { stockholders: 1 });
    const other = { ...d, stockType: d.otherStockType };
    const p = await printOne(page, testInfo, other);
    expect(await printOne(page, testInfo, d), `${d.stockType} starts its own sequence`).toBe(FIRST);
    expect(await printOne(page, testInfo, other), `${d.otherStockType} continues at ${p} + 1 (not moved by the ${d.stockType} printing)`).toBe(p + 1);
    expect(await listedNumbers(page, d.company, d.stockType), `Search Certificate: one ${d.stockType} certificate`).toEqual([FIRST]);
  });

  test("TC-525 Verify printing for one company does not change another company's numbering of the same stock type", async ({ page, shareEnv }, testInfo) => {
    // Company B is the automation's reusable company (it already has certificates); company A is a fresh company.
    const b = txData();
    needTx(b, { company: true, stockholders: 1 });
    const a = await freshCompany(shareEnv, b, '');
    const before = await printOne(page, testInfo, b);
    expect(await printOne(page, testInfo, a), 'company A: its own sequence starts at 1').toBe(FIRST);
    expect(await printOne(page, testInfo, b), `company B continues at ${before} + 1 (not moved by company A)`).toBe(before + 1);
    expect(await listedNumbers(page, a.company, a.stockType), 'Search Certificate: company A lists only its own certificate').toEqual([FIRST]);
  });

  test('TC-526 Verify consecutive certificates of the same share class get consecutive numbers', async ({ page, shareEnv }, testInfo) => {
    test.setTimeout(1_200_000);
    const d = await freshCompany(shareEnv, txData(), '');
    needTx(d, { stockholders: 1 });
    const cp = new CertificatePrintingPage(page);
    const refs: string[] = [];
    for (let i = 0; i < 3; i++) refs.push((await cp.create(testInfo, d, { draft: true })).ref);
    const numbers: number[] = [];
    for (const ref of refs) numbers.push(Number((await cp.print(ref)).number));
    const n = numbers[0];
    expect(numbers, 'n, n+1, n+2').toEqual([n, n + 1, n + 2]);
    expect(await listedNumbers(page, d.company, d.stockType), 'Search Certificate lists n, n+1, n+2 once each').toEqual(numbers);
    expect(await printOne(page, testInfo, d), 'the next certificate gets n+3').toBe(n + 3);
  });

  test('TC-558 Verify two certificates of the same share class printed at the same time get different numbers', async ({ page, browser, shareEnv }, testInfo) => {
    test.setTimeout(1_200_000);
    const d = await freshCompany(shareEnv, txData(), '');
    needTx(d, { stockholders: 1 });
    const cp = new CertificatePrintingPage(page);
    const refA = (await cp.create(testInfo, d, { draft: true })).ref;
    const refB = (await cp.create(testInfo, d, { draft: true })).ref;
    let numbers: number[] = [];
    // A second User session (own browser context) prints the other direct issue at the same moment.
    const other = await openAsRole(browser, 'user');
    try {
      const cpB = new CertificatePrintingPage(other.page);
      await cp.openPrinting();
      await cpB.openPrinting();
      await cp.startPrint(refA);
      await cpB.startPrint(refB);
      const [a, b] = await Promise.all([cp.printNow(), cpB.printNow()]);
      await cp.closePrint();
      await cpB.closePrint();
      numbers = [Number(a.number), Number(b.number)].sort((x, y) => x - y);
      expect(numbers, 'n and n+1 (in either order), never the same number').toEqual([FIRST, FIRST + 1]);
    } finally {
      await other.close();
    }
    expect(await listedNumbers(page, d.company, d.stockType), 'Search Certificate lists n and n+1 once each').toEqual(numbers);
    expect(await printOne(page, testInfo, d), 'the next certificate gets n+2').toBe(FIRST + 2);
  });
});
