import fs from 'node:fs';
import { test } from '../fixtures';
import { ReportsPage } from '../pages/ReportsPage';

// TEMPORARY probe for STS-261 (Not Fully Paid Subscription Report, STS-52 AC15): what the screen offers beyond the
// automated cases (parameters, stock type options, company search, Print / PDF, raw report rows). Read-only.
// Run: npx playwright test -c playwright.nfp-report-probe.config.ts

const OUT = 'C:/Users/v.santos/AppData/Local/Temp/nfp-report-probe';
fs.mkdirSync(OUT, { recursive: true });
const CO = 'TESTCO1028100626';
const log = (k: string, v: unknown) => console.log(`##### ${k}\n${typeof v === 'string' ? v : JSON.stringify(v, null, 1)}`);

test('not fully paid subscription report', async ({ page }) => {
  test.setTimeout(600_000);
  const api: string[] = [];
  page.on('response', (r) => { if (/\/api\/reports/.test(r.url())) api.push(`${r.status()} ${r.url()}`); });
  const rp = new ReportsPage(page);
  await rp.open('not-fully-paid-subscription');
  await page.screenshot({ path: `${OUT}/1-open.png`, fullPage: true });
  const snap = await page.locator('body').ariaSnapshot();
  fs.writeFileSync(`${OUT}/1-open.txt`, snap);
  log('title', await rp.title());
  log('subtext', await rp.subtext());
  log('params', await rp.parameterLabels());
  log('headers', await rp.headers());
  log('total', await rp.total());
  log('rows (screen)', await rp.rowCells());
  log('print visible/enabled', [await rp.print.isVisible().catch(() => false), await rp.print.isEnabled().catch(() => false)]);
  log('export buttons', await page.getByRole('button', { name: /Export/ }).count());
  log('blocked banner', await rp.blockedBanner.isVisible().catch(() => false));
  log('company dropdown "All companies"', await page.getByRole('button', { name: 'All companies' }).count());
  log('company search field', await rp.companySearch.count());
  const stockBtn = page.getByRole('button', { name: /stock types?/i }).first();
  if (await stockBtn.count()) log('stock type options', await rp.menuOptions(/All stock types/i).catch((e) => String(e)));
  else log('stock type', 'no "All stock types" button');

  const all = await rp.data('not-fully-paid-subscription', { page: '0', size: '2000' });
  log('api rows (all)', all);

  // Company selection.
  let ok = false;
  if (await rp.companySearch.count()) ok = await rp.searchAndSelect('company', CO);
  else if (await page.getByRole('button', { name: 'All companies' }).count()) ok = !!(await rp.choose('All companies', new RegExp(`\\(${CO}\\)$`)).catch(() => ''));
  log('company selected', ok);
  log('rows after company', await rp.rowCells());
  log('print enabled after company', await rp.print.isEnabled().catch(() => false));
  await page.screenshot({ path: `${OUT}/2-company.png`, fullPage: true });
  log('api rows (company)', await rp.data('not-fully-paid-subscription', { companyCode: CO }));

  // Print.
  if (await rp.print.isEnabled().catch(() => false)) {
    const { url, lines } = await rp.printPdf().catch((e) => ({ url: String(e), lines: [] as string[] }));
    log('pdf url', url);
    log('pdf lines', lines.join('\n'));
  }
  log('api calls', api);
});
