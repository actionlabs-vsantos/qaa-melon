import fs from 'node:fs';
import type { Browser, Page, TestInfo } from '@playwright/test';
import { test, expect, runAsUser } from './fixtures';
import { CertificatePrintingPage, PRINT_MODE, PRINT_OPTIONS, PrintOption } from './pages/CertificatePrintingPage';
import { DirectIssuePage } from './pages/DirectIssuePage';
import { textOf } from './pages/TransactionPage';
import { TxData, needTx } from './helpers/transactionData';
import { ownTxData as txData, prepareTxData } from './helpers/reusableTxData';
import { blocked } from './helpers/blocked';

// Test titles must start with the test case ID from the dashboard so it can map results.
// Reprinting of a stock certificate (user story TR-021, Jira STS-48, cases TC-593, 595, 601-609, 625). Jira 2026-10-27:
// "Reprint button will follow the same process as the initial print". The Certificates tab / table is not built yet, so
// the reprint starts from the transaction list: Direct issue list > Posted row > Actions > "Reprint certificate(s)", which
// opens the same Print certificate dialog (tests/pages/CertificatePrintingPage.ts). Print calls POST /certificates/print
// (same certificate number back) and downloads certificate-<no>.pdf (GET /certificates/print/<ref>/document?mode=...).
// The STO is the User role (mrap_test1), so the file runs on the saved User session. The posted certificates are direct
// issues of the reusable test company (printed, approved and posted by the First Level Approver).

runAsUser();
test.describe.configure({ timeout: 900_000 });
test.beforeAll(async ({ browser }) => {
  test.setTimeout(600_000);
  await prepareTxData(browser);
});

interface Posted { d: TxData; ref: string; certificate: string }

function data(): TxData {
  const d = txData();
  needTx(d, { company: true, stockholders: 1 });
  return d;
}

async function posted(page: Page, browser: Browser, testInfo: TestInfo): Promise<Posted> {
  const d = data();
  const { ref, certificate } = await DirectIssuePage.posted(page, browser, testInfo, d, { shares: 100, remarks: 'TR-021 reprint' });
  return { d, ref, certificate: String(certificate) };
}

let shared: Promise<Posted> | undefined;
/** The posted direct issue the reprint cases share (made once per run). */
function sharedPosted(page: Page, browser: Browser, testInfo: TestInfo) {
  shared ??= posted(page, browser, testInfo).catch((e) => { shared = undefined; throw e; });
  return shared;
}

const isPdf = (file: string) => fs.readFileSync(file).subarray(0, 5).toString() === '%PDF-';

/**
 * Reprints the certificate of a posted direct issue with a print option: Actions > Reprint certificate(s), option, Print.
 * Returns the certificate no. of the print reply, the print request, the PDF document request and the saved download.
 */
async function reprint(page: Page, ref: string, option: PrintOption, testInfo: TestInfo) {
  const cp = new CertificatePrintingPage(page);
  await cp.openPrint(ref, true);
  await cp.chooseOption(option);
  const document = page.waitForResponse((r) => r.request().method() === 'GET' && /\/certificates\/print\/[^/]+\/document/.test(r.url()), { timeout: 60_000 });
  const download = page.waitForEvent('download', { timeout: 60_000 });
  const { number, request } = await cp.printNow();
  const doc = await document;
  const dl = await download;
  const file = testInfo.outputPath(`${option.replace(/\W+/g, '-')}-${dl.suggestedFilename()}`);
  await dl.saveAs(file);
  await testInfo.attach(`${option} ${dl.suggestedFilename()}`, { path: file, contentType: 'application/pdf' });
  await cp.closePrint();
  return { cp, number, request, docUrl: doc.url(), docType: doc.headers()['content-type'] ?? '', filename: dl.suggestedFilename(), file, size: fs.statSync(file).size };
}

test.describe('Reprint action', () => {
  test('TC-593 Verify a Posted transaction with a printed certificate offers Reprint certificate(s)', async ({ page, browser }, testInfo) => {
    const p = await sharedPosted(page, browser, testInfo);
    const cp = new CertificatePrintingPage(page);
    expect(await cp.rowText(p.ref), `${p.ref} is Posted`).toMatch(/Posted/);
    expect(await cp.menuActions(p.ref), `${p.ref}: Actions offers Reprint certificate(s)`).toContainEqual(expect.stringMatching(/^Reprint certificate/));
  });

  test('TC-595 Verify a transaction whose certificate has not been printed yet cannot be reprinted', async ({ page }, testInfo) => {
    const cp = new CertificatePrintingPage(page);
    const { ref } = await cp.create(testInfo, data(), { draft: true, remarks: 'TR-021 not printed' });
    expect(await cp.rowText(ref), `${ref} is Submitted (saved, not printed)`).toMatch(/Submitted/);
    const actions = await cp.menuActions(ref);
    expect.soft(actions, `${ref}: no Reprint certificate(s)`).not.toContainEqual(expect.stringMatching(/^Reprint certificate/));
    expect.soft(actions, `${ref}: printed with Print certificate(s) instead (TR-017)`).toContainEqual(expect.stringMatching(/^Print certificate/));
  });
});

test.describe('Same process as the first print', () => {
  test('TC-601 Verify Reprint opens the same Print certificate dialog as the first print', async ({ page, browser }, testInfo) => {
    const p = await sharedPosted(page, browser, testInfo);
    const cp = new CertificatePrintingPage(page);
    await cp.openPrint(p.ref, true);
    for (let i = 0; i < 4; i++) await expect.soft(cp.infoField(i), `certificate information field ${i + 1}`).toBeVisible();
    for (const o of PRINT_OPTIONS) await expect.soft(cp.printOption(o), `print option ${o}`).toBeVisible();
    await cp.chooseOption('Pre-printed form');
    expect.soft(await cp.isSelected(cp.printOption('Pre-printed form')), 'Pre-printed form selected').toBe(true);
    expect.soft(await cp.isSelected(cp.printOption('System template')), 'exactly one option selected').toBe(false);
    await cp.chooseOption('System template');
    await expect.soft(cp.presidentField, 'President signatory').toBeVisible();
    await expect.soft(cp.secretaryField, 'Corporate Secretary signatory').toBeVisible();
    // Flutter hides the field values: the Certificate no. is read from the preview reply.
    const reply = page.waitForResponse((r) => r.request().method() === 'POST' && /\/api\/certificates\/preview$/.test(r.url()), { timeout: 20_000 });
    await cp.printDialog.getByRole('button', { name: 'Preview', exact: true }).click();
    const res = await reply;
    const body = await res.text();
    const error = await textOf(cp.printDialog);
    expect(res.status(), `Preview of the posted ${p.ref}: ${body.slice(0, 300)}`).toBeLessThan(300);
    expect(error, 'no error in the dialog').not.toMatch(/Only approved transactions can be printed/);
    await expect(page.getByRole('button', { name: 'Edit signatories' }), 'the Certificate preview').toBeVisible({ timeout: 15_000 });
  });

  test('TC-603 Verify a System template reprint downloads a PDF of the full certificate', async ({ page, browser }, testInfo) => {
    const p = await sharedPosted(page, browser, testInfo);
    const r = await reprint(page, p.ref, 'System template', testInfo);
    expect.soft(r.request.mode, 'printed with the System template').toBe(PRINT_MODE['System template']);
    expect.soft(r.docUrl, 'System template PDF requested').toContain(`mode=${PRINT_MODE['System template']}`);
    expect.soft(r.docType, 'a PDF').toContain('application/pdf');
    expect(isPdf(r.file), `${r.filename} is a PDF`).toBe(true);
    expect(r.number, 'the same certificate').toBe(p.certificate);
  });

  test('TC-605 Verify a Pre-printed form reprint downloads a PDF with the text only', async ({ page, browser }, testInfo) => {
    const p = await sharedPosted(page, browser, testInfo);
    const pre = await reprint(page, p.ref, 'Pre-printed form', testInfo);
    expect.soft(pre.request.mode, 'printed with the Pre-printed form').toBe(PRINT_MODE['Pre-printed form']);
    expect.soft(pre.docUrl, 'Pre-printed form PDF requested').toContain(`mode=${PRINT_MODE['Pre-printed form']}`);
    expect(isPdf(pre.file), `${pre.filename} is a PDF`).toBe(true);
    expect.soft(pre.number, 'the same certificate').toBe(p.certificate);
    // Text only: no template background, so the PDF is far smaller than the System template PDF of the same certificate.
    const full = await reprint(page, p.ref, 'System template', testInfo);
    expect(pre.size, `Pre-printed form PDF (${pre.size} bytes) has no template background, unlike the System template PDF (${full.size} bytes)`).toBeLessThan(full.size / 2);
  });

  test('TC-607 Verify the Pre-printed form reprint lines up with the pre-printed stock paper', async () => {
    blocked('Manual check: needs a printer loaded with the pre-printed stock certificate paper (print the Pre-printed form PDF at 100% and check each value sits in its field)');
  });

  test('TC-609 Verify the reprint PDF can be downloaded and saved', async ({ page, browser }, testInfo) => {
    const p = await sharedPosted(page, browser, testInfo);
    const r = await reprint(page, p.ref, 'System template', testInfo);
    expect.soft(r.filename, 'file name contains the certificate number').toContain(p.certificate);
    expect.soft(r.filename, 'a .pdf file').toMatch(/\.pdf$/i);
    expect(r.size, 'the saved file is not empty').toBeGreaterThan(1000);
    expect(isPdf(r.file), 'the saved file opens as a PDF').toBe(true);
  });
});

test.describe('Same certificate', () => {
  test('TC-625 Verify reprinting keeps the certificate number, issue date and status', async ({ page, browser }, testInfo) => {
    const p = await posted(page, browser, testInfo);
    const cp = new CertificatePrintingPage(page);
    // Details (View): "Issuance dates DST PAYMENT DATE CERTIFICATE ISSUANCE DATE MEETING DATE <date> <date> <date>".
    const issuance = async () => {
      const text = await cp.detailsText(p.ref);
      await page.keyboard.press('Escape');
      return { dates: text.match(/\d{2}-\w{3}-\d{4}/g)?.join(' '), cert: new RegExp(`\\b${p.certificate}\\b`).test(text) };
    };
    const before = await issuance();
    const r = await reprint(page, p.ref, 'System template', testInfo);
    expect(r.number, 'the reprint keeps the certificate number').toBe(p.certificate);
    expect.soft(r.filename, 'the PDF is of the same certificate').toContain(p.certificate);
    expect.soft(await cp.rowText(p.ref), `${p.ref} stays Posted`).toMatch(/Posted/);
    const after = await issuance();
    expect.soft(after.cert, `${p.ref} still shows certificate ${p.certificate}`).toBe(true);
    expect.soft(after.dates, 'the certificate issuance date is unchanged').toBe(before.dates);
    // No number used up: the next first print of the same company and stock type takes the number after this one.
    const next = await cp.create(testInfo, p.d, { shares: 100, remarks: 'TR-021 next number' });
    expect(Number(next.certificate), `next print ${next.ref} takes ${Number(p.certificate) + 1}`).toBe(Number(p.certificate) + 1);
  });
});
