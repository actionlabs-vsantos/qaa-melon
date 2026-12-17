import fs from 'node:fs';
import { test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { USER_STATE, openAsRole } from '../helpers/roles';
import type { Role } from '../helpers/testUsers';
import { DirectIssuePage } from '../pages/DirectIssuePage';
import { TransactionPage } from '../pages/TransactionPage';

// TEMPORARY discovery probe for TR-021 (reprinting of stock certificates). The Certificates tab / table is not built
// yet, so reprinting is looked for on the Transactions > Companies lists (Actions > Reprint certificate(s)). Uses the
// posted probe direct issue of print-probe (.auth/print-probe.json, DIR-000195 cert #57) unless REF=<ref> is given.
// Reprints for real only with REPRINT=1.
// Run: npx playwright test -c playwright.reprint-probe.config.ts -g "<title>"

const OUT = 'C:/Users/v.santos/AppData/Local/Temp/reprint-probe';
fs.mkdirSync(OUT, { recursive: true });
const ref = (): string => process.env.REF || JSON.parse(fs.readFileSync('.auth/print-probe.json', 'utf8')).ref;

function logApi(page: Page, tag: string) {
  page.on('response', async (r) => {
    const u = r.url();
    if (!/\/api\//.test(u) || /auth\/session|\.js$/.test(u)) return;
    const get = r.request().method() === 'GET';
    if (get && !/print|certificate|transactions\/[A-Z]{3}-|audit|history|notifications|direct-issues\/[A-Z]|transfers\/[A-Z]/.test(u)) return;
    const body = get ? '' : ` REQ=${(r.request().postData() ?? '').slice(0, 1000)}`;
    const ct = r.headers()['content-type'] ?? '';
    const res = /json|text/.test(ct) ? (await r.text().catch(() => '')).slice(0, 2500) : `<${ct} ${r.headers()['content-length'] ?? '?'} bytes>`;
    console.log(`[${tag}] API ${r.request().method()} ${u} ${r.status()}${body} RES=${res}`);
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

const labels = (page: Page, role: 'menuitem' | 'button') =>
  page.getByRole(role).evaluateAll((els) => els.map((e) => `${(e.getAttribute('aria-label') || e.textContent || '').trim()}${e.getAttribute('aria-disabled') === 'true' ? ' [disabled]' : ''}`).filter(Boolean));

async function dialogDump(page: Page, tag: string) {
  const dialog = page.getByRole('alertdialog').or(page.getByRole('dialog')).last();
  await shooter(page, tag)('dialog', dialog);
  console.log(`${tag} RADIOS: ${JSON.stringify(await dialog.getByRole('radio').evaluateAll((els) => els.map((e) => `${e.getAttribute('aria-label')}${e.getAttribute('aria-checked') === 'true' ? ' [checked]' : ''}${e.getAttribute('aria-disabled') === 'true' ? ' [disabled]' : ''}`)))}`);
  console.log(`${tag} TEXTBOXES: ${JSON.stringify(await dialog.getByRole('textbox').evaluateAll((els) => els.map((e) => `${e.getAttribute('aria-label')}=${(e as HTMLInputElement).value ?? ''}${(e as HTMLInputElement).readOnly || e.getAttribute('aria-readonly') === 'true' ? ' [read-only]' : ''}${(e as HTMLInputElement).disabled ? ' [disabled]' : ''}`)))}`);
  console.log(`${tag} BUTTONS: ${JSON.stringify(await dialog.getByRole('button').evaluateAll((els) => els.map((e) => `${(e.getAttribute('aria-label') || e.textContent || '').trim()}${e.getAttribute('aria-disabled') === 'true' ? ' [disabled]' : ''}`)))}`);
  return dialog;
}

test.describe.configure({ mode: 'serial' });
test.use({ storageState: USER_STATE });

test('overview: which rows offer Reprint on each Companies list', async ({ page }) => {
  test.setTimeout(900_000);
  logApi(page, 'user');
  const shot = shooter(page, 'overview');
  await new TransactionPage(page).openTransactions();
  console.log(`SIDEBAR / BUTTONS: ${JSON.stringify(await labels(page, 'button'))}`);
  await page.getByRole('button', { name: 'Companies', exact: true }).first().click();
  await page.waitForTimeout(2500);
  await shot('companies');
  for (const name of ['Subscription', 'Direct issue', 'Transfer', 'Redemption', 'Amendment', 'Void', 'Replacement', 'Certificate']) {
    const tab = page.getByRole('button', { name: new RegExp(`^${name}`) }).first();
    if (!(await tab.isVisible().catch(() => false))) { console.log(`TAB ${name}: not shown`); continue; }
    await tab.click();
    await page.waitForTimeout(3000);
    await shot(`list-${name}`);
    const rows = await page.getByRole('row').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()).filter(Boolean));
    const seen = new Set<string>();
    for (const r of rows) {
      const id = r.match(/[A-Z]{3,4}-\d+/)?.[0];
      const status = r.match(/(Draft|Submitted|Pending[^,]*Review|Approved|Returned|Rejected|Posted|Printed|Void(ed)?|Cancelled)/i)?.[0] ?? '?';
      if (!id || seen.has(status)) continue;
      seen.add(status);
      const menu = page.getByRole('row', { name: new RegExp(id) }).first().getByRole('button', { name: 'Actions' });
      if (!(await menu.isVisible().catch(() => false))) { console.log(`ACTIONS ${name} ${id} [${status}]: no Actions button`); continue; }
      await menu.click();
      await page.getByRole('menuitem', { name: 'View' }).waitFor({ timeout: 5000 }).catch(() => undefined);
      await page.waitForTimeout(800);
      console.log(`ACTIONS ${name} ${id} [${status}]: ${JSON.stringify(await labels(page, 'menuitem'))}`);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(500);
    }
  }
});

test('reprint dialog of a posted direct issue (reprints only with REPRINT=1)', async ({ page }) => {
  test.setTimeout(900_000);
  const id = ref();
  logApi(page, 'user');
  const shot = shooter(page, 'reprint');
  const popups: string[] = [];
  page.on('popup', async (p) => {
    await p.waitForLoadState().catch(() => undefined);
    const file = `${OUT}/popup-${popups.length + 1}.png`;
    await p.screenshot({ path: file, fullPage: true }).catch(() => undefined);
    popups.push(p.url());
    console.log(`POPUP ${p.url()} (${file})`);
    await p.close().catch(() => undefined);
  });
  page.on('download', async (d) => {
    const file = `${OUT}/${Date.now()}-${d.suggestedFilename()}`;
    await d.saveAs(file).catch(() => undefined);
    console.log(`DOWNLOAD ${d.suggestedFilename()} (${file})`);
  });
  const dp = new DirectIssuePage(page);
  await dp.findInList(id);
  console.log(`ROW before: ${await dp.listRow(id).ariaSnapshot().catch(() => '')}`);
  const item = await dp.rowAction(id, /^Reprint certificate/);
  console.log(`MENU: ${JSON.stringify(await labels(page, 'menuitem'))}`);
  if (!item) { console.log(`NO REPRINT for ${id}`); return; }
  await item.click();
  await page.waitForTimeout(3000);
  const dialog = await dialogDump(page, 'reprint');
  // Pre-printed form, if it can be picked.
  const pre = dialog.getByRole('group', { name: /^Pre-printed form/ }).getByRole('radio');
  if (await pre.isVisible().catch(() => false)) { await pre.click(); await page.waitForTimeout(1000); await shot('pre-printed', dialog); }
  // Preview with each print option.
  for (const option of [/^System template/, /^Pre-printed form/]) {
    const radio = dialog.getByRole('group', { name: option }).getByRole('radio');
    if (await radio.isVisible().catch(() => false)) await radio.click();
    await page.waitForTimeout(800);
    const preview = page.getByRole('button', { name: 'Preview', exact: true }).last();
    if (!(await preview.isVisible().catch(() => false))) { console.log('NO PREVIEW BUTTON'); break; }
    await preview.click();
    await page.waitForTimeout(5000);
    await shot(`preview-${option.source.replace(/\W/g, '')}`);
    console.log(`PREVIEW BUTTONS: ${JSON.stringify(await labels(page, 'button'))}`);
    const back = page.getByRole('button', { name: /^(Edit signatories|Back)$/ }).last();
    if (await back.isVisible().catch(() => false)) { await back.click(); await page.waitForTimeout(1500); }
  }
  if (!process.env.REPRINT) {
    await page.getByRole('button', { name: 'Cancel', exact: true }).last().click().catch(() => page.keyboard.press('Escape'));
    await page.waitForTimeout(1500);
    await shot('cancelled');
    return;
  }
  await dialog.getByRole('group', { name: /^System template/ }).getByRole('radio').click().catch(() => undefined);
  await page.getByRole('button', { name: /^(Print|Reprint)$/ }).last().click();
  await page.waitForTimeout(3000);
  await shot('print-clicked');
  const confirm = page.getByRole('alertdialog').getByRole('button', { name: /^(Print|Reprint|Confirm|Yes|Proceed)/ }).last();
  if (await confirm.isEnabled({ timeout: 1000 }).catch(() => false)) { await confirm.click(); await page.waitForTimeout(3000); }
  await page.waitForTimeout(5000);
  await dialogDump(page, 'after-reprint');
  await page.getByRole('button', { name: 'Close', exact: true }).last().click().catch(() => page.keyboard.press('Escape'));
  await page.waitForTimeout(2000);
  await dp.findInList(id);
  console.log(`ROW after: ${await dp.listRow(id).ariaSnapshot().catch(() => '')}`);
  await dp.rowAction(id, 'View');
  console.log(`MENU after: ${JSON.stringify(await labels(page, 'menuitem'))}`);
  await page.keyboard.press('Escape');
  await dp.openDetails(id).catch((e) => console.log(`DETAILS ERR ${String(e).slice(0, 200)}`));
  await page.waitForTimeout(2500);
  await shot('details-after');
});

test('reprint access per role', async ({ browser }) => {
  test.setTimeout(900_000);
  const id = ref();
  for (const role of ['firstApprover', 'secondApprover', 'viewer'] as Role[]) {
    const { page, close } = await openAsRole(browser, role).catch((e) => { console.log(`${role}: sign-in failed ${String(e).slice(0, 300)}`); return { page: null, close: async () => undefined } as never; });
    if (!page) continue;
    try {
      logApi(page, role);
      const dp = new DirectIssuePage(page);
      await dp.findInList(id).catch((e) => console.log(`${role}: list ERR ${String(e).slice(0, 300)}`));
      await dp.rowAction(id, 'View');
      console.log(`${role} ACTIONS ${id}: ${JSON.stringify(await labels(page, 'menuitem'))}`);
      await page.keyboard.press('Escape');
    } finally {
      await close();
    }
  }
});
