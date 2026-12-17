import fs from 'node:fs';
import { Page, TestInfo } from '@playwright/test';
import { test, runAsUser } from '../fixtures';
import { ReplacementPage } from '../pages/ReplacementPage';
import { ReportsPage } from '../pages/ReportsPage';
import { CompanyPage, newCompanyData } from '../pages/CompanyPage';
import { ShareClassesPage, StockholdersPage, newStockholderData } from '../pages/MaintenancePage';
import { TxData, txData } from '../helpers/transactionData';
import { postedSource } from '../helpers/replacementData';

// TEMPORARY data setup for a bug ticket (2026-11-20): the Stock Certificate Replacement Report (/reports/replacement)
// has no stock type, so two replacements of different stock types of one company (both "R-1") can't be told apart.
// Brand-new company with Common and Redeemable Preferred (par 1), one stockholder; one replacement per stock type,
// printed, approved and posted; then the report API (all / per stock type) and the report screen (Columns menu).
// Pref 1 can't be picked in the source list (separate defect: duplicate numbers collapse to Common), so a second Pref
// certificate is posted and that one is replaced (Pref first, then Common).
// The company is NOT deactivated afterwards: the tester uses it as the ticket's test data.
// Run: npx playwright test -c playwright.replacement-report-stocktype-example.config.ts

const OUT = 'C:/Users/v.santos/AppData/Local/Temp/replacement-report-stocktype-example';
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
  return { ref: saved.id, newNo };
}

test('replacement report stock type', async ({ page, browser }, testInfo) => {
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

  // 2. Posted direct issues: Common 1, Pref 1, Pref 2.
  const c1 = await postedSource(page, browser, testInfo, d, 1000, common);
  log(`2a. ${c1.issuedBy} direct issue ${common} 1,000 shares: certificate ${c1.certificate} (printed, approved, posted)`);
  const p1 = await postedSource(page, browser, testInfo, d, 500, pref);
  log(`2b. ${p1.issuedBy} direct issue ${pref} 500 shares: certificate ${p1.certificate} (printed, approved, posted)`);

  const rp = new ReplacementPage(page);
  const listed = async (label: string) => {
    const api = await rp.sourceCertificates(company.code);
    log(`${label} source list (${api.length}): ${api.map((c) => `${c.stockType} ${c.certificateNumber} (${c.shares} sh)`).join(' | ') || 'EMPTY'}`);
    return api;
  };
  let src = await listed('2c.');
  let prefCert = p1.certificate;
  if (!src.some((c) => c.stockType === pref && c.certificateNumber === p1.certificate)) {
    const p2 = await postedSource(page, browser, testInfo, d, 300, pref);
    log(`2d. ${pref} certificate ${p1.certificate} is not offered as a source, so: ${p2.issuedBy} direct issue ${pref} 300 shares: certificate ${p2.certificate} (printed, approved, posted)`);
    prefCert = p2.certificate;
    src = await listed('2e.');
  }

  // 3. Replace the Pref certificate first, print, T1 approves and posts.
  const r1 = await replaceAndPrint(page, testInfo, company.code, prefCert, pref);
  log(`3a. ${r1.ref} replacement of ${pref} certificate ${prefCert} (Lost/Destroyed): new certificate ${r1.newNo} (printed)`);
  await ReplacementPage.approveAndPost(browser, r1.ref);
  log(`3b. ${r1.ref} approved and posted by the first-level approver`);
  await listed('3c.');

  // 4. Then Common 1.
  const r2 = await replaceAndPrint(page, testInfo, company.code, c1.certificate, common);
  log(`4a. ${r2.ref} replacement of ${common} certificate ${c1.certificate} (Lost/Destroyed): new certificate ${r2.newNo} (printed)`);
  await ReplacementPage.approveAndPost(browser, r2.ref);
  log(`4b. ${r2.ref} approved and posted by the first-level approver`);

  // 5. The report screen: what the UI sends, headers, rows, Columns menu, Stock type filter.
  const reports = new ReportsPage(page);
  const sent: string[] = [];
  page.on('request', (r) => { if (/\/api\/reports\/replacement(\?|$)/.test(r.url())) sent.push(decodeURIComponent(r.url().replace(/^.*\/api\//, ''))); });
  await reports.open('replacement');
  log(`5a. screen "${await reports.title()}" params "${await reports.parameterLabels()}" headers: ${(await reports.headers()).join(' | ')}`);
  log(`5a. preview request(s) on open: ${sent.join(' || ')}`);
  await page.screenshot({ path: `${OUT}/5a-report.png`, fullPage: true });

  const columns = page.getByRole('button', { name: /^Columns/ }).first();
  if (await columns.isVisible().catch(() => false)) {
    await columns.click();
    await page.waitForTimeout(1000);
    await page.screenshot({ path: `${OUT}/5b-columns-menu.png`, fullPage: true });
    const snap = await page.locator('body').ariaSnapshot();
    fs.writeFileSync(`${OUT}/5b-columns-aria.txt`, snap);
    const items = await page.getByRole('menuitem').or(page.getByRole('checkbox')).or(page.getByRole('menuitemcheckbox'))
      .evaluateAll((els) => els.map((e) => `${(e.getAttribute('aria-label') || e.textContent || '').trim()}${e.getAttribute('aria-checked') ? ` [checked=${e.getAttribute('aria-checked')}]` : ''}`));
    log(`5b. Columns menu items: ${items.join(' | ') || '(none read, see 5b-columns-aria.txt)'}`);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(800);
  } else {
    log('5b. no "Columns" button found on the report screen');
  }

  const typeOptions = await reports.menuOptions('All stock types').catch((e) => [`(could not open: ${String(e).slice(0, 100)})`]);
  log(`5c. Stock type options: ${typeOptions.join(' | ')}`);
  for (const t of [pref, common]) {
    const url = await reports.choose(/stock types|Common|Preferred/, new RegExp(`^${t}$`)).catch((e) => `(failed: ${String(e).slice(0, 100)})`);
    const cells = await reports.rowCells().catch(() => []);
    log(`5d. UI filter ${t}: request ${decodeURIComponent(url.replace(/^.*\/api\//, ''))}; total ${await reports.total()}; rows of ${company.code}: ${cells.filter((c) => c.join(' ').includes(company.code) || c.join(' ').includes(company.name)).map((c) => c.join(' ; ')).join(' || ') || 'none on page 1'}`);
    await page.screenshot({ path: `${OUT}/5d-filter-${t.replace(/\W+/g, '-')}.png`, fullPage: true });
  }
  const picked = await reports.searchAndSelect('company', company.code).catch(() => false);
  log(`5e. company picker selected ${company.code} by automation: ${picked}`);
  if (picked) {
    log(`5e. rows: ${(await reports.rowCells()).map((c) => c.join(' ; ')).join(' || ')}`);
    await page.screenshot({ path: `${OUT}/5e-company.png`, fullPage: true });
  }

  // 6. The report API rows for the company, all stock types and each one.
  const enc = { companyCode: company.code, fromDate: '1900-01-01', toDate: '2026-12-31' };
  const all = await reports.data('replacement', { ...enc, stockType: 'All stock types' });
  log(`6a. API all stock types (${all.length} rows): ${JSON.stringify(all)}`);
  for (const t of [common, pref]) {
    const rows = await reports.data('replacement', { ...enc, stockType: t });
    log(`6b. API stockType=${t} (${rows.length} rows): ${JSON.stringify(rows)}`);
  }
});
