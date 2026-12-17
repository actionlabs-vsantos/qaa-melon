import type { Browser, Page, TestInfo } from '@playwright/test';
import { test, expect, runAsUser } from './fixtures';
import { CertificatePrintingPage, PrintOption } from './pages/CertificatePrintingPage';
import { DirectIssuePage } from './pages/DirectIssuePage';
import { TransactionPage, textOf } from './pages/TransactionPage';
import { TransferPage } from './pages/TransferPage';
import { TxData, needTx } from './helpers/transactionData';
import { ownTxData as txData, prepareTxData } from './helpers/reusableTxData';
import { printTransfer } from './helpers/printTransactionData';
import { pdfText } from './helpers/pdfText';
import { blocked } from './helpers/blocked';

// Test titles must start with the test case ID from the dashboard so it can map results.
// Date editing of stock certificates (user story TR-022, Jira STS-49, cases TC-835..850), as built in Dev on 2026-11-10:
// the Print certificate dialog has a "Print date" section with the field "Print date *" (today by default) and a date
// picker (tests/pages/CertificatePrintingPage.ts). The picked date is sent as issuedOn, printed in the day / month / year
// blanks ("15th March 2019") and saved as the transaction's printDate. On Reprint certificate(s) the date is locked to
// the original issue date. The STO is the User role (mrap_test1), so the file runs on the saved User session; the
// direct issues are of the reusable test company. Printing a direct issue sends it for approval (TR-017).

runAsUser();
test.describe.configure({ timeout: 900_000 });
test.beforeAll(async ({ browser }) => {
  test.setTimeout(600_000);
  await prepareTxData(browser);
});

const PICKED = '2019-03-15';
const PICKED_TYPED = '03/15/2019';
const PICKED_ON_CERTIFICATE = /15th\s+March\s+2019/;
const PICKED_IN_DETAILS = '15-Mar-2019';

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const today = () => iso(new Date());
const tomorrow = () => { const d = new Date(); d.setDate(d.getDate() + 1); return d; };

function data(stockholders = 1): TxData {
  const d = txData();
  needTx(d, { company: true, stockholders });
  return d;
}

/** A saved (Submitted) direct issue whose certificate is not printed yet. */
async function submitted(page: Page, testInfo: TestInfo, remarks: string) {
  return (await new CertificatePrintingPage(page).create(testInfo, data(), { draft: true, shares: 100, remarks })).ref;
}

let sharedSubmitted: Promise<string> | undefined;
/** The Submitted direct issue the dialog-only cases share (they never print it). */
function dialogDirectIssue(page: Page, testInfo: TestInfo) {
  sharedSubmitted ??= submitted(page, testInfo, 'TR-022 print date dialog').catch((e) => { sharedSubmitted = undefined; throw e; });
  return sharedSubmitted;
}

let sharedPosted: Promise<string> | undefined;
/** A posted direct issue printed today (made once per run). */
function postedDirectIssue(page: Page, browser: Browser, testInfo: TestInfo) {
  sharedPosted ??= DirectIssuePage.posted(page, browser, testInfo, data(), { shares: 100, remarks: 'TR-022 reprint date' })
    .then((p) => p.ref).catch((e) => { sharedPosted = undefined; throw e; });
  return sharedPosted;
}

/** Sets the Print date by typing it (mm/dd/yyyy) and checks the field took it. */
async function setPrintDate(cp: CertificatePrintingPage, typed: string, expected: string) {
  const { accepted, message } = await cp.typeDate(typed);
  expect(accepted, `Print date ${typed} accepted: ${message}`).toBe(true);
  expect(await cp.printDate(), 'the Print date field').toBe(expected);
}

/** Prints a Submitted direct issue with the Print date 15 March 2019; returns the print request and the PDF text. */
async function printWithPickedDate(page: Page, ref: string, option: PrintOption, testInfo: TestInfo) {
  const cp = new CertificatePrintingPage(page);
  await cp.openPrint(ref);
  await cp.chooseOption(option);
  await setPrintDate(cp, PICKED_TYPED, PICKED);
  const document = page.waitForResponse((r) => r.request().method() === 'GET' && /\/certificates\/print\/[^/]+\/document/.test(r.url()), { timeout: 60_000 });
  const { number, request } = await cp.printNow();
  const pdf = await (await document).body();
  await testInfo.attach(`${option} certificate ${number}.pdf`, { body: pdf, contentType: 'application/pdf' });
  await cp.closePrint();
  return { cp, number, request, text: pdfText(pdf) };
}

test.describe('Print Date Picker', () => {
  test('TC-835 Verify the Print certificate dialog of a direct issue has a print date field', async ({ page }, testInfo) => {
    const ref = await dialogDirectIssue(page, testInfo);
    const cp = new CertificatePrintingPage(page);
    await cp.openPrint(ref);
    expect.soft(await textOf(cp.printDialog), 'a Print date section').toMatch(/Print date/);
    await expect(cp.printDateField, 'the Print date field').toBeVisible();
    expect(await cp.printDate(), 'filled with today').toBe(today());
    await cp.openDatePicker();
    await expect(cp.datePicker.getByRole('button', { name: 'Next month' }), 'a calendar to pick the date').toBeVisible();
    await cp.datePicker.getByRole('button', { name: 'Cancel', exact: true }).click();
    await cp.closeOptions();
  });

  test('TC-836 Verify the Print certificate dialog of a share transfer has a print date field', async ({ page, browser }, testInfo) => {
    const t = await printTransfer(page, browser, testInfo, data(2), 'submitted');
    const tp = new TransferPage(page);
    await tp.rowActions(t.ref);
    await page.getByRole('menuitem', { name: /^Print certificate/ }).click();
    const cp = new CertificatePrintingPage(page);
    await expect(cp.printOption('System template'), 'the Print certificate dialog').toBeVisible({ timeout: 15_000 });
    await expect(cp.printDateField, 'the same Print date field as the direct issue print').toBeVisible();
    expect(await cp.printDate(), 'filled with today').toBe(today());
    await cp.closeOptions();
  });

  test('TC-837 Verify the Print date is locked to the original issue date on a reprint', async ({ page, browser }, testInfo) => {
    const ref = await postedDirectIssue(page, browser, testInfo);
    const cp = new CertificatePrintingPage(page);
    await cp.openPrint(ref, true);
    const text = await textOf(cp.printDialog);
    expect.soft(text, 'the lock message').toMatch(/Locked for reprint\s*—\s*the certificate keeps its original issued date/);
    await expect.soft(cp.printDateField, 'no Print date picker on a reprint').toHaveCount(0);
    // The certificate was printed today when the direct issue was made.
    expect(text, 'the locked field shows the original issue date').toContain(today());
    await cp.closeOptions();
  });

  test('TC-838 Verify a date can be picked from the calendar of the print date field', async ({ page }, testInfo) => {
    const ref = await dialogDirectIssue(page, testInfo);
    const cp = new CertificatePrintingPage(page);
    await cp.openPrint(ref);
    await cp.pickPrintDate(PICKED);
    expect(await cp.printDate(), 'the Print date after OK').toBe(PICKED);
    await cp.closeOptions();
  });

  test('TC-839 Verify cancelling the calendar keeps the previous print date', async ({ page }, testInfo) => {
    const ref = await dialogDirectIssue(page, testInfo);
    const cp = new CertificatePrintingPage(page);
    await cp.openPrint(ref);
    const before = await cp.printDate();
    await cp.pickPrintDate('2019-03-01', 'Cancel');
    expect(await cp.printDate(), 'the Print date after Cancel').toBe(before);
    await cp.closeOptions();
  });

  test('TC-840 Verify the print date field rejects an empty or invalid date', async ({ page }, testInfo) => {
    const ref = await dialogDirectIssue(page, testInfo);
    const cp = new CertificatePrintingPage(page);
    await cp.openPrint(ref);
    const before = await cp.printDate();
    for (const typed of ['', '02/31/2019', 'abc']) {
      const { accepted, message } = await cp.typeDate(typed);
      expect.soft(accepted, `"${typed}" is not accepted`).toBe(false);
      expect.soft(message, `"${typed}": validation message`).toMatch(/Invalid format\./);
      expect.soft(await cp.printDate(), `"${typed}": the Print date keeps its value`).toBe(before);
    }
    await cp.closeOptions();
  });

  test('TC-841 Verify the allowed range of the print date', async ({ page }, testInfo) => {
    const ref = await dialogDirectIssue(page, testInfo);
    const cp = new CertificatePrintingPage(page);
    await cp.openPrint(ref);
    const t = tomorrow();
    const typed = `${String(t.getMonth() + 1).padStart(2, '0')}/${String(t.getDate()).padStart(2, '0')}/${t.getFullYear()}`;
    const { accepted, message } = await cp.typeDate(typed);
    const shown = await cp.printDate();
    await cp.closeOptions();
    // Tester 2026-11-10: no allowed-range rule for now, so a future date is accepted.
    expect.soft(accepted, `tomorrow (${typed}) accepted: ${message}`).toBe(true);
    expect(shown, 'the Print date shows tomorrow').toBe(iso(t));
  });
});

test.describe('Date on the Certificate', () => {
  test('TC-842 Verify the picked print date is printed on a System template certificate', async ({ page }, testInfo) => {
    const ref = await submitted(page, testInfo, 'TR-022 System template date');
    const r = await printWithPickedDate(page, ref, 'System template', testInfo);
    expect.soft(r.request.issuedOn, 'printed with the picked date').toBe(PICKED);
    expect(r.text, 'the day / month / year blanks show 15th March 2019').toMatch(PICKED_ON_CERTIFICATE);
  });

  test('TC-843 Verify the picked print date is printed on a Pre-printed form certificate', async ({ page }, testInfo) => {
    const ref = await submitted(page, testInfo, 'TR-022 Pre-printed form date');
    const r = await printWithPickedDate(page, ref, 'Pre-printed form', testInfo);
    expect.soft(r.request.issuedOn, 'printed with the picked date').toBe(PICKED);
    expect(r.text, 'the day / month / year positions show 15th March 2019').toMatch(PICKED_ON_CERTIFICATE);
  });

  test('TC-844 Verify the Preview shows the picked print date', async ({ page }, testInfo) => {
    const ref = await dialogDirectIssue(page, testInfo);
    const cp = new CertificatePrintingPage(page);
    await cp.openPrint(ref);
    await setPrintDate(cp, PICKED_TYPED, PICKED);
    const document = page.waitForResponse((r) => r.request().method() === 'POST' && /\/certificates\/preview\/document$/.test(r.url()), { timeout: 30_000 });
    const { data: certificate, request } = await cp.preview();
    const pdf = await (await document).body();
    await testInfo.attach('preview.pdf', { body: pdf, contentType: 'application/pdf' });
    await cp.editSignatories();
    await cp.closeOptions();
    expect.soft(request.issuedOn, 'previewed with the picked date').toBe(PICKED);
    expect.soft(certificate.issuedOn, 'the preview data has the picked date').toBe(PICKED);
    expect(pdfText(pdf), 'the preview shows 15th March 2019').toMatch(PICKED_ON_CERTIFICATE);
  });
});

test.describe('Date Saved and Reflected', () => {
  test('TC-845 Verify the picked print date is saved as the certificate issue date', async ({ page, browser }, testInfo) => {
    const ref = await submitted(page, testInfo, 'TR-022 saved date');
    const { cp } = await printWithPickedDate(page, ref, 'System template', testInfo);
    // Details (View): "Issuance dates DST PAYMENT DATE CERTIFICATE ISSUANCE DATE MEETING DATE <date> <date> <date>".
    let printDate: string | undefined;
    const onReply = async (r: import('@playwright/test').Response) => {
      if (r.request().method() !== 'GET' || !r.url().includes(`/direct-issues/${ref}`)) return;
      const body = (await r.json().catch(() => null)) as { printDate?: string } | null;
      if (body && 'printDate' in body) printDate = body.printDate;
    };
    page.on('response', onReply);
    const details = await cp.detailsText(ref);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(1000);
    page.off('response', onReply);
    expect.soft(printDate, 'saved print date').toBe(PICKED);
    expect.soft(details.match(/CERTIFICATE ISSUANCE DATE[^]*?(\d{2}-\w{3}-\d{4})\s+(\d{2}-\w{3}-\d{4})\s+(\d{2}-\w{3}-\d{4})/i)?.[2], 'the details show the Certificate issuance date 15-Mar-2019')
      .toBe(PICKED_IN_DETAILS);
    // The reprint (once posted) starts from the saved date.
    await DirectIssuePage.reviewAs(browser, 'firstApprover', ref, 'Approve', 'Approved for testing');
    await DirectIssuePage.asRole(browser, 'firstApprover', (approver) => approver.postTransaction(ref));
    await cp.openPrint(ref, true);
    const reprint = await textOf(cp.printDialog);
    await cp.closeOptions();
    expect(reprint, 'the reprint dialog shows the saved date').toContain(PICKED);
  });

  test('TC-846 Verify reports show the certificate issue date set at printing', async () => {
    blocked('The Reports module is a placeholder in Dev (no report lists certificates or their issue date yet)');
  });
});

test.describe('Migrated Certificates', () => {
  test('TC-847 Verify the issue date of a migrated certificate can be changed', async () => {
    blocked('No migrated (pre-system) certificate in Dev and no way to tell one apart; the only date field (Reprint certificate(s)) is locked to the original issue date. Open question to the BA (STS-49 notes)');
  });
});

test.describe('No Approval Workflow', () => {
  test('TC-848 Verify changing the issue date of a migrated certificate triggers no approval workflow', async () => {
    blocked('No migrated (pre-system) certificate in Dev and the issue date of a posted certificate cannot be changed (reprint date locked). Open question to the BA (STS-49 notes)');
  });

  test('TC-849 Verify setting the print date on a first print adds no extra approval step', async ({ page, browser }, testInfo) => {
    const ref = await submitted(page, testInfo, 'TR-022 no extra approval');
    const { cp } = await printWithPickedDate(page, ref, 'System template', testInfo);
    expect.soft(await cp.rowText(ref), `${ref} goes to Pending 1st-Level Review as with any print`).toMatch(/Pending 1st-Level Review/);
    const requests = await TransactionPage.asRole(browser, 'firstApprover', async (tp) => {
      await tp.approvalsMenu.click();
      await tp.page.waitForTimeout(2500);
      const chip = tp.page.getByRole('button', { name: 'Direct issue', exact: true }).first();
      if (await chip.isVisible().catch(() => false)) { await chip.click(); await tp.page.waitForTimeout(2500); }
      const rows = tp.page.getByRole('row', { name: new RegExp(ref) });
      let count = 0;
      for (let p = 0; p < 15; p++) {
        count += await rows.count();
        const next = tp.page.getByRole('button', { name: /^Next/ });
        if (!(await next.isEnabled().catch(() => false))) break;
        await next.click();
        await tp.page.waitForTimeout(3000);
      }
      return count;
    });
    expect(requests, `Approvals has one request for ${ref}, none for the date`).toBe(1);
  });

  test('TC-850 Verify an approver cannot change the certificate issue date', async ({ page, browser }, testInfo) => {
    const ref = await postedDirectIssue(page, browser, testInfo);
    const actions = await DirectIssuePage.asRole(browser, 'firstApprover', async (dp) => {
      await dp.findInList(ref);
      await dp.rowAction(ref, 'View');
      const items = await dp.page.getByRole('menuitem').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()).filter(Boolean));
      await dp.page.keyboard.press('Escape');
      return items;
    });
    // Print transaction / Download PDF (STS-212, the transaction summary) do not touch the certificate or its date.
    expect.soft(actions, `${ref}: View is offered`).toContain('View');
    expect(actions.filter((a) => /certificate/i.test(a)), `${ref}: no Print / Reprint certificate(s) for the First Level Approver`).toEqual([]);
  });
});
