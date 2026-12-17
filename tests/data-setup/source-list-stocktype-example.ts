import fs from 'node:fs';
import { Browser, Page, TestInfo } from '@playwright/test';
import { test, runAsUser } from '../fixtures';
import { ReplacementPage } from '../pages/ReplacementPage';
import { CompanyPage, newCompanyData } from '../pages/CompanyPage';
import { ShareClassesPage, StockholdersPage, newStockholderData } from '../pages/MaintenancePage';
import { TxData, txData } from '../helpers/transactionData';
import { postedSource } from '../helpers/replacementData';

// TEMPORARY data setup for a bug ticket (2026-11-20): the Replacement "Source certificate" list
// (GET /transactions/replacements/certificates) drops a stock type's certificates when another stock type has a
// certificate with the same number that is replaced or pending replacement. Brand-new company with Common and
// Redeemable Preferred (par 1), one stockholder, one posted direct issue per stock type (both certificate 1).
// The company is NOT deactivated afterwards: the tester uses it as the ticket's test data.
// Run: npx playwright test -c playwright.source-list-stocktype-example.config.ts

const OUT = 'C:/Users/v.santos/AppData/Local/Temp/source-list-stocktype-example';
fs.mkdirSync(OUT, { recursive: true });
const log = (s: string) => { console.log(`EXAMPLE ${s}`); fs.appendFileSync(`${OUT}/result.txt`, `${s}\n`); };

runAsUser();
test.describe.configure({ timeout: 2_400_000 });

/** Replace (Lost/Destroyed + affidavit), then Actions > Print certificate > Preview > Print certificate. */
async function replaceAndPrint(page: Page, testInfo: TestInfo, company: string, cert: string, stockType: string) {
  const rp = new ReplacementPage(page);
  const saved = await rp.replace(company, cert, testInfo, { stockType });
  await rp.openList();
  await rp.listRow(saved.id).getByRole('button', { name: 'Actions' }).click();
  await page.getByRole('menuitem', { name: /^Print certificate/ }).click();
  await page.getByRole('alertdialog').last().getByRole('button', { name: 'Preview', exact: true }).click();
  const printed = page.waitForResponse((r) => r.request().method() === 'POST' && new RegExp(`/transactions/replacements/${saved.id}/print$`).test(r.url()), { timeout: 30_000 });
  page.on('popup', (p) => { p.close().catch(() => undefined); });
  await page.getByRole('button', { name: /^Print certificate$/i }).last().click({ timeout: 30_000 });
  const newNo = String((await (await printed).json()).newCertificateNumber ?? '');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(1500);
  return { ref: saved.id, newNo, stockType: saved.stockType };
}

async function approveAndPost(browser: Browser, ref: string) { await ReplacementPage.approveAndPost(browser, ref); }

test('replacement source list per stock type', async ({ page, browser }, testInfo) => {
  const base = txData();
  const common = base.stockType;
  const pref = base.otherStockType;

  // 1. Company with two stock types and a new stockholder.
  const company = newCompanyData();
  await new CompanyPage(page).openCompanies();
  await new CompanyPage(page).create(company);
  const sc = new ShareClassesPage(page);
  await sc.openList();
  await sc.create(company.code, { stockType: common, authorized: '1000000', par: '1' });
  await sc.openList();
  await sc.create(company.code, { stockType: pref, authorized: '1000000', par: '1' });
  const sp = new StockholdersPage(page);
  await sp.openTab();
  const holder = newStockholderData();
  const { stockholderCode } = await sp.create(holder);
  const holderCode = stockholderCode || holder.code;
  log(`1. company ${company.code} (${company.name}); stock types ${common} + ${pref} (par 1.00, 1,000,000 authorized each); stockholder ${holderCode} (${holder.name})`);
  const d = { ...base, company: company.code, stockholders: [holderCode] } as TxData;

  // 2-3. One posted direct issue per stock type.
  const c1 = await postedSource(page, browser, testInfo, d, 1000, common);
  log(`2. ${c1.issuedBy} direct issue ${common} 1,000 shares: certificate ${c1.certificate} (printed, approved, posted)`);
  const p1 = await postedSource(page, browser, testInfo, d, 500, pref);
  log(`3. ${p1.issuedBy} direct issue ${pref} 500 shares: certificate ${p1.certificate} (printed, approved, posted)`);

  const rp = new ReplacementPage(page);
  const sources = async (label: string) => {
    const api = await rp.sourceCertificates(company.code);
    log(`${label} API source list (${api.length}): ${api.map((c) => `${c.stockType} ${c.certificateNumber} (${c.shares} sh)`).join(' | ') || 'EMPTY'}`);
    const shown = await rp.openForm().then(() => rp.chooseCompanyCode(company.code)).then(() => rp.offeredSources()).catch((e) => [`(could not read: ${String(e).slice(0, 120)})`]);
    await rp.cancel();
    log(`${label} on screen: ${shown.join(' | ') || 'EMPTY'}`);
    await page.screenshot({ path: `${OUT}/${label.split('.')[0]}.png` });
    return api;
  };

  await sources('4a. BEFORE any replacement:');

  // 4b. Replace Common 1, print -> pending 1st-level review.
  const r1 = await replaceAndPrint(page, testInfo, company.code, c1.certificate, common);
  log(`4b. ${r1.ref} replacement of ${common} certificate ${c1.certificate} (Lost/Destroyed): new certificate ${r1.newNo} (printed, Pending 1st-Level Review)`);
  await sources('4b. Common replacement PENDING:');

  // 4c. T1 approves and posts.
  await approveAndPost(browser, r1.ref);
  log(`4c. ${r1.ref} approved and posted by the first-level approver`);
  const afterC = await sources('4c. Common replacement POSTED:');

  // 5. Optional: replace + post Pref 1 (only possible when the list offers it).
  if (afterC.some((c) => c.stockType === pref && c.certificateNumber === p1.certificate)) {
    const r2 = await replaceAndPrint(page, testInfo, company.code, p1.certificate, pref);
    log(`5a. ${r2.ref} replacement of ${pref} certificate ${p1.certificate}: new certificate ${r2.newNo} (printed, Pending 1st-Level Review)`);
    await sources('5a. Pref replacement PENDING:');
    await approveAndPost(browser, r2.ref);
    log(`5b. ${r2.ref} approved and posted by the first-level approver`);
    await sources('5b. both replacements POSTED:');
  } else {
    log(`5. skipped: ${pref} certificate ${p1.certificate} is not in the source list, so it cannot be picked for a replacement`);
  }
});
