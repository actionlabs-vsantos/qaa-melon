import fs from 'node:fs';
import { test, runAsUser } from '../fixtures';
import type { Page } from '@playwright/test';
import { DirectIssuePage } from '../pages/DirectIssuePage';
import { ReplacementPage } from '../pages/ReplacementPage';
import { CompanyPage, newCompanyData } from '../pages/CompanyPage';
import { ShareClassesPage } from '../pages/MaintenancePage';
import { needTx, TxData } from '../helpers/transactionData';
import { ownTxData as txData, prepareTxData } from '../helpers/reusableTxData';
import { postedSource } from '../helpers/replacementData';

// TEMPORARY data setup for a bug ticket (2026-11-16): one example of the certificate numbering on a fresh company with
// two stock types: Common, Preferred, Common, a Replacement and Common again, logging every certificate number.
// The company is NOT deactivated afterwards: the tester uses it as the ticket's test data.
// EXAMPLE_COMPANY=<code> skips steps 1-3 and continues on that company (prints its saved replacement if there is one);
// with EXAMPLE_FULL=1 it runs every step on that company (it must have Common and the other stock type's share records).
// EXAMPLE_STEP=preferred (with EXAMPLE_COMPANY) only prints one more direct issue of the other stock type;
// EXAMPLE_STEP=replace-preferred only replaces and prints the other stock type's certificate 1.
// Dev 2026-11-16: the replacement's Print certificate opens a review dialog (Cancel / Preview), not the old confirmation,
// so the print step is driven here by hand and every POST is logged.
// Run: npx playwright test -c playwright.cert-numbering-example.config.ts

const OUT = 'C:/Users/v.santos/AppData/Local/Temp/cert-numbering-example';
fs.mkdirSync(OUT, { recursive: true });

runAsUser();
test.describe.configure({ timeout: 1_800_000 });
test.beforeAll(async ({ browser }) => {
  test.setTimeout(600_000);
  // With EXAMPLE_COMPANY only the saved stockholders are needed; checking the reusable company again made new companies
  // whenever Dev answered slowly (2026-11-26).
  if (process.env.EXAMPLE_COMPANY) return;
  await prepareTxData(browser);
});

const lines: string[] = [];
const log = (s: string) => { console.log(`EXAMPLE ${s}`); lines.push(s); fs.appendFileSync(`${OUT}/result.txt`, `${s}\n`); };

function logPosts(page: Page) {
  page.on('response', async (r) => {
    if (r.request().method() === 'GET' || !/\/api\//.test(r.url()) || /notifications|auth\//.test(r.url())) return;
    console.log(`API ${r.request().method()} ${r.url()} ${r.status()} RES=${(await r.text().catch(() => '')).slice(0, 800)}`);
  });
}

const buttons = async (page: Page) => (await page.getByRole('alertdialog').last().getByRole('button').allInnerTexts().catch(() => [])).map((t) => t.trim()).filter(Boolean);

/** Actions > Print certificate of a saved replacement, through the new review dialog; returns the new certificate no. */
async function printReplacement(page: Page, rp: ReplacementPage, ref: string) {
  await rp.openList();
  await rp.listRow(ref).getByRole('button', { name: 'Actions' }).click();
  await page.getByRole('menuitem', { name: /^Print certificate/i }).click();
  const dialog = page.getByRole('alertdialog').last();
  await dialog.waitFor({ timeout: 15_000 });
  await page.waitForTimeout(2000);
  console.log(`DIALOG 1 buttons=${JSON.stringify(await buttons(page))} text=${(await dialog.innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 600)}`);
  await page.screenshot({ path: `${OUT}/print-1.png` });
  for (let step = 2; step <= 5; step++) {
    // Dev 2026-11-26: the preview document can take well over 3 s; wait for the next button instead of giving up.
    let names = await buttons(page);
    for (let i = 0; i < 30 && !names.some((b) => /^(print certificate|print|confirm|preview)$/i.test(b)); i++) {
      await page.waitForTimeout(2000);
      names = await buttons(page);
    }
    // Dev 2026-11-26: "Print Certificate" (capital C) in the row menu, so the button names are matched case-insensitively.
    const next = ['Print certificate', 'Print', 'Confirm', 'Preview'].map((n) => names.find((b) => b.toLowerCase() === n.toLowerCase())).find(Boolean);
    if (!next) break;
    const reply = page.waitForResponse((r) => r.request().method() === 'POST' && new RegExp(`/transactions/replacements/${ref}/print$`).test(r.url()), { timeout: 20_000 }).catch(() => null);
    page.once('popup', (p) => { p.close().catch(() => undefined); });
    await page.getByRole('alertdialog').last().getByRole('button', { name: next, exact: true }).last().click();
    await page.waitForTimeout(3000);
    await page.screenshot({ path: `${OUT}/print-${step}.png` });
    console.log(`DIALOG ${step} after "${next}": buttons=${JSON.stringify(await buttons(page))}`);
    if (next !== 'Preview') {
      const res = await reply;
      if (res) return String(JSON.parse(await res.text()).newCertificateNumber ?? '');
    }
  }
  const saved = (await rp.replacements()).find((r) => r.id === ref);
  return saved?.newCertificateNumber ?? '(not printed)';
}

test('certificate numbering example', async ({ page, browser }, testInfo) => {
  logPosts(page);
  const base = txData();
  needTx(base, { stockholders: 1 });
  const rp = new ReplacementPage(page);
  let company = process.env.EXAMPLE_COMPANY ?? '';
  if (!company) {
    const data = newCompanyData();
    await new CompanyPage(page).openCompanies();
    await new CompanyPage(page).create(data);
    const shares = new ShareClassesPage(page);
    await shares.openList();
    for (const stockType of [base.stockType, base.otherStockType]) await shares.create(data.code, { stockType, authorized: '1000000', par: '1' });
    company = data.code;
    log(`company ${data.code} (${data.name}); stock types ${base.stockType} / ${base.otherStockType}`);
  }
  const d = { ...base, company } as TxData;
  // EXAMPLE_STEP=preferred: only print one more direct issue of the other stock type on EXAMPLE_COMPANY.
  if (process.env.EXAMPLE_STEP === 'preferred') {
    const p2 = await new DirectIssuePage(page).create(testInfo, { ...d, stockType: d.otherStockType }, { stockType: d.otherStockType });
    log(`6. ${p2.ref} direct issue ${d.otherStockType}: certificate ${p2.certificate} (printed)`);
    return;
  }
  // EXAMPLE_STEP=post-replacements: T1 approves and posts the replacements EXAMPLE_REFS ("REP-1,REP-2") of EXAMPLE_COMPANY.
  if (process.env.EXAMPLE_STEP === 'post-replacements') {
    for (const ref of (process.env.EXAMPLE_REFS ?? '').split(',').filter(Boolean)) {
      await ReplacementPage.approveAndPost(browser, ref);
      log(`${ref} approved and posted`);
    }
    console.log(`REPLACEMENTS ${JSON.stringify((await rp.replacements()).filter((r) => r.companyCode === company))}`);
    console.log(`SOURCES after posting ${JSON.stringify(await rp.sourceCertificates(company))}`);
    return;
  }
  // EXAMPLE_STEP=replace-preferred: replace (and print) the other stock type's certificate 1 on EXAMPLE_COMPANY.
  if (process.env.EXAMPLE_STEP === 'replace-preferred') {
    await rp.openList();
    console.log(`SOURCES ${JSON.stringify(await rp.sourceCertificates(company))}`);
    console.log(`REPLACEMENTS ${JSON.stringify((await rp.replacements()).filter((r) => r.companyCode === company))}`);
    // Dev 2026-11-16: the source list of this company came back empty while REP-000003 (Common cert 1) is pending, so
    // the other stock type's certificate 1 could not be picked; post its certificate 2 (EXAMPLE_PREF_REF) and replace that.
    const prefRef = process.env.EXAMPLE_PREF_REF ?? 'DIR-000726';
    const source = process.env.EXAMPLE_PREF_CERT ?? '2';
    if (!(await rp.sourceCertificates(company)).some((c) => c.certificateNumber === source && c.stockType === d.otherStockType)) {
      await DirectIssuePage.reviewAs(browser, 'firstApprover', prefRef, 'Approve', 'Approved for testing');
      await DirectIssuePage.asRole(browser, 'firstApprover', (approver) => approver.postTransaction(prefRef));
      log(`${prefRef} approved and posted`);
    }
    console.log(`SOURCES after posting ${JSON.stringify(await rp.sourceCertificates(company))}`);
    const saved = await rp.replace(company, source, testInfo, { stockType: d.otherStockType });
    const newNo = await printReplacement(page, rp, saved.id);
    log(`7. ${saved.id} replacement of ${saved.stockType} certificate ${saved.sourceCertificateNumber}: new certificate ${newNo} (printed)`);
    return;
  }
  let source = '1';
  // EXAMPLE_FULL=1 runs steps 1-3 on EXAMPLE_COMPANY too: since 2026-12-15 Dev keeps a new company PENDING until it is
  // approved and the company searches skip it, so an approved company without certificates is given instead.
  if (!process.env.EXAMPLE_COMPANY || process.env.EXAMPLE_FULL) {
    const c1 = await postedSource(page, browser, testInfo, d);
    source = c1.certificate;
    log(`1. ${c1.issuedBy} direct issue ${d.stockType}: certificate ${c1.certificate} (posted)`);
    const p1 = await postedSource(page, browser, testInfo, d, 1000, d.otherStockType);
    log(`2. ${p1.issuedBy} direct issue ${d.otherStockType}: certificate ${p1.certificate} (posted)`);
    const c2 = await new DirectIssuePage(page).create(testInfo, d, { stockType: d.stockType });
    log(`3. ${c2.ref} direct issue ${d.stockType}: certificate ${c2.certificate} (printed)`);
  }
  const existing = (await rp.replacements()).find((r) => r.companyCode === company && !r.newCertificateNumber && r.status !== 'Rejected');
  const ref = existing?.id ?? (await rp.replace(company, source, testInfo)).id;
  const newNo = await printReplacement(page, rp, ref);
  log(`4. ${ref} replacement of ${d.stockType} certificate ${existing?.sourceCertificateNumber ?? source}: new certificate ${newNo} (printed)`);
  const c3 = await new DirectIssuePage(page).create(testInfo, d, { stockType: d.stockType });
  log(`5. ${c3.ref} direct issue ${d.stockType}: certificate ${c3.certificate} (printed)`);
  await page.screenshot({ path: `${OUT}/end.png` });
});
