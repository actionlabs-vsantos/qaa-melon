import fs from 'node:fs';
import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { CompanyPage, keepCompany, newCompanyData } from '../pages/CompanyPage';
import { ShareClassesPage } from '../pages/MaintenancePage';
import { DirectIssuePage } from '../pages/DirectIssuePage';
import { ownTxData, prepareTxData } from '../helpers/reusableTxData';
import { USER_STATE, userSessionReady } from '../helpers/roles';

// TEMPORARY test data for the redemption cases (tests/redemption.spec.ts), not part of the suite.
// Makes posted certificates (Dev flow since 2026-10-29: save, print = submit, 1st Level approve, post) and prints the
// .env lines for REDEMPTION_*. The posting cases (TC-404..407) use one spare certificate each per run: raise WANT and
// rerun when they block on "all are used".
// Run:  npx playwright test -c playwright.redemption-data.config.ts -g "make the redemption test data"
// Progress is kept in .auth/redemption-test-data.json, so a rerun continues where it stopped.

const FILE = '.auth/redemption-test-data.json';
const REMARKS = 'Redemption test data (tests/data-setup/redemption-data.ts): please keep active';
const RP = 'Redeemable Preferred';
const COMMON = 'Common';
const SHARES = 5000;
/** Certificates wanted per company / stock type: 2 form-only + 20 spare RP, 1 Common, 1 RP of the no-treasury company. */
const WANT = { main: { [RP]: 22, [COMMON]: 1 }, noTreasury: { [RP]: 1 } } as const;

interface Cert { company: string; stockType: string; ref: string; certificate: string; posted?: boolean }
interface Saved { company: string; noTreasuryCompany: string; certificates: Cert[] }

const load = (): Saved => {
  try { return { company: '', noTreasuryCompany: '', certificates: [], ...JSON.parse(fs.readFileSync(FILE, 'utf8')) }; } catch { return { company: '', noTreasuryCompany: '', certificates: [] }; }
};
const save = (s: Saved) => { fs.mkdirSync('.auth', { recursive: true }); fs.writeFileSync(FILE, JSON.stringify(s, null, 2)); };

async function newCompany(page: Page, stockTypes: string[]) {
  const data = newCompanyData({ remarks: REMARKS });
  const co = new CompanyPage(page);
  await co.openCompanies();
  await co.create(data);
  keepCompany(data.code);
  const shares = new ShareClassesPage(page);
  await shares.openList();
  for (const stockType of stockTypes) await shares.create(data.code, { stockType, authorized: '1000000', par: '1' });
  return data.code;
}

/** Posts the printed and approved direct issues not posted yet (1st Level Approver: Actions > Post transaction). */
async function postAll(browser: Parameters<typeof DirectIssuePage.asRole>[0], s: Saved) {
  if (!s.certificates.some((c) => !c.posted)) return;
  await DirectIssuePage.asRole(browser, 'firstApprover', async (approver) => {
    for (const c of s.certificates.filter((x) => !x.posted)) {
      await approver.postTransaction(c.ref);
      c.posted = true;
      save(s);
      console.log(`${c.ref}: posted`);
    }
  });
}

test.use({ storageState: USER_STATE });

test('make the redemption test data', async ({ page, browser }, testInfo) => {
  test.setTimeout(3 * 60 * 60_000);
  expect(userSessionReady(), 'the saved User session (.auth/user.json): run any spec once so the setup signs in').toBe(true);
  await prepareTxData(browser);
  const holders = ownTxData().stockholders;
  expect(holders.length, 'reusable stockholders').toBeGreaterThan(0);

  const s = load();
  if (!s.company) { s.company = await newCompany(page, [RP, COMMON]); save(s); }
  if (!s.noTreasuryCompany) { s.noTreasuryCompany = await newCompany(page, [RP]); save(s); }
  // Approved but not posted yet (an earlier run stopped in between).
  await postAll(browser, s);

  const plan: Array<[string, string, number]> = [
    ...Object.entries(WANT.main).map(([t, n]) => [s.company, t, n] as [string, string, number]),
    ...Object.entries(WANT.noTreasury).map(([t, n]) => [s.noTreasuryCompany, t, n] as [string, string, number]),
  ];
  for (const [company, stockType, want] of plan) {
    while (s.certificates.filter((c) => c.company === company && c.stockType === stockType).length < want) {
      const i = s.certificates.length;
      const d = { ...ownTxData(), company };
      // Printing is the submit now: approved() saves, prints (certificate no.) and has the 1st Level Approver approve it.
      const { ref, certificate } = await DirectIssuePage.approved(page, browser, testInfo, d, { stockType, shares: SHARES, stockholder: holders[i % holders.length], remarks: REMARKS });
      s.certificates.push({ company, stockType, ref, certificate });
      save(s);
      console.log(`${ref}: ${company} / ${stockType} certificate ${certificate}`);
      // Redemption only offers issued certificates: post each one right away.
      await postAll(browser, s);
    }
  }

  const of = (company: string, stockType: string) => s.certificates.filter((c) => c.company === company && c.stockType === stockType).map((c) => c.certificate);
  const rp = of(s.company, RP);
  const env = [
    `REDEMPTION_COMPANY=${s.company}`,
    `REDEMPTION_CERTIFICATES=${rp.slice(0, 2).join(',')}`,
    `REDEMPTION_SPARE_CERTIFICATES=${rp.slice(2).join(',')}`,
    `REDEMPTION_COMMON_CERTIFICATE=${of(s.company, COMMON)[0] ?? ''}`,
    `REDEMPTION_NO_TREASURY_COMPANY=${s.noTreasuryCompany}`,
    `REDEMPTION_NO_TREASURY_CERTIFICATE=${of(s.noTreasuryCompany, RP)[0] ?? ''}`,
  ].join('\n');
  console.log(`\n.env lines for the redemption cases:\n${env}\n`);
  await testInfo.attach('redemption-env', { body: env, contentType: 'text/plain' });
});
