import fs from 'node:fs';
import type { Browser, Page, TestInfo } from '@playwright/test';
import { test, expect, runAsUser } from './fixtures';
import { STORAGE_STATE } from '../playwright.config';
import { AppShell } from './pages/AppShell';
import { DirectIssuePage } from './pages/DirectIssuePage';
import { VoidPage, VOID_MESSAGES } from './pages/VoidPage';
import { AuditTrailPage } from './pages/AuditTrailPage';
import { TransactionPage, notificationsFor, textOf } from './pages/TransactionPage';
import { TxData, needTx } from './helpers/transactionData';
import { ownTxData as txData, prepareTxData } from './helpers/reusableTxData';
import { blocked } from './helpers/blocked';

// Test titles must start with the test case ID from the dashboard so it can map results.
// Stock certificate voiding request & approval (user story TR-014, Jira STS-44, cases TC-589..TC-632; TC-515 of SL-007 is
// in review.spec.ts). The requester is the User role (mrap_test1), so the file runs on the saved User session; the Team
// Leader is the First Level Approver (mrap_test2), the Attorney the Second Level Approver (mrap_test3).
// How Dev works (rebuilt, seen 2026-11-10, tests/pages/VoidPage.ts): Transactions > Add a transaction > Certificates >
// Voiding; Void saves the request and sends it to the Team Leader by itself (VOID-000152, Pending - Team Leader); the Team
// Leader approves (Pending - Attorney), the Attorney approves (Voided; the certificate leaves the voidable list).
// Posted certificates come from direct issues of the reusable test company (printed, approved, posted: since 2026-10-29
// printing comes before the approval). Form-only cases share one posted certificate that is never voided (.auth/void-form-cert.json);
// every case that submits a request makes its own.

runAsUser();
test.describe.configure({ timeout: 900_000 });
test.beforeAll(async ({ browser }) => {
  test.setTimeout(600_000);
  await prepareTxData(browser);
});

const REMARKS = 'Pre-printed error';
const FORM_CERT = '.auth/void-form-cert.json';
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const certItem = (no: string, stockType: string) => new RegExp(`^Cert #${no} .*· ${stockType} `);

interface Cert { company: string; ref: string; certificate: string; stockType: string }

function data(): TxData {
  const d = txData();
  needTx(d, { company: true, stockholders: 1 });
  return d;
}

/** A new posted certificate of the reusable company (direct issue approved, printed and posted). */
async function postedCert(page: Page, browser: Browser, testInfo: TestInfo, d = data(), shares = 100): Promise<Cert> {
  const { ref, certificate } = await DirectIssuePage.posted(page, browser, testInfo, d, { shares });
  return { company: d.company, ref, certificate, stockType: d.stockType };
}

/** The posted certificate the form-only cases look up (never voided); made again when it is no longer offered. */
async function formCert(page: Page, browser: Browser, testInfo: TestInfo): Promise<Cert> {
  const d = data();
  try {
    const saved = JSON.parse(fs.readFileSync(FORM_CERT, 'utf8')) as Cert;
    if (saved.company === d.company) {
      const vp = new VoidPage(page);
      await vp.openForm();
      await vp.chooseCompany(saved.company);
      const { names } = await vp.certificateList(saved.certificate);
      await vp.closeForm();
      if (names.some((n) => certItem(saved.certificate, saved.stockType).test(n))) return saved;
    }
  } catch { /* none yet */ }
  const cert = await postedCert(page, browser, testInfo, d);
  fs.mkdirSync('.auth', { recursive: true });
  fs.writeFileSync(FORM_CERT, JSON.stringify(cert, null, 2));
  return cert;
}

/** A void request for a new posted certificate, sent to the Team Leader. */
async function pendingVoid(page: Page, browser: Browser, testInfo: TestInfo) {
  const cert = await postedCert(page, browser, testInfo);
  const vp = new VoidPage(page);
  const ref = await vp.requestAndSend({ company: cert.company, certificate: cert.certificate, stockType: cert.stockType, remarks: REMARKS });
  return { vp, cert, ref };
}

/** The voidable certificates of the company that match query (Search Certificate entries). */
async function voidable(vp: VoidPage, company: string, query: string) {
  await vp.openForm();
  await vp.chooseCompany(company);
  const { names } = await vp.certificateList(query);
  await vp.closeForm();
  return names;
}

// List statuses (Dev 2026-11-10): Pending - Team Leader -> Pending - Attorney -> Voided (earlier: Pending 1st-Level Review,
// Pending 2nd-Level Review, Posted).
const PENDING_1 = /Pending - Team Leader|Pending 1st-Level Review/i;
const VOIDED = /Voided/;
const statusOf = (row: string) => row.match(/Status: ([^"']+?)(?= View|["']|$)/)?.[1]?.trim() ?? row;
const approve = (browser: Browser, role: 'firstApprover' | 'secondApprover', ref: string) =>
  TransactionPage.reviewAs(browser, role, ref, 'Approve', role === 'firstApprover' ? 'Endorsed for testing' : 'Approved for testing');
const inApprovals = (browser: Browser, role: 'firstApprover' | 'secondApprover', ref: string) =>
  TransactionPage.asRole(browser, role, async (tp) => {
    await tp.approvalsMenu.click();
    await tp.page.waitForTimeout(3000);
    return tp.page.getByRole('row', { name: new RegExp(ref) }).first().isVisible().catch(() => false);
  });

test.describe('Void Request Form', () => {
  test('TC-589 Verify the Void Date defaults to today and can be changed with the date selector', async ({ page }) => {
    const vp = new VoidPage(page);
    await vp.openForm();
    const today = new Date();
    await expect(vp.voidDate, 'Void Date defaults to today').toHaveAccessibleName(iso(today));
    // No rule on the Void Date (BRD, Jira STS-44; tester 2026-10-29): a past and a future date of the month can be picked.
    const lastDay = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate();
    const days = [-1, 1].filter((n) => today.getDate() + n >= 1 && today.getDate() + n <= lastDay);
    for (const n of days) {
      const other = new Date(today);
      other.setDate(today.getDate() + n);
      await vp.voidDate.click();
      const picker = page.getByRole('dialog').last();
      const day = picker.getByRole('button', { name: new RegExp(`^${other.getDate()}, `) }).first();
      const what = n < 0 ? 'past' : 'future';
      if (!(await day.isEnabled({ timeout: 5000 }).catch(() => false))) {
        expect.soft(false, `the date selector offers the ${what} date ${iso(other)}`).toBe(true);
        await picker.getByRole('button', { name: 'Cancel' }).click();
        continue;
      }
      await day.click();
      await picker.getByRole('button', { name: 'OK' }).click();
      await page.waitForTimeout(800);
      await expect.soft(vp.form.getByRole('button', { name: iso(other) }), `Void Date set to the picked ${what} date`).toBeVisible();
    }
  });

  test('TC-590 Verify Company Name is auto-filled when a Company Code is selected', async ({ page }) => {
    const d = data();
    const vp = new VoidPage(page);
    await vp.openForm();
    expect(await vp.companyNameText(), 'Company Name is empty before a company is chosen').toMatch(/^(—|-|)$/);
    const typed = d.company.slice(0, Math.max(4, Math.ceil(d.company.length / 2)));
    const suggestions = await vp.companySuggestions(typed);
    const match = suggestions.find((s) => s.startsWith(`${d.company} · `));
    expect(match, `the Company Code search lists ${d.company} (typed "${typed}"): ${suggestions.join(' | ')}`).toBeTruthy();
    await page.getByRole('button', { name: match! }).last().click();
    await page.waitForTimeout(2500);
    expect(await vp.companyNameText(), 'Company Name = the company\'s name').toBe(match!.split(' · ')[1]);
  });

  test('TC-591 Verify only one Void Option can be selected per transaction', async ({ page }) => {
    const d = data();
    const vp = new VoidPage(page);
    await vp.openForm();
    await expect(vp.option('Specific Document'), 'Specific document option').toBeVisible();
    await expect(vp.option('Batch'), 'Batch option (batch posting by reference no.)').toHaveAccessibleName(/^Batch Void a batch posting/);
    await vp.chooseCompany(d.company);
    // The chosen radio card is only drawn: its lookup is the one enabled.
    await vp.chooseOption('Batch');
    await expect(vp.referenceField, 'Batch selected: Reference no. enabled').toBeEnabled();
    await expect(vp.certificateField, 'Batch selected: Certificate no. disabled').toBeDisabled();
    await vp.chooseOption('Specific Document');
    await expect(vp.certificateField, 'Specific Document selected: Certificate no. enabled').toBeEnabled();
    await expect(vp.referenceField, 'Specific Document selected: Reference no. disabled (Batch cleared)').toBeDisabled();
  });
});

test.describe('Void Option Lookups', () => {
  test('TC-592 Verify the Reference no. and Certificate no. search are disabled by default', async ({ page }) => {
    const vp = new VoidPage(page);
    await vp.openForm();
    await expect(vp.certificateField, 'Certificate no.').toBeDisabled();
    await expect(vp.referenceField, 'Reference no.').toBeDisabled();
    await expect(vp.searchCertificate, 'no Search Certificate button yet').toHaveCount(0);
    await expect(vp.searchReference, 'no Search Batch Reference button yet').toHaveCount(0);
  });

  test('TC-594 Verify the Reference no. search is enabled only when Batch is selected', async ({ page, browser }, testInfo) => {
    const cert = await formCert(page, browser, testInfo);
    const vp = new VoidPage(page);
    await vp.openForm();
    await vp.chooseCompany(cert.company);
    await vp.chooseOption('Batch');
    await expect(vp.searchReference, 'Search Batch Reference enabled').toBeVisible();
    await expect(vp.certificateField, 'Certificate no. stays disabled').toBeDisabled();
    const { names } = await vp.referenceList(cert.ref);
    expect(names.some((n) => n.startsWith(`${cert.ref} `)), `the company's references list ${cert.ref}: ${names.join(' | ')}`).toBe(true);
    expect.soft(names.length, `each reference is listed once: ${names.join(' | ')}`).toBe(new Set(names.map((n) => n.split(' ')[0])).size);
  });

  test('TC-596 Verify the Certificate no. search is enabled only when Specific Document is selected', async ({ page, browser }, testInfo) => {
    const cert = await formCert(page, browser, testInfo);
    const vp = new VoidPage(page);
    await vp.openForm();
    await vp.chooseCompany(cert.company);
    await vp.chooseOption('Specific Document');
    await expect(vp.searchCertificate, 'Search Certificate enabled').toBeVisible();
    await expect(vp.referenceField, 'Reference no. stays disabled').toBeDisabled();
    const { names } = await vp.certificateList(cert.certificate);
    expect(names.some((n) => certItem(cert.certificate, cert.stockType).test(n)), `certificate #${cert.certificate} listed: ${names.join(' | ')}`).toBe(true);
    // The search filters by the typed certificate no. (tester 2026-10-29; Dev 2026-10-29 sends &q= but lists every certificate).
    const others = names.filter((n) => !new RegExp(`^Cert #${cert.certificate} `).test(n));
    expect.soft(others, `searching "${cert.certificate}" lists only that certificate no.`).toEqual([]);
  });

  test('TC-598 Verify the Certificate no. list shows only printed or posted, not voided certificates of the selected company', async ({ page, browser }, testInfo) => {
    const d = data();
    // A posted and a printed but not yet posted certificate (both listed: Dev lists printed ones, tester 2026-10-29 "follow
    // Dev") and a voided one (not listed).
    const posted = await formCert(page, browser, testInfo);
    const { vp, cert: voided, ref } = await pendingVoid(page, browser, testInfo);
    await approve(browser, 'firstApprover', ref);
    await approve(browser, 'secondApprover', ref);
    const { ref: printedRef, certificate: printed } = await DirectIssuePage.approved(page, browser, testInfo, d, { shares: 100 });
    const has = async (no: string) => (await voidable(vp, d.company, no)).some((n) => certItem(no, d.stockType).test(n));
    expect(await has(posted.certificate), `posted certificate #${posted.certificate} listed`).toBe(true);
    expect.soft(await has(voided.certificate), `voided certificate #${voided.certificate} not listed`).toBe(false);
    expect.soft(await has(printed), `printed but not posted certificate #${printed} (${printedRef}) listed`).toBe(true);
    // Another company's certificates: the list is loaded per company (GET /transactions/voids/certificates?companyCode=);
    // not checked against a second company here (the suite has only one reusable company).
  });
});

test.describe('Buttons', () => {
  test('TC-600 Verify Void is disabled until all required fields are complete', async ({ page, browser }, testInfo) => {
    const cert = await formCert(page, browser, testInfo);
    const vp = new VoidPage(page);
    await vp.openForm();
    await expect(vp.voidButton, 'step 1: empty form').toBeDisabled();
    await vp.chooseCompany(cert.company);
    await expect(vp.voidButton, 'step 2: company chosen').toBeDisabled();
    await vp.chooseOption('Specific Document');
    await expect(vp.voidButton, 'step 3: Specific Document').toBeDisabled();
    await vp.chooseCertificate(cert.certificate, cert.stockType);
    await expect(vp.voidButton, 'step 4: certificate chosen, Remarks empty').toBeEnabled();
    await vp.cancelButton.click();
  });

  test('TC-602 Verify Cancel erases the inputs of the Void form', async ({ page, browser }, testInfo) => {
    const cert = await formCert(page, browser, testInfo);
    const vp = new VoidPage(page);
    await vp.openForm();
    await expect(vp.cancelButton, 'Cancel enabled on the empty form').toBeEnabled();
    await vp.fill({ company: cert.company, certificate: cert.certificate, stockType: cert.stockType, remarks: REMARKS });
    let posted = false;
    page.on('request', (r) => { if (r.method() === 'POST' && /\/transactions\/voids$/.test(r.url())) posted = true; });
    await vp.cancelButton.click();
    await page.waitForTimeout(1500);
    expect(posted, 'Cancel creates no voiding request').toBe(false);
    // Dev closes the dialog on Cancel: opened again, it is empty.
    await vp.openForm();
    expect(await vp.companyNameText(), 'Company Name erased').toMatch(/^(—|-|)$/);
    await expect(vp.certificateField, 'Certificate no. erased (disabled until a company is chosen)').toBeDisabled();
    await expect(vp.voidButton, 'Void disabled again').toBeDisabled();
  });
});

test.describe('Submit Void Request', () => {
  test('TC-604 Verify the user can submit a void request for a specific posted certificate', async ({ page, browser }, testInfo) => {
    const cert = await postedCert(page, browser, testInfo);
    const vp = new VoidPage(page);
    await vp.openForm();
    await vp.fill({ company: cert.company, certificate: cert.certificate, stockType: cert.stockType, remarks: REMARKS });
    expect(await vp.targetText(), 'Selected target for voiding').toContain(cert.certificate);
    const { ref, message, submitted } = await vp.submit();
    expect(ref, 'void request no.').toMatch(/^VOID-\d{6}$/);
    expect.soft(message, 'success message').toMatch(VOID_MESSAGES.submitted);
    // Dev 2026-11-10: Void sends the request to the Team Leader by itself (no separate Submit for approval).
    if (!submitted) await vp.sendForApproval(ref);
    expect(statusOf(await vp.voidRowText(ref)), 'pending Team Leader approval').toMatch(PENDING_1);
    expect(await inApprovals(browser, 'firstApprover', ref), `${ref} in the Team Leader's Approvals`).toBe(true);
    const dp = new DirectIssuePage(page);
    await dp.findInList(cert.ref);
    expect(await textOf(dp.listRow(cert.ref)), 'the certificate\'s direct issue keeps its status').toMatch(/Posted/);
  });

  test('TC-606 Verify the user can submit a void request for a batch posting', async ({ page, browser }, testInfo) => {
    const d = data();
    needTx(d, { company: true, stockholders: 2 });
    // A direct issue with two issuance lines: one reference, two certificates.
    const dp = new DirectIssuePage(page);
    await dp.prepare(testInfo, d, { shares: 100 });
    await dp.fillLine(1, { stockholder: d.stockholders[1], stockType: d.stockType, shares: 100 });
    const { ref: diRef } = await dp.save();
    await dp.submitForApproval(diRef); // prints both certificates
    await DirectIssuePage.reviewAs(browser, 'firstApprover', diRef, 'Approve', 'Approved for testing');
    await DirectIssuePage.asRole(browser, 'firstApprover', (a) => a.postTransaction(diRef));
    const vp = new VoidPage(page);
    await vp.openForm();
    await vp.chooseCompany(d.company);
    await vp.chooseOption('Batch');
    const { names } = await vp.referenceList(diRef);
    expect(names.some((n) => new RegExp(`^${diRef} .* 2 certs$`).test(n)), `${diRef} listed with 2 certs: ${names.join(' | ')}`).toBe(true);
    await vp.chooseReference(diRef);
    await vp.typeRemarks(REMARKS);
    const { ref, body, submitted } = await vp.submit();
    expect((body as { lines?: unknown[] }).lines?.length, 'one request for both certificates').toBe(2);
    if (!submitted) await vp.sendForApproval(ref);
    expect(statusOf(await vp.voidRowText(ref)), 'pending Team Leader approval').toMatch(PENDING_1);
  });

  test('TC-608 Verify a Viewer cannot raise a void request', async ({ browser }) => {
    const offered = await VoidPage.asRole(browser, 'viewer', (vp) => vp.offersVoid());
    expect(offered, 'Add a transaction offers no Voiding request to the Viewer').toBe(false);
  });
});

test.describe('Two-Level Approval', () => {
  test('TC-610 Verify the Attorney cannot approve a void request before the Team Leader endorses it', async ({ page, browser }, testInfo) => {
    const { ref } = await pendingVoid(page, browser, testInfo);
    expect(await inApprovals(browser, 'secondApprover', ref), `${ref} not in the Attorney's Approvals`).toBe(false);
  });

  test('TC-612 Verify the certificate is not voided when the Team Leader rejects the void request', async ({ page, browser }, testInfo) => {
    const { vp, cert, ref } = await pendingVoid(page, browser, testInfo);
    await TransactionPage.reviewAs(browser, 'firstApprover', ref, 'Reject', 'Rejected for testing');
    expect(statusOf(await vp.voidRowText(ref)), 'request Rejected').toMatch(/Rejected/);
    await vp.openVoid(ref);
    expect(await vp.voidPageText(), 'reject remarks in the approval history').toContain('Rejected for testing');
    expect((await voidable(vp, cert.company, cert.certificate)).some((n) => certItem(cert.certificate, cert.stockType).test(n)), 'certificate still voidable (not voided)').toBe(true);
  });

  test('TC-614 Verify the certificate is not voided when the void request is returned', async ({ page, browser }, testInfo) => {
    const { vp, cert, ref } = await pendingVoid(page, browser, testInfo);
    await TransactionPage.reviewAs(browser, 'firstApprover', ref, 'Return', 'Returned for correction');
    expect(statusOf(await vp.voidRowText(ref)), 'request Returned').toMatch(/Returned/);
    await vp.openVoid(ref);
    expect(await vp.voidPageText(), 'return remarks visible to the requester').toContain('Returned for correction');
    expect((await voidable(vp, cert.company, cert.certificate)).some((n) => certItem(cert.certificate, cert.stockType).test(n)), 'certificate not voided').toBe(true);
  });
});

// As built in Dev (2026-11-10): the approved void shows the status Voided in the void list and the certificate leaves the
// voidable list. The void's own page still shows Posted (checked softly: the list and the page disagree).
test.describe('Voided Status', () => {
  test('TC-616 Verify a voided certificate keeps its certificate number and details', async ({ page, browser }, testInfo) => {
    const { vp, cert, ref } = await pendingVoid(page, browser, testInfo);
    await approve(browser, 'firstApprover', ref);
    await approve(browser, 'secondApprover', ref);
    expect(statusOf(await vp.voidRowText(ref)), 'void request fully approved: Voided').toMatch(VOIDED);
    await vp.openVoid(ref);
    const pageText = await vp.voidPageText();
    expect(pageText, 'Voided certificates keeps the number and shares').toMatch(new RegExp(`row "${cert.certificate} \\S+ \\S+ 100"`));
    expect.soft(pageText, 'the void\'s page shows the status Voided, as the list does').toMatch(/Status: Voided/);
    const dp = new DirectIssuePage(page);
    await dp.findInList(cert.ref);
    await dp.openDetails(cert.ref);
    expect((await textOf(dp.detailsView)).replace(/\s+/g, ' '), 'the certificate is still on its direct issue (not deleted)').toMatch(new RegExp(`100 ${cert.certificate}\\b`));
    await page.keyboard.press('Escape');
    expect((await voidable(vp, cert.company, cert.certificate)).some((n) => certItem(cert.certificate, cert.stockType).test(n)), 'no longer voidable').toBe(false);
  });

  test('TC-618 Verify all certificates of a batch posting are voided after the batch void request is approved', async ({ page, browser }, testInfo) => {
    const cert = await postedCert(page, browser, testInfo);
    const vp = new VoidPage(page);
    const ref = await vp.requestAndSend({ company: cert.company, reference: cert.ref, remarks: REMARKS });
    await approve(browser, 'firstApprover', ref);
    await approve(browser, 'secondApprover', ref);
    expect(statusOf(await vp.voidRowText(ref)), 'batch void fully approved: Voided').toMatch(VOIDED);
    await vp.openVoid(ref);
    expect(await vp.voidPageText(), 'Voided certificates lists the batch\'s certificate').toMatch(new RegExp(`row "${cert.certificate} `));
    expect((await voidable(vp, cert.company, cert.certificate)).some((n) => certItem(cert.certificate, cert.stockType).test(n)), 'the batch\'s certificate is no longer voidable').toBe(false);
  });
});

test.describe('Reissuance, reports, audit trail', () => {
  test('TC-620 Verify the voided certificate number can be assigned to the reissued certificate', async ({ page, browser }, testInfo) => {
    const d = data();
    const dp = new DirectIssuePage(page);
    const { ref } = await dp.create(testInfo, d, { shares: 100, draft: true });
    await dp.openPrint(ref);
    // Certificate information: Company name, Certificate no., Stockholder name, No. of issued shares (Dev 2026-10-29: all
    // read-only, Certificate no. "—" until printed), so there is nowhere to assign the voided number.
    const numberBox = dp.printDialog.getByRole('textbox').nth(1);
    const editable = await numberBox.isEditable().catch(() => false);
    await dp.printDialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    expect(editable, 'the printing offers a field to assign the voided certificate number').toBe(true);
  });

  test('TC-622 Verify a voided certificate number remains visible in reports, marked as voided', async () => {
    blocked('Reports of voided certificate numbers are out of scope for now (tester 2026-10-29, TR-014 AC8); Dev has no certificate report yet (Inquiry pages "arrive in a later slice")');
  });

  test('TC-624 Verify each action on a void request is logged in the audit trail', async ({ page, browser }, testInfo) => {
    const { cert, ref } = await pendingVoid(page, browser, testInfo);
    await approve(browser, 'firstApprover', ref);
    await approve(browser, 'secondApprover', ref);
    // Reports > Activity Audit Trail (STS-167), Search in Entity = the void request no. Dev 2026-11-10 logs, per request:
    // transaction.create (after: the request with its reason), transaction.submit, transaction.approve (T1, T2) and
    // certificate.void, each with the actor's user id, a timestamp and outcome SUCCESS; approver remarks and roles are not
    // in the entries. Other sessions share the accounts: entries are scoped by the request no., never by count or order.
    const at = new AuditTrailPage(page);
    await at.open();
    const all = await at.waitForEntries(ref, 'Entity', (e) => e.entityRef === `transaction/${ref}` && e.action === 'certificate.void', 60_000)
      .then(async () => (await at.entries(ref, 'Entity', 100)).items.filter((e) => e.entityRef === `transaction/${ref}`));
    const of = (action: string) => all.filter((e) => e.action === action);
    const status = (v: unknown) => (v as { status?: string } | null)?.status ?? '';
    const create = of('transaction.create')[0];
    const submit = of('transaction.submit')[0];
    const endorse = of('transaction.approve').find((e) => status(e.before) === 'PendingFirstApproval');
    const final = of('transaction.approve').find((e) => status(e.before) === 'PendingSecondApproval');
    const voided = of('certificate.void')[0];
    const actions = all.map((e) => `${e.action} ${status(e.before)} -> ${status(e.after)}`).join(' | ');
    expect(create, `request logged (transaction.create): ${actions}`).toBeTruthy();
    expect(submit, `submit logged (transaction.submit): ${actions}`).toBeTruthy();
    expect(endorse, `Team Leader endorsement logged (transaction.approve from PendingFirstApproval): ${actions}`).toBeTruthy();
    expect(final, `Attorney approval logged (transaction.approve from PendingSecondApproval): ${actions}`).toBeTruthy();
    expect(voided, `voiding logged (certificate.void): ${actions}`).toBeTruthy();
    for (const e of [create, submit, endorse, final, voided]) {
      expect(e!.outcome, `${e!.action} outcome`).toBe('SUCCESS');
      expect(e!.timestamp, `${e!.action} date and time`).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/);
      expect(e!.actor, `${e!.action} user`).toBeTruthy();
    }
    const created = JSON.stringify(create!.after ?? {});
    expect(created, 'the request entry keeps the certificate no.').toContain(`"${cert.certificate}"`);
    expect(created, 'the request entry keeps the void reason').toContain(REMARKS);
    // Defect candidates (STS-167 / TR-015): user shown as an id, no role, approver remarks not logged.
    expect.soft(endorse!.actor, 'entries show the user by name, not an id').not.toMatch(/^\d+$/);
    expect.soft(JSON.stringify(endorse), 'the Team Leader\'s role is logged').toMatch(/T1_APPROVER|Team Leader/i);
    expect.soft(JSON.stringify(endorse), 'the Team Leader\'s remarks are logged').toContain('Endorsed for testing');
    expect.soft(JSON.stringify(final), 'the Attorney\'s remarks are logged').toContain('Approved for testing');
  });

  test('TC-626 Verify void audit trail entries cannot be edited or deleted', async ({ page, browser }, testInfo) => {
    const { ref } = await pendingVoid(page, browser, testInfo);
    await approve(browser, 'firstApprover', ref);
    const buttons = await VoidPage.asRole(browser, 'firstApprover', async (vp) => {
      await vp.openVoid(ref);
      return vp.page.getByRole('group', { name: 'Approval history' }).getByRole('button').count();
    });
    expect(buttons, 'no edit / delete control in the Team Leader\'s approval history').toBe(0);
    // Admin (the main session): Dev 2026-10-29 had no Transactions menu for Admin; since 2026-11-10 it has one, so the void's
    // approval history is checked there too.
    const admin = await browser.newContext({ storageState: STORAGE_STATE });
    try {
      const shell = new AppShell(await admin.newPage());
      await shell.open();
      await expect(shell.page.getByRole('button', { name: 'Sign out' }), 'Admin signed in').toBeVisible({ timeout: 30_000 });
      await shell.page.waitForTimeout(2000);
      if (await shell.menu('Transactions').isVisible().catch(() => false)) {
        const vp = new VoidPage(shell.page);
        await vp.openVoid(ref);
        expect(await shell.page.getByRole('group', { name: 'Approval history' }).getByRole('button').count(), 'no edit / delete control in the Admin\'s approval history').toBe(0);
      }
    } finally {
      await admin.close();
    }
  });
});

test.describe('Notifications', () => {
  test('TC-628 Verify the Team Leader is notified of a void request', async ({ page, browser }, testInfo) => {
    const { ref } = await pendingVoid(page, browser, testInfo);
    const text = await TransactionPage.notificationsOf(browser, 'firstApprover');
    expect(notificationsFor(text, ref), `a notification for ${ref}`).not.toBe('');
  });

  test('TC-630 Verify the Attorney is notified after the Team Leader endorses a void request', async ({ page, browser }, testInfo) => {
    const { ref } = await pendingVoid(page, browser, testInfo);
    expect(notificationsFor(await TransactionPage.notificationsOf(browser, 'secondApprover'), ref), 'nothing before the endorsement').toBe('');
    await approve(browser, 'firstApprover', ref);
    expect(notificationsFor(await TransactionPage.notificationsOf(browser, 'secondApprover'), ref), 'notified after the endorsement').not.toBe('');
  });

  test('TC-632 Verify the requester is notified when the void request is approved, returned or rejected', async ({ page, browser }, testInfo) => {
    const approved = await pendingVoid(page, browser, testInfo);
    await approve(browser, 'firstApprover', approved.ref);
    await approve(browser, 'secondApprover', approved.ref);
    const returned = await pendingVoid(page, browser, testInfo);
    await TransactionPage.reviewAs(browser, 'firstApprover', returned.ref, 'Return', 'Returned for correction');
    const rejected = await pendingVoid(page, browser, testInfo);
    await TransactionPage.reviewAs(browser, 'firstApprover', rejected.ref, 'Reject', 'Rejected for testing');
    const text = await new TransactionPage(page).notificationsText();
    for (const [what, r] of [['approved', approved.ref], ['returned', returned.ref], ['rejected', rejected.ref]] as const) {
      expect.soft(notificationsFor(text, r), `notification: ${r} ${what}`).toMatch(new RegExp(what, 'i'));
    }
  });
});
