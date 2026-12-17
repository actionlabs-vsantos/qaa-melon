import fs from 'node:fs';
import { test } from '../fixtures';
import { ReportsPage } from '../pages/ReportsPage';

// TEMPORARY probe for STS-236 (Amendment Report (Company Name), STS-52 AC13): parameters, amendment type options,
// columns per type, company selection, raw report rows and the printed PDF. Read-only.
// Run: npx playwright test -c playwright.amendment-report-probe.config.ts

const OUT = 'C:/Users/v.santos/AppData/Local/Temp/amendment-report-probe';
fs.mkdirSync(OUT, { recursive: true });
const CO = process.env.PROBE_COMPANY || 'TESTCO10151701';
const log = (k: string, v: unknown) => console.log(`##### ${k}\n${typeof v === 'string' ? v : JSON.stringify(v, null, 1)}`);

test('amendment report', async ({ page }) => {
  test.setTimeout(600_000);
  const api: string[] = [];
  page.on('response', (r) => { if (/\/api\/reports/.test(r.url())) api.push(`${r.status()} ${r.url()}`); });
  const rp = new ReportsPage(page);
  await rp.open('amendment');
  await page.screenshot({ path: `${OUT}/1-open.png`, fullPage: true });
  fs.writeFileSync(`${OUT}/1-open.txt`, await page.locator('body').ariaSnapshot());
  log('title', await rp.title());
  log('subtext', await rp.subtext());
  log('params', await rp.parameterLabels());
  log('headers (all types)', await rp.headers());
  log('total', await rp.total());
  log('rows (screen)', await rp.rowCells());
  log('print visible/enabled', [await rp.print.isVisible().catch(() => false), await rp.print.isEnabled().catch(() => false)]);
  log('company dropdown "All companies"', await page.getByRole('button', { name: 'All companies' }).count());
  log('company search field', await rp.companySearch.count());
  log('amendment type options', await rp.menuOptions(/All amendment types/i).catch((e) => String(e)));

  log('api rows (all)', await rp.data('amendment', { fromDate: '1900-01-01', toDate: new Date().toISOString().slice(0, 10) }));

  // Company selection.
  let ok = false;
  if (await rp.companySearch.count()) ok = await rp.searchAndSelect('company', CO);
  else if (await page.getByRole('button', { name: 'All companies' }).count()) ok = !!(await rp.choose('All companies', new RegExp(`\\(${CO}\\)$`)).catch(() => ''));
  log('company selected', ok);
  log('rows after company', await rp.rowCells());
  await page.screenshot({ path: `${OUT}/2-company.png`, fullPage: true });

  const url = await rp.choose(/All amendment types/i, /^Company name$/i).catch((e) => String(e));
  log('type url', url);
  log('headers (name)', await rp.headers());
  log('rows (name)', await rp.rowCells());
  log('print enabled', await rp.print.isEnabled().catch(() => false));
  await page.screenshot({ path: `${OUT}/3-name.png`, fullPage: true });
  fs.writeFileSync(`${OUT}/3-name.txt`, await page.locator('body').ariaSnapshot());
  log('api rows (company, name)', await rp.data('amendment', { companyCode: CO, amendmentType: 'COMPANY_NAME', fromDate: '1900-01-01', toDate: new Date().toISOString().slice(0, 10) }).catch((e) => String(e)));

  if (await rp.print.isEnabled().catch(() => false)) {
    const { url: pdfUrl, lines } = await rp.printPdf().catch((e) => ({ url: String(e), lines: [] as string[] }));
    log('pdf url', pdfUrl);
    log('pdf lines', lines.join('\n'));
  }
  log('api calls', api);
});
