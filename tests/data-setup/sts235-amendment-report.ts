import fs from 'node:fs';
import type { Page } from '@playwright/test';
import { test, expect, runAsUser } from '../fixtures';
import { ReportsPage } from '../pages/ReportsPage';
import { CompanyPage, newCompanyData } from '../pages/CompanyPage';
import { AmendmentPage, amendedAddress } from '../pages/AmendmentPage';
import { approverAccount, requireApproverRoles } from '../helpers/approverRoles';

// TEMPORARY probe for STS-235 (Amendment Report - Company Address, STS-52 AC12): what the report screen offers, then own
// data: a fresh company (kept active), a posted Company Address amendment with remarks, and what the report shows for it.
// Run: npx playwright test -c playwright.sts235-probe.config.ts   (PROBE_COMPANY=<code> reuses a company, PROBE_SKIP_DATA=1 screen only)

const OUT = 'C:/Users/v.santos/AppData/Local/Temp/sts235-probe';
fs.mkdirSync(OUT, { recursive: true });
const log = (k: string, v: unknown) => console.log(`##### ${k}\n${typeof v === 'string' ? v : JSON.stringify(v, null, 1)}`);
const REMARKS = `SEC approval of address change STS-235 ${Date.now().toString().slice(-6)}`;

runAsUser();

async function screen(page: Page, rp: ReportsPage, name: string) {
  await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: true });
  fs.writeFileSync(`${OUT}/${name}.txt`, await page.locator('body').ariaSnapshot().catch(() => ''));
  log(`${name} params`, await rp.parameterLabels().catch(() => ''));
  log(`${name} headers`, await rp.headers());
  log(`${name} total`, await rp.total());
  log(`${name} rows`, await rp.rowCells());
}

test('amendment report company address', async ({ page, browser }, testInfo) => {
  test.setTimeout(1_200_000);
  const api: string[] = [];
  page.on('response', (r) => { if (/\/api\/reports/.test(r.url())) api.push(`${r.status()} ${r.url()}`); });
  const rp = new ReportsPage(page);
  if (process.env.PROBE_FORM) {
    const ap = new AmendmentPage(page);
    await ap.openForm();
    const dump = async (n: string) => { await page.screenshot({ path: `${OUT}/${n}.png` }); const s = await ap.form.ariaSnapshot(); fs.writeFileSync(`${OUT}/${n}.txt`, s); log(n, s.slice(0, 3500)); };
    await dump('f1-form');
    const field = ap.form.getByRole('textbox').filter({ hasNot: page.getByText('x') }).nth(0);
    log('textboxes', await ap.form.getByRole('textbox').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') || (e as HTMLInputElement).placeholder || '?')));
    const code = process.env.PROBE_COMPANY ?? 'TESTCO1121002431';
    const search = ap.form.getByRole('textbox', { name: /company|search/i }).first();
    const b = (await (await search.count() ? search : field).boundingBox())!;
    await page.mouse.click(b.x + b.width / 3, b.y + b.height / 2);
    await page.waitForTimeout(800);
    await page.keyboard.type(code, { delay: 40 });
    await page.waitForTimeout(3000);
    await dump('f2-typed');
    const lookups: string[] = [];
    page.on('response', (r) => { if (/\/api\/(companies|transactions\/company-amendments)/.test(r.url())) lookups.push(`${r.status()} ${r.url()}`); });
    await ap.form.getByRole('button', { name: 'Search', exact: true }).click();
    await page.waitForTimeout(3000);
    await page.screenshot({ path: `${OUT}/f2b-search.png` });
    log('after Search click', (await page.locator('body').ariaSnapshot()).split('\n').filter((l) => /dialog|menuitem|option|TESTCO1121|listitem/.test(l)).slice(0, 30).join('\n'));
    log('form text after Search', (await ap.formText()).slice(0, 1500));
    log('lookups', lookups);
    const sec = ap.form.getByRole('button', { name: /MM\/DD\/YYYY/ }).first();
    if (await sec.count()) { await sec.click(); await page.waitForTimeout(1500); await page.screenshot({ path: `${OUT}/f3-secdate.png` }); log('date dialog', (await page.locator('body').ariaSnapshot()).split('\n').filter((l) => /dialog|button "(OK|Cancel|Select|\d)/.test(l)).slice(0, 40).join('\n')); }
    return;
  }
  try {
    // ---- the screen as it is
    await rp.open('amendment');
    log('title', await rp.title());
    log('subtext', await rp.subtext());
    log('company dropdown "All companies"', await page.getByRole('button', { name: 'All companies' }).count());
    log('company search field', await rp.companySearch.count());
    log('print', [await rp.print.isVisible().catch(() => false), await rp.print.isEnabled().catch(() => false)]);
    log('blocked banner', await rp.blockedBanner.isVisible().catch(() => false));
    log('type options', await rp.menuOptions('All amendment types').catch((e) => String(e)));
    await screen(page, rp, '1-open');
    log('api all (first 5)', (await rp.data('amendment', { fromDate: '1900-01-01', toDate: new Date().toISOString().slice(0, 10) })).slice(0, 5));
    await rp.choose('All amendment types', /address/i);
    await screen(page, rp, '2-type-address');
    if (process.env.PROBE_SKIP_DATA) return;

    // ---- own data
    let code = process.env.PROBE_COMPANY?.trim() ?? '';
    if (!code) {
      const co = new CompanyPage(page);
      const data = newCompanyData({ principalAddress: `45 Legaspi St., Brgy. San Lorenzo, Makati City 1223 STS235` });
      await co.openCompanies();
      await co.create(data);
      code = data.code;
      log('company created', { code, name: data.name, address: data.principalAddress });
    }
    const ap = new AmendmentPage(page);
    await ap.openTransactions();
    const before = await ap.company(code);
    log('company before', before);
    const address = amendedAddress();
    const a = await ap.create(testInfo, { types: ['Company Address'], address, remarks: REMARKS }, code);
    log('amendment added', { id: a.transactionId, status: a.status, oldAddress: a.oldAddress, newAddress: a.newAddress, remarks: a.remarks });

    // Report before approval (pending amendment).
    log('api company before approval', await rp.data('amendment', { companyCode: code, fromDate: '1900-01-01', toDate: new Date().toISOString().slice(0, 10) }));

    await requireApproverRoles(browser, ['firstApprover']);
    const t1 = await AmendmentPage.asRole(browser, await approverAccount(browser, 'firstApprover'), (x) => x.decideOn(a.transactionId, 'Approve', 'Endorsed for testing'));
    log('after T1', t1.status);
    let final = t1.status;
    if (!/^Posted$/i.test(final)) {
      const t2 = await AmendmentPage.asRole(browser, await approverAccount(browser, 'secondApprover'), (x) => x.decideOn(a.transactionId, 'Approve', 'Approved for testing'));
      final = t2.status;
      log('after T2', final);
    }
    log('company after', await ap.company(code));
    log('history', (await ap.history(code)).filter((h) => h.transactionId === a.transactionId));

    // ---- report for the company
    const today = new Date().toISOString().slice(0, 10);
    log('api company (all types)', await rp.data('amendment', { companyCode: code, fromDate: '1900-01-01', toDate: today }));
    await rp.open('amendment');
    let ok = false;
    if (await rp.companySearch.count()) ok = await rp.searchAndSelect('company', code);
    else if (await page.getByRole('button', { name: 'All companies' }).count()) ok = !!(await rp.choose('All companies', new RegExp(`\\(${code}\\)$`)).catch((e) => String(e)));
    log('company selected', ok);
    await screen(page, rp, '3-company');
    for (const [cur, t] of [['All amendment types', /^Company address$/i], [/^Company address$/i, /^Company name$/i], [/^Company name$/i, /^Company shares$/i]] as const) {
      const url = await rp.choose(cur, t).catch((e) => String(e));
      log(`choose ${t}`, url);
      await screen(page, rp, `4-${String(t).replace(/[^a-z]/gi, '')}`);
    }
    await rp.choose(/^Company shares$/i, /^Company address$/i).catch(() => '');
    if (await rp.print.isEnabled().catch(() => false)) {
      const { url, lines } = await rp.printPdf().catch((e) => ({ url: String(e), lines: [] as string[] }));
      log('pdf url', url);
      log('pdf lines', lines.join('\n'));
    }
    expect(final).toBeTruthy();
  } finally {
    log('api calls', api);
  }
});
