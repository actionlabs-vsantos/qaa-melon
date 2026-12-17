import { test, expect, runAsUser } from './fixtures';
import type { Browser, Page, TestInfo } from '@playwright/test';
import { DOCUMENTS_BLOCK, FormField, NEW_FIELDS, REASONS, REPLACEMENT_REF, ReplacementPage, SOURCE_FIELDS, SourceCertificate } from './pages/ReplacementPage';
import { TransactionPage, notificationsFor, shares, textOf } from './pages/TransactionPage';
import { needData, redemptionData } from './pages/RedemptionPage';
import { needTx } from './helpers/transactionData';
import { ownTxData as txData, prepareTxData } from './helpers/reusableTxData';
import { requireApproverRoles } from './helpers/approverRoles';
import { certificateRecord } from './helpers/certificateRecords';
import { printOriginal, spareSources, spareWithIssuer } from './helpers/replacementData';
import { openAsRole } from './helpers/roles';

// Test titles must start with the test case ID from the dashboard so it can map results.
// Replacement transaction (user story STS-173 "[TR-004] Replacement Transaction", cases TC-768..TC-789 and the cases added
// on 2026-11-09): the STO's Replacement form (Transactions > Add a transaction > Certificates > Replacement), its auto-filled
// fields, the optional supporting document (tester 2026-11-26), Replace / Cancel, printing (assigns the replacement certificate no. of STS-29 / STS-283 and sends
// it to the 1st Level Approver) and the 1st level approval that allows posting (the source is then tagged per STS-30).
// Form facts and the flow seen in Dev on 2026-11-09 are in pages/ReplacementPage.ts.
// Data: the automation's reusable company (helpers/reusableTxData.ts). The automation can only pick a source certificate
// among the suggestions drawn on screen (helpers/replacementData.ts), so every case takes an unused one from the top of the
// list; cases that read the source's own record also look up the transaction that issued it (spareWithIssuer).
// The STO is the User role (mrap_test1); approvers sign in as the accounts holding the approver roles.

runAsUser();
test.describe.configure({ timeout: 1_200_000 });
test.beforeAll(async ({ browser }) => {
  test.setTimeout(600_000);
  await prepareTxData(browser);
});

const REMARKS = 'Certificate lost by the stockholder - affidavit received';
/** Fields that must stay read-only: the form has exactly three text fields (Company code, Source certificate, Remarks). */
const TEXT_FIELDS = 3;

/** The form is checked first so a case is Blocked without creating data. */
async function ready(page: Page) {
  const rp = new ReplacementPage(page);
  await rp.ensureAvailable();
  const d = txData();
  needTx(d, { company: true, stockholders: 1 });
  return { rp, d };
}

/** A spare certificate of the company (see helpers/replacementData.ts) with its source data. */
async function spare(rp: ReplacementPage, company: string, stockType: string): Promise<SourceCertificate> {
  const [no] = await spareSources(rp, company, stockType);
  return (await rp.sourceCertificates(company)).find((c) => c.certificateNumber === no)!;
}

/** A printed replacement (Pending 1st-Level Review) of a spare certificate whose issuing transaction is known. */
async function printed(page: Page, _browser: Browser, testInfo: TestInfo) {
  const { rp, d } = await ready(page);
  const s = await spareWithIssuer(rp, page, d.company, d.stockType);
  const r = await rp.replaceAndPrint(d.company, s.certificate, testInfo);
  return { rp, d, s, ref: r.id, number: r.newCertificateNumber! };
}

const isRetired = (status: string, reason: string | null) => /^(Replaced|Cancelled|Transferred)$/i.test(status) || !!reason;

test.describe('Replacement form', () => {
  test('TC-768 Verify the Replacement transaction type opens the replacement form', async ({ page }) => {
    const rp = new ReplacementPage(page);
    await rp.openForm();
    await expect.soft(rp.typeChip, 'Replacement is the transaction type').toBeVisible();
    for (const s of [/^Company information$/, /^Certificate information$/, /^Documents to upload$/]) await expect.soft(rp.section(s), `section ${s.source}`).toBeVisible();
    for (const label of ['Company code', 'Company', 'Reference no.', 'Date', 'Source certificate', ...SOURCE_FIELDS, ...NEW_FIELDS, 'Replacement reason', 'Remarks', 'Supporting document']) {
      await expect.soft(rp.form.getByText(new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\*?$`)).first(), `${label} field`).toBeAttached();
    }
    await expect.soft(rp.uploadDocumentButton, 'Upload button').toBeVisible();
    await expect(rp.replaceButton, 'Replace button').toBeVisible();
    await expect(rp.cancelButton, 'Cancel button').toBeVisible();
  });

  test('TC-769 Verify a Viewer cannot create a replacement transaction', async ({ page, browser }) => {
    await ready(page); // blocked until the Replacement form exists for the STO
    const { page: viewer, close } = await openAsRole(browser, 'viewer');
    try {
      const tp = new TransactionPage(viewer);
      await tp.openTransactions();
      if (await tp.addTransaction.isVisible().catch(() => false)) {
        await tp.addTransactionFor('Certificates');
        await expect(viewer.getByRole('button', { name: 'Replace', exact: true }), 'the Viewer is not offered the Replacement form').toBeHidden();
      }
    } finally {
      await close();
    }
  });
});

test.describe('Company information', () => {
  test('TC-770 Verify selecting the company code auto-fills the company name', async ({ page }) => {
    const { rp, d } = await ready(page);
    await rp.openForm();
    expect.soft(await rp.companyText(), 'Company before a code is chosen').toMatch(/Filled after company code is selected|^$/);
    await rp.chooseCompanyCode(d.company);
    expect(await rp.companyText(), 'Company is filled from the code').toMatch(/\S/);
    expect(await rp.companyText(), 'Company shows the name, not the placeholder').not.toMatch(/Filled after/);
    await expect(rp.form.getByRole('textbox'), 'Company cannot be typed in (no text field for it)').toHaveCount(TEXT_FIELDS);
  });

  test('TC-771 Verify the Reference No. is auto-created from the next number sequence', async ({ page }, testInfo) => {
    const { rp, d } = await ready(page);
    const [cert] = await spareSources(rp, d.company, d.stockType);
    await rp.openForm();
    const shown = await rp.referenceText();
    expect(shown, 'Reference no. is filled by the system').toMatch(REPLACEMENT_REF);
    await expect(rp.form.getByRole('textbox'), 'Reference no. cannot be typed in').toHaveCount(TEXT_FIELDS);
    await rp.cancel();
    const saved = await rp.replace(d.company, cert, testInfo);
    expect(saved.id, 'the saved replacement keeps the Reference no. the form showed').toBe(shown);
    await rp.openForm();
    const seq = (ref: string) => Number(ref.replace(/\D/g, ''));
    expect(seq(await rp.referenceText()), `the next form shows ${saved.id} + 1`).toBe(seq(saved.id) + 1);
  });

  test('TC-772 Verify the Date is mandatory and entered with a date selector', async ({ page }) => {
    const { rp } = await ready(page);
    await rp.openForm();
    const today = new Date();
    const iso = (x: Date) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
    expect(await rp.dateText(), 'Date is filled with today').toBe(iso(today));
    expect(await rp.opensDatePicker(rp.dateField), 'Date opens a date selector').toBe(true);
    await rp.dateField.click();
    const picker = page.getByRole('dialog').last();
    const tomorrow = new Date(today.getTime() + 86_400_000);
    if (tomorrow.getMonth() === today.getMonth()) {
      await expect.soft(picker.getByRole('button', { name: new RegExp(`^${tomorrow.getDate()}, `) }).first(), 'a future day cannot be picked').toBeDisabled();
    }
    await page.keyboard.press('Escape');
    if (today.getDate() > 1) {
      const yesterday = new Date(today.getTime() - 86_400_000);
      await rp.pickDate(yesterday);
      expect(await rp.dateText(), 'the picked date is shown').toBe(iso(yesterday));
    }
  });
});

test.describe('Source certificate', () => {
  test('TC-773 Verify the Source Certificate list shows only certificates of the selected company', async ({ page }) => {
    const { rp, d } = await ready(page);
    const rd = redemptionData();
    needData(rd, { company: true });
    // Both companies use the automation's stockholders, so a suggestion is identified by its whole text
    // ("<no> <holder> · <stock type> · <shares>"; Dev 2026-11-24 "Cert #<no> (<shares> sh) <code> · <holder>"), as the user sees it.
    const key = (c: SourceCertificate) => [`${c.certificateNumber} ${c.stockholderName} · ${c.stockType} · ${shares(c.shares)}`, `Cert #${c.certificateNumber} (${c.shares} sh) ${c.stockholderCode} · ${c.stockholderName}`];
    const keys = { [d.company]: new Set((await rp.sourceCertificates(d.company)).flatMap(key)), [rd.company]: new Set((await rp.sourceCertificates(rd.company)).flatMap(key)) };
    for (const [company, other] of [[d.company, rd.company], [rd.company, d.company]]) {
      await rp.openForm();
      await rp.chooseCompanyCode(company);
      const offered = await rp.offeredSources();
      await rp.cancel();
      expect(offered.length, `${company}: certificates offered`).toBeGreaterThan(0);
      expect.soft(offered.filter((x) => !keys[company].has(x)), `${company}: every offered certificate is one of its own`).toEqual([]);
      expect.soft(offered.filter((x) => keys[other].has(x) && !keys[company].has(x)), `${company}: no certificate of ${other} is offered`).toEqual([]);
    }
    expect([...keys[rd.company]].some((k) => !keys[d.company].has(k)), `${rd.company} has certificates ${d.company} does not have (otherwise the check proves nothing)`).toBe(true);
  });

  test('TC-774 Verify selecting the source certificate auto-fills the certificate information', async ({ page }) => {
    const { rp, d } = await ready(page);
    const s = await spare(rp, d.company, d.stockType);
    await rp.openForm();
    await rp.chooseCompanyCode(d.company);
    await rp.chooseSourceCertificate(s.certificateNumber);
    const par = s.parValue.toFixed(2);
    const lines = await rp.formLines();
    for (const [what, value] of [['Stockholder code', s.stockholderCode], ['Stockholder name', s.stockholderName], ['Stock type', s.stockType]] as const) {
      expect.soft(lines, `${what} shows ${value}`).toContain(value);
    }
    expect.soft(lines.filter((l) => l === par).length, `Old par value and Current par value show ${par}`).toBeGreaterThanOrEqual(2);
    expect.soft(lines.filter((l) => l === shares(s.shares)).length, `No. of issued shares (source and new) show ${shares(s.shares)}`).toBeGreaterThanOrEqual(2);
    await expect(rp.form.getByRole('textbox'), 'the filled fields cannot be edited (no text field for them)').toHaveCount(TEXT_FIELDS);
  });

  test('TC-775 Verify a retired certificate is not offered as source certificate', async ({ page, browser }, testInfo) => {
    const approvers = await requireApproverRoles(browser, ['firstApprover']);
    // A certificate retired by a posted replacement of this run (tagged Replaced); TR-005 cases cover Cancelled / Transferred.
    const { rp, d, s, ref } = await printed(page, browser, testInfo);
    await ReplacementPage.approveAndPost(browser, ref, approvers.firstApprover);
    expect((await certificateRecord(page, s.issuedBy, s.certificate)).status, `certificate ${s.certificate} is retired`).toMatch(/Replaced/i);
    await rp.openForm();
    await rp.chooseCompanyCode(d.company);
    expect((await rp.sourceCertificates(d.company)).map((c) => c.certificateNumber), `retired certificate ${s.certificate} is not in the company's source list`).not.toContain(s.certificate);
    expect(await rp.offeredCertificates(), `retired certificate ${s.certificate} is not offered`).not.toContain(s.certificate);
  });
});

test.describe('Replacement details', () => {
  test('TC-776 Verify the Replacement Reason dropdown lists the accepted reasons', async ({ page }) => {
    const { rp, d } = await ready(page);
    await rp.openForm();
    await rp.chooseCompanyCode(d.company);
    expect(await textOf(rp.reasonField), 'no reason is chosen yet').toMatch(/Select a reason/);
    expect(await rp.reasonOptions(), 'the accepted reasons of STS-30').toEqual([...REASONS]);
  });

  test('TC-777 Verify New certificate no. is blank and not mandatory', async ({ page }, testInfo) => {
    const { rp, d } = await ready(page);
    const s = await spare(rp, d.company, d.stockType);
    await rp.prepare(d.company, s.certificateNumber, testInfo);
    expect(await rp.formLines(), 'New certificate no. is left to the system').toContain('Assigned by the system');
    await expect(rp.form.getByRole('textbox'), 'New certificate no. cannot be typed in').toHaveCount(TEXT_FIELDS);
    await expect(rp.replaceButton, 'Replace is enabled without a new certificate no.').toBeEnabled();
  });

  test('TC-778 Verify No. of issued shares of the new certificate is auto-filled from the source certificate', async ({ page }) => {
    const { rp, d } = await ready(page);
    const s = await spare(rp, d.company, d.stockType);
    await rp.openForm();
    await rp.chooseCompanyCode(d.company);
    await rp.chooseSourceCertificate(s.certificateNumber);
    // Tester 2026-11-09: auto-filled from the selected source certificate (the Jira "Free text" is out of date).
    const text = await rp.form.innerText();
    const count = text.split('\n').filter((l) => l.trim() === shares(s.shares)).length;
    expect(count, `the source shares (${shares(s.shares)}) show for the source and the new certificate`).toBeGreaterThanOrEqual(2);
    await expect(rp.form.getByRole('textbox'), 'No. of issued shares of the new certificate cannot be typed in').toHaveCount(TEXT_FIELDS);
  });

  test('TC-779 Verify Remarks is optional free text', async ({ page }, testInfo) => {
    const { rp, d } = await ready(page);
    const s = await spare(rp, d.company, d.stockType);
    await rp.prepare(d.company, s.certificateNumber, testInfo);
    await expect(rp.replaceButton, 'Replace is enabled with Remarks empty').toBeEnabled();
    await rp.type(rp.remarks, REMARKS);
    expect(await rp.valueOf(rp.remarks), 'Remarks keeps the free text').toBe(REMARKS);
    await expect(rp.replaceButton, 'Replace is still enabled with Remarks').toBeEnabled();
  });
});

test.describe('Buttons', () => {
  test('TC-780 Verify Replace is disabled when the form opens', async ({ page }) => {
    const rp = new ReplacementPage(page);
    await rp.openForm();
    await expect(rp.replaceButton, 'Replace').toBeDisabled();
    await expect(rp.cancelButton, 'Cancel').toBeEnabled();
    await expect.soft(rp.blockedBanner, 'the Blocked banner explains why').toBeVisible();
    // The supporting document is optional (tester 2026-11-26): the banner must not ask for it.
    await expect.soft(rp.form.getByText(DOCUMENTS_BLOCK), 'the Blocked banner does not ask for documents').toHaveCount(0);
  });

  test('TC-781 Verify Replace stays disabled while a mandatory field is empty', async ({ page }, testInfo) => {
    const { rp, d } = await ready(page);
    const s = await spare(rp, d.company, d.stockType);
    // No supporting document in any round: it is optional (tester 2026-11-26).
    for (const missing of ['Company code', 'Source certificate', 'Replacement reason'] as FormField[]) {
      await rp.prepare(d.company, s.certificateNumber, testInfo, { skip: [missing, 'Supporting document'] });
      await expect.soft(rp.replaceButton, `Replace without ${missing}`).toBeDisabled();
      await rp.cancel();
    }
  });

  test('TC-782 Verify Replace is enabled once every mandatory field is complete', async ({ page }, testInfo) => {
    const { rp, d } = await ready(page);
    const s = await spare(rp, d.company, d.stockType);
    await rp.prepare(d.company, s.certificateNumber, testInfo, { skip: ['Supporting document'] });
    await expect(rp.replaceButton, 'Replace with every mandatory field complete (no document: optional)').toBeEnabled();
    await expect.soft(rp.blockedBanner, 'the Blocked banner is gone').toBeHidden();
  });

  test('TC-783 Verify Cancel closes the form without saving a replacement', async ({ page }, testInfo) => {
    const { rp, d } = await ready(page);
    const s = await spare(rp, d.company, d.stockType);
    let saved = false;
    page.on('request', (r) => { if (r.method() === 'POST' && /\/transactions\/replacements$/.test(r.url())) saved = true; });
    await rp.openForm();
    await expect(rp.cancelButton, 'Cancel on the empty form').toBeEnabled();
    await rp.cancel();
    await rp.prepare(d.company, s.certificateNumber, testInfo);
    const ref = await rp.referenceText();
    await expect(rp.cancelButton, 'Cancel on the filled form').toBeEnabled();
    await rp.cancelButton.click();
    await expect(rp.form, 'the form is closed').toBeHidden();
    expect(saved, 'no replacement was saved').toBe(false);
    expect((await rp.replacements()).some((r) => r.id === ref), `${ref} does not exist`).toBe(false);
  });

  test('TC-851 Verify the supporting document is optional for every replacement reason', async ({ page }, testInfo) => {
    const { rp, d } = await ready(page);
    const s = await spare(rp, d.company, d.stockType);
    // Tester 2026-11-26: documents are optional on every transaction, for a replacement whatever the reason.
    for (const reason of REASONS) {
      await rp.prepare(d.company, s.certificateNumber, testInfo, { reason, skip: ['Supporting document'] });
      await expect.soft(rp.replaceButton, `${reason}: Replace without the supporting document`).toBeEnabled();
      await expect.soft(rp.form.getByText(DOCUMENTS_BLOCK), `${reason}: no block asking for documents`).toHaveCount(0);
      if (reason !== REASONS[REASONS.length - 1]) await rp.cancel();
    }
    await rp.attachDocument(testInfo);
    await expect(rp.form.getByText('affidavit-of-loss.pdf').first(), 'the attached file is listed').toBeVisible();
    await expect.soft(rp.replaceButton, 'Replace with the document').toBeEnabled();
    await rp.removeDocument();
    await expect(rp.replaceButton, 'Replace after the document is removed').toBeEnabled();
  });
});

test.describe('Submit', () => {
  test('TC-784 Verify a replacement is submitted with an autogenerated replacement certificate no.', async ({ page }, testInfo) => {
    const { rp, d } = await ready(page);
    const s = await spare(rp, d.company, d.stockType);
    // STS-376: the next number of the company's stock type sequence, shared with the originals (printed one first).
    const last = await printOriginal(page, testInfo, d);
    const saved = await rp.replace(d.company, s.certificateNumber, testInfo, { remarks: REMARKS });
    expect(saved.status, `${saved.id} is saved`).toBe('Submitted');
    // The success toast fades while replace() uploads the document: save() looks for it right after the save reply.
    expect(rp.createdMessageShown, `success message "Replacement ${saved.id} was created."`).toBe(true);
    expect.soft(saved.newCertificateNumber, 'no certificate no. before printing').toBeNull();
    await rp.openList();
    expect.soft(await rp.rowText(saved.id), `${saved.id} in the list`).toMatch(new RegExp(`${saved.id} (\\d{2}-\\w{3}-\\d{4} )?${s.certificateNumber} — .*Status: Submitted`)); // DATE column since 2026-12
    const r = await rp.print(saved.id);
    expect(r.newCertificateNumber, `the new certificate no. is the next ${d.stockType} certificate number (after original ${last})`).toBe(`${last + 1}`);
    expect.soft(await rp.rowText(saved.id), 'the list shows the new certificate no.').toContain(` ${r.newCertificateNumber} `);
  });

  test('TC-852 Verify printing a replacement assigns the certificate no. and submits it for 1st level approval only once', async ({ page }, testInfo) => {
    const { rp, d } = await ready(page);
    const s = await spare(rp, d.company, d.stockType);
    const saved = await rp.replace(d.company, s.certificateNumber, testInfo);
    expect(await rp.rowActions(saved.id), `${saved.id} (Submitted) Actions`).toEqual(expect.arrayContaining(['View', 'Edit', 'Print certificate']));
    await rp.openPrint(saved.id);
    expect(await textOf(rp.printConfirm), 'the confirmation explains the step').toMatch(/assigns the new certificate number and submits the replacement for first approval.*only be done once/s);
    await rp.printConfirm.getByRole('button', { name: 'Cancel', exact: true }).click();
    expect((await rp.record(saved.id)).status, 'Cancel leaves it Submitted').toBe('Submitted');
    const r = await rp.print(saved.id);
    expect(r.status, `${saved.id} after printing`).toBe('PendingFirstApproval');
    expect(r.newCertificateNumber, 'a replacement certificate no. (plain number, STS-283)').toMatch(/^\d+$/);
    expect(await rp.rowActions(saved.id), 'Print certificate is no longer offered').not.toContain('Print certificate');
  });
});

test.describe('1st level approval', () => {
  test('TC-785 Verify a submitted replacement waits for the 1st Level Approver and cannot be posted yet', async ({ page, browser }, testInfo) => {
    const approvers = await requireApproverRoles(browser, ['firstApprover']);
    const { rp, d } = await ready(page);
    const s = await spare(rp, d.company, d.stockType);
    const { id: ref } = await rp.replaceAndPrint(d.company, s.certificateNumber, testInfo);
    expect(await rp.statusOf(ref), `${ref} status`).toBe('Pending 1st-Level Review');
    expect((await rp.pageActions(ref)).join(' | '), 'no post action before approval').not.toMatch(/Mark printed|Post transaction/i);
    await ReplacementPage.asRole(browser, approvers.firstApprover, async (tl) => {
      await tl.openTransactions();
      expect(await tl.inApprovals(ref), `${ref} in the First Level Approver's Approvals`).toBe(true);
      expect((await tl.pageActions(ref)).join(' | '), 'the approver can decide but not post yet').toMatch(/Approve.*Reject.*Return|Approve/);
      expect((await tl.pageActions(ref)).join(' | '), 'no post action before approval').not.toMatch(/Mark printed|Post transaction/i);
    });
  });

  test('TC-786 Verify an approved replacement can be posted and retires the source certificate', async ({ page, browser }, testInfo) => {
    const approvers = await requireApproverRoles(browser, ['firstApprover']);
    const { rp, s, ref, number } = await printed(page, browser, testInfo);
    await ReplacementPage.asRole(browser, approvers.firstApprover, async (tl) => {
      await tl.decideOn(ref, 'Approve', 'Approved for testing');
      expect(await tl.statusOf(ref), `${ref} is approved after the 1st level alone`).toBe('Approved');
      await tl.post(ref);
    });
    expect(await rp.statusOf(ref), `${ref} is posted`).toBe('Posted');
    const source = await certificateRecord(page, s.issuedBy, s.certificate);
    expect.soft(source.status, `source certificate ${s.certificate}`).toBe('Replaced');
    expect.soft(source.replacementReason ?? '', 'retirement reason').toBe('Lost/Destroyed');
    const fresh = await certificateRecord(page, ref, number);
    expect.soft(fresh.status, `new replacement certificate ${number}`).toBe('Issued');
    expect.soft(isRetired(fresh.status, fresh.replacementReason), 'the new certificate is not retired').toBe(false);
  });

  test('TC-787 Verify a returned replacement goes back to the STO', async ({ page, browser }, testInfo) => {
    const approvers = await requireApproverRoles(browser, ['firstApprover']);
    const { rp, s, ref } = await printed(page, browser, testInfo);
    await ReplacementPage.asRole(browser, approvers.firstApprover, (tl) => tl.decideOn(ref, 'Return', 'Please check the No. of issued shares'));
    expect(await rp.statusOf(ref), `${ref} status`).toBe('Returned');
    expect.soft(await rp.screenText(), 'the return remarks are shown').toContain('Please check the No. of issued shares');
    const source = await certificateRecord(page, s.issuedBy, s.certificate);
    expect(isRetired(source.status, source.replacementReason), `source certificate ${s.certificate} keeps its status (${source.status})`).toBe(false);
  });

  test('TC-788 Verify a rejected replacement is not posted and the source certificate stays active', async ({ page, browser }, testInfo) => {
    const approvers = await requireApproverRoles(browser, ['firstApprover']);
    const { rp, d, s, ref } = await printed(page, browser, testInfo);
    await ReplacementPage.asRole(browser, approvers.firstApprover, async (tl) => {
      await tl.decideOn(ref, 'Reject', 'Replacement not supported by documents');
      expect((await tl.pageActions(ref)).join(' | '), 'no post action on a rejected replacement').not.toMatch(/Mark printed|Post transaction/i);
    });
    expect(await rp.statusOf(ref), `${ref} status`).toBe('Rejected');
    const source = await certificateRecord(page, s.issuedBy, s.certificate);
    expect(isRetired(source.status, source.replacementReason), `source certificate ${s.certificate} stays active (${source.status})`).toBe(false);
    await rp.openForm();
    await rp.chooseCompanyCode(d.company);
    expect.soft(await rp.offeredCertificates(), `certificate ${s.certificate} can still be used`).toContain(s.certificate);
  });

  test('TC-789 Verify the in-app notifications of the replacement approval', async ({ page, browser }, testInfo) => {
    const approvers = await requireApproverRoles(browser, ['firstApprover']);
    const { rp, d } = await ready(page);
    const s = await spare(rp, d.company, d.stockType);
    const { id: ref } = await rp.replaceAndPrint(d.company, s.certificateNumber, testInfo);
    expect(notificationsFor(await TransactionPage.notificationsOf(browser, approvers.firstApprover), ref), 'the approver is notified of the pending replacement').toMatch(/pending|review/i);
    await ReplacementPage.asRole(browser, approvers.firstApprover, (tl) => tl.decideOn(ref, 'Approve', 'Approved for testing'));
    expect(notificationsFor(await TransactionPage.notificationsOf(browser, 'user'), ref), 'the STO is notified of the approval').toMatch(/approved/i);
  });
});
