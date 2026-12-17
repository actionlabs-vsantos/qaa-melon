import { test, runAsUser } from '../fixtures';
import { ReportsPage } from '../pages/ReportsPage';

// TEMPORARY probe (2026-11-24, E2E-004 stage 8): the rows of Stockholdings per Stock Certificate (detailed-stockholding)
// and Consolidated Stockholdings for the E2E-004 company after its transfers. Read-only.
// Run: npx playwright test -c playwright.transfer-form-probe.config.ts --project=transfer-form-probe --no-deps -g report

const CODE = process.env.PROBE_COMPANY ?? 'TESTCO1124190138';
const OUT = 'C:/Users/v.santos/AppData/Local/Temp/transfer-form-probe';

runAsUser();

test('transfer report probe', async ({ page }) => {
  test.setTimeout(300_000);
  const rp = new ReportsPage(page);
  const params = { companyCode: CODE, fromDate: '1900-01-01', toDate: new Date().toLocaleDateString('en-CA'), page: '0', size: '2000' };
  for (const name of ['detailed-stockholding', 'consolidated-stockholding', 'certificate-listing']) {
    await rp.open(name);
    const rows = await rp.data<Record<string, unknown>>(name, params);
    console.log(`--- ${name}: ${rows.length} rows ---`);
    for (const r of rows) console.log(JSON.stringify(r));
    if (name === 'detailed-stockholding') await page.screenshot({ path: `${OUT}/report-detailed.png` });
  }
});
