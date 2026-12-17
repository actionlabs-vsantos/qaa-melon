import fs from 'node:fs';
import { test, expect } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';
import { USER_STATE, openAsRole } from '../helpers/roles';
import type { Role } from '../helpers/testUsers';
import { DirectIssuePage } from '../pages/DirectIssuePage';
import { TransactionPage } from '../pages/TransactionPage';
import { ownTxData, prepareTxData } from '../helpers/reusableTxData';
import { shareRecordsOf } from '../helpers/shareRecords';
import { CertificateNumberingPage } from '../pages/CertificateNumberingPage';

// TEMPORARY discovery probe for TR-017 (stock certificate printing), after Dev changed printing (2026-10-29: printing
// may now come before the approval). Maps where printing is offered and walks one direct issue of the automation's
// reusable company through save > print > submit > approve > post, logging the actions and API replies at each step
// (state in .auth/print-probe.json, resumable).
// Run: npx playwright test -c playwright.print-probe.config.ts -g "<title>"

const OUT = 'C:/Users/v.santos/AppData/Local/Temp/print-probe';
fs.mkdirSync(OUT, { recursive: true });
const FILE = '.auth/print-probe.json';
type State = Record<string, string | boolean | undefined>;
const load = (): State => { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return {}; } };
const save = (s: State) => fs.writeFileSync(FILE, JSON.stringify(s, null, 2));

function logApi(page: Page, tag: string) {
  page.on('response', async (r) => {
    const u = r.url();
    if (!/\/api\//.test(u) || /notifications|auth\/session|\.js$/.test(u)) return;
    if (r.request().method() === 'GET' && !/print|certificate|transactions\/[A-Z]{3}-|approvals|audit|direct-issues\/[A-Z]/.test(u)) return;
    const body = r.request().method() !== 'GET' ? ` REQ=${(r.request().postData() ?? '').slice(0, 800)}` : '';
    console.log(`[${tag}] API ${r.request().method()} ${u} ${r.status()}${body} RES=${(await r.text().catch(() => '')).slice(0, 2500)}`);
  });
}

function shooter(page: Page, prefix: string) {
  let n = 0;
  return async (name: string, scope = page.locator('body')) => {
    const file = `${OUT}/${prefix}-${String(++n).padStart(2, '0')}-${name.replace(/\W+/g, '-')}.png`;
    await page.screenshot({ path: file, fullPage: true });
    console.log(`----- ${prefix} ${n} ${name} (${file})\n${(await scope.ariaSnapshot().catch(() => '')).slice(0, 6000)}`);
  };
}

const menuItems = (page: Page) => page.getByRole('menuitem').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()));

/** Opens the row's Actions menu on the Direct issue list and returns its items (menu left open). */
async function rowActions(page: Page, ref: string) {
  const dp = new DirectIssuePage(page);
  await dp.findInList(ref);
  console.log(`ROW ${ref}: ${await dp.listRow(ref).ariaSnapshot().catch(() => '')}`);
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt) await page.keyboard.press('Escape');
    await dp.listRow(ref).getByRole('button', { name: 'Actions' }).click();
    await page.getByRole('menuitem', { name: 'View' }).waitFor({ timeout: 5000 }).catch(() => undefined);
    await page.waitForTimeout(1000);
    if ((await menuItems(page)).length > 1) break;
  }
  const items = await menuItems(page);
  console.log(`ACTIONS ${ref}: ${JSON.stringify(items)}`);
  return items;
}

/** Signs in as a role and logs the ref's row, actions and (approver roles) the Approvals queue. */
async function lookAs(browser: Browser, role: Role, ref: string, tag: string) {
  const { page, close } = await openAsRole(browser, role);
  logApi(page, `${role}:${tag}`);
  const shot = shooter(page, `${tag}-${role}`);
  try {
    await rowActions(page, ref).catch((e) => console.log(`ROW ACTIONS ERR ${String(e).slice(0, 300)}`));
    await page.keyboard.press('Escape');
    const tp = new TransactionPage(page);
    if (await tp.approvalsMenu.isVisible().catch(() => false)) {
      await tp.approvalsMenu.click();
      await page.waitForTimeout(3000);
      await shot('approvals');
    }
  } finally {
    await close();
  }
}

test.describe.configure({ mode: 'serial' });
test.use({ storageState: USER_STATE });

test('overview: where printing is offered', async ({ page }) => {
  test.setTimeout(600_000);
  logApi(page, 'user');
  const shot = shooter(page, 'overview');
  const tp = new TransactionPage(page);
  await tp.openTransactions();
  await shot('transactions');
  console.log(`SIDEBAR / BUTTONS: ${JSON.stringify(await page.getByRole('button').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()).filter(Boolean)))}`);
  await page.getByRole('button', { name: 'Companies', exact: true }).first().click();
  await page.waitForTimeout(2500);
  await shot('companies-tab');
  // Every list tab of Transactions > Companies: the actions of the first row of each status.
  const tabs = ['Subscription', 'Direct issue', 'Transfer', 'Redemption', 'Amendment', 'Void', 'Replacement'];
  for (const name of tabs) {
    const tab = page.getByRole('button', { name: new RegExp(`^${name}`) }).first();
    if (!(await tab.isVisible().catch(() => false))) { console.log(`TAB ${name}: not shown`); continue; }
    await tab.click();
    await page.waitForTimeout(3000);
    await shot(`list-${name}`);
    const rows = await page.getByRole('row').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()).filter(Boolean));
    const seen = new Set<string>();
    for (const r of rows) {
      const ref = r.match(/[A-Z]{3,4}-\d+/)?.[0];
      const status = r.match(/Status: ([^,\n]+)/)?.[1] ?? r.split(/\s+/).slice(-3).join(' ');
      if (!ref || seen.has(status)) continue;
      seen.add(status);
      const menu = page.getByRole('row', { name: new RegExp(ref) }).first().getByRole('button', { name: 'Actions' });
      if (!(await menu.isVisible().catch(() => false))) { console.log(`ACTIONS ${name} ${ref} [${status}]: no Actions button`); continue; }
      await menu.click();
      await page.getByRole('menuitem', { name: 'View' }).waitFor({ timeout: 5000 }).catch(() => undefined);
      await page.waitForTimeout(800);
      console.log(`ACTIONS ${name} ${ref} [${status}]: ${JSON.stringify(await menuItems(page))}`);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(500);
    }
  }
});

test('direct issue: save, then look for printing before submit', async ({ page, browser }, testInfo) => {
  test.setTimeout(900_000);
  await prepareTxData(browser);
  const d = ownTxData();
  const s = load();
  logApi(page, 'user');
  const dp = new DirectIssuePage(page);
  if (!s.ref) {
    await dp.prepare(testInfo, d, { shares: 100, remarks: 'TR-017 print discovery' });
    const { ref, body } = await dp.save();
    console.log(`SAVED ${ref}: ${JSON.stringify(body).slice(0, 1500)}`);
    save({ ...s, ref, company: d.company });
  }
  const ref = load().ref as string;
  await rowActions(page, ref);
  await page.keyboard.press('Escape');
  await dp.openDetails(ref).catch(() => undefined);
  await shooter(page, 'saved')('details');
  await page.keyboard.press('Escape');
  await lookAs(browser, 'firstApprover', ref, 'saved');
  console.log(`SHARE RECORDS saved: ${JSON.stringify(await shareRecordsOf(page, d.company).catch((e) => `ERR ${e}`))}`);
});

test('direct issue: the print dialog (opens it, prints only with PRINT=1)', async ({ page }) => {
  test.setTimeout(600_000);
  const s = load();
  const ref = (process.env.PRINT_REF || s.ref) as string;
  logApi(page, 'user');
  const shot = shooter(page, 'print');
  const popups: string[] = [];
  page.on('popup', async (p) => {
    await p.waitForLoadState().catch(() => undefined);
    const file = `${OUT}/print-popup-${popups.length + 1}.png`;
    await p.screenshot({ path: file, fullPage: true }).catch(() => undefined);
    popups.push(p.url());
    console.log(`POPUP ${p.url()} (${file})\n${(await p.locator('body').innerText().catch(() => '')).slice(0, 3000)}`);
    await p.close().catch(() => undefined);
  });
  const items = await rowActions(page, ref);
  const print = items.find((i) => /print/i.test(i));
  if (!print) { console.log(`NO PRINT ACTION for ${ref} (status: see ROW above)`); return; }
  await page.getByRole('menuitem', { name: print }).click();
  await page.waitForTimeout(2500);
  const dialog = page.getByRole('alertdialog').or(page.getByRole('dialog')).last();
  await shot('dialog', dialog);
  console.log(`RADIOS: ${JSON.stringify(await dialog.getByRole('radio').evaluateAll((els) => els.map((e) => `${e.getAttribute('aria-label')}${e.getAttribute('aria-checked') === 'true' ? ' [checked]' : ''}${e.getAttribute('aria-disabled') === 'true' ? ' [disabled]' : ''}`)))}`);
  console.log(`TEXTBOXES: ${JSON.stringify(await dialog.getByRole('textbox').evaluateAll((els) => els.map((e) => `${e.getAttribute('aria-label')}=${(e as HTMLInputElement).value ?? ''}`)))}`);
  console.log(`BUTTONS: ${JSON.stringify(await dialog.getByRole('button').evaluateAll((els) => els.map((e) => `${(e.getAttribute('aria-label') || e.textContent || '').trim()}${e.getAttribute('aria-disabled') === 'true' ? ' [disabled]' : ''}`)))}`);
  // The pre-printed option, if it can be picked now.
  const pre = dialog.getByRole('radio', { name: /pre-?printed/i }).first();
  if (await pre.isVisible().catch(() => false) && (await pre.getAttribute('aria-disabled')) !== 'true') {
    await pre.click();
    await page.waitForTimeout(1500);
    await shot('pre-printed', dialog);
    await dialog.getByRole('radio', { name: /System-generated/i }).first().click().catch(() => undefined);
    await page.waitForTimeout(1000);
  }
  // Add signatory: what the third row offers.
  await dialog.getByRole('button', { name: 'Add signatory' }).click();
  await page.waitForTimeout(1500);
  await shot('add-signatory', dialog);
  // Preview, for each print option.
  for (const option of [/^System template/, /^Pre-printed form/]) {
    await dialog.getByRole('group', { name: option }).getByRole('radio').click();
    await page.waitForTimeout(1000);
    await dialog.getByRole('button', { name: 'Preview' }).click();
    await page.waitForTimeout(4000);
    await shot(`preview-${option.source.replace(/\W/g, '')}`);
    const back = page.getByRole('button', { name: /^(Back|Close|Edit)$/ }).last();
    console.log(`PREVIEW BUTTONS: ${JSON.stringify(await page.getByRole('button').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()).filter(Boolean)))}`);
    if (!process.env.PRINT && await back.isVisible().catch(() => false)) { await back.click(); await page.waitForTimeout(1500); }
    if (process.env.PRINT) break;
  }
  if (!process.env.PRINT) { await page.keyboard.press('Escape'); return; }
  await shot('before-print');
  await page.getByRole('button', { name: /^Print/ }).last().click();
  await page.waitForTimeout(3000);
  await shot('print-clicked');
  const confirm = page.getByRole('alertdialog').getByRole('button', { name: /^(Print|Confirm|Yes|Proceed)/ }).last();
  if (await confirm.isVisible().catch(() => false)) await confirm.click();
  await page.waitForTimeout(6000);
  await shot('after-print');
  save({ ...load(), printed: true });
  await page.keyboard.press('Escape');
  await rowActions(page, ref);
  await page.keyboard.press('Escape');
});

test('direct issue: after print, submit for approval (SUBMIT=1) and look as each role', async ({ page, browser }) => {
  test.setTimeout(900_000);
  const s = load();
  const ref = s.ref as string;
  logApi(page, 'user');
  const dp = new DirectIssuePage(page);
  const items = await rowActions(page, ref);
  await page.keyboard.press('Escape');
  if (process.env.SUBMIT && items.includes('Submit for approval')) {
    console.log(`SUBMIT: ${await dp.submitForApproval(ref).catch((e) => `ERR ${String(e).slice(0, 500)}`)}`);
    save({ ...load(), submitted: true });
    await rowActions(page, ref);
    await page.keyboard.press('Escape');
  }
  for (const role of ['firstApprover', 'secondApprover'] as Role[]) await lookAs(browser, role, ref, 'after-print');
});

test('direct issue: post as T1 (POST=1), then look for Reprint', async ({ page, browser }) => {
  test.setTimeout(900_000);
  const ref = load().ref as string;
  if (process.env.POST) {
    await DirectIssuePage.asRole(browser, 'firstApprover', async (dp) => {
      logApi(dp.page, 'firstApprover');
      await dp.postTransaction(ref);
    });
    save({ ...load(), posted: true });
  }
  logApi(page, 'user');
  const items = await rowActions(page, ref);
  const reprint = items.find((i) => /reprint/i.test(i));
  if (reprint) {
    await page.getByRole('menuitem', { name: reprint }).click();
    await page.waitForTimeout(2500);
    await shooter(page, 'reprint')('dialog');
  }
  await page.keyboard.press('Escape');
});

test('certificates menu', async ({ page }) => {
  test.setTimeout(600_000);
  logApi(page, 'user');
  const shot = shooter(page, 'certs');
  const tp = new TransactionPage(page);
  await tp.openTransactions();
  await page.getByRole('button', { name: 'Certificates', exact: true }).first().click();
  await page.waitForTimeout(3000);
  await shot('menu');
  const ref = load().ref as string;
  const row = page.getByRole('row', { name: new RegExp(`${ref}|\\b57\\b`) }).first();
  if (await row.isVisible().catch(() => false)) {
    console.log(`CERT ROW: ${await row.ariaSnapshot()}`);
    const menu = row.getByRole('button', { name: 'Actions' });
    if (await menu.isVisible().catch(() => false)) {
      await menu.click();
      await page.waitForTimeout(1500);
      console.log(`CERT ACTIONS: ${JSON.stringify(await menuItems(page))}`);
      await page.keyboard.press('Escape');
    }
  }
});

test('numbering: per company or per share class', async ({ page, browser }, testInfo) => {
  test.setTimeout(1_200_000);
  await prepareTxData(browser);
  const d = ownTxData();
  const numberingRows = async (tag: string) => {
    const cn = new CertificateNumberingPage(page);
    await cn.openNumbering();
    await cn.filterByCompany(d.company);
    console.log(`NUMBERING ${tag}: ${JSON.stringify(await cn.rows(d.company))}`);
  };
  logApi(page, 'user');
  await numberingRows('before');
  const dp = new DirectIssuePage(page);
  for (const stockType of [d.otherStockType, d.stockType]) {
    const { ref, certificate } = await dp.create(testInfo, d, { stockType, shares: 100, remarks: 'TR-018 numbering discovery' });
    console.log(`PRINTED ${stockType} ${ref}: certificate #${certificate}`);
    await numberingRows(`after ${stockType}`);
  }
  console.log(`SHARE RECORDS after: ${JSON.stringify(await shareRecordsOf(page, d.company).catch((e) => `ERR ${e}`))}`);
});

test('direct issue: approve as T1 (APPROVE=1), then look for Post as each role', async ({ page, browser }) => {
  test.setTimeout(900_000);
  const s = load();
  const ref = s.ref as string;
  if (process.env.APPROVE) {
    await DirectIssuePage.reviewAs(browser, 'firstApprover', ref, 'Approve', 'Approved (print discovery)').catch((e) => console.log(`APPROVE ERR ${String(e).slice(0, 500)}`));
    save({ ...load(), approved: true });
  }
  logApi(page, 'user');
  await rowActions(page, ref);
  await page.keyboard.press('Escape');
  for (const role of ['firstApprover', 'secondApprover'] as Role[]) await lookAs(browser, role, ref, 'after-approve');
  console.log(`SHARE RECORDS after approve: ${JSON.stringify(await shareRecordsOf(page, s.company as string).catch((e) => `ERR ${e}`))}`);
});
