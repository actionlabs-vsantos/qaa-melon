import fs from 'node:fs';
import { test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { USER_STATE } from '../helpers/roles';
import { TransactionPage } from '../pages/TransactionPage';
import { TransferPage } from '../pages/TransferPage';

// TEMPORARY discovery probe for STS-212 (TR-003 Share Transfer - Print transaction). Read-only: looks at the row
// Actions of each list, opens Print transaction / Download PDF / View on one transfer per status, saves what opens.
// Run: npx playwright test -c playwright.print-transaction-probe.config.ts

const OUT = 'C:/Users/v.santos/AppData/Local/Temp/print-transaction-probe';
fs.mkdirSync(OUT, { recursive: true });
const STATUS = /(NOT FULLY PAID|FULLY PAID|Draft|Submitted|Pending[^,]*(Review|Approval)|Approved|Returned|Rejected|Posted|Printed|Void(ed)?|Cancelled)/i;

function logApi(page: Page, tag: string) {
  page.on('response', async (r) => {
    const u = r.url();
    if (!/\/api\//.test(u) || /auth\/session|\.js$/.test(u)) return;
    if (!/print|pdf|transfers\/|transactions\/[A-Z]{3}-|download|export/i.test(u)) return;
    const ct = r.headers()['content-type'] ?? '';
    const res = /json|text/.test(ct) ? (await r.text().catch(() => '')).slice(0, 2500) : `<${ct} ${r.headers()['content-length'] ?? '?'} bytes>`;
    console.log(`[${tag}] API ${r.request().method()} ${u} ${r.status()} RES=${res}`);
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

const menuItems = (page: Page) =>
  page.getByRole('menuitem').evaluateAll((els) => els.map((e) => `${(e.getAttribute('aria-label') || e.textContent || '').trim()}${e.getAttribute('aria-disabled') === 'true' ? ' [disabled]' : ''}`));

/** Popups and downloads of the page, saved to OUT. */
function capture(page: Page) {
  const seen: string[] = [];
  page.context().on('page', async (p) => {
    if (p === page) return;
    await p.waitForLoadState().catch(() => undefined);
    await p.waitForTimeout(4000);
    const file = `${OUT}/popup-${Date.now()}.png`;
    await p.screenshot({ path: file, fullPage: true }).catch(() => undefined);
    seen.push(`POPUP ${p.url()} title="${await p.title().catch(() => '')}"`);
    console.log(`POPUP ${p.url()} title="${await p.title().catch(() => '')}" (${file})`);
    await p.close().catch(() => undefined);
  });
  page.on('download', async (d) => {
    const file = `${OUT}/${Date.now()}-${d.suggestedFilename()}`;
    await d.saveAs(file).catch(() => undefined);
    seen.push(`DOWNLOAD ${d.suggestedFilename()}`);
    console.log(`DOWNLOAD ${d.suggestedFilename()} url=${d.url().slice(0, 200)} (${file})`);
  });
  return seen;
}

/** One ref per status from the rows on the current list page (and up to 3 Next pages); logs each one's Actions menu. */
async function refsByStatus(page: Page, list: string) {
  const found = new Map<string, string>();
  for (let p = 0; p < 4; p++) {
    const rows = await page.getByRole('row').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()).filter(Boolean));
    for (const r of rows) {
      const id = r.match(/^[A-Z]{3,4}-\d+/)?.[0];
      const status = r.match(/Status: ([^,]+?) Actions/)?.[1] ?? r.match(STATUS)?.[0];
      if (!id || !status || found.has(status)) continue;
      found.set(status, id);
      await page.getByRole('row', { name: new RegExp(`^${id} `) }).first().getByRole('button', { name: 'Actions' }).click();
      await page.getByRole('menuitem', { name: 'View' }).waitFor({ timeout: 8000 }).catch(() => undefined);
      await page.waitForTimeout(800);
      console.log(`ACTIONS ${list} ${id} [${status}]: ${JSON.stringify(await menuItems(page))}`);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(500);
    }
    const next = page.getByRole('button', { name: 'Next', exact: true });
    if (!(await next.isEnabled({ timeout: 1000 }).catch(() => false))) break;
    await next.click();
    await page.waitForTimeout(2500);
  }
  return found;
}

test.describe.configure({ mode: 'serial' });
test.use({ storageState: USER_STATE });

test('overview: Actions per status on each Companies list', async ({ page }) => {
  test.setTimeout(900_000);
  const shot = shooter(page, 'overview');
  await new TransactionPage(page).openTransactions();
  await page.getByRole('button', { name: 'Companies', exact: true }).first().click();
  await page.waitForTimeout(2500);
  const lists = process.env.LISTS?.split(',') ?? ['Transfer', 'Subscription', 'Stock payment', 'Direct issue', 'Replacement', 'Redemption', 'Amendment'];
  for (const name of lists) {
    const tab = page.getByRole('button', { name: new RegExp(`^${name}`) }).first();
    if (!(await tab.isVisible().catch(() => false))) { console.log(`TAB ${name}: not shown`); continue; }
    await tab.click();
    await page.waitForTimeout(3000);
    await shot(`list-${name}`);
    console.log(`HEADERS ${name}: ${JSON.stringify(await page.getByRole('columnheader').allTextContents().catch(() => []))}`);
    const refs = await refsByStatus(page, name);
    console.log(`STATUSES ${name}: ${JSON.stringify([...refs])}`);
    fs.writeFileSync(`${OUT}/refs-${name.replace(/\W/g, '')}.json`, JSON.stringify([...refs]));
  }
});

test('Transfer: Print transaction, Download PDF and View per status', async ({ page }) => {
  test.setTimeout(1_200_000);
  logApi(page, 'user');
  const captured = capture(page);
  const refs: Array<[string, string]> = JSON.parse(fs.readFileSync(`${OUT}/refs-Transfer.json`, 'utf8'));
  const tp = new TransferPage(page);
  for (const [status, id] of refs) {
    const shot = shooter(page, `${id}`);
    console.log(`===== ${id} [${status}]`);
    for (const action of [/^Print transaction/i, /^Download PDF/i]) {
      const items = await tp.rowActions(id);
      const item = page.getByRole('menuitem', { name: action });
      if (!(await item.isVisible().catch(() => false))) { console.log(`${id}: no ${action.source} in ${JSON.stringify(items)}`); await page.keyboard.press('Escape'); continue; }
      const before = captured.length;
      await item.click();
      await page.waitForTimeout(8000);
      await shot(`after-${action.source.replace(/\W/g, '')}`);
      console.log(`${id} ${action.source}: ${JSON.stringify(captured.slice(before))} url=${page.url()}`);
      await page.keyboard.press('Escape');
    }
    // View: the Transaction detail dialog and its buttons.
    await tp.rowActions(id);
    await page.getByRole('menuitem', { name: 'View' }).click();
    await page.waitForTimeout(3000);
    const dialog = page.getByRole('dialog').or(page.getByRole('alertdialog')).last();
    await shot('view', dialog);
    const buttons = await dialog.getByRole('button').evaluateAll((els) => els.map((e) => `${(e.getAttribute('aria-label') || e.textContent || '').trim()}${e.getAttribute('aria-disabled') === 'true' ? ' [disabled]' : ''}`));
    console.log(`${id} VIEW BUTTONS: ${JSON.stringify(buttons)}`);
    for (const name of [/^Download PDF/i, /^Print$/i]) {
      const b = dialog.getByRole('button', { name });
      if (!(await b.isVisible().catch(() => false))) { console.log(`${id} VIEW: no ${name.source} button`); continue; }
      const before = captured.length;
      await b.click();
      await page.waitForTimeout(8000);
      await shot(`view-after-${name.source.replace(/\W/g, '')}`);
      console.log(`${id} VIEW ${name.source}: ${JSON.stringify(captured.slice(before))}`);
    }
    await page.keyboard.press('Escape');
    await page.waitForTimeout(1000);
    // Status after printing (printing must not change it).
    await tp.findInList(id);
    console.log(`${id} ROW after: ${await tp.listRow(id).ariaSnapshot().catch(() => '')}`);
  }
});
