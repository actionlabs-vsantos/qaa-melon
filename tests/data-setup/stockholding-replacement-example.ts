import fs from 'node:fs';
import { test, runAsUser } from '../fixtures';
import { ReplacementPage } from '../pages/ReplacementPage';
import { CompanyPage, newCompanyData } from '../pages/CompanyPage';
import { ShareClassesPage, StockholdersPage, newStockholderData } from '../pages/MaintenancePage';
import { TxData, txData } from '../helpers/transactionData';
import { postedSource } from '../helpers/replacementData';
import { apiGet } from '../helpers/certificateRecords';

// TEMPORARY data setup for a bug ticket (2026-11-20): Stockholdings Per Stock Certificate still lists a replaced
// certificate next to its replacement. Brand-new company + stockholder, one stock type (Common):
// cert 1 (1,000, posted), cert 2 (500, posted), replacement of cert 1 (printed, approved, posted), then the reports.
// The company is NOT deactivated afterwards: the tester uses it as the ticket's test data.
// Run: npx playwright test -c playwright.stockholding-replacement-example.config.ts

const OUT = 'C:/Users/v.santos/AppData/Local/Temp/stockholding-replacement-example';
fs.mkdirSync(OUT, { recursive: true });
const log = (s: string) => { console.log(`EXAMPLE ${s}`); fs.appendFileSync(`${OUT}/result.txt`, `${s}\n`); };

runAsUser();
test.describe.configure({ timeout: 1_800_000 });

test('stockholdings per stock certificate after a replacement', async ({ page, browser }, testInfo) => {
  const base = txData();
  // 1. Company with one stock type, and a new stockholder.
  const company = newCompanyData();
  await new CompanyPage(page).openCompanies();
  await new CompanyPage(page).create(company);
  await new ShareClassesPage(page).openList();
  await new ShareClassesPage(page).create(company.code, { stockType: base.stockType, authorized: '1000000', par: '1' });
  const sp = new StockholdersPage(page);
  await sp.openTab();
  const holder = newStockholderData();
  const { stockholderCode } = await sp.create(holder);
  const holderCode = stockholderCode || holder.code;
  log(`1. company ${company.code} (${company.name}), stock type ${base.stockType} (par 1.00); stockholder ${holderCode} (${holder.name})`);
  const d = { ...base, company: company.code, stockholders: [holderCode] } as TxData;

  // 2-3. Two posted direct issues.
  const c1 = await postedSource(page, browser, testInfo, d, 1000);
  log(`2. ${c1.issuedBy} direct issue ${base.stockType} 1,000 shares: certificate ${c1.certificate} (printed, approved, posted)`);
  const c2 = await postedSource(page, browser, testInfo, d, 500);
  log(`3. ${c2.issuedBy} direct issue ${base.stockType} 500 shares: certificate ${c2.certificate} (printed, approved, posted)`);

  const report = async (label: string) => {
    const enc = encodeURIComponent(company.code);
    const detailed = await apiGet<Array<Record<string, unknown>>>(page, `reports/detailed-stockholding?companyCode=${enc}`);
    const consolidated = await apiGet<Array<Record<string, unknown>>>(page, `reports/consolidated-stockholding?companyCode=${enc}`);
    const listing = await apiGet<{ rows: Array<Record<string, unknown>> }>(page, `reports/certificate-listing?fromDate=1900-01-01&toDate=2026-12-31&stockType=All+stock+types&companyCode=${enc}`);
    log(`${label} Stockholdings Per Stock Certificate: ${detailed.map((r) => `cert ${r.certificateNumber} ${r.sharesSubscribed} sh ${r.percentHoldings}%`).join(' | ')} (total ${detailed.reduce((s, r) => s + Number(r.sharesSubscribed), 0)})`);
    log(`${label} Consolidated Stockholdings: ${consolidated.map((r) => `${r.stockType} ${r.sharesSubscribed} sh ${r.percentHoldings}%`).join(' | ')}`);
    log(`${label} Certificate Listing: ${listing.rows.map((r) => `cert ${r.certificateNumber} ${r.shares} sh ${r.status}`).join(' | ')}`);
  };
  await report('4. BEFORE replacement:');

  // 5. Replace cert 1 (Lost/Destroyed + affidavit), print (Preview -> Print certificate), T1 approves and posts.
  const rp = new ReplacementPage(page);
  const saved = await rp.replace(company.code, c1.certificate, testInfo);
  await rp.openList();
  await rp.listRow(saved.id).getByRole('button', { name: 'Actions' }).click();
  await page.getByRole('menuitem', { name: /^Print certificate/ }).click();
  await page.getByRole('alertdialog').last().getByRole('button', { name: 'Preview', exact: true }).click();
  const printed = page.waitForResponse((r) => r.request().method() === 'POST' && new RegExp(`/transactions/replacements/${saved.id}/print$`).test(r.url()), { timeout: 30_000 });
  page.on('popup', (p) => { p.close().catch(() => undefined); });
  await page.getByRole('button', { name: /^Print certificate$/i }).last().click({ timeout: 30_000 });
  const newNo = String((await (await printed).json()).newCertificateNumber ?? '');
  await page.keyboard.press('Escape');
  log(`5. ${saved.id} replacement of certificate ${c1.certificate} (Lost/Destroyed): new certificate ${newNo} (printed)`);
  await ReplacementPage.approveAndPost(browser, saved.id);
  log(`6. ${saved.id} approved and posted by the first-level approver`);

  await report('7. AFTER replacement:');
  await page.screenshot({ path: `${OUT}/end.png` });
});
