import { test, expect, runAsUser } from './fixtures';
import type { Browser, Page, TestInfo } from '@playwright/test';
import {
  DEED, DEED_FILE, DEV_TRANSACTION_TYPES, TRANSFER_KIND_DESCRIPTION, TRANSFER_MESSAGES, TRANSFER_SECTIONS, TRANSFER_STATUS,
  TransferKind, TransferPage,
} from './pages/TransferPage';
import { TransactionPage, notificationsFor, shares, toNumber } from './pages/TransactionPage';
import { TxData, needTx } from './helpers/transactionData';
import { ownTxData as txData, prepareTxData } from './helpers/reusableTxData';
import { formCertificates, freshCertificate, notPostedCertificate, secondTransferee } from './helpers/transferData';
import { requireApproverRoles } from './helpers/approverRoles';
import { shareRecordOf, shareRecordsOf } from './helpers/shareRecords';
import { blocked } from './helpers/blocked';
import { dateStamp } from './helpers/testData';

// Test titles must start with the test case ID from the dashboard so it can map results.
// Share transfer (user story TR-003, cases TC-442..TC-473). The STO is the User role (mrap_test1), so the file runs on the
// saved User session; approver steps sign in as the accounts holding the First / Second Level Approver role.
// Company and stockholders: the automation's reusable test data (helpers/reusableTxData.ts); the transferor is its first
// stockholder, the transferees its second one and one more (helpers/transferData.ts). Source certificates are made with
// direct issues (helpers/transferData.ts): two shared ones for the form-only cases, a fresh one per case that saves.
// Adjusted to the Dev form on 2026-10-29 (discovery): Dev's labels, messages and flow (Save, then Print certificate(s),
// which sends the transfer for approval; 2 approval levels; "Mark printed → post"). Where Dev differs from the story in
// behaviour (share breakdown preview, deed per kind, surrendered certificates scan, Submit blocked until the deed is
// attached, holdings), the checks still follow the case and fail until the tester confirms (TR-003 open points).

runAsUser();
test.beforeAll(async ({ browser }) => {
  test.setTimeout(600_000);
  await prepareTxData(browser);
});

/** The test data of a case: company, stockholders (transferor first) and the shared form certificates. */
async function formData(page: Page, browser: Browser, testInfo: TestInfo, certificates = 1) {
  test.setTimeout(Math.max(test.info().timeout, 900_000)); // the first case of a run may make the certificates
  const d = txData();
  needTx(d, { company: true, stockholders: 2 });
  const certs = certificates ? await formCertificates(page, browser, testInfo, d) : [];
  return { d, certs, transferee: d.stockholders[1] };
}

async function prepared(page: Page, d: TxData, kind: TransferKind = 'Sale') {
  const tp = new TransferPage(page);
  await tp.prepare(d.company, d.stockType, kind);
  return tp;
}

/**
 * Saves a transfer of a fresh posted certificate (half of it, or all of it) to the second stockholder, with a supporting
 * document. Returns the transfer and the figures.
 */
async function savedTransfer(page: Page, browser: Browser, testInfo: TestInfo, d: TxData, kind: TransferKind = 'Sale', full = false) {
  const certificate = await freshCertificate(page, browser, testInfo, d);
  const tp = await prepared(page, d, kind);
  const { onCert, transfer } = await tp.addSourceCertificate(0, certificate, (n) => (full ? n : Math.floor(n / 2)));
  await tp.addTransferee(0, d.stockholders[1], transfer);
  await tp.attachDocument(testInfo);
  const { ref, body } = await tp.save();
  return { tp, ref, body, certificate, onCert, transfer };
}

test.describe('Transfer form', () => {
  test('TC-442 Verify the STO can open the Transfer form', async ({ page }) => {
    const tp = new TransferPage(page);
    await tp.openForm();
    for (const name of TRANSFER_SECTIONS) await expect.soft(tp.section(name), `section "${name}"`).toBeVisible();
    await expect.soft(tp.section('Share breakdown after posting'), 'section "Share breakdown after posting" (TR-003 AC1; not in the Dev form)').toBeVisible();
    await expect(tp.cancelButton).toBeVisible();
    await expect(tp.saveButton, 'Save (Dev; the design calls it Submit transaction)').toBeVisible();
  });

  test('TC-443 Verify the transaction type options of Add a company transaction', async ({ page }) => {
    const tp = new TransferPage(page);
    await tp.openCompanyTransaction();
    const offered: string[] = [];
    for (const t of [...DEV_TRANSACTION_TYPES, 'Stock payment']) if (await tp.typeOption(t).isVisible()) offered.push(t);
    expect(offered, 'Transaction type options').toEqual(DEV_TRANSACTION_TYPES);
    await tp.typeOption('Transfer').click();
    await expect(tp.section('Transfer kind'), 'Transfer can be selected').toBeVisible();
  });

  test('TC-444 Verify Cancel closes the Transfer form without saving', async ({ page }) => {
    const d = txData();
    needTx(d, { company: true });
    const tp = new TransferPage(page);
    await tp.openList();
    const before = await tp.listedReferences(/TRF-\d+/);
    const srf = `SRF-${dateStamp()}`;
    await tp.openForm();
    await tp.chooseCompany(d.company);
    await tp.typeAt(tp.srfNo, srf);
    await tp.cancel();
    await expect(tp.form, 'the form is closed').toBeHidden();
    await tp.openList();
    expect(await tp.listedReferences(/TRF-\d+/), 'no new transfer is listed').toEqual(before);
  });
});

test.describe('Common details', () => {
  test('TC-445 Verify Stock type lists the available stock types of the selected company', async ({ page }) => {
    const d = txData();
    needTx(d, { company: true });
    const expected = [...new Set((await shareRecordsOf(page, d.company)).map((r) => r.stockType))].sort();
    expect(expected.length, `${d.company} must have company share records for more than one stock type`).toBeGreaterThan(1);
    const tp = new TransferPage(page);
    await tp.openForm();
    await tp.chooseCompany(d.company);
    expect((await tp.stockTypeOptions()).sort(), 'Stock type options').toEqual(expected);
  });

  test('TC-446 Verify Par value is auto-filled and read-only', async ({ page }) => {
    const d = txData();
    needTx(d, { company: true });
    const record = await shareRecordOf(page, d.company, d.stockType);
    const tp = new TransferPage(page);
    await tp.openForm();
    await tp.chooseCompany(d.company);
    await tp.chooseStockType(d.stockType);
    expect(await tp.parValueText(), `Par value of ${d.company} / ${d.stockType}`).toBe(record.parValue.toFixed(2));
    await expect(tp.form.getByRole('textbox', { name: /Par value/i }), 'Par value is shown as text, not as an editable field').toHaveCount(0);
  });

  test('TC-447 Verify the Transaction date can be selected', async ({ page }) => {
    const tp = new TransferPage(page);
    await tp.openForm();
    const day = new Date();
    day.setDate(day.getDate() === 1 ? 2 : day.getDate() - 1);
    await tp.setTransactionDate(day);
    const iso = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
    expect(await tp.transactionDateText(), 'Transaction date shows the selected date').toContain(iso);
  });

  test('TC-448 Verify Request reference (SRF no.) and optional Remarks can be entered', async ({ page }) => {
    const tp = new TransferPage(page);
    await tp.openForm();
    expect(await tp.srfNo.getAttribute('aria-label'), 'SRF no. is optional').toBe('Optional');
    expect(await tp.remarks.getAttribute('aria-label'), 'Remarks is optional').toBe('Optional');
    const srf = `SRF-${dateStamp()}`;
    await tp.typeAt(tp.srfNo, srf);
    expect(await tp.valueOf(tp.srfNo), 'SRF no. accepted').toBe(srf);
    await tp.typeAt(tp.remarks, 'Transfer per deed of sale');
    expect(await tp.valueOf(tp.remarks), 'Remarks accepted').toBe('Transfer per deed of sale');
  });
});

test.describe('Transfer kind', () => {
  test('TC-449 Verify the Transfer kind options and descriptions', async ({ page }) => {
    const tp = new TransferPage(page);
    await tp.openForm();
    for (const [kind, description] of Object.entries(TRANSFER_KIND_DESCRIPTION) as Array<[TransferKind, string]>) {
      await expect(tp.transferKind(kind), `option ${kind} with "${description}"`).toHaveText(new RegExp(`^${kind}\\s+${description}$`));
    }
  });

  test('TC-450 Verify only one Transfer kind can be selected', async ({ page }) => {
    // Dev exposes no checked state: the cards are compared as images before and after the change.
    const tp = new TransferPage(page);
    await tp.openForm();
    await tp.chooseKind('Sale');
    const before = await tp.kindImages();
    await tp.chooseKind('Donation');
    const after = await tp.kindImages();
    expect(before.Donation.equals(after.Donation), 'Donation is drawn as selected now').toBe(false);
    expect(before.Sale.equals(after.Sale), 'Sale is drawn as not selected any more').toBe(false);
    expect(before.Assignment.equals(after.Assignment), 'Assignment is unchanged').toBe(true);
    expect(before['Change of nominee'].equals(after['Change of nominee']), 'Change of nominee is unchanged').toBe(true);
  });

  test('TC-451 Verify the deed shown follows the selected Transfer kind', async ({ page }) => {
    const tp = new TransferPage(page);
    await tp.openForm();
    for (const kind of Object.keys(DEED) as TransferKind[]) {
      await tp.chooseKind(kind);
      expect.soft(await tp.documentsText(), `${kind}: Documents to upload asks for the right deed (Dev has one optional "Supporting documents" upload)`).toMatch(DEED[kind]);
    }
  });
});

test.describe('Source certificates', () => {
  test('TC-452 Verify Certificate No. auto-fills the transferor and Shares on cert', async ({ page, browser }, testInfo) => {
    const { d, certs } = await formData(page, browser, testInfo);
    const tp = await prepared(page, d);
    await tp.enterCertificate(0, certs[0]);
    expect(await tp.sourceCell(0, 'Stockholder'), 'transferor name and code').toMatch(new RegExp(`\\S.*\\(${d.stockholders[0]}\\)`));
    expect(await tp.sharesOnCert(0), 'Shares on cert').toBeGreaterThan(0);
  });

  test('TC-453 Verify a certificate that is not posted cannot be used as a source certificate', async ({ page }, testInfo) => {
    const d = txData();
    needTx(d, { company: true, stockholders: 1 });
    const certificate = await notPostedCertificate(page, testInfo, d);
    const tp = await prepared(page, d);
    await tp.enterCertificate(0, certificate);
    expect(await tp.sourceRow(0).textContent(), `${certificate} (printed, waiting for approval) is not accepted`).toContain(TRANSFER_MESSAGES.notPosted);
    expect(await tp.sourceCell(0, 'Shares on cert'), 'no shares on cert').not.toMatch(/\d/);
    await tp.expectNotSaved('certificate not posted');
  });

  test('TC-454 Verify Balance is calculated for a partial transfer', async ({ page, browser }, testInfo) => {
    const { d, certs } = await formData(page, browser, testInfo);
    const tp = await prepared(page, d);
    const { onCert } = await tp.addSourceCertificate(0, certs[0], (n) => Math.floor(n * 0.6));
    expect(await tp.sourceCell(0, 'Balance'), 'Balance after the first value').toBe(`${shares(onCert - Math.floor(onCert * 0.6))} → balance cert`);
    const second = Math.floor(onCert * 0.7);
    await tp.setSharesToTransfer(0, second);
    expect(await tp.sourceCell(0, 'Balance'), 'Balance is updated').toBe(`${shares(onCert - second)} → balance cert`);
  });

  test('TC-455 Verify more source certificates can be added with Add source certificate', async ({ page, browser }, testInfo) => {
    const { d, certs } = await formData(page, browser, testInfo, 2);
    const tp = await prepared(page, d);
    const one = await tp.addSourceCertificate(0, certs[0], (n) => Math.floor(n * 0.6));
    await tp.addSource();
    const two = await tp.addSourceCertificate(1, certs[1], (n) => n);
    await expect(tp.sourceRows, 'two certificate rows').toHaveCount(2);
    expect(await tp.sourceCell(1, 'Stockholder'), 'second row transferor').toMatch(new RegExp(`\\(${d.stockholders[0]}\\)`));
    expect(await tp.totalToTransfer(), 'Total to transfer is the sum').toBe(one.transfer + two.transfer);
  });

  test('TC-456 Verify a source certificate can be removed', async ({ page, browser }, testInfo) => {
    const { d, certs } = await formData(page, browser, testInfo, 2);
    const tp = await prepared(page, d);
    const one = await tp.addSourceCertificate(0, certs[0], (n) => Math.floor(n * 0.6));
    await tp.addSourceCertificate(1, certs[1], (n) => Math.floor(n * 0.5));
    expect((await tp.balanceLines()).join('\n'), 'both balance certificates are listed').toMatch(new RegExp(`Certificate ${certs[1]}`));
    await tp.removeSource(1);
    await expect(tp.sourceRows, 'one certificate row left').toHaveCount(1);
    expect(await tp.totalToTransfer(), 'Total to transfer without the removed row').toBe(one.transfer);
    expect((await tp.balanceLines()).join('\n'), 'the removed certificate is no longer listed under the transferees').not.toMatch(new RegExp(`Certificate ${certs[1]}\\b`));
  });

  test('TC-457 Verify an error is shown when Shares to transfer exceeds Shares on cert', async ({ page, browser }, testInfo) => {
    const { d, certs, transferee } = await formData(page, browser, testInfo);
    const tp = await prepared(page, d);
    const { transfer } = await tp.addSourceCertificate(0, certs[0], (n) => n + 1);
    await tp.addTransferee(0, transferee, transfer);
    await tp.attachDocument(testInfo);
    expect(await tp.sourceRow(0).textContent(), 'message under Shares to transfer').toContain(TRANSFER_MESSAGES.exceedsCert);
    await tp.expectNotSaved('Shares to transfer above Shares on cert');
  });

  test('TC-458 Verify Shares to transfer equal to Shares on cert is accepted (full transfer)', async ({ page, browser }, testInfo) => {
    const { d, certs } = await formData(page, browser, testInfo);
    const tp = await prepared(page, d);
    await tp.addSourceCertificate(0, certs[0], (n) => n);
    expect(await tp.sourceRow(0).textContent(), 'no error').not.toContain(TRANSFER_MESSAGES.exceedsCert);
    expect(await tp.sourceCell(0, 'Balance'), 'Balance 0, no balance certificate').toBe('0');
    expect(await tp.balanceLines(), 'no balance reissued to the transferor').toEqual([]);
  });
});

test.describe('Transferees', () => {
  test('TC-459 Verify a transferee can be added with Add transferee', async ({ page, browser }, testInfo) => {
    const { d, certs, transferee } = await formData(page, browser, testInfo);
    const tp = await prepared(page, d);
    const { transfer } = await tp.addSourceCertificate(0, certs[0], (n) => n);
    await tp.addTransferee(0, transferee, transfer);
    const line = await tp.transfereeText(0);
    expect(line, 'the transferee is selected ("Name (code)")').toMatch(new RegExp(`\\(${transferee}\\)`));
    expect(line, 'New certificate no. shows "Assigned at printing"').toContain('Assigned at printing');
    await expect(tp.transfereeRow(0).getByRole('textbox'), 'New certificate no. cannot be edited (only stockholder and shares are fields)').toHaveCount(2);
    expect(await tp.allocation(), 'allocation').toMatchObject({ toTransfer: transfer, allocated: transfer, remaining: 0 });
  });

  test('TC-460 Verify the shares can be split across several transferees', async ({ page, browser }, testInfo) => {
    const { d, certs, transferee } = await formData(page, browser, testInfo);
    const other = await secondTransferee(page);
    const tp = await prepared(page, d);
    const { transfer } = await tp.addSourceCertificate(0, certs[0], (n) => n);
    const first = Math.floor(transfer * 0.7);
    await tp.addTransferee(0, transferee, first);
    expect(await tp.allocation(), 'after the first transferee').toMatchObject({ toTransfer: transfer, allocated: first, remaining: transfer - first });
    await tp.addTransferee(1, other, transfer - first);
    expect(await tp.allocation(), 'after the second transferee').toMatchObject({ toTransfer: transfer, allocated: transfer, remaining: 0 });
  });

  test('TC-461 Verify transferees cannot receive more shares than the total to transfer', async ({ page, browser }, testInfo) => {
    const { d, certs, transferee } = await formData(page, browser, testInfo);
    const other = await secondTransferee(page);
    const tp = await prepared(page, d);
    const { transfer } = await tp.addSourceCertificate(0, certs[0], (n) => Math.floor(n / 2));
    await tp.attachDocument(testInfo);
    const first = Math.floor(transfer * 0.7);
    const second = transfer - first + Math.floor(transfer * 0.1);
    await tp.addTransferee(0, transferee, first);
    await tp.addTransferee(1, other, second);
    expect(await tp.allocation(), 'allocated more than the total').toMatchObject({ toTransfer: transfer, allocated: first + second });
    expect(await tp.screenText(), 'the allocation message').toMatch(TRANSFER_MESSAGES.allocation);
    await tp.expectNotSaved('over-allocated transferees');
  });

  test('TC-462 Verify the transfer cannot be submitted when not all shares are allocated', async ({ page, browser }, testInfo) => {
    const { d, certs, transferee } = await formData(page, browser, testInfo);
    const tp = await prepared(page, d);
    const { transfer } = await tp.addSourceCertificate(0, certs[0], (n) => n);
    await tp.attachDocument(testInfo);
    const part = Math.floor(transfer * 0.7);
    await tp.addTransferee(0, transferee, part);
    expect(await tp.allocation()).toMatchObject({ toTransfer: transfer, allocated: part, remaining: transfer - part });
    const m = (await tp.screenText()).match(TRANSFER_MESSAGES.allocation);
    expect(m?.slice(1).map(toNumber), 'the message "Total shares received (…) must equal shares to transfer (…)."').toEqual([part, transfer]);
    await tp.expectNotSaved('not all shares allocated');
  });

  test('TC-463 Verify a transfer cannot add new shares to the company', async ({ page, browser }, testInfo) => {
    test.setTimeout(1_500_000);
    const approvers = await requireApproverRoles(browser, ['firstApprover', 'secondApprover']);
    const d = txData();
    needTx(d, { company: true, stockholders: 2 });
    const tp = await prepared(page, d);
    await tp.addTransferee(0, d.stockholders[1], 100);
    expect(await tp.screenText(), 'no field for new / subscribed shares').not.toMatch(/Subscribed shares|New shares|Number of shares/i);
    await tp.expectNotSaved('shares without a source certificate');
    expect(await tp.screenText(), 'shares can only come from source certificates').toContain(TRANSFER_MESSAGES.noSource);
    const before = await shareRecordOf(page, d.company, d.stockType);
    const saved = await savedTransfer(page, browser, testInfo, d);
    await saved.tp.printApproveAndPost(browser, saved.ref, approvers);
    const after = await shareRecordOf(page, d.company, d.stockType);
    // The direct issue that made the source certificate adds its shares; the transfer itself must add none.
    expect(after.totalIssuedShares, 'issued shares: only the source certificate\'s direct issue added shares').toBe(before.totalIssuedShares + saved.onCert);
  });
});

test.describe('Share breakdown', () => {
  test('TC-464 Verify the share breakdown after posting for a partial transfer to two transferees', async ({ page, browser }, testInfo) => {
    const { d, certs, transferee } = await formData(page, browser, testInfo);
    const other = await secondTransferee(page);
    const tp = await prepared(page, d);
    const { onCert, transfer } = await tp.addSourceCertificate(0, certs[0], (n) => Math.floor(n * 0.6));
    const a = Math.floor(transfer * 0.7);
    await tp.addTransferee(0, transferee, a);
    await tp.addTransferee(1, other, transfer - a);
    expect((await tp.balanceLines()).join('\n'), 'the transferor gets a balance certificate').toContain(`${TRANSFER_MESSAGES.balanceLine} · ${shares(onCert - transfer)} · Certificate ${certs[0]}`);
    await expect(tp.section('Share breakdown after posting'), 'Share breakdown after posting (Before / After per stockholder; TR-003 AC7, not in the Dev form)').toBeVisible({ timeout: 5000 });
  });

  test('TC-465 Verify the share breakdown is recalculated when the shares change', async ({ page, browser }, testInfo) => {
    const { d, certs, transferee } = await formData(page, browser, testInfo);
    const tp = await prepared(page, d);
    const { onCert, transfer } = await tp.addSourceCertificate(0, certs[0], (n) => Math.floor(n * 0.6));
    await tp.addTransferee(0, transferee, transfer);
    expect((await tp.balanceLines()).join('\n'), 'partial transfer: balance certificate listed').toContain(`${shares(onCert - transfer)} · Certificate ${certs[0]}`);
    await tp.setSharesToTransfer(0, onCert);
    await tp.typeAt(tp.sharesReceived(0), onCert);
    expect(await tp.allocation(), 'the totals are recalculated').toMatchObject({ toTransfer: onCert, allocated: onCert, remaining: 0 });
    expect(await tp.balanceLines(), 'whole certificate transferred: no balance certificate').toEqual([]);
    await expect.soft(tp.section('Share breakdown after posting'), 'Share breakdown after posting with the After values (TR-003 AC7, not in the Dev form)').toBeVisible({ timeout: 5000 });
  });
});

test.describe('Supporting documents', () => {
  test('TC-466 Verify the deed can be attached and removed', async ({ page }, testInfo) => {
    const tp = new TransferPage(page);
    await tp.openForm();
    await tp.attachDocument(testInfo);
    expect(await tp.documentsText(), 'the attached file name').toContain(DEED_FILE);
    await tp.removeDocument();
    const docs = await tp.documentsText();
    expect(docs, 'the document is removed').not.toContain(DEED_FILE);
    expect(docs, 'it can be attached again (optional: tester 2026-11-26)').toMatch(/Upload|Attach File/i);
  });

  test('TC-467 Verify the surrendered certificates scan can be uploaded', async ({ page, browser }, testInfo) => {
    const { d, certs } = await formData(page, browser, testInfo);
    const tp = await prepared(page, d);
    await tp.addSourceCertificate(0, certs[0], (n) => n);
    // An optional upload (tester 2026-11-26); TR-003 AC9 names it after the source certificates.
    expect(await tp.documentsText(), 'Documents to upload offers the scan of the surrendered certificates (TR-003 AC9; Dev has one optional "Supporting documents" upload)').toMatch(/Surrendered certificates/i);
  });
});

test.describe('Submission & approval', () => {
  test.describe.configure({ timeout: 1_200_000 });

  test('TC-468 Verify Submit transaction is blocked until all shares are allocated (deed optional)', async ({ page, browser }, testInfo) => {
    const d = txData();
    needTx(d, { company: true, stockholders: 2 });
    const certificate = await freshCertificate(page, browser, testInfo, d); // in case Dev saves the unallocated form
    const tp = await prepared(page, d);
    const { transfer } = await tp.addSourceCertificate(0, certificate, (n) => n);
    await tp.expectNotSaved('shares not allocated yet');
    await tp.addTransferee(0, d.stockholders[1], transfer);
    // Tester 2026-11-26: documents are optional on every transaction, so the deed is not a condition.
    await expect(tp.saveButton, 'all shares allocated, no deed: Save is enabled').toBeEnabled();
    expect.soft(await tp.shows(/Blocked:.*deed/i), 'no Blocked message asking for the deed').toBe(false);
  });

  test('TC-469 Verify the STO can submit a Sale transfer', async ({ page, browser }, testInfo) => {
    const d = txData();
    needTx(d, { company: true, stockholders: 2 });
    const { tp, ref, body } = await savedTransfer(page, browser, testInfo, d, 'Sale');
    expect(body.status, 'saved with status Submitted').toBe('Submitted');
    expect(await tp.rowText(ref), 'listed in the Transfer list').toMatch(TRANSFER_STATUS.saved);
    const printed = await tp.printCertificates(ref);
    expect(printed.length, 'a new certificate for the transferee and the balance certificate').toBe(2);
    expect(await tp.rowText(ref), 'printing sends it to the 1st Level Approver').toMatch(TRANSFER_STATUS.pending);
  });

  test('TC-470 Verify an Assignment, Donation and Change of nominee transfer can be submitted', async ({ page, browser }, testInfo) => {
    test.setTimeout(2_400_000);
    const d = txData();
    needTx(d, { company: true, stockholders: 2 });
    for (const kind of ['Assignment', 'Donation', 'Change of nominee'] as TransferKind[]) {
      const { tp, ref, body } = await savedTransfer(page, browser, testInfo, d, kind);
      expect.soft(body.transferType, `${kind}: saved with its transfer kind`).toBe(kind);
      await tp.printCertificates(ref);
      expect.soft(await tp.rowText(ref), `${kind}: routed to the 1st Level Approver`).toMatch(TRANSFER_STATUS.pending);
      expect.soft(await tp.detailsText(ref), `${kind}: the details show the transfer kind`).toContain(`Transfer · ${kind}`);
    }
  });

  test('TC-471 Verify the 1st Level Approver is notified of a submitted transfer', async ({ page, browser }, testInfo) => {
    const approvers = await requireApproverRoles(browser, ['firstApprover']);
    const d = txData();
    needTx(d, { company: true, stockholders: 2 });
    const { tp, ref } = await savedTransfer(page, browser, testInfo, d);
    await tp.printCertificates(ref);
    const text = notificationsFor(await TransactionPage.notificationsOf(browser, approvers.firstApprover), ref);
    expect(text, `a notification that ${ref} is waiting for approval`).toMatch(new RegExp(`Transaction ${ref} is pending your review`));
  });
});

test.describe('Posting', () => {
  test.describe.configure({ timeout: 1_500_000 });

  test('TC-472 Verify the certificates are updated after a partial transfer is posted', async ({ page, browser }, testInfo) => {
    const approvers = await requireApproverRoles(browser, ['firstApprover', 'secondApprover']);
    const d = txData();
    needTx(d, { company: true, stockholders: 2 });
    const { tp, ref, certificate, onCert, transfer } = await savedTransfer(page, browser, testInfo, d);
    const printed = await tp.printApproveAndPost(browser, ref, approvers);
    expect(await tp.rowText(ref), `${ref} is posted`).toMatch(TRANSFER_STATUS.posted);
    const newCert = printed.find((c) => c.holderStockholderCode === d.stockholders[1]);
    const balance = printed.find((c) => c.holderStockholderCode === d.stockholders[0]);
    expect(newCert?.shares, `new certificate of ${d.stockholders[1]}`).toBe(transfer);
    expect(balance?.shares, `balance certificate of ${d.stockholders[0]}`).toBe(onCert - transfer);
    // No Dev screen shows a "Transferred" tag: the source certificate must just no longer be usable, the new ones must be.
    const check = await prepared(page, d);
    await check.enterCertificate(0, certificate);
    expect(await check.sourceRow(0).textContent(), `${certificate} is used up (transferred)`).toContain(TRANSFER_MESSAGES.notPosted);
    for (const [i, c] of [newCert!, balance!].entries()) {
      await check.enterCertificate(i + 1, c.number);
      expect(await check.sourceCell(i + 1, 'Stockholder'), `certificate ${c.number} holder`).toContain(`(${c.holderStockholderCode})`);
      expect(await check.sharesOnCert(i + 1), `certificate ${c.number} shares`).toBe(c.shares);
    }
  });

  test('TC-473 Verify the holdings of the transferor and transferees are updated after posting', async () => {
    blocked('No Dev screen shows a stockholder\'s holdings yet (Stockholder view has no shares; Transactions > Certificates / Stockholders tabs are empty), so the holdings after posting cannot be checked (TR-003 open point)');
  });
});
