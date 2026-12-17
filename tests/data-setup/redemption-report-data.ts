import fs from 'node:fs';
import { test, expect, runAsUser } from '../fixtures';
import { CompanyPage, keepCompany, newCompanyData } from '../pages/CompanyPage';
import { ShareClassesPage, StockholdersPage, keepStockholder, newStockholderData } from '../pages/MaintenancePage';
import { RedemptionPage, RedemptionType } from '../pages/RedemptionPage';
import { TxData, txData } from '../helpers/transactionData';
import { postedSource } from '../helpers/replacementData';
import { apiGet } from '../helpers/certificateRecords';
import { requireApproverRoles } from '../helpers/approverRoles';

// TEMPORARY own test data for the Redemption Report (STS-234, STS-52/AC16), not part of the suite.
// Brand-new company (Redeemable Preferred + Common, par 1), its "<name> (TREASURY)" stockholder and one holder;
// four posted direct issues, then redemptions: RP cert A 2,000 of 5,000 Reissuable (posted), RP cert B 3,000 of 3,000
// Decrease (posted), RP cert D 500 of 1,000 Reissuable (submitted for approval only, never posted). Common cert C
// (4,000, posted) is not redeemed: the Dev Redemption form (2026-11-21) only offers Redeemable Preferred. Progress is kept in the state file, so a rerun continues where it stopped.
// Run: npx playwright test -c playwright.redemption-report-data.config.ts

const OUT = 'C:/Users/v.santos/AppData/Local/Temp/redemption-report-data';
const FILE = `${OUT}/state.json`;
fs.mkdirSync(OUT, { recursive: true });
const RP = 'Redeemable Preferred';
const COMMON = 'Common';
const REMARKS = 'Redemption Report test data (STS-234): please keep active';

interface Cert { key: string; stockType: string; shares: number; ref: string; certificate: string }
interface Red { key: string; ref: string; type: RedemptionType; redeemed: number; posted: boolean }
interface State { company?: string; companyName?: string; treasury?: string; holder?: string; certs: Cert[]; redemptions: Red[] }

const load = (): State => { try { return { certs: [], redemptions: [], ...JSON.parse(fs.readFileSync(FILE, 'utf8')) }; } catch { return { certs: [], redemptions: [] }; } };
const save = (s: State) => fs.writeFileSync(FILE, JSON.stringify(s, null, 2));
const log = (s: string) => { console.log(`DATA ${s}`); fs.appendFileSync(`${OUT}/log.txt`, `${s}\n`); };

runAsUser();
test.describe.configure({ timeout: 3 * 60 * 60_000 });

test('make the redemption report data', async ({ page, browser }, testInfo) => {
  const s = load();
  if (!s.company) {
    const co = newCompanyData({ remarks: REMARKS });
    await new CompanyPage(page).openCompanies();
    await new CompanyPage(page).create(co);
    keepCompany(co.code);
    const shares = new ShareClassesPage(page);
    await shares.openList();
    for (const stockType of [RP, COMMON]) await shares.create(co.code, { stockType, authorized: '1000000', par: '1' });
    s.company = co.code; s.companyName = co.name; save(s);
    log(`company ${co.code} "${co.name}" (${RP} + ${COMMON}, par 1.00, authorized 1,000,000 each)`);
  }
  const sp = new StockholdersPage(page);
  if (!s.treasury) {
    await sp.openTab();
    const t = newStockholderData({ name: `${s.companyName} (TREASURY)`, type: 'Corporate', remarks: REMARKS });
    const { stockholderCode } = await sp.create(t);
    s.treasury = stockholderCode || t.code; keepStockholder(s.treasury); save(s);
    log(`treasury stockholder ${s.treasury} "${t.name}"`);
    await page.waitForTimeout(1100);
  }
  if (!s.holder) {
    await sp.openTab();
    const h = newStockholderData({ remarks: REMARKS });
    const { stockholderCode } = await sp.create(h);
    s.holder = stockholderCode || h.code; keepStockholder(s.holder); save(s);
    log(`stockholder ${s.holder} "${h.name}"`);
  }
  const d = { ...txData(), company: s.company, stockholders: [s.holder] } as TxData;

  for (const [key, stockType, shares] of [['A', RP, 5000], ['B', RP, 3000], ['C', COMMON, 4000], ['D', RP, 1000]] as const) {
    if (s.certs.some((c) => c.key === key)) continue;
    const c = await postedSource(page, browser, testInfo, d, shares, stockType);
    s.certs.push({ key, stockType, shares, ref: c.issuedBy, certificate: c.certificate }); save(s);
    log(`cert ${key}: ${c.issuedBy} direct issue ${stockType} ${shares} shares -> certificate ${c.certificate} (posted)`);
  }

  const approvers = await requireApproverRoles(browser, ['firstApprover', 'secondApprover']);
  const plan: Array<[string, RedemptionType, number, boolean]> = [['A', 'Reissuable', 2000, true], ['B', 'Decrease in capital stock', 3000, true], ['D', 'Reissuable', 500, false]];
  for (const [key, type, redeemed, post] of plan) {
    const cert = s.certs.find((c) => c.key === key)!;
    let r = s.redemptions.find((x) => x.key === key);
    if (!r) {
      const rp = new RedemptionPage(page);
      await rp.prepare(s.company, cert.stockType, type);
      await rp.addCertificateToRedeem(0, cert.certificate, () => redeemed);
      await rp.attachBoardResolution(testInfo);
      const { ref } = await rp.submitRedemption();
      r = { key, ref, type, redeemed, posted: false };
      s.redemptions.push(r); save(s);
      log(`redemption ${ref}: cert ${key} (${cert.stockType} no. ${cert.certificate}) ${redeemed} of ${cert.shares} ${type} (submitted)`);
    }
    if (r.posted) continue;
    const rp = new RedemptionPage(page);
    if (post) {
      await rp.approveAndPost(browser, r.ref, approvers);
      r.posted = true; save(s);
      log(`redemption ${r.ref}: approved and posted (${await rp.statusOf(r.ref)})`);
    } else if (!/Pending/.test(await rp.statusOf(r.ref))) {
      await rp.submitForApproval(r.ref);
      log(`redemption ${r.ref}: sent for approval only, NOT posted (${await rp.statusOf(r.ref)})`);
    }
  }

  // What the report returns for the new company.
  const enc = encodeURIComponent(s.company);
  for (const type of ['All stock types', RP, COMMON]) {
    const rows = await apiGet<Array<Record<string, unknown>>>(page, `reports/redemption?companyCode=${enc}&stockType=${encodeURIComponent(type)}&fromDate=1900-01-01&toDate=2026-12-31`);
    log(`report ${type}: ${rows.length} rows\n${rows.map((x) => `  ${JSON.stringify(x)}`).join('\n')}`);
  }
  const listing = await apiGet<{ rows?: Array<Record<string, unknown>>; content?: Array<Record<string, unknown>> }>(page, `reports/certificate-listing?fromDate=1900-01-01&toDate=2026-12-31&stockType=All+stock+types&companyCode=${enc}`);
  log(`certificate listing:\n${(listing.rows ?? listing.content ?? []).map((x) => `  ${JSON.stringify(x)}`).join('\n')}`);
  expect(s.redemptions.filter((x) => x.posted)).toHaveLength(2);
});
