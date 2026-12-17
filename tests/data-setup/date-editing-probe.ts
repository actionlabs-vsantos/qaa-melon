import fs from 'node:fs';
import { test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { USER_STATE } from '../helpers/roles';
import { TransactionPage } from '../pages/TransactionPage';
import { CertificatePrintingPage } from '../pages/CertificatePrintingPage';
import { needTx } from '../helpers/transactionData';
import { ownTxData, prepareTxData } from '../helpers/reusableTxData';

// TEMPORARY discovery probe for TR-022 / STS-49 (date editing: print date picker). Read-only: opens the Print / Reprint
// certificate dialogs of the first Submitted and Posted rows of the Direct issue and Transfer lists, opens any date
// field and always cancels (nothing is printed).
// Run: npx playwright test -c playwright.date-editing-probe.config.ts

const OUT = 'C:/Users/v.santos/AppData/Local/Temp/date-editing-probe';
fs.mkdirSync(OUT, { recursive: true });

function logApi(page: Page, tag: string) {
  page.on('response', async (r) => {
    const u = r.url();
    if (!/\/api\//.test(u) || /auth\/session|navigation|unread-count/.test(u)) return;
    const get = r.request().method() === 'GET';
    if (get && !/print|certificate|officers/.test(u)) return;
    const body = get ? '' : ` REQ=${(r.request().postData() ?? '').slice(0, 1000)}`;
    const ct = r.headers()['content-type'] ?? '';
    const res = /json|text/.test(ct) ? (await r.text().catch(() => '')).slice(0, 1500) : `<${ct}>`;
    console.log(`[${tag}] API ${r.request().method()} ${u} ${r.status()}${body} RES=${res}`);
  });
}

function shooter(page: Page) {
  let n = 0;
  return async (name: string, scope: Locator = page.locator('body')) => {
    const file = `${OUT}/${String(++n).padStart(2, '0')}-${name.replace(/\W+/g, '-')}.png`;
    await page.screenshot({ path: file, fullPage: true });
    console.log(`----- ${n} ${name} (${file})\n${(await scope.ariaSnapshot().catch(() => '')).slice(0, 5000)}`);
  };
}

const labels = (scope: Page | Locator, role: 'menuitem' | 'button' | 'tab') =>
  scope.getByRole(role).evaluateAll((els) => els.map((e) => `${(e.getAttribute('aria-label') || e.textContent || '').trim()}${e.getAttribute('aria-disabled') === 'true' ? ' [disabled]' : ''}`).filter(Boolean));

async function openCompanyList(page: Page, type: 'Direct issue' | 'Transfer') {
  await new TransactionPage(page).openTransactions();
  const companies = page.getByRole('tab', { name: /^Companies/ }).or(page.getByRole('button', { name: 'Companies', exact: true })).first();
  await companies.click();
  await page.waitForTimeout(2500);
  await page.getByRole('button', { name: new RegExp(`^${type}`) }).first().click();
  await page.waitForTimeout(3500);
}

async function dumpDialog(page: Page, shot: ReturnType<typeof shooter>, tag: string, close = true) {
  const dialog = page.getByRole('alertdialog').or(page.getByRole('dialog')).last();
  await shot(`${tag}-dialog`, dialog);
  console.log(`${tag} TEXTBOXES: ${JSON.stringify(await dialog.getByRole('textbox').evaluateAll((els) => els.map((e) => `${e.getAttribute('aria-label')}=${(e as HTMLInputElement).value ?? ''}${(e as HTMLInputElement).readOnly ? ' [read-only]' : ''}`)))}`);
  console.log(`${tag} BUTTONS: ${JSON.stringify(await labels(dialog, 'button'))}`);
  // Any date-looking control: open it, dump the calendar, then cancel it.
  const date = dialog.getByRole('button', { name: /date|\d{1,2}[/ -]\w+[/ -]\d{4}|\w+ \d{1,2}, \d{4}/i })
    .or(dialog.getByRole('textbox', { name: /date/i })).first();
  if (await date.isVisible().catch(() => false)) {
    console.log(`${tag} DATE CONTROL: ${await date.ariaSnapshot().catch(() => '')}`);
    await date.click();
    await page.waitForTimeout(1500);
    await shot(`${tag}-calendar`);
    console.log(`${tag} CALENDAR BUTTONS: ${JSON.stringify((await labels(page, 'button')).slice(-60))}`);
    const cancel = page.getByRole('button', { name: /^(Cancel|CANCEL)$/ }).last();
    await cancel.click().catch(() => page.keyboard.press('Escape'));
    await page.waitForTimeout(1000);
  } else {
    // Flutter draws the field without a role: click its box under the "Print date" heading.
    console.log(`${tag} NO DATE CONTROL FOUND (clicking the box under "Print date")`);
    const heading = dialog.getByText(/^Print date/).first();
    const box = await heading.boundingBox().catch(() => null);
    await shot(`${tag}-before-date-click`);
    if (box) {
      await page.mouse.click(box.x + 100, box.y + 80);
      await page.waitForTimeout(1500);
      await shot(`${tag}-after-date-click`);
      console.log(`${tag} BUTTONS AFTER DATE CLICK: ${JSON.stringify((await labels(page, 'button')).slice(-60))}`);
      // Try the calendar: dump its days/years, then leave it with Cancel (or Escape).
      await shot(`${tag}-calendar-open`);
      await page.getByRole('button', { name: /^(Cancel|CANCEL)$/ }).last().click().catch(() => page.keyboard.press('Escape'));
      await page.waitForTimeout(1000);
      await shot(`${tag}-calendar-closed`);
    }
  }
  if (!close) return;
  await page.getByRole('button', { name: /^(Cancel|Close)$/ }).last().click().catch(() => page.keyboard.press('Escape'));
  await page.waitForTimeout(1500);
}

test.use({ storageState: USER_STATE });

test('first print dialog of a new direct issue (saved, not printed)', async ({ page, browser }, testInfo) => {
  test.setTimeout(900_000);
  await prepareTxData(browser);
  logApi(page, 'new');
  const shot = shooter(page);
  const cp = new CertificatePrintingPage(page);
  const d = ownTxData();
  needTx(d, { company: true, stockholders: 1 });
  const ref = process.env.REF || (await cp.create(testInfo, d, { draft: true, shares: 100, remarks: 'TR-022 date probe' })).ref;
  console.log(`PROBE DI ${ref}`);
  fs.writeFileSync(`${OUT}/ref.txt`, ref);
  await cp.openPrint(ref);
  await dumpDialog(page, shot, `new-${ref}`, false);
  const dialog = cp.printDialog;
  await shot('dialog-again', dialog);
  // Preview with the default date (read-only: preview does not print or use a number).
  await dialog.getByRole('button', { name: 'Preview', exact: true }).click();
  await page.waitForTimeout(5000);
  await shot('preview-default-date');
  const back = page.getByRole('button', { name: /^(Edit signatories|Back)$/ }).last();
  if (await back.isVisible().catch(() => false)) { await back.click(); await page.waitForTimeout(1500); }
  await page.getByRole('button', { name: /^(Cancel|Close)$/ }).last().click().catch(() => page.keyboard.press('Escape'));
});

test('pick dates in the print date field (REF=<submitted DI>, preview only)', async ({ page }) => {
  test.setTimeout(900_000);
  const ref = process.env.REF || fs.readFileSync(`${OUT}/ref.txt`, 'utf8').trim();
  logApi(page, 'pick');
  page.on('response', async (r) => {
    if (!/certificates\/preview\/document/.test(r.url())) return;
    const file = `${OUT}/preview-${Date.now()}.pdf`;
    fs.writeFileSync(file, await r.body().catch(() => Buffer.alloc(0)));
    console.log(`PREVIEW PDF ${file} issuedOn=${JSON.parse(r.request().postData() ?? '{}').issuedOn}`);
  });
  const shot = shooter(page);
  const cp = new CertificatePrintingPage(page);
  await cp.openPrint(ref);
  const dialog = cp.printDialog;
  const field = () => dialog.getByRole('button', { name: /^\d{4}-\d{2}-\d{2}$/ }).first();
  const calendar = page.getByRole('dialog').filter({ has: page.getByRole('button', { name: 'OK', exact: true }) }).last();
  const preview = async (tag: string) => {
    console.log(`${tag}: field shows ${await field().getAttribute('aria-label').catch(() => '?')} / ${await field().textContent().catch(() => '?')}`);
    await dialog.getByRole('button', { name: 'Preview', exact: true }).click();
    await page.waitForTimeout(5000);
    await shot(`preview-${tag}`);
    await page.getByRole('button', { name: 'Edit signatories' }).last().click().catch(() => undefined);
    await page.waitForTimeout(1500);
  };
  const dayStates = async () => JSON.stringify(await calendar.getByRole('button', { name: /^\d{1,2}, / }).evaluateAll((els) =>
    els.map((e) => `${(e.getAttribute('aria-label') || e.textContent || '').split(',')[0]}${e.getAttribute('aria-disabled') === 'true' ? 'x' : ''}${e.getAttribute('aria-selected') === 'true' || e.getAttribute('aria-current') ? '*' : ''}`)));

  // 1. Future date: tomorrow and the 20th of this month.
  await field().click();
  await page.waitForTimeout(1500);
  console.log(`DAYS (x = disabled, * = selected): ${await dayStates()}`);
  console.log(`NEXT MONTH disabled? ${await calendar.getByRole('button', { name: 'Next month' }).getAttribute('aria-disabled').catch(() => '?')}`);
  const day20 = calendar.getByRole('button', { name: /^20, / });
  await day20.click().catch((e) => console.log(`DAY 20 click ERR ${String(e).slice(0, 200)}`));
  await page.waitForTimeout(800);
  await shot('future-picked');
  await calendar.getByRole('button', { name: 'OK', exact: true }).click().catch(() => undefined);
  await page.waitForTimeout(1500);
  await preview('future-20th');

  // 2. 15 March 2019 through the year list.
  await field().click();
  await page.waitForTimeout(1500);
  await calendar.getByRole('button', { name: /^Select year/ }).click();
  await page.waitForTimeout(1500);
  await shot('year-list');
  const years = await page.getByRole('button', { name: /^(19|20)\d{2}$/ }).evaluateAll((els) => els.map((e) => `${e.textContent?.trim()}${e.getAttribute('aria-disabled') === 'true' ? 'x' : ''}`));
  console.log(`YEARS (x = disabled): ${JSON.stringify(years)}`);
  const y2019 = page.getByRole('button', { name: '2019', exact: true });
  for (let i = 0; i < 10 && !(await y2019.isVisible().catch(() => false)); i++) { await page.mouse.wheel(0, -300); await page.waitForTimeout(300); }
  await y2019.click().catch((e) => console.log(`2019 click ERR ${String(e).slice(0, 200)}`));
  await page.waitForTimeout(1000);
  const prev = calendar.getByRole('button', { name: 'Previous month' });
  for (let i = 0; i < 12 && !(await calendar.getByRole('button', { name: /March \d+, 2019/ }).first().isVisible().catch(() => false)); i++) { await prev.click(); await page.waitForTimeout(400); }
  await calendar.getByRole('button', { name: /^15, .*March 15, 2019/ }).click().catch((e) => console.log(`15 Mar click ERR ${String(e).slice(0, 200)}`));
  await page.waitForTimeout(800);
  await shot('2019-picked');
  await calendar.getByRole('button', { name: 'OK', exact: true }).click().catch(() => undefined);
  await page.waitForTimeout(1500);
  await preview('2019-03-15');

  // 3. Cancel keeps the date (pick the 1st, then Cancel).
  await field().click();
  await page.waitForTimeout(1500);
  await calendar.getByRole('button', { name: /^1, / }).click().catch(() => undefined);
  await calendar.getByRole('button', { name: 'Cancel', exact: true }).click().catch(() => undefined);
  await page.waitForTimeout(1000);
  console.log(`AFTER CANCEL field shows ${await field().textContent().catch(() => '?')}`);

  // 4. Typed input: invalid and empty dates.
  for (const typed of ['02/31/2019', 'abc', '']) {
    await field().click();
    await page.waitForTimeout(1200);
    await calendar.getByRole('button', { name: 'Switch to input' }).click().catch(() => undefined);
    await page.waitForTimeout(1000);
    const box = calendar.getByRole('textbox').first();
    await box.click().catch(() => undefined);
    await page.keyboard.press('Control+A');
    await page.keyboard.press('Backspace');
    if (typed) await page.keyboard.type(typed, { delay: 50 });
    await calendar.getByRole('button', { name: 'OK', exact: true }).click().catch(() => undefined);
    await page.waitForTimeout(1200);
    await shot(`typed-${typed || 'empty'}`);
    const stillOpen = await calendar.isVisible().catch(() => false);
    console.log(`TYPED "${typed}": calendar still open=${stillOpen}; texts=${JSON.stringify((await page.locator('flt-semantics').allTextContents()).filter((t) => /invalid|format|range|date/i.test(t)).slice(0, 8))}`);
    if (stillOpen) await calendar.getByRole('button', { name: 'Cancel', exact: true }).click().catch(() => page.keyboard.press('Escape'));
    await page.waitForTimeout(800);
    console.log(`  field now ${await field().textContent().catch(() => '?')}`);
  }
  await page.getByRole('button', { name: /^(Cancel|Close)$/ }).last().click().catch(() => page.keyboard.press('Escape'));
});

test('print with 15 March 2019 on the Pre-printed form (PRINT=1)', async ({ page }) => {
  test.setTimeout(900_000);
  test.skip(!process.env.PRINT, 'prints for real only with PRINT=1');
  const ref = process.env.REF || fs.readFileSync(`${OUT}/ref.txt`, 'utf8').trim();
  logApi(page, 'print');
  page.on('response', async (r) => {
    if (r.request().method() === 'GET' && /direct-issues\/DIR-|certificates\?|transactions\/DIR-/.test(r.url())) console.log(`[print] API GET ${r.url()} ${r.status()} RES=${(await r.text().catch(() => '')).slice(0, 2500)}`);
    if (/certificates\/print\/.*document/.test(r.url())) {
      const file = `${OUT}/printed-${Date.now()}.pdf`;
      fs.writeFileSync(file, await r.body().catch(() => Buffer.alloc(0)));
      console.log(`PRINTED PDF ${file}`);
    }
  });
  page.on('popup', (p) => { p.close().catch(() => undefined); });
  const shot = shooter(page);
  const cp = new CertificatePrintingPage(page);
  await cp.openPrint(ref);
  const dialog = cp.printDialog;
  await cp.printOption(process.env.OPTION === 'system' ? 'System template' : 'Pre-printed form').click();
  const field = dialog.getByRole('button', { name: /^\d{4}-\d{2}-\d{2}$/ }).first();
  const calendar = page.getByRole('dialog').filter({ has: page.getByRole('button', { name: 'OK', exact: true }) }).last();
  if (!process.env.TODAY) await field.click();
  if (!process.env.TODAY) {
  await page.waitForTimeout(1200);
  await calendar.getByRole('button', { name: 'Switch to input' }).click();
  await page.waitForTimeout(800);
  await calendar.getByRole('textbox').first().click();
  await page.keyboard.press('Control+A');
  await page.keyboard.press('Backspace');
  await page.keyboard.type('03/15/2019', { delay: 50 });
  await calendar.getByRole('button', { name: 'OK', exact: true }).click();
  await page.waitForTimeout(1200);
  }
  console.log(`FIELD ${await field.textContent()}`);
  await dialog.getByRole('button', { name: 'Print', exact: true }).click();
  await page.waitForTimeout(10_000);
  await shot('after-print');
  await page.getByRole('button', { name: /^(Close|Cancel)$/ }).last().click().catch(() => page.keyboard.press('Escape'));
  await page.waitForTimeout(1500);
  console.log(`ROW ${await cp.rowText(ref).catch(() => '?')}`);
  await cp.openDetails(ref).catch((e) => console.log(`DETAILS ERR ${String(e).slice(0, 200)}`));
  await page.waitForTimeout(3000);
  await shot('details');
});

test('first print dialog of a Submitted row', async ({ page }) => {
  test.setTimeout(600_000);
  logApi(page, 'first');
  const shot = shooter(page);
  for (const type of ['Transfer', 'Direct issue'] as const) {
    await openCompanyList(page, type);
    let ref: string | undefined;
    for (let p = 0; p < 8 && !ref; p++) {
      const rows = await page.getByRole('row').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()));
      ref = rows.find((r) => /Status: Submitted/.test(r))?.match(/[A-Z]{3}-\d{6}/)?.[0];
      if (!ref) { await page.getByRole('button', { name: 'Next', exact: true }).click().catch(() => undefined); await page.waitForTimeout(2500); }
    }
    if (!ref) { console.log(`${type}: no Submitted row in 8 pages`); continue; }
    await page.getByRole('row', { name: new RegExp(ref) }).first().getByRole('button', { name: 'Actions' }).click();
    await page.getByRole('menuitem', { name: 'View' }).waitFor({ timeout: 5000 }).catch(() => undefined);
    console.log(`ACTIONS ${type} ${ref} [Submitted]: ${JSON.stringify(await labels(page, 'menuitem'))}`);
    const print = page.getByRole('menuitem', { name: /^print certificate/i }).first();
    if (!(await print.isVisible().catch(() => false))) { await page.keyboard.press('Escape'); continue; }
    await print.click();
    await page.waitForTimeout(3000);
    await dumpDialog(page, shot, `first-${type}-${ref}`);
  }
});

for (const type of ['Direct issue', 'Transfer'] as const) {
  test(`print dialogs of ${type}`, async ({ page }) => {
    test.setTimeout(600_000);
    logApi(page, type);
    const shot = shooter(page);
    await openCompanyList(page, type);
    await shot(`${type}-list`);
    const rows = await page.getByRole('row').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()).filter(Boolean));
    const done = new Set<string>();
    for (const r of rows) {
      const id = r.match(/[A-Z]{3}-\d{6}/)?.[0];
      const status = r.match(/Submitted|Posted/)?.[0];
      if (!id || !status || done.has(status)) continue;
      const menu = page.getByRole('row', { name: new RegExp(id) }).first().getByRole('button', { name: 'Actions' });
      if (!(await menu.isVisible().catch(() => false))) continue;
      await menu.click();
      await page.getByRole('menuitem', { name: 'View' }).waitFor({ timeout: 5000 }).catch(() => undefined);
      const items = await labels(page, 'menuitem');
      console.log(`ACTIONS ${type} ${id} [${status}]: ${JSON.stringify(items)}`);
      const print = page.getByRole('menuitem', { name: /^(Re)?print certificate/i }).first();
      if (!(await print.isVisible().catch(() => false))) { await page.keyboard.press('Escape'); continue; }
      done.add(status);
      await print.click();
      await page.waitForTimeout(3000);
      await dumpDialog(page, shot, `${type}-${status}-${id}`);
      if (done.size === 2) break;
    }
    console.log(`${type}: dialogs seen for ${JSON.stringify([...done])}`);
  });
}
