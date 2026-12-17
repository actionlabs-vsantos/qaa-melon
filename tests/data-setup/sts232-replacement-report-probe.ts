import fs from 'node:fs';
import { Page, TestInfo } from '@playwright/test';
import { test, runAsUser } from '../fixtures';
import { ReplacementPage, ReplacementReason } from '../pages/ReplacementPage';
import { ReportsPage } from '../pages/ReportsPage';
import { CompanyPage, newCompanyData } from '../pages/CompanyPage';
import { ShareClassesPage, StockholdersPage, newStockholderData } from '../pages/MaintenancePage';
import { TxData, txData } from '../helpers/transactionData';
import { postedSource } from '../helpers/replacementData';

// TEMPORARY probe for STS-232 (Stock Certificate Replacement Report, STS-52/AC11), 2026-11-21: own data instead of the
// migrated / older companies. Brand-new company (Common, par 1), one stockholder, three posted direct issues; each
// certificate replaced with another reason (Lost/Destroyed, Buy-back, Transferred), printed, approved and posted. Then
// the report screen (title, subtext, parameters, headers, company search, stock type filter, rows) and the printed PDF.
// Run (PowerShell): npx playwright test -c playwright.sts232-probe.config.ts
// Report only (reuse data): $env:STS232_COMPANY='TESTCO...'; npx playwright test -c playwright.sts232-probe.config.ts --no-deps

const OUT = 'C:/Users/v.santos/AppData/Local/Temp/sts232-probe';
fs.mkdirSync(OUT, { recursive: true });
const log = (s: string) => { console.log(`STS232 ${s}`); fs.appendFileSync(`${OUT}/result.txt`, `${s}\n`); };

runAsUser();
test.describe.configure({ timeout: 2_400_000 });

async function replaceAndPrint(page: Page, testInfo: TestInfo, company: string, cert: string, reason: ReplacementReason) {
  const rp = new ReplacementPage(page);
  const saved = await rp.replace(company, cert, testInfo, { reason });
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
  return { ref: saved.id, newNo };
}

test('sts232 replacement report', async ({ page, browser }, testInfo) => {
  let code = process.env.STS232_COMPANY ?? '';
  const base = txData();
  const reasons: ReplacementReason[] = ['Lost/Destroyed', 'Buy-back', 'Transferred'];
  const shares = [1000, 500, 250];
  // Resume after a broken run: STS232_COMPANY + STS232_HOLDER + STS232_FROM (index of the first reason still to do).
  const holderEnv = process.env.STS232_HOLDER ?? '';
  if (code && holderEnv) {
    const d = { ...base, company: code, stockholders: [holderEnv] } as TxData;
    for (let i = Number(process.env.STS232_FROM ?? 0); i < reasons.length; i++) {
      const src = await postedSource(page, browser, testInfo, d, shares[i]);
      log(`2. ${src.issuedBy} direct issue ${shares[i]} shares: certificate ${src.certificate} (posted)`);
      const r = await replaceAndPrint(page, testInfo, code, src.certificate, reasons[i]);
      await ReplacementPage.approveAndPost(browser, r.ref);
      log(`3. ${r.ref}: certificate ${src.certificate} -> ${r.newNo}, reason ${reasons[i]}, printed, approved and posted`);
    }
  }
  if (!code) {
    const company = newCompanyData();
    await new CompanyPage(page).openCompanies();
    await new CompanyPage(page).create(company);
    const sc = new ShareClassesPage(page);
    await sc.openList();
    await sc.create(company.code, { stockType: base.stockType, authorized: '1000000', par: '1' });
    const sp = new StockholdersPage(page);
    await sp.openTab();
    const holder = newStockholderData();
    const { stockholderCode } = await sp.create(holder);
    const holderCode = stockholderCode || holder.code;
    code = company.code;
    log(`1. company ${code} (${company.name}); ${base.stockType} par 1.00; stockholder ${holderCode} (${holder.name})`);
    const d = { ...base, company: code, stockholders: [holderCode] } as TxData;
    for (let i = 0; i < reasons.length; i++) {
      const src = await postedSource(page, browser, testInfo, d, shares[i]);
      log(`2. ${src.issuedBy} direct issue ${shares[i]} shares: certificate ${src.certificate} (posted)`);
      const r = await replaceAndPrint(page, testInfo, code, src.certificate, reasons[i]);
      await ReplacementPage.approveAndPost(browser, r.ref);
      log(`3. ${r.ref}: certificate ${src.certificate} -> ${r.newNo}, reason ${reasons[i]}, printed, approved and posted`);
    }
  }

  // Report screen.
  const reports = new ReportsPage(page);
  const sent: string[] = [];
  page.on('request', (r) => { if (/\/api\/reports\/replacement/.test(r.url())) sent.push(decodeURIComponent(r.url().replace(/^.*\/api\//, ''))); });
  await reports.open('replacement');
  log(`4. title "${await reports.title()}"; subtext "${await reports.subtext()}"`);
  log(`4. parameters "${await reports.parameterLabels()}"; company field "Search by company code or name" visible: ${await reports.companySearch.isVisible()}`);
  log(`4. stock type options: ${(await reports.menuOptions('All stock types')).filter(Boolean).join(' | ')}`);
  log(`4. headers: ${(await reports.headers()).map((h) => h.replace(/\s+/g, ' ')).join(' | ')}`);
  log(`4. print enabled before a company is chosen: ${await reports.print.isEnabled()}`);

  const picked = await reports.searchAndSelect('company', code);
  log(`5. company search and select ${code}: preview reloaded = ${picked}; requests ${sent.slice(-2).join(' || ')}`);
  log(`5. total ${await reports.total()}; rows:\n   ${(await reports.rowCells()).map((c) => c.join(' ; ')).join('\n   ')}`);
  await page.screenshot({ path: `${OUT}/5-company.png`, fullPage: true });

  const today = new Date().toISOString().slice(0, 10);
  const q = { companyCode: code, fromDate: '1900-01-01', toDate: today };
  log(`6. API all: ${JSON.stringify(await reports.data('replacement', q))}`);
  for (const t of [base.stockType, base.otherStockType]) log(`6. API stockType=${t}: ${(await reports.data('replacement', { ...q, stockType: t })).length} rows`);

  if (picked) {
    const { url, lines } = await reports.printPdf();
    log(`7. PDF ${decodeURIComponent(url.replace(/^.*\/api\//, ''))}\n   ${lines.join('\n   ')}`);
    const { base: apiBase, headers } = await reports.ensureApi();
    const res = await page.request.get(url.startsWith('http') ? url : `${apiBase}${url}`, { headers });
    fs.writeFileSync(`${OUT}/report.pdf`, await res.body());
    log(`7. saved ${OUT}/report.pdf`);
  }
});
