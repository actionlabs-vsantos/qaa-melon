import fs from 'node:fs';
import { test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { USER_STATE, openAsRole } from '../helpers/roles';
import { TransactionPage } from '../pages/TransactionPage';
import { SubscriptionPage } from '../pages/SubscriptionPage';
import { sampleFile } from '../helpers/sampleFiles';

// TEMPORARY discovery probe for TR-003 / STS-28 (Share transfer). Maps the Dev form and logs the API replies; it only
// saves a valid transfer when TRANSFER_SUBMIT=1 is set.
// Run: npx playwright test -c playwright.transfer-probe.config.ts --no-deps -g "<title>"

const OUT = 'C:/Users/v.santos/AppData/Local/Temp/transfer-probe';
fs.mkdirSync(OUT, { recursive: true });
const COMPANY = process.env.TRANSFER_COMPANY || 'TESTCO1029013120';
const CERT = process.env.TRANSFER_CERT || '2';
const CERT2 = process.env.TRANSFER_CERT2 || '3';
const TO = process.env.TRANSFER_TO || '1028100735';
const TO2 = process.env.TRANSFER_TO2 || '1028100801';

function logApi(page: Page, tag: string) {
  page.on('response', async (r) => {
    const u = r.url();
    if (!/\/api\//.test(u) || /notifications|auth\/session|\.js$|stocktypes$|subscriptions/.test(u)) return;
    const body = r.request().method() !== 'GET' ? ` REQ=${(r.request().postData() ?? '').slice(0, 1500)}` : '';
    console.log(`[${tag}] API ${r.request().method()} ${u} ${r.status()}${body} RES=${(await r.text().catch(() => '')).slice(0, 2500)}`);
  });
}

let n = 0;
async function dump(page: Page, tag: string, full = true) {
  const file = `${OUT}/${String(++n).padStart(2, '0')}-${tag.replace(/\W+/g, '-')}.png`;
  await page.screenshot({ path: file, fullPage: full });
  console.log(`----- ${tag} (${file})\n${(await page.getByRole('dialog').last().ariaSnapshot().catch(() => '')).slice(0, 7000)}`);
}

async function controls(page: Page, tag: string) {
  const scope = page.getByRole('dialog').last();
  const b = await scope.getByRole('button').evaluateAll((els) => els.map((e) => `${(e.getAttribute('aria-label') || e.textContent || '').replace(/\s+/g, ' ').trim()}${e.getAttribute('aria-disabled') === 'true' ? ' [disabled]' : ''}${e.getAttribute('aria-checked') === 'true' || e.getAttribute('aria-selected') === 'true' ? ' [selected]' : ''}`)).catch(() => []);
  const t = await scope.getByRole('textbox').evaluateAll((els) => els.map((e) => `${e.getAttribute('aria-label')}=${(e as HTMLInputElement).value ?? ''}${(e as HTMLInputElement).disabled || e.getAttribute('aria-readonly') === 'true' ? ' [disabled]' : ''}`)).catch(() => []);
  console.log(`CONTROLS ${tag}: buttons=${JSON.stringify(b)}\n textboxes=${JSON.stringify(t)}`);
}

/** Every button text on the page (suggestion lists are drawn as buttons). */
async function allButtons(page: Page, tag: string) {
  const names = await page.getByRole('button').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').replace(/\s+/g, ' ').trim()).filter(Boolean));
  console.log(`ALL BUTTONS ${tag}: ${JSON.stringify(names).slice(0, 4000)}`);
}

test.use({ storageState: USER_STATE });

test('P1 map the transfer form', async ({ page }) => {
  test.setTimeout(600_000);
  logApi(page, 'user');
  const tp = new TransactionPage(page);
  await tp.openCompanyTransaction();
  await tp.typeOption('Transfer').click();
  await page.waitForTimeout(2500);
  await dump(page, 'transfer-form');
  await controls(page, 'transfer-form');
});

class Probe {
  readonly sub: SubscriptionPage;
  constructor(readonly page: Page) { this.sub = new SubscriptionPage(page); }
  get form() { return this.sub.form; }
  tb(i: number) { return this.form.getByRole('textbox').nth(i); }

  async open() {
    await this.sub.openCompanyTransaction();
    await this.sub.typeOption('Transfer').click();
    await this.page.waitForTimeout(2000);
  }

  /** Type-ahead: types, then blurs until an option matching `match` shows; logs what is offered; picks it. */
  async typeAhead(field: Locator, text: string, match: RegExp, tag: string) {
    await this.sub.type(field, text, false);
    const option = this.page.getByRole('button', { name: match }).last();
    for (let i = 0; i < 4 && !(await option.isVisible().catch(() => false)); i++) {
      await this.page.waitForTimeout(1200);
      if (i >= 1) await this.sub.blur();
    }
    await allButtons(this.page, `${tag}-offered`);
    await dump(this.page, `${tag}-offered`, false);
    if (!(await option.isVisible().catch(() => false))) { console.log(`NO OPTION for ${tag}`); return false; }
    console.log(`PICK ${tag}: ${await option.getAttribute('aria-label')}`);
    await option.click();
    await this.page.waitForTimeout(2000);
    await this.sub.blur();
    return true;
  }

  /** Clicks a field at its position (Flutter's overlay intercepts locator clicks), replaces its text, leaves it. */
  async typeAt(field: Locator, text: string) {
    await field.scrollIntoViewIfNeeded().catch(() => undefined);
    const b = (await field.boundingBox())!;
    await this.page.mouse.click(b.x + b.width / 2, b.y + Math.min(20, b.height / 2));
    await this.page.waitForTimeout(400);
    await this.page.keyboard.press('Control+A');
    await this.page.keyboard.type(text, { delay: 40 });
    await this.page.keyboard.press('Tab');
    await this.page.waitForTimeout(1000);
  }

  async save(tag: string) {
    const save = this.form.getByRole('button', { name: 'Save', exact: true });
    console.log(`SAVE enabled (${tag}): ${await save.isEnabled()}`);
    await save.click();
    await this.page.waitForTimeout(3000);
    await dump(this.page, `${tag}-save`);
  }
}

// ------------------------------------------------------------ Lifecycle of a saved transfer (TRANSFER_REF)

const REF = process.env.TRANSFER_REF || 'TRF-000004';

async function transferList(page: Page) {
  const tp = new TransactionPage(page);
  await tp.openTransactions();
  await page.getByRole('button', { name: 'Companies', exact: true }).first().click();
  await page.waitForTimeout(2500);
  await page.getByRole('button', { name: /^Transfer/ }).first().click();
  await page.waitForTimeout(3000);
  return tp;
}

async function rowActions(page: Page, ref: string) {
  const row = page.getByRole('row', { name: new RegExp(ref) }).first();
  console.log(`ROW ${ref}: ${await row.getAttribute('aria-label').catch(() => 'not listed')} / ${(await row.innerText().catch(() => '')).replace(/\s+/g, ' ')}`);
  await row.getByRole('button').last().click();
  await page.getByRole('menuitem').first().waitFor({ timeout: 8000 }).catch(() => undefined);
  await page.waitForTimeout(1200);
  const items = await page.getByRole('menuitem').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()));
  console.log(`ACTIONS ${ref}: ${JSON.stringify(items)}`);
  return items;
}

async function pageText(page: Page, tag: string) {
  await dump(page, tag);
  console.log(`TEXT ${tag}: ${(await new TransactionPage(page).screenText()).replace(/\n/g, ' | ')}`);
}

test.describe('lifecycle', () => {
  test('L1 user: list, actions, view, send', async ({ page }) => {
    test.setTimeout(600_000);
    logApi(page, 'user');
    await transferList(page);
    const items = await rowActions(page, REF);
    const view = page.getByRole('menuitem', { name: /^View/ }).first();
    if (await view.isVisible().catch(() => false)) { await view.click(); await page.waitForTimeout(3000); await pageText(page, 'L1-view'); await page.keyboard.press('Escape'); }
    else await page.keyboard.press('Escape');
    const act = process.env.TRANSFER_ACTION; // e.g. "Submit for approval", "Print certificate", "Post transaction"
    if (act && items.some((i) => i.startsWith(act))) {
      await transferList(page);
      await rowActions(page, REF);
      await page.getByRole('menuitem', { name: new RegExp(`^${act}`) }).first().click();
      await page.waitForTimeout(2000);
      await pageText(page, `L1-${act}-dialog`);
      const confirm = page.getByRole('alertdialog').or(page.getByRole('dialog')).last().getByRole('button', { name: /^(Submit|Confirm|Yes|Post|Print)/i }).last();
      if (/Print/.test(act)) {
        const names = page.getByRole('alertdialog').getByRole('textbox', { name: 'Name' });
        for (const [i, nm] of ['Juan Dela Cruz', 'Maria Santos', 'Pedro Reyes'].entries()) await names.nth(i).fill(nm).catch(() => undefined);
        page.once('popup', (pp) => { pp.close().catch(() => undefined); });
      }
      if (await confirm.isVisible().catch(() => false)) await confirm.click();
      await page.waitForTimeout(4000);
      await pageText(page, `L1-${act}-after`);
    }
    await gotoTransaction(page, REF);
    const send = page.getByRole('button', { name: /^Submit for approval/ }).first();
    if (process.env.TRANSFER_SEND && await send.isVisible().catch(() => false)) {
      await send.click();
      await page.waitForTimeout(1500);
      await pageText(page, 'L1-send-confirm');
      const confirm = page.getByRole('alertdialog').or(page.getByRole('dialog')).last().getByRole('button', { name: /^(Submit|Confirm|Yes)/i }).last();
      if (await confirm.isVisible().catch(() => false)) await confirm.click();
      await page.waitForTimeout(4000);
      await pageText(page, 'L1-after-send');
    }
  });

  for (const role of ['firstApprover', 'secondApprover'] as const) {
    test(`L2 ${role}: queue, open, act`, async ({ browser }) => {
      test.setTimeout(600_000);
      const { page, close } = await openAsRole(browser, role);
      logApi(page, role);
      try {
        const tp = await transferList(page);
        await rowActions(page, REF).catch((e) => console.log(`ROW ACTIONS: ${String(e).slice(0, 200)}`));
        await page.keyboard.press('Escape');
        await tp.openTransactions();
        if (await tp.approvalsMenu.isVisible().catch(() => false)) {
          await tp.approvalsMenu.click();
          await page.waitForTimeout(3000);
          await pageText(page, `L2-${role}-approvals`);
          if (await page.getByRole('row', { name: new RegExp(REF) }).first().isVisible().catch(() => false)) {
            await tp.openApproval(REF);
            await pageText(page, `L2-${role}-opened`);
            const act = process.env[`TRANSFER_${role.toUpperCase()}`]; // Approve / Return / Reject
            if (act) {
              await tp.openTransactions();
              await tp.review(REF, act as 'Approve', `${act} for testing`);
              await pageText(page, `L2-${role}-after-${act}`);
            }
          }
        }
        await gotoTransaction(page, REF);
      } finally { await close(); }
    });
  }

  test('L4 firstApprover: mark printed and post', async ({ browser }) => {
    test.setTimeout(600_000);
    const { page, close } = await openAsRole(browser, 'firstApprover');
    logApi(page, 'firstApprover');
    try {
      await gotoTransaction(page, REF);
      const post = page.getByRole('button', { name: /^Mark printed/ }).first();
      if (!(await post.isVisible().catch(() => false))) { console.log('NO Mark printed button'); return; }
      await post.click();
      await page.waitForTimeout(1500);
      await pageText(page, 'L4-confirm');
      const confirm = page.getByRole('alertdialog').or(page.getByRole('dialog')).last().getByRole('button', { name: /^(Post|Confirm|Yes|Mark)/i }).last();
      if (await confirm.isVisible().catch(() => false)) await confirm.click();
      await page.waitForTimeout(4000);
      await gotoTransaction(page, REF);
    } finally { await close(); }
  });

  test('L5 user: certificates after posting', async ({ page }) => {
    test.setTimeout(600_000);
    logApi(page, 'user');
    const p = new Probe(page);
    await p.open();
    await p.typeAhead(p.tb(0), COMPANY, new RegExp(COMPANY), 'company');
    await p.sub.chooseStockType('Common');
    const certBox = p.form.getByRole('textbox', { name: 'Certificate number' }).first();
    for (const c of (process.env.TRANSFER_TRY || '2,3,4,6,7,8,9,10').split(',')) {
      await p.typeAt(certBox, c);
      await p.sub.blur();
      await page.waitForTimeout(2000);
    }
    await p.form.getByRole('button', { name: 'Cancel', exact: true }).click();
  });

  test('L6 user: create a transfer and print before sending', async ({ page }, testInfo) => {
    test.setTimeout(900_000);
    logApi(page, 'user');
    const p = new Probe(page);
    await p.open();
    await p.typeAhead(p.tb(0), COMPANY, new RegExp(COMPANY), 'company');
    await p.sub.chooseStockType('Common');
    await p.form.getByRole('button', { name: /^Donation/ }).click();
    const certBox = p.form.getByRole('textbox', { name: 'Certificate number' }).first();
    await p.typeAt(certBox, process.env.TRANSFER_CERT || '4');
    await p.sub.blur();
    await page.waitForTimeout(2000);
    await p.typeAt(p.form.getByRole('row').nth(1).getByRole('cell').nth(3), '250');
    await p.typeAhead(p.form.getByRole('textbox', { name: 'Type stockholder code or name' }).first(), TO, new RegExp(TO), 'transferee');
    await p.typeAt(p.form.getByRole('row').filter({ hasText: 'Assigned at printing' }).first().getByRole('textbox').last(), '250');
    await p.typeAt(p.tb(1), 'SRF-TRF-PROBE-1');
    const saved = page.waitForResponse((r) => r.request().method() === 'POST' && /\/api\/transactions\/transfers$/.test(r.url()), { timeout: 20_000 });
    await p.save('L6');
    const ref = ((await (await saved).json()) as { id: string }).id;
    console.log(`CREATED ${ref}`);
    fs.writeFileSync(`${OUT}/l6-ref.txt`, ref);
    await page.waitForTimeout(3000);
    console.log(`TOAST/LIST: ${(await new TransactionPage(page).screenText()).split('\n').filter((l) => /TRF-|success|created|saved/i.test(l)).join(' | ')}`);
    await transferList(page);
    await rowActions(page, ref);
    const print = page.getByRole('menuitem', { name: /^Print certificate/ }).first();
    if (!(await print.isVisible().catch(() => false))) { console.log('NO print action'); return; }
    await print.click();
    await page.waitForTimeout(2500);
    await pageText(page, 'L6-print-dialog');
    const dlg = page.getByRole('alertdialog').or(page.getByRole('dialog')).last();
    console.log(`PRINT DIALOG textboxes: ${JSON.stringify(await dlg.getByRole('textbox').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label'))))}`);
    const names = dlg.getByRole('textbox', { name: 'Name' });
    for (let i = 0; i < await names.count(); i++) await p.typeAt(names.nth(i), ['Juan Dela Cruz', 'Maria Santos', 'Pedro Reyes'][i] ?? 'Ana Reyes');
    page.on('popup', (pp) => { console.log(`POPUP ${pp.url()}`); pp.close().catch(() => undefined); });
    const printBtn = dlg.getByRole('button', { name: /^Print/ }).last();
    console.log(`PRINT button enabled: ${await printBtn.isEnabled().catch(() => false)}`);
    await printBtn.click().catch((e) => console.log(`PRINT click: ${String(e).slice(0, 200)}`));
    await page.waitForTimeout(5000);
    await page.keyboard.press('Escape');
    await transferList(page);
    await rowActions(page, ref);
    await page.keyboard.press('Escape');
    await gotoTransaction(page, ref);
  });

  test('L7 user: edit (add a document), then print', async ({ page }, testInfo) => {
    test.setTimeout(900_000);
    logApi(page, 'user');
    const ref = process.env.TRANSFER_REF || fs.readFileSync(`${OUT}/l6-ref.txt`, 'utf8').trim();
    const p = new Probe(page);
    await transferList(page);
    await rowActions(page, ref);
    await page.getByRole('menuitem', { name: /^Edit/ }).first().click();
    await page.waitForTimeout(3000);
    await dump(page, 'L7-edit-form');
    await controls(page, 'L7-edit-form');
    const chooser = page.waitForEvent('filechooser', { timeout: 8000 }).catch(() => null);
    await p.form.getByRole('button', { name: 'Upload' }).first().click();
    const fc = await chooser;
    if (fc) await fc.setFiles(await sampleFile(page, testInfo, 'pdf', 'deed-of-donation.pdf'));
    await page.waitForTimeout(2000);
    await p.save('L7-edit');
    await page.waitForTimeout(3000);
    await transferList(page);
    await rowActions(page, ref);
    await page.getByRole('menuitem', { name: /^Print certificate/ }).first().click();
    await page.waitForTimeout(2500);
    const dlg = page.getByRole('alertdialog').or(page.getByRole('dialog')).last();
    await dump(page, 'L7-print-dialog');
    page.on('popup', (pp) => { console.log(`POPUP ${pp.url()}`); pp.close().catch(() => undefined); });
    await dlg.getByRole('button', { name: /^Print/ }).last().click();
    await page.waitForTimeout(5000);
    await dump(page, 'L7-after-print');
    await page.keyboard.press('Escape');
    await transferList(page);
    await rowActions(page, ref);
    await page.keyboard.press('Escape');
    await gotoTransaction(page, ref);
    const send = page.getByRole('button', { name: /^Submit for approval/ }).first();
    if (await send.isVisible().catch(() => false)) {
      await send.click();
      await page.waitForTimeout(4000);
      await gotoTransaction(page, ref);
    }
  });

  test('L8 user: certificate lookups in new rows, holdings', async ({ page }) => {
    test.setTimeout(900_000);
    logApi(page, 'user');
    const p = new Probe(page);
    await p.open();
    await p.typeAhead(p.tb(0), COMPANY, new RegExp(COMPANY), 'company');
    await p.sub.chooseStockType('Common');
    const list = (process.env.TRANSFER_TRY || '4,9,10,6').split(',');
    for (const [i, c] of list.entries()) {
      if (i > 0) { await p.form.getByRole('button', { name: 'Add source certificate' }).click(); await page.waitForTimeout(800); }
      await p.typeAt(p.form.getByRole('textbox', { name: 'Certificate number' }).last(), c);
      await p.sub.blur();
      await page.waitForTimeout(2500);
    }
    console.log(`ROWS: ${(await p.form.getByRole('row').evaluateAll((els) => els.map((e) => (e.textContent || '').replace(/\s+/g, ' ').trim()))).join('\n')}`);
    await p.form.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.waitForTimeout(1500);
    const { StockholdersPage } = await import('../pages/MaintenancePage');
    const sp = new StockholdersPage(page);
    await sp.openTab();
    for (const who of [TO, '1028100801']) {
      console.log(`HOLDER ${who}: ${(await sp.viewText(who).catch((e) => `ERR ${String(e).slice(0, 200)}`)).replace(/\s+/g, ' ')}`);
      await dump(page, `L8-holder-${who}`);
      await sp.closeView().catch(() => undefined);
    }
  });

  test('L9 notifications', async ({ page, browser }) => {
    test.setTimeout(900_000);
    for (const role of ['firstApprover', 'secondApprover'] as const) {
      const text = await TransactionPage.notificationsOf(browser, role).catch((e) => `ERR ${String(e).slice(0, 200)}`);
      console.log(`NOTIF ${role}: ${text.split(/\n| {2,}/).filter((l) => /TRF-/.test(l)).join(' || ') || text.slice(0, 600)}`);
    }
    const tp = new TransactionPage(page);
    await tp.openTransactions();
    const text = await tp.notificationsText();
    console.log(`NOTIF user: ${text.split(/\n| {2,}/).filter((l) => /TRF-/.test(l)).join(' || ') || text.slice(0, 600)}`);
  });

  test('L3 user: certificates and holdings', async ({ page }) => {
    test.setTimeout(600_000);
    logApi(page, 'user');
    await gotoTransaction(page, REF);
    const cp = new TransactionPage(page);
    await cp.openTransactions();
    await page.getByRole('button', { name: 'Certificates', exact: true }).first().click();
    await page.waitForTimeout(3000);
    await pageText(page, 'L3-certificates-tab');
    await page.getByRole('button', { name: 'Stockholders', exact: true }).first().click();
    await page.waitForTimeout(3000);
    await pageText(page, 'L3-stockholders-tab');
  });
});

async function gotoTransaction(page: Page, ref: string) {
  const { gotoWithRetry, enableFlutterSemantics } = await import('../helpers/flutter');
  await gotoWithRetry(page, `/transactions/${ref}`);
  await enableFlutterSemantics(page);
  await page.waitForTimeout(4000);
  await pageText(page, `page-${ref}`);
}

test('P4 details: kind state, document remove, cancel, date', async ({ page }, testInfo) => {
  test.setTimeout(600_000);
  logApi(page, 'user');
  const p = new Probe(page);
  await p.open();
  const kindAttrs = async (tag: string) => console.log(`KINDS ${tag}: ${JSON.stringify(await p.form.getByRole('button', { name: /^(Sale|Assignment|Donation|Change of nominee) / }).evaluateAll((els) => els.map((e) => ({ label: e.getAttribute('aria-label'), attrs: [...e.attributes].map((a) => `${a.name}=${a.value}`).join(' '), inner: e.innerHTML.slice(0, 300) }))))}`);
  await kindAttrs('default');
  await p.form.getByRole('button', { name: /^Donation/ }).click();
  await page.waitForTimeout(800);
  await kindAttrs('donation');
  // Date picker
  await p.form.getByRole('button', { name: /^\d{4}-\d{2}-\d{2}$/ }).first().click();
  await page.waitForTimeout(1500);
  await dump(page, 'P4-datepicker', false);
  await allButtons(page, 'datepicker');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(800);
  // Document attach / remove
  const chooser = page.waitForEvent('filechooser', { timeout: 8000 }).catch(() => null);
  await p.form.getByRole('button', { name: 'Upload' }).first().click();
  const fc = await chooser;
  if (fc) await fc.setFiles(await sampleFile(page, testInfo, 'pdf', 'deed-of-transfer.pdf'));
  await page.waitForTimeout(2000);
  await controls(page, 'P4-attached');
  console.log(`DOCS: ${(await p.sub.screenText()).split('\n').filter((l) => /pdf|Supporting|Upload|Remove|Replace/i.test(l)).join(' | ')}`);
  await dump(page, 'P4-attached', false);
  const rm = p.form.getByRole('button', { name: /^(Remove|Delete)/ }).last();
  await rm.click().catch(() => undefined);
  await page.waitForTimeout(1000);
  console.log(`DOCS after remove: ${(await p.sub.screenText()).split('\n').filter((l) => /pdf|Supporting|Upload/i.test(l)).join(' | ')}`);
  // Cancel with data
  await p.typeAhead(p.tb(0), COMPANY, new RegExp(COMPANY), 'company');
  await p.typeAt(p.tb(1), 'SRF-CANCEL');
  await p.form.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.waitForTimeout(1500);
  await dump(page, 'P4-cancel');
  await allButtons(page, 'after-cancel');
  console.log(`URL after cancel: ${page.url()}`);
});

test('P3 shares to transfer entry', async ({ page }) => {
  test.setTimeout(600_000);
  logApi(page, 'user');
  const p = new Probe(page);
  await p.open();
  await p.typeAhead(p.tb(0), COMPANY, new RegExp(COMPANY), 'company');
  await p.sub.chooseStockType('Common');
  const certBox = p.form.getByRole('textbox', { name: 'Certificate number' }).first();
  await p.sub.type(certBox, CERT, false);
  await p.sub.blur();
  await page.waitForTimeout(2500);
  const focused = () => page.evaluate(() => { const e = document.activeElement as HTMLInputElement | null; return `${e?.tagName} label=${e?.getAttribute('aria-label')} value=${e?.value}`; });
  const row = p.form.getByRole('row').nth(1);
  console.log(`ROW textboxes: ${JSON.stringify(await row.getByRole('textbox').evaluateAll((els) => els.map((e) => `${e.getAttribute('aria-label')}=${(e as HTMLInputElement).value}`)))}`);
  // A: Tab from the certificate field.
  await p.typeAt(certBox, CERT);
  console.log(`A after Tab from cert: ${await focused()}`);
  await page.keyboard.type('300', { delay: 60 });
  await page.waitForTimeout(800);
  console.log(`A typed: ${await focused()}`);
  await page.keyboard.press('Tab');
  await page.waitForTimeout(1500);
  await dump(page, 'A-tab-from-cert', false);
  console.log(`A screen: ${(await p.sub.screenText()).split('\n').filter((l) => /Total to transfer|Remaining|balance|share count|exceed|\d{3}/i.test(l)).join(' | ')}`);
  // B: the shares cell (column 4) of the row, clicked at its position.
  const cell = row.getByRole('cell').nth(3);
  const b = await cell.boundingBox();
  console.log(`B cell box ${JSON.stringify(b)}`);
  if (b) {
    await page.mouse.click(b.x + b.width / 2, b.y + 20);
    await page.waitForTimeout(600);
    console.log(`B focused: ${await focused()}`);
    await page.keyboard.press('Control+A');
    await page.keyboard.type('1500', { delay: 60 });
    await page.keyboard.press('Tab');
    await page.waitForTimeout(1500);
    await dump(page, 'B-cell-click', false);
    console.log(`B screen: ${(await p.sub.screenText()).split('\n').filter((l) => /Total to transfer|Remaining|balance|share count|exceed|\d{3}/i.test(l)).join(' | ')}`);
  }
  await p.save('B-too-many');
  console.log(`B save screen: ${(await p.sub.screenText()).split('\n').filter((l) => /Total|Remaining|balance|share|exceed|transferee|Choose|Enter/i.test(l)).join(' | ')}`);
});

test('P2 fill the transfer form', async ({ page }, testInfo) => {
  test.setTimeout(900_000);
  logApi(page, 'user');
  const p = new Probe(page);
  await p.open();
  await p.save('empty');
  console.log(`SCREEN after empty save:\n${await p.sub.screenText()}`);

  // Company
  await p.typeAhead(p.tb(0), COMPANY, new RegExp(COMPANY), 'company');
  await dump(page, 'company-picked');
  await controls(page, 'company-picked');

  // Stock type
  const stock = await p.sub.controlUnder(/^Stock type/).catch(() => null);
  if (stock) {
    console.log(`STOCK TYPE options: ${JSON.stringify(await p.sub.optionsOf(stock))}`);
    await p.sub.chooseStockType('Common').catch((e) => console.log(`STOCK pick: ${String(e).slice(0, 200)}`));
  } else console.log('NO stock type control');
  console.log(`PAR VALUE: ${await p.sub.valueUnder(/^Par value$/)}`);
  await controls(page, 'stock-picked');

  // Kinds: what changes in Documents to upload?
  for (const kind of ['Assignment', 'Donation', 'Change of nominee', 'Sale']) {
    await p.form.getByRole('button', { name: new RegExp(`^${kind}`) }).click();
    await page.waitForTimeout(800);
    const docs = (await p.sub.screenText()).split('\n');
    const at = docs.findIndex((l) => /^Documents to upload/.test(l));
    console.log(`KIND ${kind}: ${docs.slice(at, at + 6).join(' | ')}`);
  }

  // Source certificate
  const certBox = p.form.getByRole('textbox', { name: 'Certificate number' }).first();
  await p.typeAhead(certBox, CERT, new RegExp(`^(Cert(ificate)?\\s*(No\\.?|#)?\\s*)?0*${CERT}\\b`, 'i'), 'cert');
  await dump(page, 'cert-picked');
  console.log(`SCREEN after cert:\n${await p.sub.screenText()}`);
  await controls(page, 'cert-picked');

  // Shares to transfer: too many, then half.
  const shares = p.form.getByRole('row').nth(1).getByRole('cell').nth(3);
  await p.typeAt(shares, '99999999');
  await dump(page, 'shares-too-many');
  await p.save('too-many');
  console.log(`SCREEN after too-many save:\n${await p.sub.screenText()}`);
  await p.typeAt(shares, '0');
  await p.save('zero');
  await p.typeAt(shares, '100');
  await dump(page, 'shares-100');

  // Transferee
  const trBox = p.form.getByRole('textbox', { name: 'Type stockholder code or name' }).first();
  await p.typeAhead(trBox, TO, new RegExp(TO), 'transferee');
  const recv = p.form.getByRole('row').filter({ hasText: 'Assigned at printing' }).first().getByRole('textbox').last();
  await p.typeAt(recv, '60');
  await dump(page, 'transferee-60');
  console.log(`SCREEN under-allocated:\n${await p.sub.screenText()}`);
  await p.save('under-allocated');
  await p.typeAt(recv, '160');
  await p.save('over-allocated');
  console.log(`SCREEN over-allocated:\n${await p.sub.screenText()}`);
  await p.typeAt(recv, '100');
  await dump(page, 'allocated');
  console.log(`SCREEN allocated:\n${await p.sub.screenText()}`);

  const rows = async (tag: string) => console.log(`ROWS ${tag}:\n${(await p.form.getByRole('row').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').replace(/\s+/g, ' ').trim()))).join('\n')}\nADD TRANSFEREE disabled=${await p.form.getByRole('button', { name: 'Add transferee' }).getAttribute('aria-disabled')}\n${(await p.sub.screenText()).split('\n').filter((l) => /Multiple|Distribute|Balance reissued|Shares to transfer \d|must|cannot|already|duplicate|not /i.test(l)).join(' | ')}`);
  // Second source row: which certificates are accepted (other holders, voided, printed-not-posted, pending void)?
  await p.form.getByRole('button', { name: 'Add source certificate' }).click();
  await page.waitForTimeout(1000);
  const cert2 = p.form.getByRole('textbox', { name: 'Certificate number' }).last();
  for (const c of (process.env.TRANSFER_TRY || '1,3,4,5,6,7,8,99,2').split(',')) {
    await p.typeAt(cert2, c);
    await p.sub.blur();
    await page.waitForTimeout(2000);
    await rows(`second cert ${c}`);
  }
  await dump(page, 'second-cert-dup');
  // Remove the second row: back to one certificate.
  await p.form.getByRole('row').nth(2).getByRole('button', { name: 'Remove' }).click().catch((e) => console.log(`REMOVE: ${String(e).slice(0, 200)}`));
  await page.waitForTimeout(1000);
  await rows('after remove');
  // Split over two transferees.
  await p.form.getByRole('button', { name: 'Add transferee' }).click().catch((e) => console.log(`ADD TRANSFEREE: ${String(e).slice(0, 200)}`));
  await page.waitForTimeout(1000);
  await p.typeAt(recv, '60');
  await p.typeAhead(p.form.getByRole('textbox', { name: 'Type stockholder code or name' }).last(), TO2, new RegExp(TO2), 'transferee2');
  await rows('transferee2 = transferor');
  await p.typeAhead(p.form.getByRole('textbox', { name: 'Type stockholder code or name' }).last(), process.env.TRANSFER_TO3 || '1019165647', /1019165647/, 'transferee3');
  const recv2 = p.form.getByRole('row').filter({ hasText: 'Assigned at printing' }).last().getByRole('textbox').last();
  await p.typeAt(recv2, '40');
  await dump(page, 'two-transferees');
  await rows('two transferees');
  // Same transferee twice
  await p.form.getByRole('button', { name: 'Add transferee' }).click().catch(() => undefined);
  await page.waitForTimeout(800);
  await p.typeAhead(p.form.getByRole('textbox', { name: 'Type stockholder code or name' }).last(), TO, new RegExp(TO), 'transferee-dup');
  await rows('same transferee twice');
  await p.form.getByRole('row').filter({ hasText: 'Assigned at printing' }).last().getByRole('button', { name: 'Remove' }).click().catch(() => undefined);
  await page.waitForTimeout(800);
  await rows('dup transferee removed');

  // Document upload
  const upload = p.form.getByRole('button', { name: 'Upload' }).first();
  const chooser = page.waitForEvent('filechooser', { timeout: 8000 }).catch(() => null);
  await upload.click();
  const fc = await chooser;
  if (fc) await fc.setFiles(await sampleFile(page, testInfo, 'pdf', 'deed-of-transfer.pdf'));
  else { await dump(page, 'upload-dialog'); await allButtons(page, 'upload-dialog'); }
  await page.waitForTimeout(2000);
  await dump(page, 'uploaded');
  console.log(`SCREEN final:\n${await p.sub.screenText()}`);

  if (process.env.TRANSFER_SUBMIT) await p.save('valid');
  else await p.form.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.waitForTimeout(2000);
  await dump(page, 'end');
});
