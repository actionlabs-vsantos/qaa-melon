import fs from 'node:fs';
import { test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { USER_STATE, openAsRole } from '../helpers/roles';
import type { Role } from '../helpers/testUsers';
import { TransactionPage } from '../pages/TransactionPage';
import { certificatesOf } from '../helpers/certificateRecords';
import { pickMenuItem } from '../helpers/flutter';

// TEMPORARY discovery probe for TR-012 (Approval Status Update, Jira STS-36 "In testing" 2026-11-10): where the
// transaction status ("Approved" pill) shows on each list, what the View dialog of an approved transaction shows, the
// certificate records behind it and which screens show stockholdings.
// Run: npx playwright test -c playwright.approval-status-probe.config.ts -g "<title>"

const OUT = 'C:/Users/v.santos/AppData/Local/Temp/approval-status-probe';
fs.mkdirSync(OUT, { recursive: true });

function logApi(page: Page, tag: string) {
  page.on('response', async (r) => {
    const u = r.url();
    if (!/\/api\//.test(u) || /notifications|auth\/session|audit|\.js$/.test(u)) return;
    const body = r.request().method() !== 'GET' ? ` REQ=${(r.request().postData() ?? '').slice(0, 500)}` : '';
    console.log(`[${tag}] API ${r.request().method()} ${u} ${r.status()}${body} RES=${(await r.text().catch(() => '')).slice(0, 2500)}`);
  });
}

function shooter(page: Page, prefix: string) {
  let n = 0;
  return async (name: string) => {
    const file = `${OUT}/${prefix}-${String(++n).padStart(2, '0')}-${name.replace(/\W+/g, '-')}.png`;
    await page.screenshot({ path: file, fullPage: true });
    console.log(`----- ${prefix} ${n} ${name} (${file})`);
  };
}

const rowsText = (page: Page) => page.getByRole('row').evaluateAll((rows) => rows.map((r) => (r.textContent || r.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim()));

/** Transactions > <tab> > chip: header + rows. */
async function list(page: Page, tab: 'Companies' | 'Certificates', chip: RegExp, tag: string) {
  const tp = new TransactionPage(page);
  await tp.openTransactions();
  await page.getByRole('button', { name: tab, exact: true }).first().click();
  await page.waitForTimeout(2000);
  const c = page.getByRole('button', { name: chip }).first();
  if (!(await c.isVisible().catch(() => false))) { console.log(`LIST ${tag}: no chip ${chip}`); return []; }
  await c.click();
  await page.waitForTimeout(3000);
  await shooter(page, tag)('list');
  const rows = await rowsText(page);
  console.log(`LIST ${tag} (${rows.length} rows):\n${rows.slice(0, 25).join('\n')}`);
  return rows;
}

test.use({ storageState: USER_STATE });

const CHIPS: Array<['Companies' | 'Certificates', RegExp, string]> = [
  ['Companies', /^Subscription/, 'subscription'],
  ['Companies', /^Direct issue/, 'direct-issue'],
  ['Companies', /^Transfer/, 'transfer'],
  ['Companies', /^Redemption/, 'redemption'],
  ['Companies', /^Amendment/, 'amendment'],
  ['Certificates', /^Replacement/, 'replacement'],
  ['Certificates', /^Voiding/, 'voiding'],
];

for (const role of ['user', 'firstApprover'] as const) {
  test(`lists as ${role}`, async ({ page, browser }) => {
    test.setTimeout(600_000);
    const run = async (p: Page) => {
      logApi(p, role);
      const tp = new TransactionPage(p);
      await tp.openTransactions();
      console.log(`CHIPS Companies: ${JSON.stringify(await p.getByRole('button').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()).filter(Boolean)))}`);
      for (const [tab, chip, tag] of CHIPS) await list(p, tab, chip, `${role}-${tag}`);
    };
    if (role === 'user') return run(page);
    const { page: p, close } = await openAsRole(browser, role as Role);
    try { await run(p); } finally { await close(); }
  });
}

/** View dialog + certificate records of the given refs (REFS=DIR-000300,TRF-000020,RPL-000003). */
test('details of REFS', async ({ page }) => {
  test.setTimeout(600_000);
  logApi(page, 'user');
  const shot = shooter(page, 'details');
  const refs = (process.env.REFS ?? '').split(',').filter(Boolean);
  for (const ref of refs) {
    const prefix = ref.slice(0, 3);
    const [tab, chip] = prefix === 'RPL' ? ['Certificates', /^Replacement/] as const
      : prefix === 'TRF' ? ['Companies', /^Transfer/] as const
        : prefix === 'RED' ? ['Companies', /^Redemption/] as const
          : prefix === 'DIR' ? ['Companies', /^Direct issue/] as const : ['Companies', /^Subscription/] as const;
    await list(page, tab, chip, `d-${ref}`);
    for (let p = 0; p < 15 && !(await page.getByRole('row', { name: new RegExp(ref) }).count()); p++) {
      const next = page.getByRole('button', { name: 'Next', exact: true });
      if (!(await next.isEnabled().catch(() => false))) break;
      await next.click();
      await page.waitForTimeout(2000);
    }
    const row = page.getByRole('row', { name: new RegExp(ref) }).first();
    console.log(`ROW ${ref}: ${(await row.textContent().catch(() => ''))?.replace(/\s+/g, ' ')}`);
    await row.getByRole('button', { name: 'Actions' }).click().catch((e) => console.log(`no Actions: ${e}`));
    await page.waitForTimeout(1500);
    console.log(`MENU ${ref}: ${JSON.stringify(await page.getByRole('menuitem').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim())))}`);
    await page.getByRole('menuitem', { name: 'View' }).click().catch(() => undefined);
    await page.waitForTimeout(3000);
    await shot(ref);
    const dlg = page.getByRole('dialog').or(page.getByRole('alertdialog')).last();
    console.log(`VIEW ${ref}: ${(await dlg.innerText().catch(() => '')).replace(/\n+/g, ' | ')}`);
    console.log(`VIEW-SNAP ${ref}: ${(await dlg.ariaSnapshot().catch(() => '')).slice(0, 5000)}`);
    await page.keyboard.press('Escape');
    console.log(`CERTS ${ref}: ${JSON.stringify(await certificatesOf(page, ref).catch((e) => String(e)))}`);
  }
});

/** Sidebar / menus: where stockholdings and certificate statuses might show. */
test('menus and inquiry', async ({ page }) => {
  test.setTimeout(600_000);
  logApi(page, 'user');
  const shot = shooter(page, 'menu');
  const tp = new TransactionPage(page);
  await tp.openTransactions();
  console.log(`SNAP: ${(await page.locator('body').ariaSnapshot()).slice(0, 6000)}`);
  for (const group of ['Inquiry', 'Reports', 'Maintenance']) {
    const g = page.getByRole('group', { name: group }).getByRole('button').first();
    if (!(await g.isVisible().catch(() => false))) { console.log(`no group ${group}`); continue; }
    await g.click();
    await page.waitForTimeout(1500);
    await shot(group);
    console.log(`GROUP ${group}: ${(await page.locator('body').ariaSnapshot()).slice(0, 4000)}`);
  }
  for (const item of (process.env.ITEMS ?? 'Transaction History,Stock Certificate History').split(',')) {
    await tp.openTransactions();
    await page.getByRole('group', { name: 'Inquiry' }).getByRole('button').first().click();
    await page.waitForTimeout(1200);
    const b = page.getByRole('button', { name: item, exact: true }).first();
    if (!(await b.isVisible().catch(() => false))) { console.log(`no item ${item}`); continue; }
    await b.click();
    await page.waitForTimeout(5000);
    await shot(item);
    console.log(`ITEM ${item}: ${(await page.locator('body').ariaSnapshot()).slice(0, 5000)}`);
  }
});

/** Two-line direct issue form: is line 1 kept when line 2 gets its stockholder? (not saved) */
test('two-line direct issue form', async ({ page }) => {
  test.setTimeout(300_000);
  const { DirectIssuePage } = await import('../pages/DirectIssuePage');
  const shot = shooter(page, 'di2');
  await page.setViewportSize({ width: 1400, height: 1400 });
  const dp = new DirectIssuePage(page);
  await dp.openForm();
  await dp.chooseCompany(process.env.COMPANY ?? 'TESTCO1028100626');
  await dp.chooseKind('New');
  await dp.fillLine(0, { stockholder: '1028100735', stockType: 'Common', shares: 100 });
  await shot('line1');
  console.log(`TEXTBOXES after line 1: ${await dp.form.getByRole('textbox').count()}`);
  await dp.addIssuance();
  await shot('added');
  console.log(`TEXTBOXES after add: ${await dp.form.getByRole('textbox').count()}`);
  if (process.env.ORDER === 'type-first') {
    await dp.chooseLineStockType(1, 'Common');
    await shot('line2-type');
    await dp.type(dp.paidShares(1), 100);
    await shot('line2-paid');
    await dp.pickStockholder(1, '1028100801');
  } else {
    await dp.pickStockholder(1, '1028100801');
    await shot('line2-stockholder');
    await dp.chooseLineStockType(1, 'Common');
    await shot('line2-type');
    await dp.type(dp.paidShares(1), 100);
  }
  await shot('line2-done');
  console.log(`FORM: ${(await dp.form.innerText()).replace(/\n+/g, ' | ').slice(0, 3000)}`);
  await dp.cancel();
});

/** Add stockholder dialog: its textboxes and the new nationality search (not saved). */
test('add stockholder dialog', async ({ page }) => {
  test.setTimeout(300_000);
  const { StockholdersPage } = await import('../pages/MaintenancePage');
  const shot = shooter(page, 'sh-add');
  const sp = new StockholdersPage(page);
  await sp.openTab();
  await sp.openAddDialog();
  const list = async (tag: string) => console.log(`${tag} TEXTBOXES ${JSON.stringify(await sp.dialog.getByRole('textbox').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') || (e as HTMLInputElement).placeholder || e.tagName)))}\n${tag} BUTTONS ${JSON.stringify(await sp.dialog.getByRole('button').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim())))}`);
  await list('open');
  const nat = sp.dialog.getByRole('textbox', { name: /nationality/i }).or(sp.dialog.getByRole('button', { name: /nationality/i })).first();
  const { typeInto } = await import('../helpers/flutter');
  await sp.tap(nat);
  await page.waitForTimeout(1500);
  await shot('nat-open');
  console.log(`NAT open: ${(await page.locator('body').ariaSnapshot()).slice(-2500)}`);
  void typeInto;
  const b = (await nat.boundingBox())!;
  await page.mouse.click(b.x + b.width - 18, b.y + b.height / 2);
  await page.waitForTimeout(1500);
  await shot('nat-arrow');
  console.log(`NAT arrow: ${(await page.locator('body').ariaSnapshot()).slice(-2500)} FOCUS=${await page.evaluate(() => document.activeElement?.tagName)}`);
  await page.mouse.click(b.x + 60, b.y + b.height / 2);
  await page.waitForTimeout(800);
  console.log(`FOCUS after centre click=${await page.evaluate(() => document.activeElement?.tagName)}`);
  await page.keyboard.type('Filip', { delay: 60 });
  await page.waitForTimeout(1500);
  await shot('nat-typed');
  console.log(`NAT typed: ${(await page.locator('body').ariaSnapshot()).slice(-2500)}`);
  await list('after');
  await sp.cancelDialog().catch(() => undefined);
});

/** Reports > Stockholding (Consolidated By Company) for COMPANY. */
test('stockholding report (COMPANY)', async ({ page }) => {
  test.setTimeout(300_000);
  logApi(page, 'user');
  const shot = shooter(page, 'rep');
  const company = process.env.COMPANY ?? 'TESTCO1028100626';
  const tp = new TransactionPage(page);
  await tp.openTransactions();
  await page.getByRole('group', { name: 'Reports' }).getByRole('button').first().click();
  await page.waitForTimeout(1200);
  await page.getByRole('button', { name: 'Stockholding (Consolidated By Company)', exact: true }).click();
  await page.waitForTimeout(4000);
  await shot('report');
  console.log(`REPORT: ${(await page.locator('body').ariaSnapshot()).slice(0, 5000)}`);
  await page.getByRole('button', { name: /^Company/ }).first().click({ position: { x: 60, y: 20 } });
  await page.waitForTimeout(2000);
  await shot('company-open');
  console.log(`REPORT open: ${(await page.locator('body').ariaSnapshot()).slice(-4000)}`);
  await pickMenuItem(page, new RegExp(`\\(${company}\\)`));
  await page.waitForTimeout(3000);
  await shot('picked');
  console.log(`REPORT picked: ${(await page.locator('body').ariaSnapshot()).slice(0, 8000)}`);
  for (const name of ['Search', 'Generate', 'Preview', 'Generate report']) {
    const b = page.getByRole('button', { name, exact: true }).first();
    if (await b.isEnabled().catch(() => false)) { await b.click(); break; }
  }
  await page.waitForTimeout(5000);
  await shot('result');
  console.log(`REPORT result: ${(await page.locator('body').innerText()).slice(0, 5000)}`);
});

/** Maintenance > Stockholders: what a stockholder's view shows (holdings?). */
test('stockholder view (SH=<code>)', async ({ page }) => {
  test.setTimeout(300_000);
  logApi(page, 'user');
  const shot = shooter(page, 'sh');
  const tp = new TransactionPage(page);
  await tp.openTransactions();
  await page.getByRole('button', { name: 'Maintenance', exact: true }).click();
  await page.waitForTimeout(2500);
  console.log(`MAINT: ${(await page.locator('body').ariaSnapshot()).slice(0, 3000)}`);
  await page.getByRole('button', { name: /^Stockholders/ }).first().click().catch(() => undefined);
  await page.waitForTimeout(3000);
  await shot('stockholders');
  const sh = process.env.SH ?? '1028100735';
  const row = page.getByRole('row', { name: new RegExp(sh) }).first();
  if (await row.isVisible().catch(() => false)) {
    await row.getByRole('button', { name: 'Actions' }).click().catch(() => undefined);
    await page.waitForTimeout(1200);
    console.log(`SHMENU: ${JSON.stringify(await page.getByRole('menuitem').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim())))}`);
    await page.getByRole('menuitem', { name: 'View' }).click().catch(() => undefined);
    await page.waitForTimeout(3000);
    await shot('stockholder-view');
    console.log(`SHVIEW: ${(await page.locator('body').innerText()).slice(0, 4000)}`);
  } else console.log(`SH row ${sh} not on first page: ${(await rowsText(page)).slice(0, 5).join(' / ')}`);
});
