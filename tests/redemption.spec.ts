import { test, expect, runAsUser } from './fixtures';
import type { Browser, Page, TestInfo } from '@playwright/test';
import {
  REDEMPTION_MESSAGES, REDEMPTION_SECTIONS, REDEMPTION_TYPE_DESCRIPTION, REFERENCE_NO, RedemptionData, RedemptionPage, RedemptionType,
  markUsed, money, needData, partialOf, redemptionData, shares, spareCertificate,
} from './pages/RedemptionPage';
import { TransactionPage, notificationsFor } from './pages/TransactionPage';
import { DEV_TRANSACTION_TYPES } from './pages/TransferPage';
import { requireApproverRoles } from './helpers/approverRoles';
import { shareRecordOf, shareRecordsOf } from './helpers/shareRecords';
import { certificatesOf } from './helpers/certificateRecords';

// Test titles must start with the test case ID from the dashboard so it can map results.
// Redemption request (user story TR-008, Jira STS-33, cases TC-379..TC-407), against the rebuilt Dev form (2026-10-29,
// see tests/pages/RedemptionPage.ts). The STO is the User role (mrap_test1), so the file runs on the saved User session;
// approver steps sign in as the accounts holding the approver roles.
// Data: posted certificates of TESTCO1028143328 / TESTCO1028143444 made by tests/data-setup/redemption-data.ts (or .env
// REDEMPTION_*). Saving or submitting a redemption does not use a certificate up, so the form-only and submit-only cases
// share REDEMPTION_CERTIFICATES; the posting cases take a fresh spare certificate each and record it as used.

runAsUser();

/** Opens the Redemption form with the company, stock type and redemption type chosen. */
async function prepared(page: Page, d: RedemptionData, type: RedemptionType = 'Reissuable', company = d.company, stockType = d.stockType) {
  const rp = new RedemptionPage(page);
  await rp.prepare(company, stockType, type);
  return rp;
}

/** Encodes one certificate (partial redemption), attaches the board resolution and saves; returns the reference no. */
async function submitted(page: Page, testInfo: TestInfo, d: RedemptionData, type: RedemptionType, certificate: string) {
  const rp = await prepared(page, d, type);
  const { held, redeemed } = await rp.addCertificateToRedeem(0, certificate, partialOf);
  const stockholder = await rp.cell(0, 'Stockholder');
  await rp.attachBoardResolution(testInfo);
  const { ref, body } = await rp.submitRedemption();
  return { rp, ref, body, certificate, held, redeemed, stockholder };
}

/** Submits a redemption of a fresh spare certificate and has it approved and posted; the certificate is recorded as used. */
async function posted(page: Page, browser: Browser, testInfo: TestInfo, d: RedemptionData, type: RedemptionType) {
  const approvers = await requireApproverRoles(browser, ['firstApprover', 'secondApprover']);
  const certificate = spareCertificate(d);
  const s = await submitted(page, testInfo, d, type, certificate);
  markUsed(d.company, d.stockType, certificate, s.ref, `${type} ${s.redeemed} of ${s.held}, posted by redemption.spec.ts`);
  await s.rp.approveAndPost(browser, s.ref, approvers);
  expect(await s.rp.statusOf(s.ref), `${s.ref} is posted`).toMatch(/Posted/);
  return s;
}

const seq = (ref: string) => Number(ref.replace(/^RED-/, ''));
const outstanding = (r: { outstandingShares?: number; totalIssuedShares: number; totalRedeemedShares: number }) => r.outstandingShares ?? r.totalIssuedShares - r.totalRedeemedShares;

test.describe('Redemption form', () => {
  test('TC-379 Verify the STO can open the Redemption form', async ({ page }) => {
    const rp = new RedemptionPage(page);
    await rp.openForm();
    await expect(rp.formTitle).toBeVisible();
    for (const name of REDEMPTION_SECTIONS) await expect.soft(rp.section(name), `section "${name}"`).toBeVisible();
    for (const label of ['Authorized', 'Issued and outstanding', 'Treasury']) expect.soft(await rp.shows(label), `share totals preview: ${label}`).toBe(true);
    await expect(rp.cancelButton).toBeVisible();
    await expect(rp.submitButton).toBeVisible();
  });

  test('TC-380 Verify the transaction type options of Add a company transaction', async ({ page }) => {
    const rp = new RedemptionPage(page);
    await rp.openCompanyTransaction();
    expect(await rp.typeChips(), 'Transaction type options').toEqual(DEV_TRANSACTION_TYPES);
    const before = await rp.typeOption('Redemption').screenshot();
    await rp.typeOption('Redemption').click();
    await expect(rp.section('Redemption type'), 'the Redemption form is shown').toBeVisible();
    await page.waitForTimeout(500);
    expect((await rp.typeOption('Redemption').screenshot()).equals(before), 'Redemption is highlighted as the selected type').toBe(false);
  });
});

test.describe('Common details', () => {
  test('TC-381 Verify Stock type lists the available stock types of the selected company', async ({ page }) => {
    const d = redemptionData();
    needData(d, { company: true });
    const expected = (await shareRecordsOf(page, d.company)).map((r) => r.stockType);
    expect(expected.length, `${d.company} must have company share records for more than one stock type`).toBeGreaterThan(1);
    const rp = new RedemptionPage(page);
    await rp.openForm();
    await rp.chooseCompany(d.company);
    expect((await rp.stockTypeOptions()).sort(), 'Stock type options').toEqual([...new Set(expected)].sort());
  });

  test('TC-382 Verify Par value is auto-filled and read-only', async ({ page }) => {
    const d = redemptionData();
    needData(d, { company: true });
    const record = await shareRecordOf(page, d.company, d.stockType);
    const rp = await prepared(page, d);
    const shown = await rp.parValueText();
    expect(shown, `Par value of ${d.company} / ${d.stockType}`).toBe(money(record.parValue));
    expect(await rp.tryEditParValue('99'), 'Par value cannot be edited').toBe(shown);
  });

  test('TC-383 Verify the Transaction date can be selected', async ({ page }) => {
    const rp = new RedemptionPage(page);
    await rp.openForm();
    // A day other than the default (today) when the month allows it, so the change is visible.
    const today = new Date();
    const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() > 1 ? today.getDate() - 1 : today.getDate());
    await rp.setTransactionDate(date);
    const iso = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    expect(await rp.transactionDateText(), 'Transaction date shows the selected date').toBe(iso);
  });

  test('TC-384 Verify any stock type can be redeemed as Reissuable', async ({ page }) => {
    const d = redemptionData();
    needData(d, { company: true, certificates: 1, common: true });
    for (const [stockType, certificate] of [[d.commonStockType, d.commonCertificate], [d.stockType, d.certificates[0]]]) {
      const rp = await prepared(page, d, 'Reissuable', d.company, stockType);
      const { redeemed } = await rp.addCertificateToRedeem(0, certificate, partialOf);
      expect(await rp.shows(REDEMPTION_MESSAGES.noTreasury), `${stockType}: no treasury error`).toBe(false);
      expect(await rp.shows(/^Error:/), `${stockType}: no error on the form`).toBe(false);
      expect(await rp.afterPostingText(), `${stockType}: Certificates after posting is filled in`).toMatch(new RegExp(`Treasury certificate · ${shares(redeemed)} shares`));
      const t = await rp.shareTotals();
      expect(t.treasury.after, `${stockType}: the share totals preview is filled in`).toBe(t.treasury.before + redeemed);
    }
  });

  test('TC-385 Verify Reference No. is generated in the RED- format', async ({ page }, testInfo) => {
    test.setTimeout(300_000); // two submissions
    const d = redemptionData();
    needData(d, { company: true, certificates: 2 });
    const first = await submitted(page, testInfo, d, 'Reissuable', d.certificates[0]);
    expect(await first.rp.rowText(first.ref), `${first.ref} in the Redemption list`).toContain(first.ref);
    const second = await submitted(page, testInfo, d, 'Reissuable', d.certificates[1]);
    expect(await second.rp.rowText(second.ref), `${second.ref} in the Redemption list`).toContain(second.ref);
    for (const ref of [first.ref, second.ref]) expect(ref).toMatch(new RegExp(`^${REFERENCE_NO.source}$`));
    expect(second.ref, 'the reference nos. are unique').not.toBe(first.ref);
    expect(seq(second.ref), 'the second follows the first in sequence').toBeGreaterThan(seq(first.ref));
  });
});

test.describe('Redemption type', () => {
  test('TC-386 Verify the Redemption type options and descriptions', async ({ page }) => {
    const rp = new RedemptionPage(page);
    await rp.openForm();
    for (const [type, description] of Object.entries(REDEMPTION_TYPE_DESCRIPTION) as Array<[RedemptionType, string]>) {
      await expect(rp.redemptionType(type), `option ${type}`).toBeVisible();
      await expect(rp.redemptionType(type), `${type} description`).toHaveAccessibleName(new RegExp(description.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    }
  });

  test('TC-387 Verify only one Redemption type can be selected', async ({ page }) => {
    const rp = new RedemptionPage(page);
    await rp.openForm();
    // Flutter exposes no checked state: the chosen card is told apart by how it is drawn.
    await rp.chooseRedemptionType('Reissuable');
    const reissuable = await rp.typeImages();
    await rp.chooseRedemptionType('Decrease in capital stock');
    const decrease = await rp.typeImages();
    expect(decrease['Decrease in capital stock'].equals(reissuable['Decrease in capital stock']), 'Decrease in capital stock is drawn as selected').toBe(false);
    expect(decrease.Reissuable.equals(reissuable.Reissuable), 'Reissuable is drawn as not selected any more').toBe(false);
    await rp.chooseRedemptionType('Reissuable');
    const again = await rp.typeImages();
    expect(again.Reissuable.equals(reissuable.Reissuable), 'Reissuable is selected again').toBe(true);
    expect(again['Decrease in capital stock'].equals(reissuable['Decrease in capital stock']), 'Decrease in capital stock is not selected together with Reissuable').toBe(true);
  });
});

test.describe('Treasury validation', () => {
  test('TC-388 Verify the treasury error when the company has no treasury share remaining', async ({ page }) => {
    const d = redemptionData();
    needData(d, { noTreasury: true, noTreasuryCertificate: true });
    const rp = await prepared(page, d, 'Reissuable', d.noTreasuryCompany);
    await rp.chooseRedemptionType('Reissuable');
    // Where the error shows is not designed: look for it on the whole form, also once a certificate is added.
    let shown = await rp.shows(REDEMPTION_MESSAGES.noTreasury);
    if (!shown) {
      await rp.addCertificateToRedeem(0, d.noTreasuryCertificate, partialOf);
      shown = await rp.shows(REDEMPTION_MESSAGES.noTreasury);
    }
    expect(shown, `treasury error for ${d.noTreasuryCompany} (no treasury stockholder) with Reissuable`).toBe(true);
  });

  test('TC-389 Verify a Reissuable redemption cannot be submitted while the treasury error is shown', async ({ page }, testInfo) => {
    const d = redemptionData();
    needData(d, { noTreasury: true, noTreasuryCertificate: true });
    const rp = await prepared(page, d, 'Reissuable', d.noTreasuryCompany);
    await rp.addCertificateToRedeem(0, d.noTreasuryCertificate, partialOf);
    await rp.attachBoardResolution(testInfo);
    if (await rp.submitButton.isEnabled()) {
      const res = await rp.submitAndCapture(10_000);
      const body = res ? await res.text().catch(() => '') : '';
      expect(res === null || res.status() >= 400, `the redemption must not be saved (reply: ${res?.status()} ${body.slice(0, 200)})`).toBe(true);
      await page.waitForTimeout(1500);
    }
    expect(await rp.shows(REDEMPTION_MESSAGES.noTreasury), 'the treasury error is shown').toBe(true);
    await expect(rp.formTitle, 'the STO stays on the form').toBeVisible();
  });
});

test.describe('Certificates to redeem', () => {
  test('TC-390 Verify Certificate No. auto-fills the Stockholder and Shares held', async ({ page }) => {
    const d = redemptionData();
    needData(d, { company: true, certificates: 1 });
    const rp = await prepared(page, d);
    await rp.enterCertificate(0, d.certificates[0]);
    expect(await rp.cell(0, 'Stockholder'), 'Stockholder shows the holder name and code, e.g. "Jose Miguel Santiago (002)"').toMatch(/\S.*\(\s*[\w-]+\s*\)$/);
    expect(await rp.sharesHeld(0), 'Shares held shows the certificate shares').toBeGreaterThan(0);
  });

  test('TC-391 Verify Amount is calculated from Shares redeemed and Price / share', async ({ page }) => {
    const d = redemptionData();
    needData(d, { company: true, certificates: 1 });
    const rp = await prepared(page, d);
    const { redeemed } = await rp.addCertificateToRedeem(0, d.certificates[0], (held) => Math.min(2000, held), '50.00');
    expect(await rp.cell(0, 'Amount'), `Amount = ${shares(redeemed)} x 50.00`).toBe(money(redeemed * 50));
    await expect(rp.amountCell(0).getByRole('textbox'), 'Amount is read-only (shown as text, no field)').toHaveCount(0);
  });

  test('TC-392 Verify Amount is recalculated when Shares redeemed or Price / share changes', async ({ page }) => {
    const d = redemptionData();
    needData(d, { company: true, certificates: 1 });
    const rp = await prepared(page, d);
    const { held } = await rp.addCertificateToRedeem(0, d.certificates[0], (h) => Math.min(2000, h), '50.00');
    const changed = Math.min(1000, Math.max(1, held - 1));
    await rp.setSharesRedeemed(0, changed);
    expect(await rp.cell(0, 'Amount'), 'Amount after changing Shares redeemed').toBe(money(changed * 50));
    await rp.setPrice(0, '60.00');
    expect(await rp.cell(0, 'Amount'), 'Amount after changing Price / share').toBe(money(changed * 60));
  });

  test('TC-393 Verify more certificates can be added with Add certificate', async ({ page }) => {
    const d = redemptionData();
    needData(d, { company: true, certificates: 2 });
    const rp = await prepared(page, d);
    const one = await rp.addCertificateToRedeem(0, d.certificates[0], (h) => Math.min(2000, h));
    await rp.addCertificate();
    const two = await rp.addCertificateToRedeem(1, d.certificates[1], (h) => Math.min(1000, h));
    expect(await rp.certificateRowCount, 'both certificate rows').toBe(2);
    expect(await rp.cell(0, 'Amount')).toBe(money(one.redeemed * 50));
    expect(await rp.cell(1, 'Amount')).toBe(money(two.redeemed * 50));
    expect(await rp.certificateSummary()).toBe(`2 certificates · ${shares(one.redeemed + two.redeemed)} shares`);
  });
});

test.describe('Shares redeemed validation', () => {
  test('TC-394 Verify an error is shown when Shares redeemed exceeds Shares held', async ({ page }, testInfo) => {
    const d = redemptionData();
    needData(d, { company: true, certificates: 1 });
    const rp = await prepared(page, d);
    await rp.addCertificateToRedeem(0, d.certificates[0], (held) => held + 1);
    await rp.attachBoardResolution(testInfo);
    expect(await rp.shows(REDEMPTION_MESSAGES.exceedsHeld), 'shares redeemed error').toBe(true);
    await rp.expectNotSubmitted('Shares redeemed exceeds Shares held');
  });

  test('TC-395 Verify Shares redeemed equal to Shares held is accepted (full redemption)', async ({ page }) => {
    const d = redemptionData();
    needData(d, { company: true, certificates: 1 });
    const rp = await prepared(page, d);
    const { held } = await rp.addCertificateToRedeem(0, d.certificates[0], (h) => h);
    expect(await rp.shows(REDEMPTION_MESSAGES.exceedsHeld), 'no error for the boundary value').toBe(false);
    const preview = await rp.afterPostingText();
    expect(preview, 'original certificate tagged Cancelled').toMatch(new RegExp(`^${d.certificates[0]} · ${shares(held)} shares Cancelled$`, 'm'));
    expect(preview, `Treasury certificate for ${shares(held)} shares`).toMatch(new RegExp(`^Treasury certificate · ${shares(held)} shares`, 'm'));
    expect(preview, 'no Balance certificate for a full redemption').not.toMatch(/Balance certificate/);
  });
});

test.describe('Posting preview', () => {
  test('TC-396 Verify Certificates after posting for a partial Reissuable redemption', async ({ page }) => {
    const d = redemptionData();
    needData(d, { company: true, certificates: 1 });
    const rp = await prepared(page, d);
    const { held, redeemed } = await rp.addCertificateToRedeem(0, d.certificates[0], partialOf);
    const holder = (await rp.cell(0, 'Stockholder')).replace(/\s*\([^)]*\)\s*$/, '');
    const preview = await rp.afterPostingText();
    expect(preview, 'original certificate with its shares, tagged Cancelled').toMatch(new RegExp(`^${d.certificates[0]} · ${shares(held)} shares Cancelled$`, 'm'));
    expect(preview, `Balance certificate · ${shares(held - redeemed)} shares to ${holder}, Assigned at printing`)
      .toMatch(new RegExp(`^Balance certificate · ${shares(held - redeemed)} shares to ${holder.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} Assigned at printing$`, 'm'));
    expect(preview, `Treasury certificate · ${shares(redeemed)} shares, Next treasury no.`).toMatch(new RegExp(`^Treasury certificate · ${shares(redeemed)} shares Next treasury no\\.$`, 'm'));
  });

  test('TC-397 Verify Certificates after posting for a Decrease in capital stock redemption', async ({ page }) => {
    const d = redemptionData();
    needData(d, { company: true, certificates: 1 });
    const rp = await prepared(page, d, 'Decrease in capital stock');
    const { held, redeemed } = await rp.addCertificateToRedeem(0, d.certificates[0], partialOf);
    const holder = (await rp.cell(0, 'Stockholder')).replace(/\s*\([^)]*\)\s*$/, '');
    const preview = await rp.afterPostingText();
    expect(preview, 'original certificate tagged Cancelled').toMatch(new RegExp(`^${d.certificates[0]} · ${shares(held)} shares Cancelled$`, 'm'));
    expect(preview, `Balance certificate for ${shares(held - redeemed)} shares to the same stockholder`).toMatch(new RegExp(`^Balance certificate · ${shares(held - redeemed)} shares to ${holder.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'm'));
    expect(preview, 'no Treasury certificate').not.toMatch(/Treasury certificate/);
  });

  test('TC-398 Verify the share totals preview for a Reissuable redemption', async ({ page }) => {
    const d = redemptionData();
    needData(d, { company: true, certificates: 1 });
    const record = await shareRecordOf(page, d.company, d.stockType);
    const rp = await prepared(page, d);
    const { redeemed } = await rp.addCertificateToRedeem(0, d.certificates[0], partialOf);
    const t = await rp.shareTotals();
    expect(t.title.toUpperCase(), 'the panel is titled with the stock type and company').toBe(`${d.stockType} · ${record.companyName}`.toUpperCase());
    expect(t.authorized, 'Authorized unchanged').toEqual({ before: record.authorizedShares, after: record.authorizedShares });
    expect(t.outstanding, `Issued and outstanding reduced by ${redeemed}`).toEqual({ before: outstanding(record), after: outstanding(record) - redeemed });
    expect(t.treasury, `Treasury increased by ${redeemed}`).toEqual({ before: record.totalTreasuryShares, after: record.totalTreasuryShares + redeemed });
  });

  test('TC-399 Verify the share totals preview for a Decrease in capital stock redemption', async ({ page }) => {
    const d = redemptionData();
    needData(d, { company: true, certificates: 1 });
    const record = await shareRecordOf(page, d.company, d.stockType);
    const rp = await prepared(page, d, 'Decrease in capital stock');
    const { redeemed } = await rp.addCertificateToRedeem(0, d.certificates[0], partialOf);
    const t = await rp.shareTotals();
    expect(t.authorized, 'Authorized unchanged (the decrease is recorded under Amendments)').toEqual({ before: record.authorizedShares, after: record.authorizedShares });
    expect(t.outstanding, `Issued and outstanding reduced by ${redeemed}`).toEqual({ before: outstanding(record), after: outstanding(record) - redeemed });
    expect(t.treasury, 'Treasury unchanged').toEqual({ before: record.totalTreasuryShares, after: record.totalTreasuryShares });
  });
});

test.describe('Submission & approval', () => {
  test('TC-400 Verify the Board resolution can be attached and removed', async ({ page }, testInfo) => {
    const rp = new RedemptionPage(page);
    await rp.openForm();
    expect(await rp.documentsText(), 'no file attached yet').toMatch(/Board resolution No file attached/);
    await rp.attachBoardResolution(testInfo);
    expect(await rp.documentsText(), 'the attached file name').toMatch(/Board resolution board-resolution-redemption\.pdf/);
    await rp.removeBoardResolution();
    expect(await rp.documentsText(), 'the file is removed').toMatch(/Board resolution No file attached/);
    await expect(rp.boardResolutionUpload, 'the board resolution can be attached again').toBeVisible();
    // Tester 2026-11-26: the board resolution is optional, so the Blocked message must not ask for it.
    expect.soft(await rp.shows(REDEMPTION_MESSAGES.asksForDocument), 'no Blocked message asking for the board resolution').toBe(false);
  });

  test('TC-401 Verify Submit transaction is blocked until a certificate is added (board resolution optional)', async ({ page }, testInfo) => {
    const d = redemptionData();
    needData(d, { company: true, certificates: 1 });
    const rp = await prepared(page, d);
    await expect(rp.submitButton, 'no certificate: Submit transaction is disabled').toBeDisabled();
    expect(await rp.shows(REDEMPTION_MESSAGES.blockedAny), 'no certificate: Blocked message').toBe(true);
    expect.soft(await rp.shows(REDEMPTION_MESSAGES.asksForDocument), 'the Blocked message asks for a certificate only').toBe(false);
    await rp.addCertificateToRedeem(0, d.certificates[0], partialOf);
    await expect(rp.submitButton, 'certificate, no board resolution: Submit transaction is enabled').toBeEnabled();
    await rp.attachBoardResolution(testInfo);
    await expect(rp.submitButton, 'certificate and board resolution: Submit transaction is enabled').toBeEnabled();
  });

  test('TC-402 Verify the STO can submit a Reissuable redemption', async ({ page }, testInfo) => {
    const d = redemptionData();
    needData(d, { company: true, certificates: 1 });
    const { rp, ref, body } = await submitted(page, testInfo, d, 'Reissuable', d.certificates[0]);
    await expect(page, 'the STO is returned to the Transactions list').toHaveURL(/\/transactions\/?(\?|$)/, { timeout: 20_000 });
    expect(await rp.rowText(ref), `${ref} in the Redemption list`).toContain(ref);
    // AC10: Submit transaction routes the redemption to the 1st Level Approver. Dev saves it as "Submitted" ("Not yet
    // submitted for approval") and needs a separate "Submit for approval" on the transaction page.
    expect.soft(String(body.status), 'routed to the 1st Level Approver on Submit transaction').toMatch(/PendingFirstApproval|Pending 1st/i);
  });

  test('TC-403 Verify the 1st Level Approver is notified of a submitted redemption', async ({ page, browser }, testInfo) => {
    const approvers = await requireApproverRoles(browser, ['firstApprover']);
    const d = redemptionData();
    needData(d, { company: true, certificates: 1 });
    const { rp, ref } = await submitted(page, testInfo, d, 'Reissuable', d.certificates[0]);
    const pattern = new RegExp(`Transaction ${ref} is pending your review|${ref}.*waiting for (your )?approval`);
    const afterSubmit = notificationsFor(await TransactionPage.notificationsOf(browser, approvers.firstApprover), ref);
    // Dev only notifies once the STO uses "Submit for approval" (see TC-402): check that too, so the case shows both.
    expect.soft(afterSubmit, `a notification for ${ref} right after Submit transaction`).toMatch(pattern);
    if (!pattern.test(afterSubmit)) {
      await rp.submitForApproval(ref);
      const afterSend = notificationsFor(await TransactionPage.notificationsOf(browser, approvers.firstApprover), ref);
      expect(afterSend, `a notification for ${ref} after Submit for approval`).toMatch(pattern);
    }
  });
});

test.describe('Posting results', () => {
  // Each case submits a redemption of a fresh certificate and has it approved and posted.
  test.describe.configure({ timeout: 900_000 });

  test('TC-404 Verify the certificates are updated after a partial Reissuable redemption is posted', async ({ page, browser }, testInfo) => {
    const d = redemptionData();
    needData(d, { company: true });
    const before = await shareRecordOf(page, d.company, d.stockType);
    const { rp, ref, certificate, held, redeemed } = await posted(page, browser, testInfo, d, 'Reissuable');
    const after = await shareRecordOf(page, d.company, d.stockType);
    expect(after.totalTreasuryShares, `treasury shares increased by ${redeemed} (treasury certificate)`).toBe(before.totalTreasuryShares + redeemed);
    expect(await rp.isCertificateOffered(d.company, d.stockType, certificate), `certificate ${certificate} is cancelled (no longer offered for redemption)`).toBe(false);
    // The certificates the posted redemption issued (GET /api/certificates?transactionId=<ref>; no screen lists them).
    const issued = await certificatesOf(page, ref);
    testInfo.annotations.push({ type: 'data', description: `${ref}: certificate ${certificate}, ${redeemed} of ${held} redeemed; issued ${JSON.stringify(issued)}` });
    const balance = issued.find((c) => c.shares === held - redeemed && c.indicator !== 'Treasury');
    const treasury = issued.find((c) => c.shares === redeemed && c.indicator === 'Treasury');
    expect.soft(balance, `${ref} issues a balance certificate of ${held - redeemed} shares to the stockholder (issued: ${issued.length ? issued.map((c) => `#${c.number} ${c.shares} ${c.indicator || '-'}`).join(', ') : 'none'})`).toBeTruthy();
    expect.soft(treasury, `${ref} issues a treasury certificate of ${redeemed} shares`).toBeTruthy();
  });

  test('TC-405 Verify the share counts are updated after a Reissuable redemption is posted', async ({ page, browser }, testInfo) => {
    const d = redemptionData();
    needData(d, { company: true });
    const before = await shareRecordOf(page, d.company, d.stockType);
    const { redeemed } = await posted(page, browser, testInfo, d, 'Reissuable');
    const after = await shareRecordOf(page, d.company, d.stockType);
    expect.soft(outstanding(after), `outstanding shares reduced by ${redeemed}`).toBe(outstanding(before) - redeemed);
    expect.soft(after.totalRedeemedShares, `redeemed shares increased by ${redeemed}`).toBe(before.totalRedeemedShares + redeemed);
    expect(after.authorizedShares, 'authorized capital stock unchanged').toBe(before.authorizedShares);
  });

  test('TC-406 Verify the authorized capital stock is not changed after a Decrease in capital stock redemption is posted', async ({ page, browser }, testInfo) => {
    const d = redemptionData();
    needData(d, { company: true });
    const before = await shareRecordOf(page, d.company, d.stockType);
    const { rp, certificate, redeemed } = await posted(page, browser, testInfo, d, 'Decrease in capital stock');
    const after = await shareRecordOf(page, d.company, d.stockType);
    expect(after.authorizedShares, 'authorized capital stock unchanged').toBe(before.authorizedShares);
    expect.soft(outstanding(after), `outstanding shares reduced by ${redeemed}`).toBe(outstanding(before) - redeemed);
    expect.soft(after.totalTreasuryShares, 'no treasury shares added (no treasury certificate)').toBe(before.totalTreasuryShares);
    expect(await rp.isCertificateOffered(d.company, d.stockType, certificate), `certificate ${certificate} is cancelled (no longer offered for redemption)`).toBe(false);
  });

  test('TC-407 Verify redeemed treasury shares are not reissued without a new transaction', async ({ page, browser }, testInfo) => {
    const d = redemptionData();
    needData(d, { company: true });
    const before = await shareRecordOf(page, d.company, d.stockType);
    const { redeemed } = await posted(page, browser, testInfo, d, 'Reissuable');
    const after = await shareRecordOf(page, d.company, d.stockType);
    expect(after.totalTreasuryShares, `the ${shares(redeemed)} redeemed shares stay in treasury`).toBe(before.totalTreasuryShares + redeemed);
    expect(outstanding(after), 'nothing is reissued to a stockholder: outstanding shares stay reduced').toBe(outstanding(before) - redeemed);
  });
});
