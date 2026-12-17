import fs from 'node:fs';
import { test } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';
import { USER_STATE, openAsRole } from '../helpers/roles';
import type { Role } from '../helpers/testUsers';
import { DirectIssuePage } from '../pages/DirectIssuePage';
import { TransactionPage } from '../pages/TransactionPage';
import { TransferPage } from '../pages/TransferPage';
import { ownTxData, prepareTxData } from '../helpers/reusableTxData';

// TEMPORARY discovery probe for TR-013 (stock certificate posting, Jira STS-37 "In testing" 2026-10-30): walks direct
// issues of the automation's reusable company through save > print > approve > (post) and logs at each step the row
// status, the Actions offered to the User and the T1 Approver, and the API replies (state in .auth/posting-probe.json).
// Run: npx playwright test -c playwright.posting-probe.config.ts -g "<title>"

const OUT = 'C:/Users/v.santos/AppData/Local/Temp/posting-probe';
fs.mkdirSync(OUT, { recursive: true });
const FILE = '.auth/posting-probe.json';
type State = Record<string, string | undefined>;
const load = (): State => { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return {}; } };
const save = (s: State) => fs.writeFileSync(FILE, JSON.stringify({ ...load(), ...s }, null, 2));

function logApi(page: Page, tag: string) {
  page.on('response', async (r) => {
    const u = r.url();
    if (!/\/api\//.test(u) || /notifications|auth\/session|\.js$/.test(u)) return;
    if (r.request().method() === 'GET' && !/certificate|transactions\/[A-Z]{3,4}-|direct-issues\/[A-Z]|inquir|report|history/i.test(u)) return;
    const body = r.request().method() !== 'GET' ? ` REQ=${(r.request().postData() ?? '').slice(0, 600)}` : '';
    console.log(`[${tag}] API ${r.request().method()} ${u} ${r.status()}${body} RES=${(await r.text().catch(() => '')).slice(0, 2500)}`);
  });
}

function shooter(page: Page, prefix: string) {
  let n = 0;
  return async (name: string) => {
    const file = `${OUT}/${prefix}-${String(++n).padStart(2, '0')}-${name.replace(/\W+/g, '-')}.png`;
    await page.screenshot({ path: file, fullPage: true });
    const snap = (await page.locator('body').ariaSnapshot().catch(() => '')).split('\n')
      .filter((l) => !/button "(Collapse sidebar|Sign out|Notifications.*)"|text: AP AP/.test(l)).join('\n');
    console.log(`----- ${prefix} ${n} ${name} (${file})\n${snap.slice(0, 5000)}`);
  };
}

const menuItems = (page: Page) => page.getByRole('menuitem').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()));

/** Logs the row and its Actions on the Direct issue list (menu closed again). */
async function rowActions(page: Page, ref: string, tag: string) {
  const dp = new DirectIssuePage(page);
  await dp.findInList(ref);
  console.log(`ROW ${tag} ${ref}: ${await dp.listRow(ref).getAttribute('aria-label').catch(() => '')} ${await dp.listRow(ref).innerText().catch(() => '')}`);
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt) await page.keyboard.press('Escape');
    await dp.listRow(ref).getByRole('button', { name: 'Actions' }).click();
    await page.getByRole('menuitem', { name: 'View' }).waitFor({ timeout: 5000 }).catch(() => undefined);
    await page.waitForTimeout(1000);
    if ((await menuItems(page)).length > 1) break;
  }
  console.log(`ACTIONS ${tag} ${ref}: ${JSON.stringify(await menuItems(page))}`);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(500);
}

/** Opens /transactions/<ref> (the transaction page) and logs it. */
async function transactionPage(page: Page, ref: string, tag: string) {
  const dp = new DirectIssuePage(page);
  await dp.findInList(ref);
  await dp.listRow(ref).getByRole('button', { name: 'Actions' }).click();
  await page.getByRole('menuitem', { name: 'View' }).click();
  await page.waitForTimeout(3000);
  await shooter(page, `${tag}-page`)(ref);
  await page.goBack().catch(() => undefined);
  await page.waitForTimeout(1500);
}

async function lookAs(browser: Browser, role: Role, ref: string, tag: string, page = false) {
  const { page: p, close } = await openAsRole(browser, role);
  logApi(p, `${role}:${tag}`);
  try {
    await rowActions(p, ref, `${tag}:${role}`).catch((e) => console.log(`ROW ACTIONS ERR ${String(e).slice(0, 300)}`));
    if (page) await transactionPage(p, ref, `${tag}-${role}`).catch((e) => console.log(`PAGE ERR ${String(e).slice(0, 300)}`));
  } finally {
    await close();
  }
}

test.describe.configure({ mode: 'serial' });
test.use({ storageState: USER_STATE });

test('menus: inquiry, reports, certificates', async ({ page }) => {
  test.setTimeout(600_000);
  logApi(page, 'user');
  const shot = shooter(page, 'menus');
  const tp = new TransactionPage(page);
  await tp.openTransactions();
  for (const name of ['Inquiry', 'Reports']) {
    const m = page.getByRole('button', { name, exact: true }).or(page.getByRole('group', { name })).first();
    await m.click().catch(() => undefined);
    await page.waitForTimeout(2500);
    await shot(name);
    const subs = await page.getByRole('button').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()).filter(Boolean));
    console.log(`BUTTONS after ${name}: ${JSON.stringify(subs)}`);
    for (const sub of subs.filter((s) => /inquiry|history|report|listing|stockholding/i.test(s) && s !== name).slice(0, 8)) {
      await page.getByRole('button', { name: sub, exact: true }).first().click().catch(() => undefined);
      await page.waitForTimeout(2500);
      await shot(`${name}-${sub}`);
    }
  }
  await tp.openTransactions();
  await page.getByRole('button', { name: 'Certificates', exact: true }).first().click().catch(() => undefined);
  await page.waitForTimeout(3000);
  await shot('certificates');
});

test('inquiry and reports sub-pages, amendment form', async ({ page }) => {
  test.setTimeout(600_000);
  logApi(page, 'user');
  const shot = shooter(page, 'sub');
  const tp = new TransactionPage(page);
  await tp.openTransactions();
  for (const menu of ['Inquiry', 'Reports']) {
    await page.getByRole('group', { name: menu }).getByRole('button').first().click();
    await page.waitForTimeout(1500);
    const before = await page.getByRole('button').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()).filter(Boolean));
    console.log(`SUBITEMS ${menu}: ${JSON.stringify(before)}`);
    for (const sub of before.filter((s) => !/^(Collapse sidebar|Notifications|Sign out|Transactions|Maintenance|Add a transaction|Certificates|Stockholders|Companies)/.test(s))) {
      await page.getByRole('button', { name: sub, exact: true }).first().click().catch(() => undefined);
      await page.waitForTimeout(2500);
      console.log(`PAGE ${menu} > ${sub}: ${page.url()}\n${(await page.locator('body').innerText().catch(() => '')).slice(0, 1200)}`);
    }
    await shot(menu);
  }
  await tp.openCompanyTransaction();
  await tp.formTitle.getByRole('button', { name: /^Amendment/ }).first().click();
  await page.waitForTimeout(2500);
  await shot('amendment-form');
  console.log(`AMENDMENT FORM TEXT: ${(await page.getByRole('dialog').last().innerText().catch(() => '')).slice(0, 3000)}`);
});

test('A: save, print, approve; look for automatic posting', async ({ page, browser }, testInfo) => {
  test.setTimeout(1_500_000);
  await prepareTxData(browser);
  const d = ownTxData();
  logApi(page, 'user');
  const dp = new DirectIssuePage(page);
  let ref = load().a;
  if (!ref) {
    await dp.prepare(testInfo, d, { shares: 100, remarks: 'TR-013 posting discovery A' });
    ref = (await dp.save()).ref;
    save({ a: ref, company: d.company });
  }
  await rowActions(page, ref, 'A-saved:user');
  await lookAs(browser, 'firstApprover', ref, 'A-saved');
  if (!load().aPrinted) {
    console.log(`PRINTED A ${ref}: #${await dp.printCertificate(ref)}`);
    save({ aPrinted: '1' });
  }
  await rowActions(page, ref, 'A-printed:user');
  await lookAs(browser, 'firstApprover', ref, 'A-printed', true);
  if (!load().aApproved) {
    await DirectIssuePage.reviewAs(browser, 'firstApprover', ref, 'Approve', 'Approved (posting discovery)');
    save({ aApproved: '1' });
  }
  await page.waitForTimeout(5000);
  await rowActions(page, ref, 'A-approved:user');
  await transactionPage(page, ref, 'A-approved-user');
  await lookAs(browser, 'firstApprover', ref, 'A-approved', true);
  await lookAs(browser, 'secondApprover', ref, 'A-approved');
});

test('A2: post as T1 when still needed (POST=1), then look', async ({ page, browser }) => {
  test.setTimeout(900_000);
  const ref = load().a as string;
  logApi(page, 'user');
  if (process.env.POST) {
    await DirectIssuePage.asRole(browser, 'firstApprover', async (dp) => { logApi(dp.page, 'firstApprover:post'); await dp.postTransaction(ref); });
    save({ aPosted: '1' });
  }
  await rowActions(page, ref, 'A-post:user');
  await transactionPage(page, ref, 'A-post-user');
});

test('post an approved transfer as T1 (TRF=<ref>)', async ({ browser }) => {
  test.setTimeout(300_000);
  const ref = process.env.TRF as string;
  await TransactionPage.asRole(browser, 'firstApprover', async (t) => {
    logApi(t.page, 'firstApprover:post-transfer');
    await new TransferPage(t.page).post(ref);
  });
});

test('B: cancel the print dialog', async ({ page, browser }, testInfo) => {
  test.setTimeout(900_000);
  const d = ownTxData();
  logApi(page, 'user');
  const dp = new DirectIssuePage(page);
  let ref = load().b;
  if (!ref) {
    await dp.prepare(testInfo, d, { shares: 100, remarks: 'TR-013 posting discovery B' });
    ref = (await dp.save()).ref;
    save({ b: ref });
  }
  await dp.openPrint(ref);
  await dp.printDialog.getByRole('button', { name: 'Preview' }).click();
  await page.waitForTimeout(4000);
  await shooter(page, 'B')('preview');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(1000);
  const cancel = page.getByRole('button', { name: 'Cancel', exact: true }).last();
  if (await cancel.isVisible().catch(() => false)) await cancel.click();
  await page.waitForTimeout(2000);
  await rowActions(page, ref, 'B-cancelled:user');
  await lookAs(browser, 'firstApprover', ref, 'B-cancelled');
});

test('C: print then return and reject; look at the actions', async ({ page, browser }, testInfo) => {
  test.setTimeout(1_500_000);
  const d = ownTxData();
  logApi(page, 'user');
  const dp = new DirectIssuePage(page);
  for (const [key, action] of [['ret', 'Return'], ['rej', 'Reject']] as const) {
    let ref = load()[key];
    if (!ref) {
      ref = (await dp.create(testInfo, d, { shares: 100, remarks: `TR-013 posting discovery ${action}` })).ref;
      save({ [key]: ref });
    }
    if (!load()[`${key}Done`]) {
      await DirectIssuePage.reviewAs(browser, 'firstApprover', ref, action, `${action}ed (posting discovery)`);
      save({ [`${key}Done`]: '1' });
    }
    await rowActions(page, ref, `${action}:user`);
    await lookAs(browser, 'firstApprover', ref, action);
  }
});
