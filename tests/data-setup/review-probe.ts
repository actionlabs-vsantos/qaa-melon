import fs from 'node:fs';
import { test } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';
import { USER_STATE, openAsRole } from '../helpers/roles';
import type { Role } from '../helpers/testUsers';
import { STORAGE_STATE } from '../../playwright.config';
import { DirectIssuePage } from '../pages/DirectIssuePage';
import { TransactionPage, textOf } from '../pages/TransactionPage';
import { ownTxData, prepareTxData } from '../helpers/reusableTxData';
import { enableFlutterSemantics } from '../helpers/flutter';

// TEMPORARY discovery probe for SL-007 (Jira STS-40 "For QA Testing" 2026-11-05): the Approvals queue per role, the
// review page of a pending direct issue, the Approve / Return / Reject dialogs (confirm state without remarks), the
// self-review guard (admin account = all five roles) and what the encoder sees on a returned transaction.
// Run: npx playwright test -c playwright.review-probe.config.ts -g "<title>"

const OUT = 'C:/Users/v.santos/AppData/Local/Temp/review-probe';
fs.mkdirSync(OUT, { recursive: true });
const FILE = '.auth/review-probe.json';
type State = Record<string, string | undefined>;
const load = (): State => { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return {}; } };
const save = (s: State) => fs.writeFileSync(FILE, JSON.stringify({ ...load(), ...s }, null, 2));

function logApi(page: Page, tag: string) {
  page.on('response', async (r) => {
    const u = r.url();
    if (!/\/api\//.test(u) || /notifications|auth\/session|\.js$/.test(u)) return;
    if (r.request().method() === 'GET' && !/approval|transactions\/[A-Z]{3,4}-|history|audit/i.test(u)) return;
    const body = r.request().method() !== 'GET' ? ` REQ=${(r.request().postData() ?? '').slice(0, 600)}` : '';
    console.log(`[${tag}] API ${r.request().method()} ${u} ${r.status()}${body} RES=${(await r.text().catch(() => '')).slice(0, 2000)}`);
  });
}

function shooter(page: Page, prefix: string) {
  let n = 0;
  return async (name: string) => {
    const file = `${OUT}/${prefix}-${String(++n).padStart(2, '0')}-${name.replace(/\W+/g, '-')}.png`;
    await page.screenshot({ path: file, fullPage: true });
    const snap = (await page.locator('body').ariaSnapshot().catch(() => '')).split('\n')
      .filter((l) => !/button "(Collapse sidebar|Sign out|Notifications.*)"|text: AP AP/.test(l)).join('\n');
    console.log(`----- ${prefix} ${n} ${name} (${file})\n${snap.slice(0, 6000)}`);
  };
}

async function openAs(browser: Browser, who: Role | 'admin') {
  if (who !== 'admin') return openAsRole(browser, who);
  const context = await browser.newContext({ storageState: STORAGE_STATE });
  return { page: await context.newPage(), close: () => context.close() };
}

/** Approvals queue of a role (or the admin account), logged. */
async function queue(browser: Browser, who: Role | 'admin', tag: string) {
  const { page, close } = await openAs(browser, who);
  logApi(page, `${who}:${tag}`);
  try {
    const tp = new TransactionPage(page);
    await tp.openTransactions();
    const shot = shooter(page, `${tag}-${who}`);
    if (!(await tp.approvalsMenu.isVisible().catch(() => false))) { console.log(`NO APPROVALS MENU for ${who}`); await shot('no-approvals'); return; }
    await tp.approvalsMenu.click();
    await page.waitForTimeout(3000);
    await shot('approvals');
  } finally {
    await close();
  }
}

/** Opens the item from Approvals and logs the page; then each decision dialog without remarks (closed again). */
async function reviewPage(browser: Browser, who: Role | 'admin', ref: string, tag: string, dialogs = true) {
  const { page, close } = await openAs(browser, who);
  logApi(page, `${who}:${tag}`);
  try {
    const tp = new TransactionPage(page);
    await tp.openTransactions();
    const shot = shooter(page, `${tag}-${who}`);
    await tp.openApproval(ref);
    await page.waitForTimeout(2000);
    await shot('review-page');
    if (!dialogs) return;
    for (const name of [/^Return/i, /^Reject/i, /^(Approve|Endorse)/i]) {
      const b = page.getByRole('button', { name }).last();
      if (!(await b.isVisible().catch(() => false))) { console.log(`NO BUTTON ${name}`); continue; }
      console.log(`BUTTON ${name} enabled=${await b.isEnabled()} aria-disabled=${await b.getAttribute('aria-disabled')}`);
      await b.hover().catch(() => undefined);
      await page.waitForTimeout(1200);
      await shot(`hover-${name.source}`);
      await b.click().catch((e) => console.log(`CLICK ERR ${String(e).slice(0, 200)}`));
      await page.waitForTimeout(2000);
      const dialog = page.getByRole('alertdialog').or(page.getByRole('dialog')).last();
      if (await dialog.isVisible().catch(() => false)) {
        const btns = await dialog.getByRole('button').evaluateAll((els) => els.map((e) => `${(e.getAttribute('aria-label') || e.textContent || '').trim()}${e.getAttribute('aria-disabled') === 'true' ? ' [disabled]' : ''}`));
        console.log(`DIALOG ${name} buttons (empty remarks): ${JSON.stringify(btns)}`);
        await shot(`dialog-${name.source}`);
        const cancel = dialog.getByRole('button', { name: /^(Cancel|Close)/i }).first();
        if (await cancel.isVisible().catch(() => false)) await cancel.click(); else await page.keyboard.press('Escape');
        await page.waitForTimeout(1000);
      } else {
        console.log(`NO DIALOG after ${name}`);
      }
    }
  } finally {
    await close();
  }
}

/** The transaction page (/transactions/<ref>) as a role, logged. */
async function txPage(browser: Browser, who: Role | 'admin', ref: string, tag: string) {
  const { page, close } = await openAs(browser, who);
  logApi(page, `${who}:${tag}`);
  try {
    const dp = new DirectIssuePage(page);
    await dp.findInList(ref);
    console.log(`ROW ${tag} ${who} ${ref}: ${await dp.listRow(ref).getAttribute('aria-label').catch(() => '')}`);
    await dp.listRow(ref).getByRole('button', { name: 'Actions' }).click();
    await page.waitForTimeout(1000);
    console.log(`ACTIONS ${tag} ${who}: ${JSON.stringify(await page.getByRole('menuitem').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim())))}`);
    await page.getByRole('menuitem', { name: 'View' }).click();
    await page.waitForTimeout(3000);
    await shooter(page, `${tag}-${who}`)('tx-page');
  } finally {
    await close();
  }
}

test.describe.configure({ mode: 'serial' });
test.use({ storageState: USER_STATE });

test('0: shell', async ({ page }) => {
  test.setTimeout(300_000);
  const shot = shooter(page, 'shell');
  page.on('framenavigated', (f) => { if (f === page.mainFrame()) console.log(`NAV ${f.url()}`); });
  await page.goto('/');
  await page.waitForTimeout(6000);
  console.log(`URL after goto / : ${page.url()}`);
  await enableFlutterSemantics(page);
  await shot('home');
  await new TransactionPage(page).menu('Transactions').click();
  await page.waitForTimeout(4000);
  await shot('after-menu-click');
  const tp = new TransactionPage(page);
  await tp.openTransactions().catch((e) => console.log(`OPEN ERR ${String(e).slice(0, 300)}`));
  console.log(`URL after openTransactions: ${page.url()}`);
  await shot('transactions');
  await page.goto('/transactions');
  await page.waitForTimeout(6000);
  console.log(`URL after goto /transactions: ${page.url()}`);
  await shot('goto-transactions');
  await enableFlutterSemantics(page);
  await tp.menu('Maintenance').click();
  await page.waitForTimeout(4000);
  console.log(`URL after Maintenance click: ${page.url()}`);
  await tp.menu('Transactions').click();
  await page.waitForTimeout(4000);
  console.log(`URL after Transactions click from Maintenance: ${page.url()}`);
  await shot('maintenance-then-transactions');
});

test('1: queues and the review page of a pending direct issue', async ({ page, browser }, testInfo) => {
  test.setTimeout(1_500_000);
  await prepareTxData(browser);
  const d = ownTxData();
  logApi(page, 'user');
  let ref = load().a;
  if (!ref) {
    ref = (await new DirectIssuePage(page).create(testInfo, d, { shares: 100, remarks: 'SL-007 review discovery A' })).ref;
    save({ a: ref, company: d.company });
  }
  console.log(`REF A ${ref}`);
  await txPage(browser, 'user', ref, 'A-pending');
  for (const who of ['firstApprover', 'secondApprover', 'viewer'] as const) await queue(browser, who, 'Q');
  await reviewPage(browser, 'firstApprover', ref, 'A');
});

/** Opens the Review transaction dialog from Approvals (Dev 2026-11-05). */
async function openReview(page: Page, ref: string) {
  const tp = new TransactionPage(page);
  await tp.openTransactions();
  await tp.approvalsMenu.click();
  await page.waitForTimeout(2500);
  const row = page.getByRole('row', { name: new RegExp(ref) }).first();
  for (let p = 0; p < 15 && !(await row.isVisible().catch(() => false)); p++) {
    await page.getByRole('button', { name: /^Next/ }).click();
    await page.waitForTimeout(2000);
  }
  await row.getByRole('button').first().click();
  await page.waitForTimeout(3000);
}

const buttonStates = (page: Page) => page.getByRole('button').evaluateAll((els) => els.map((e) => `${(e.getAttribute('aria-label') || e.textContent || '').trim()}${e.getAttribute('aria-disabled') === 'true' ? ' [disabled]' : ''}`).filter(Boolean));

/** Clicks a dialog button with empty comments and logs what happens (a second dialog is cancelled). */
async function tryEmpty(browser: Browser, who: Role | 'admin', ref: string, name: string, tag: string, comment = '') {
  const { page, close } = await openAs(browser, who);
  logApi(page, `${who}:${tag}`);
  try {
    await openReview(page, ref);
    const shot = shooter(page, `${tag}-${who}`);
    console.log(`BUTTONS before ${name}: ${JSON.stringify(await buttonStates(page))}`);
    if (comment) {
      const { typeInto } = await import('../helpers/flutter');
      await typeInto(page, page.getByRole('textbox', { name: 'Add a note for the encoder' }), comment);
      await page.waitForTimeout(800);
      console.log(`BUTTONS after typing: ${JSON.stringify(await buttonStates(page))}`);
    }
    const b = page.getByRole('button', { name, exact: true }).last();
    await b.hover().catch(() => undefined);
    await page.waitForTimeout(1500);
    await shot(`hover-${name}`);
    await b.click({ timeout: 5000 }).catch((e) => console.log(`CLICK ERR ${String(e).slice(0, 200)}`));
    await page.waitForTimeout(3000);
    await shot(`after-${name}`);
    const dialogs = await page.getByRole('dialog').or(page.getByRole('alertdialog')).count();
    console.log(`DIALOGS after ${name}: ${dialogs}; BUTTONS ${JSON.stringify(await buttonStates(page))}`);
  } finally {
    await close();
  }
}

test('1b: review dialog of A, empty comments', async ({ browser }) => {
  test.setTimeout(1_500_000);
  const ref = load().a as string;
  await tryEmpty(browser, 'firstApprover', ref, 'Return to encoder', 'E-return');
  await tryEmpty(browser, 'firstApprover', ref, 'Reject', 'E-reject');
});

test('1d: approve A (APPROVE=1) and look at it as the user and T2', async ({ browser }) => {
  test.setTimeout(1_500_000);
  const ref = load().a as string;
  if (process.env.APPROVE) await tryEmpty(browser, 'firstApprover', ref, 'Approve', 'E-approve', 'Endorsed for testing');
  await txPage(browser, 'user', ref, 'A-after-approve');
  await queue(browser, 'secondApprover', 'Q2');
});

test('1c: viewer', async ({ browser }) => {
  test.setTimeout(400_000);
  await queue(browser, 'viewer', 'Q');
});

test('4: approved by me / returned by me tabs (A approved, B returned)', async ({ browser }) => {
  test.setTimeout(900_000);
  const { page, close } = await openAs(browser, 'firstApprover');
  logApi(page, 'firstApprover:tabs');
  try {
    const tp = new TransactionPage(page);
    await tp.openTransactions();
    await tp.approvalsMenu.click();
    await page.waitForTimeout(2500);
    for (const [tab, ref] of [['Approved by me', load().a], ['Returned by me', load().b]] as const) {
      await page.getByRole('button', { name: new RegExp(`^${tab}`) }).click();
      await page.waitForTimeout(3000);
      const shot = shooter(page, `T-${tab}`);
      await shot('list');
      const row = page.getByRole('row', { name: new RegExp(ref as string) }).first();
      if (!(await row.isVisible().catch(() => false))) { console.log(`NOT LISTED ${ref} in ${tab}`); continue; }
      await row.getByRole('button').first().click().catch((e) => console.log(`OPEN ERR ${String(e).slice(0, 200)}`));
      await page.waitForTimeout(3000);
      await shot('opened');
      console.log(`BUTTONS ${tab}: ${JSON.stringify(await buttonStates(page))}`);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(1000);
    }
  } finally {
    await close();
  }
});

test('5: edit and resubmit the returned B', async ({ page, browser }) => {
  test.setTimeout(1_200_000);
  const ref = load().b as string;
  logApi(page, 'user');
  const shot = shooter(page, 'R');
  const dp = new DirectIssuePage(page);
  if (!load().bEdited) {
    const item = await dp.findInList(ref).then(() => dp.rowAction(ref, 'Edit'));
    await item!.click();
    await page.waitForTimeout(3000);
    await shot('edit-form');
    const btns = await buttonStates(page);
    console.log(`EDIT FORM BUTTONS ${JSON.stringify(btns)}`);
    const remarks = page.getByRole('textbox', { name: /^Remarks/i }).first();
    if (await remarks.isVisible().catch(() => false)) {
      const { typeInto } = await import('../helpers/flutter');
      await typeInto(page, remarks, `Corrected ${ref}`);
      await page.keyboard.press('Tab');
    }
    const saveBtn = page.getByRole('button', { name: /^(Save|Update|Submit|Resubmit)/i }).last();
    console.log(`SAVE BUTTON: ${await saveBtn.getAttribute('aria-label').catch(() => '')} ${await saveBtn.innerText().catch(() => '')}`);
    await saveBtn.click();
    await page.waitForTimeout(4000);
    await shot('after-save');
    save({ bEdited: '1' });
  }
  await dp.findInList(ref);
  console.log(`ROW after edit: ${await textOf(dp.listRow(ref))}`);
  const menu = await dp.rowAction(ref, 'View');
  console.log(`ACTIONS after edit: ${JSON.stringify(await page.getByRole('menuitem').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim())))}`);
  if (menu) await page.keyboard.press('Escape');
  await page.goto(`/transactions/${ref}`);
  await page.waitForTimeout(5000);
  await enableFlutterSemantics(page);
  await page.waitForTimeout(2000);
  await shot('page-after-edit');
  const submit = page.getByRole('button', { name: /^Submit for approval/ });
  if (process.env.SUBMIT && (await submit.isVisible().catch(() => false))) {
    await submit.click();
    await page.waitForTimeout(2500);
    const confirm = page.getByRole('alertdialog').getByRole('button', { name: /^(Submit|Confirm|Yes)/i }).last();
    if (await confirm.isVisible().catch(() => false)) { await shot('submit-confirm'); await confirm.click(); }
    await page.waitForTimeout(4000);
    await shot('after-submit');
    await queue(browser, 'firstApprover', 'Q-after-resubmit');
  }
});

test('2: self-review guard (admin account submits and opens its own)', async ({ browser }, testInfo) => {
  test.setTimeout(1_500_000);
  const d = ownTxData();
  let ref = load().own;
  if (!ref) {
    const { page, close } = await openAs(browser, 'admin');
    try {
      logApi(page, 'admin');
      ref = (await new DirectIssuePage(page).create(testInfo, d, { shares: 100, remarks: 'SL-007 review discovery SoD' })).ref;
      save({ own: ref });
    } finally {
      await close();
    }
  }
  console.log(`REF OWN ${ref}`);
  await reviewPage(browser, 'admin', ref, 'OWN');
});

test('3: return B as T1, then the encoder', async ({ page, browser }, testInfo) => {
  test.setTimeout(1_500_000);
  let ref = load().b;
  if (!ref) {
    ref = (await new DirectIssuePage(page).create(testInfo, ownTxData(), { shares: 100, remarks: 'SL-007 review discovery B' })).ref;
    save({ b: ref });
  }
  console.log(`REF B ${ref}`);
  if (!load().bReturned) {
    await TransactionPage.reviewAs(browser, 'firstApprover', ref, 'Return', 'Returned for correction (review discovery)');
    save({ bReturned: '1' });
  }
  logApi(page, 'user');
  const dp = new DirectIssuePage(page);
  await dp.findInList(ref);
  await dp.listRow(ref).getByRole('button', { name: 'Actions' }).click();
  await page.waitForTimeout(1500);
  console.log(`ACTIONS B-returned user: ${JSON.stringify(await page.getByRole('menuitem').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim())))}`);
  await page.keyboard.press('Escape');
  await txPage(browser, 'user', ref, 'B-returned');
  // the transaction page by URL
  await page.goto(`/transactions/${ref}`);
  await page.waitForTimeout(5000);
  await enableFlutterSemantics(page);
  await page.waitForTimeout(2000);
  await shooter(page, 'B-returned-url')('page');
  await queue(browser, 'firstApprover', 'Q-after-return');
});
