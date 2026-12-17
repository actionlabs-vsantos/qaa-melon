import fs from 'node:fs';
import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { CompanyPage, keepCompany, newCompanyData } from '../pages/CompanyPage';
import { ShareClassesPage } from '../pages/MaintenancePage';
import { DirectIssuePage } from '../pages/DirectIssuePage';
import { ownTxData, prepareTxData } from '../helpers/reusableTxData';
import { USER_STATE, openAsRole, userSessionReady } from '../helpers/roles';

// TEMPORARY test data for the TR-014 voiding discovery (tests/data-setup/void-probe.ts), not part of the suite.
// Makes one company with direct issues in each state a void request can meet: posted (Common and Redeemable Preferred,
// whose certificate numbers both start at 1), printed but not posted, approved but not printed.
// Run:  npx playwright test -c playwright.void-probe.config.ts tests/data-setup/void-data.ts
// Progress is kept in .auth/void-test-data.json, so a rerun continues where it stopped.

const FILE = '.auth/void-test-data.json';
const REMARKS = 'Void test data (tests/data-setup/void-data.ts): please keep active';
const COMMON = 'Common';
const RP = 'Redeemable Preferred';
const SHARES = 1000;
type State = 'posted' | 'printed' | 'approved';
/** [stock type, state wanted] in creation order. */
const PLAN: Array<[string, State]> = [
  ...Array.from({ length: 6 }, () => [COMMON, 'posted'] as [string, State]),
  [RP, 'posted'], [COMMON, 'printed'], [COMMON, 'approved'],
];

interface Item { stockType: string; want: State; ref: string; certificate?: string; state: State }
interface Saved { company: string; items: Item[] }
const load = (): Saved => {
  try { return { company: '', items: [], ...JSON.parse(fs.readFileSync(FILE, 'utf8')) }; } catch { return { company: '', items: [] }; }
};
const save = (s: Saved) => { fs.mkdirSync('.auth', { recursive: true }); fs.writeFileSync(FILE, JSON.stringify(s, null, 2)); };

async function newCompany(page: Page) {
  const data = newCompanyData({ remarks: REMARKS });
  const co = new CompanyPage(page);
  await co.openCompanies();
  await co.create(data);
  keepCompany(data.code);
  const shares = new ShareClassesPage(page);
  await shares.openList();
  for (const stockType of [COMMON, RP]) await shares.create(data.code, { stockType, authorized: '1000000', par: '1' });
  return data.code;
}

test.use({ storageState: USER_STATE });

test('make the void test data', async ({ page, browser }, testInfo) => {
  test.setTimeout(3 * 60 * 60_000);
  expect(userSessionReady(), 'the saved User session').toBe(true);
  await prepareTxData(browser);
  const holders = ownTxData().stockholders;
  const s = load();
  if (!s.company) { s.company = await newCompany(page); save(s); }
  const d = { ...ownTxData(), company: s.company };
  const dp = new DirectIssuePage(page);

  for (const [i, [stockType, want]] of PLAN.entries()) {
    let item = s.items[i];
    if (!item) {
      const { ref } = await DirectIssuePage.approved(page, browser, testInfo, d, { stockType, shares: SHARES, stockholder: holders[i % holders.length], remarks: REMARKS });
      item = { stockType, want, ref, state: 'approved' };
      s.items[i] = item;
      save(s);
    }
    if (want !== 'approved' && item.state === 'approved') { item.certificate = await dp.printCertificate(item.ref); item.state = 'printed'; save(s); }
    if (want === 'posted' && item.state === 'printed') {
      const approver = await openAsRole(browser, 'firstApprover');
      try { await new DirectIssuePage(approver.page).postTransaction(item.ref); } finally { await approver.close(); }
      item.state = 'posted';
      save(s);
    }
    console.log(`${item.ref}: ${s.company} / ${stockType} certificate ${item.certificate ?? '-'} ${item.state}`);
  }
  await testInfo.attach('void-test-data', { body: JSON.stringify(s, null, 2), contentType: 'application/json' });
});
