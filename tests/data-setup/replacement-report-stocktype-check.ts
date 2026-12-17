import fs from 'node:fs';
import { test, runAsUser } from '../fixtures';
import { ReportsPage } from '../pages/ReportsPage';

// TEMPORARY follow-up of replacement-report-stocktype-example.ts on its company (EXAMPLE_COMPANY): report API rows
// (all / Common / Redeemable Preferred) and the screen's Common filter from a fresh page.
// Run: $env:EXAMPLE_COMPANY='TESTCO...'; npx playwright test -c playwright.replacement-report-stocktype-example.config.ts -g check

const OUT = 'C:/Users/v.santos/AppData/Local/Temp/replacement-report-stocktype-example';
const log = (s: string) => { console.log(`EXAMPLE ${s}`); fs.appendFileSync(`${OUT}/result.txt`, `${s}\n`); };
const company = process.env.EXAMPLE_COMPANY ?? '';

runAsUser();
test.describe.configure({ timeout: 600_000 });

test('replacement report stock type check', async ({ page }) => {
  test.skip(!company, 'EXAMPLE_COMPANY not set');
  const reports = new ReportsPage(page);
  await reports.open('replacement');
  const q = { companyCode: company, fromDate: '1900-01-01', toDate: '2026-11-20' };
  for (const t of ['All stock types', 'Common', 'Redeemable Preferred']) {
    const rows = await reports.data('replacement', { ...q, stockType: t });
    log(`6. API stockType=${t} companyCode=${company} (${rows.length} rows): ${JSON.stringify(rows)}`);
  }
  const noCompany = await reports.data('replacement', { fromDate: '1900-01-01', toDate: '2026-11-20', stockType: 'Common' });
  log(`6. API stockType=Common, no company: ${noCompany.length} rows, rows of ${company}: ${JSON.stringify(noCompany.filter((r) => JSON.stringify(r).includes(company)))}`);

  const url = await reports.choose('All stock types', /^Common$/).catch((e) => `(failed: ${String(e).slice(0, 160)})`);
  const cells = await reports.rowCells().catch(() => []);
  log(`7. UI filter Common (fresh page): request ${decodeURIComponent(url.replace(/^.*\/api\//, ''))}; total ${await reports.total()}; rows of ${company}: ${cells.filter((c) => c.join(' ').includes(company)).map((c) => c.join(' ; ')).join(' || ') || 'none on page 1'}`);
  await page.screenshot({ path: `${OUT}/7-filter-Common.png`, fullPage: true });
});
