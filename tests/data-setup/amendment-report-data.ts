import fs from 'node:fs';
import type { Browser } from '@playwright/test';
import { test, runAsUser } from '../fixtures';
import { CompanyPage, keepCompany, newCompanyData } from '../pages/CompanyPage';
import { AmendmentPage, amendedAddress } from '../pages/AmendmentPage';
import { ReportsPage } from '../pages/ReportsPage';
import { approverAccount } from '../helpers/approverRoles';
import { dateStamp } from '../helpers/testData';

// TEMPORARY data check for STS-236 (Amendment Report (Company Name)): makes its own company, posts two Company name
// amendments one after the other and one Company address amendment, then reads the Amendment Report for that company.
// Writes to Dev (new company + 3 amendments, approved). Run:
//   npx playwright test -c playwright.amendment-report-probe.config.ts -g "amendment report data"

runAsUser();
const OUT = 'C:/Users/v.santos/AppData/Local/Temp/amendment-report-probe';
fs.mkdirSync(OUT, { recursive: true });
const log = (k: string, v: unknown) => console.log(`##### ${k}\n${typeof v === 'string' ? v : JSON.stringify(v, null, 1)}`);

async function approve(browser: Browser, ref: string) {
  const t1 = await AmendmentPage.asRole(browser, await approverAccount(browser, 'firstApprover'), (ap) => ap.decideOn(ref, 'Approve', 'Endorsed for testing'));
  if (/^Posted$/i.test(t1.status)) return [t1.status];
  const t2 = await AmendmentPage.asRole(browser, await approverAccount(browser, 'secondApprover'), (ap) => ap.decideOn(ref, 'Approve', 'Approved for testing'));
  return [t1.status, t2.status];
}

test('amendment report data', async ({ page, browser }, testInfo) => {
  test.setTimeout(1_500_000);
  // DATA_COMPANY: reuse a company made by an earlier run (its first name change already posted).
  const reuse = process.env.DATA_COMPANY?.trim();
  const data = reuse ? { code: reuse, name: 'Bayside Trading Corp ' + reuse.slice(-8) } : newCompanyData({ remarks: 'STS-236 Amendment Report test company (automation)' });
  if (!reuse) {
    const co = new CompanyPage(page);
    await co.openCompanies();
    await co.create(data as ReturnType<typeof newCompanyData>);
    keepCompany(data.code);
  }
  log('company', { code: data.code, name: data.name });

  const ap = new AmendmentPage(page);
  const steps: Record<string, unknown>[] = [];
  const name1 = `${data.name} AMD${dateStamp()}A`;
  if (!reuse) {
    await ap.openTransactions();
    const a1 = await ap.create(testInfo, { types: ['Company name'], name: name1, remarks: `STS-236 first name change ${dateStamp()}` }, data.code);
    steps.push({ ref: a1.transactionId, old: a1.oldCompanyName, new: a1.newCompanyName, remarks: a1.remarks, approvals: await approve(browser, a1.transactionId) });
  }

  const name2 = `${data.name} AMD${dateStamp()}B`;
  await ap.openTransactions();
  const a2 = await ap.create(testInfo, { types: ['Company name'], name: name2, remarks: `STS-236 second name change ${dateStamp()}` }, data.code);
  steps.push({ ref: a2.transactionId, old: a2.oldCompanyName, new: a2.newCompanyName, remarks: a2.remarks, approvals: await approve(browser, a2.transactionId) });

  await ap.openTransactions();
  const a3 = await ap.create(testInfo, { types: ['Company Address'], address: amendedAddress(), remarks: `STS-236 address change ${dateStamp()}` }, data.code);
  steps.push({ ref: a3.transactionId, old: a3.oldAddress, new: a3.newAddress, remarks: a3.remarks, approvals: await approve(browser, a3.transactionId) });
  log('amendments', steps);
  log('company now', await ap.company(data.code));
  fs.writeFileSync(`${OUT}/data.json`, JSON.stringify({ company: data.code, originalName: data.name, name1, name2, steps }, null, 2));

  const rp = new ReportsPage(page);
  await rp.open('amendment');
  log('company selected', await rp.searchAndSelect('company', data.code));
  log('rows (all types)', await rp.rowCells());
  await rp.choose(/All amendment types/i, /^Company name$/i);
  log('headers (name)', await rp.headers());
  log('rows (name)', await rp.rowCells());
  await page.screenshot({ path: `${OUT}/4-own-name.png`, fullPage: true });
  const { lines } = await rp.printPdf();
  log('pdf lines', lines.join('\n'));
  await rp.choose(/^Company name$/i, /^Company address$/i);
  log('rows (address)', await rp.rowCells());
  log('api (name)', await rp.data('amendment', { companyCode: data.code, amendmentType: 'NAME', fromDate: '1900-01-01', toDate: new Date().toISOString().slice(0, 10) }));
});
