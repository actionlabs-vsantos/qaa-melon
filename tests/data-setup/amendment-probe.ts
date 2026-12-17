import fs from 'node:fs';
import { test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { USER_STATE } from '../helpers/roles';
import { TransactionPage } from '../pages/TransactionPage';
import { ownTxData } from '../helpers/reusableTxData';

// TEMPORARY discovery probe for STS-34 (TR-009/TR-010 Company Amendment): where the Amendment form is in Dev, its
// fields, field rules per Amendment Type, the document upload, the list and the History.
// Run: npx playwright test -c playwright.amendment-probe.config.ts -g "<title>"

const OUT = 'C:/Users/v.santos/AppData/Local/Temp/amendment-probe';
fs.mkdirSync(OUT, { recursive: true });

function logApi(page: Page, tag: string) {
  page.on('response', async (r) => {
    const u = r.url();
    if (!/\/api\//.test(u) || /notifications|auth\/session|\.js$/.test(u)) return;
    const body = r.request().method() !== 'GET' ? ` REQ=${(r.request().postData() ?? '').slice(0, 1500)}` : '';
    const max = /amend|compan/.test(u) ? 6000 : 800;
    console.log(`[${tag}] API ${r.request().method()} ${u} ${r.status()}${body} RES=${(await r.text().catch(() => '')).slice(0, max)}`);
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

async function warmUp(page: Page) {
  page.on('pageerror', (e) => console.log(`PAGEERROR ${String(e).slice(0, 300)}`));
  await page.goto('/', { timeout: 240_000 });
  await page.locator('flt-semantics-placeholder').waitFor({ state: 'attached', timeout: 240_000 });
}

const menuItems = (page: Page) => page.getByRole('menuitem').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()));
const allButtons = (page: Page) => page.getByRole('button').evaluateAll((els) => els.map((e) => `${(e.getAttribute('aria-label') || e.textContent || '').trim().replace(/\s+/g, ' ')}${e.getAttribute('aria-disabled') === 'true' ? ' [disabled]' : ''}`).filter((t) => t.length > 0));
const fields = (page: Page) => page.locator('input, textarea, [role=textbox], [role=combobox]').evaluateAll((els) => els.map((e) => `${e.tagName}/${e.getAttribute('role')}: label=${e.getAttribute('aria-label')} value=${(e as HTMLInputElement).value ?? ''} disabled=${e.getAttribute('aria-disabled') ?? (e as HTMLInputElement).disabled} ro=${e.getAttribute('aria-readonly') ?? (e as HTMLInputElement).readOnly}`));
const dialogText = async (page: Page) => (await page.getByRole('dialog').last().innerText().catch(() => '')) || (await page.locator('flt-semantics-host, body').first().innerText().catch(() => ''));

/** Clicks the dialog header (takes the focus off a field so Flutter draws suggestions as buttons). */
async function header(page: Page) {
  await page.keyboard.press('Escape').catch(() => undefined);
  const box = await page.getByRole('dialog').last().boundingBox();
  if (box) await page.mouse.click(box.x + box.width / 2, box.y + 30);
  await page.waitForTimeout(1500);
}
async function typeIn(page: Page, field: ReturnType<Page['getByRole']>, text: string) {
  await field.scrollIntoViewIfNeeded().catch(() => undefined);
  const b = (await field.boundingBox())!;
  await page.mouse.click(b.x + b.width / 3, b.y + b.height / 2);
  await page.waitForTimeout(400);
  await page.keyboard.press('Control+A');
  await page.keyboard.type(text, { delay: 50 });
  await page.waitForTimeout(2000);
}

async function dump(page: Page, tag: string) {
  console.log(`BUTTONS ${tag}: ${JSON.stringify(await allButtons(page))}`);
  console.log(`FIELDS ${tag}: ${JSON.stringify(await fields(page), null, 1)}`);
  console.log(`TEXT ${tag}:\n${(await dialogText(page)).slice(0, 5000)}`);
}

test.describe.configure({ mode: 'serial' });
test.use({ storageState: USER_STATE });

const NOISE = /direct-issues\?|subscriptions\?|transfers\?|\/api\/transactions$|stocktypes$|audit\/navigation/;
function logApiQuiet(page: Page, tag: string) {
  page.on('response', async (r) => {
    const u = r.url();
    if (!/\/api\//.test(u) || NOISE.test(u) || /notifications|auth\/session/.test(u)) return;
    const body = r.request().method() !== 'GET' ? ` REQ=${(r.request().postData() ?? '').slice(0, 2000)}` : '';
    console.log(`[${tag}] API ${r.request().method()} ${u} ${r.status()}${body} RES=${(await r.text().catch(() => '')).slice(0, 4000)}`);
  });
}
const checkboxes = (page: Page) => page.getByRole('checkbox').evaluateAll((els) => els.map((e) => `${(e.getAttribute('aria-label') || e.textContent || '').trim()} checked=${e.getAttribute('aria-checked')} disabled=${e.getAttribute('aria-disabled')}`));
const formText = async (page: Page) => (await page.getByRole('dialog').last().innerText().catch(() => '')).replace(/\n/g, ' | ');
const inputs = (page: Page) => page.locator('input, textarea').evaluateAll((els) => els.map((e) => `[${e.getAttribute('aria-label')}] value="${(e as HTMLInputElement).value}" disabled=${(e as HTMLInputElement).disabled} ro=${(e as HTMLInputElement).readOnly}`));

async function openAmendment(page: Page) {
  const tp = new TransactionPage(page);
  await tp.openTransactions();
  await tp.addTransaction.click();
  await page.waitForTimeout(1500);
  await page.getByRole('button', { name: /^Companies/ }).last().click();
  await page.waitForTimeout(2500);
  await tp.typeOption('Amendment').click();
  await page.waitForTimeout(3000);
  return tp;
}

async function pickCompany(page: Page, company: string, shot: (n: string) => Promise<void>) {
  await page.getByRole('button', { name: 'Search and Select' }).click();
  await page.waitForTimeout(2000);
  await shot('company-open');
  console.log(`COMPANY OPEN buttons: ${JSON.stringify((await allButtons(page)).slice(0, 60))} menu=${JSON.stringify((await menuItems(page)).slice(0, 30))} inputs=${JSON.stringify(await inputs(page))}`);
  await page.keyboard.type(company, { delay: 50 });
  await page.waitForTimeout(2500);
  await shot('company-typed');
  console.log(`COMPANY TYPED buttons: ${JSON.stringify((await allButtons(page)).filter((t) => /TESTCO|·/.test(t)).slice(0, 30))} menu=${JSON.stringify((await menuItems(page)).slice(0, 30))} inputs=${JSON.stringify(await inputs(page))}`);
  const re = new RegExp(company);
  const opt = page.getByRole('menuitem', { name: re }).or(page.getByRole('option', { name: re })).or(page.getByRole('button', { name: re })).last();
  await opt.click({ timeout: 10_000 }).catch((e) => console.log(`COMPANY PICK ERR ${String(e).slice(0, 200)}`));
  await page.waitForTimeout(3000);
}

test('amendment fill', async ({ page }) => {
  test.setTimeout(900_000);
  logApiQuiet(page, 'user');
  const shot = shooter(page, 'fill');
  await warmUp(page);
  await openAmendment(page);
  console.log(`CHECKBOXES start: ${JSON.stringify(await checkboxes(page))}`);
  // tick a type before a company?
  await page.getByRole('checkbox').nth(0).click().catch((e) => console.log(`TICK no company ERR ${String(e).slice(0, 150)}`));
  await page.waitForTimeout(1500);
  console.log(`NO COMPANY + name ticked: ${JSON.stringify(await checkboxes(page))} inputs=${JSON.stringify(await inputs(page))}`);
  await shot('ticked-no-company');
  await page.getByRole('button', { name: 'Reset', exact: true }).click();
  await page.waitForTimeout(2000);
  console.log(`AFTER RESET: ${JSON.stringify(await checkboxes(page))}`);

  const company = process.env.PROBE_COMPANY || ownTxData().company;
  await pickCompany(page, company, shot);
  await shot('company-picked');
  console.log(`AFTER COMPANY text: ${await formText(page)}`);
  console.log(`AFTER COMPANY inputs: ${JSON.stringify(await inputs(page))}`);
  console.log(`AFTER COMPANY buttons: ${JSON.stringify(await allButtons(page))}`);

  const TYPES = ['Company name', 'Company Address', 'Company Shares'];
  const box = (t: string) => page.getByRole('checkbox').nth(TYPES.indexOf(t));
  for (const t of TYPES) {
    await box(t).click();
    await page.waitForTimeout(2000);
    await shot(`ticked-${t}`);
    console.log(`TICKED ${t}: boxes=${JSON.stringify(await checkboxes(page))}`);
    console.log(`TICKED ${t}: inputs=${JSON.stringify(await inputs(page))}`);
    console.log(`TICKED ${t}: buttons=${JSON.stringify(await allButtons(page))}`);
    console.log(`TICKED ${t}: text=${(await formText(page)).replace(/^.*Company information/, 'Company information').replace(/Documents to upload.*$/, '')}`);
    await box(t).click();
    await page.waitForTimeout(1200);
  }
  // all three at once
  for (const t of TYPES) { await box(t).click(); await page.waitForTimeout(1000); }
  console.log(`ALL TICKED: boxes=${JSON.stringify(await checkboxes(page))} inputs=${JSON.stringify(await inputs(page))}`);
  // stock type selector
  const st = page.getByRole('button', { name: /stock type|Select a stock|Select stock/i }).first();
  console.log(`STOCK TYPE btn visible=${await st.isVisible().catch(() => false)} ${await st.ariaSnapshot().catch(() => '')}`);
  if (await st.isVisible().catch(() => false)) {
    await st.click();
    await page.waitForTimeout(1500);
    await shot('stock-type-open');
    console.log(`STOCK TYPE MENU: ${JSON.stringify(await menuItems(page))}`);
    const first = page.getByRole('menuitem').first();
    if (await first.isVisible().catch(() => false)) { await first.click(); await page.waitForTimeout(2500); }
    await shot('stock-type-picked');
    console.log(`STOCK PICKED inputs=${JSON.stringify(await inputs(page))}`);
  }
  const dbox = await page.getByRole('dialog').last().boundingBox();
  if (dbox) { await page.mouse.move(dbox.x + dbox.width / 2, dbox.y + dbox.height / 2); for (let i = 0; i < 8; i++) { await page.mouse.wheel(0, 400); await page.waitForTimeout(300); } }
  await shot('bottom');
  console.log(`BOTTOM text: ${await formText(page)}`);

  // Reset after filling
  await page.getByRole('button', { name: 'Reset', exact: true }).click();
  await page.waitForTimeout(2500);
  await shot('after-reset');
  console.log(`AFTER RESET 2 text: ${await formText(page)}`);
  console.log(`AFTER RESET 2 inputs=${JSON.stringify(await inputs(page))} boxes=${JSON.stringify(await checkboxes(page))}`);
});

const SUBMIT_FILE = `${OUT}/submitted.json`;
const pdf = (name: string) => {
  const f = `${OUT}/${name}`;
  fs.writeFileSync(f, '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Count 0/Kids[]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');
  return f;
};

test('amendment submit', async ({ page }) => {
  test.setTimeout(900_000);
  logApiQuiet(page, 'user');
  const shot = shooter(page, 'submit');
  await warmUp(page);
  await openAmendment(page);
  const company = process.env.PROBE_COMPANY || 'TESTCO10151701';
  await pickCompany(page, company, shot);
  const stamp = new Date().toISOString().slice(5, 16).replace(/\D/g, '');
  const add = page.getByRole('button', { name: 'Add', exact: true });
  const addState = async (tag: string) => console.log(`ADD ${tag}: enabled=${await add.isEnabled().catch(() => '?')} aria-disabled=${await add.getAttribute('aria-disabled').catch(() => '?')}`);
  await addState('company only');
  const types = (process.env.PROBE_TICK || '0,1').split(',').map(Number);
  for (const i of types) { await page.getByRole('checkbox').nth(i).click(); await page.waitForTimeout(1200); }
  await addState('types ticked');
  const name = `Bayside Trading Corp AMD${stamp}`;
  const address = `Unit 12-B, AMD${stamp} Tower, 123 Rizal St. corner Ortigas Ave., Brgy. San Antonio, Pasig City 1605`;
  if (types.includes(0)) await typeIn(page, page.getByRole('textbox', { name: 'Enter amended company name' }), name);
  if (types.includes(1)) await typeIn(page, page.getByRole('textbox', { name: 'Enter amended address' }), address);
  await typeIn(page, page.getByRole('textbox', { name: 'Enter remarks or SEC approval references' }), `Probe STS-34 SEC approval ${stamp}`);
  await header(page);
  await shot('filled');
  console.log(`INPUTS filled: ${JSON.stringify(await inputs(page))}`);
  const docs = ['amended-articles.pdf', 'amended-by-laws.pdf', 'endorsed-certificates.pdf', 'government-ids.pdf', 'sec-approved-amendment.pdf'];
  for (let i = 0; i < docs.length; i++) {
    const chooser = page.waitForEvent('filechooser', { timeout: 10_000 }).catch(() => null);
    await page.getByRole('button', { name: 'Upload', exact: true }).first().click();
    const fc = await chooser;
    if (fc) await fc.setFiles(pdf(docs[i])); else console.log(`NO FILECHOOSER ${i}`);
    await page.waitForTimeout(2500);
    await addState(`${i + 1} docs`);
    console.log(`BANNER ${i + 1}: ${(await formText(page)).slice(0, 220)}`);
  }
  await shot('uploaded');
  console.log(`BUTTONS uploaded: ${JSON.stringify(await allButtons(page))}`);
  console.log(`DOCS text: ${(await formText(page)).replace(/^.*Documents to upload/, 'Documents to upload').replace(/History.*$/, '')}`);
  if (!process.env.PROBE_SUBMIT) return;
  const saved = page.waitForResponse((r) => r.request().method() === 'POST' && /amendments/.test(r.url()), { timeout: 30_000 }).catch(() => null);
  await add.click();
  await page.waitForTimeout(1500);
  await shot('after-add-click');
  console.log(`AFTER ADD: ${(await page.locator('body').innerText().catch(() => '')).replace(/\n/g, ' | ').slice(0, 1500)}`);
  const confirm = page.getByRole('alertdialog').or(page.getByRole('dialog')).last().getByRole('button', { name: /^(Add|Submit|Confirm|Yes)/i }).last();
  if (!(await saved.then(() => true).catch(() => false)) && (await confirm.isVisible().catch(() => false))) await confirm.click();
  const res = await saved;
  const body = res ? await res.text() : '';
  console.log(`SUBMIT ${res?.status()} ${body.slice(0, 3000)}`);
  await page.waitForTimeout(4000);
  await shot('after-add');
  const ref = body.match(/AMD-\d+/)?.[0] ?? '';
  fs.writeFileSync(SUBMIT_FILE, JSON.stringify({ ref, company, name, address, body }, null, 1));
  await new TransactionPage(page).openTransactions();
  await shot('transactions');
  console.log(`TX PAGE BUTTONS: ${JSON.stringify(await allButtons(page))}`);
  const companiesTab = page.getByRole('button', { name: 'Companies', exact: true }).first();
  if (await companiesTab.isVisible().catch(() => false)) { await companiesTab.click(); await page.waitForTimeout(2500); }
  const chip = page.getByRole('button', { name: /^Amendment/ }).first();
  if (await chip.isVisible().catch(() => false)) { await chip.click(); await page.waitForTimeout(2500); }
  await shot('amendment-list');
  console.log(`LIST TEXT: ${(await page.locator('body').innerText().catch(() => '')).replace(/\n/g, ' | ').slice(0, 3000)}`);
  if (ref) {
    const { gotoWithRetry, enableFlutterSemantics } = await import('../helpers/flutter');
    await gotoWithRetry(page, `/transactions/${ref}`);
    await enableFlutterSemantics(page);
    await page.waitForTimeout(5000);
    await shot('tx-page');
    console.log(`TX ${ref} BUTTONS: ${JSON.stringify(await allButtons(page))}`);
    console.log(`TX ${ref} TEXT: ${(await page.locator('body').innerText().catch(() => '')).replace(/\n/g, ' | ').slice(0, 3000)}`);
  }
});

test('amendment approval', async ({ browser }) => {
  test.setTimeout(900_000);
  const { ref, company } = JSON.parse(fs.readFileSync(SUBMIT_FILE, 'utf8')) as { ref: string; company: string };
  console.log(`REF ${ref}`);
  const { openAsRole } = await import('../helpers/roles');
  const { gotoWithRetry, enableFlutterSemantics } = await import('../helpers/flutter');
  const roles = (process.env.PROBE_ROLES || 'firstApprover,secondApprover,user').split(',') as ('user' | 'firstApprover' | 'secondApprover')[];
  for (const role of roles) {
    const { page, close } = await openAsRole(browser, role);
    logApiQuiet(page, role);
    const shot = shooter(page, `appr-${role}-${Date.now() % 100000}`);
    const tp = new TransactionPage(page);
    await tp.openTransactions();
    await gotoWithRetry(page, `/transactions/${ref}`);
    await enableFlutterSemantics(page);
    await page.waitForTimeout(5000);
    await shot('tx-page');
    const btns = await allButtons(page);
    console.log(`[${role}] TX BUTTONS: ${JSON.stringify(btns)}`);
    console.log(`[${role}] TX TEXT: ${(await page.locator('body').innerText().catch(() => '')).replace(/\n/g, ' | ').slice(0, 2500)}`);
    const approve = page.getByRole('button', { name: /^(Approve|Endorse)$/ }).last();
    if (role !== 'user' && process.env.PROBE_APPROVE && (await approve.isVisible().catch(() => false))) {
      const decided = page.waitForResponse((r) => r.request().method() !== 'GET' && r.url().includes(ref), { timeout: 30_000 }).catch(() => null);
      await approve.click();
      await page.waitForTimeout(2000);
      await shot('approve-dialog');
      const ad = page.getByRole('alertdialog').or(page.getByRole('dialog')).last();
      console.log(`[${role}] APPROVE DIALOG: ${(await ad.innerText().catch(() => '')).replace(/\n/g, ' | ')}`);
      const ok = ad.getByRole('button', { name: /^(Approve|Endorse|Confirm|Yes)/ }).last();
      if (await ok.isVisible().catch(() => false)) await ok.click();
      const dr = await decided;
      console.log(`[${role}] APPROVE REPLY ${dr?.status()} ${(await dr?.text().catch(() => ''))?.slice(0, 3000)}`);
      await gotoWithRetry(page, `/transactions/${ref}`);
      await enableFlutterSemantics(page);
      await page.waitForTimeout(5000);
      await shot('after-approve');
      console.log(`[${role}] AFTER APPROVE BUTTONS: ${JSON.stringify(await allButtons(page))}`);
      console.log(`[${role}] AFTER APPROVE TEXT: ${(await page.locator('body').innerText().catch(() => '')).replace(/\n/g, ' | ').slice(0, 2500)}`);
      const post = page.getByRole('button', { name: /^(Post|Mark printed)/ }).first();
      if (process.env.PROBE_POST && (await post.isVisible().catch(() => false))) {
        const r = page.waitForResponse((x) => x.request().method() === 'POST' && x.url().includes(ref), { timeout: 30_000 }).catch(() => null);
        await post.click();
        await page.waitForTimeout(1500);
        const c = page.getByRole('alertdialog').or(page.getByRole('dialog')).last().getByRole('button', { name: /^(Post|Confirm|Yes)/i }).last();
        if (await c.isVisible().catch(() => false)) await c.click();
        console.log(`[${role}] POST ${(await r)?.status()} ${(await (await r)?.text().catch(() => ''))?.slice(0, 2000)}`);
      }
    }
    if (role === 'user') {
      const req = await page.waitForRequest((r) => /\/api\//.test(r.url()) && !!r.headers().authorization, { timeout: 60_000 }).catch(() => null);
      if (!req) { await tp.openTransactions(); }
      const r2 = req ?? (await page.waitForRequest((r) => /\/api\//.test(r.url()) && !!r.headers().authorization, { timeout: 60_000 }));
      const base = r2.url().replace(/\/api\/.*/, '/api');
      const headers = { authorization: r2.headers().authorization };
      for (const q of [`transactions/company-amendments/history/${company}`, `transactions/company-amendments/${ref}`, `companies/${company}`, `companies?status=ACTIVE&page=0&size=100&sort=name&direction=asc&q=${company}`]) {
        const res = await page.request.get(`${base}/${q}`, { headers });
        console.log(`LOOKUP ${q} ${res.status()} ${(await res.text()).slice(0, 3000)}`);
      }
      await openAmendment(page);
      await pickCompany(page, company, shot);
      const dbox = await page.getByRole('dialog').last().boundingBox();
      if (dbox) { await page.mouse.move(dbox.x + dbox.width / 2, dbox.y + dbox.height / 2); for (let i = 0; i < 10; i++) { await page.mouse.wheel(0, 400); await page.waitForTimeout(300); } }
      await shot('history');
      console.log(`HISTORY TEXT: ${(await formText(page)).replace(/^.*History/, 'History')}`);
    }
    await close();
  }
});

test('amendment history', async ({ page }) => {
  test.setTimeout(600_000);
  logApiQuiet(page, 'user');
  const shot = shooter(page, 'hist');
  await warmUp(page);
  const { ref, company } = JSON.parse(fs.readFileSync(SUBMIT_FILE, 'utf8')) as { ref: string; company: string };
  const seen = page.waitForRequest((r) => /\/api\//.test(r.url()) && !!r.headers().authorization, { timeout: 60_000 });
  await openAmendment(page);
  const req = await seen;
  const base = req.url().replace(/\/api\/.*/, '/api');
  const headers = { authorization: req.headers().authorization };
  for (const q of [`transactions/company-amendments/history/${company}`, `transactions/company-amendments?page=0&size=20`, `transactions/company-amendments`, `transactions/${ref}`, `transactions/company-amendments/${ref}/documents`, `transactions/company-amendments/next-number`]) {
    const res = await page.request.get(`${base}/${q}`, { headers });
    console.log(`LOOKUP ${q} ${res.status()} ${(await res.text()).slice(0, 3000)}`);
  }
  // company menu: open it and list what it offers
  await page.getByRole('button', { name: 'Search and Select' }).click();
  await page.waitForTimeout(2000);
  const items = await menuItems(page);
  console.log(`COMPANY MENU (${items.length}): ${JSON.stringify(items.filter((t) => /TESTCO|Bayside/.test(t)))}`);
  const opt = page.getByRole('menuitem', { name: new RegExp(`^${company} `) }).first();
  const firstBox = await page.getByRole('menuitem').first().boundingBox();
  for (let i = 0; i < 40 && !(await opt.isVisible().catch(() => false)); i++) {
    if (firstBox) await page.mouse.move(firstBox.x + 50, firstBox.y + 100);
    await page.mouse.wheel(0, 300);
    await page.waitForTimeout(400);
  }
  console.log(`MENU after scroll: ${JSON.stringify((await menuItems(page)).slice(0, 25))}`);
  await opt.click({ timeout: 10_000 }).catch((e) => console.log(`PICK ERR ${String(e).slice(0, 200)}`));
  await page.waitForTimeout(3000);
  const dbox = await page.getByRole('dialog').last().boundingBox();
  if (dbox) { await page.mouse.move(dbox.x + dbox.width / 2, dbox.y + dbox.height / 2); for (let i = 0; i < 10; i++) { await page.mouse.wheel(0, 400); await page.waitForTimeout(300); } }
  await shot('history');
  console.log(`FORM TEXT: ${await formText(page)}`);
});

async function pickCompanyScrolled(page: Page, company: string) {
  await page.getByRole('button', { name: /^(Search and Select|TESTCO)/ }).first().click();
  await page.waitForTimeout(2000);
  const opt = page.getByRole('menuitem', { name: new RegExp(`^${company} `) }).first();
  const firstBox = await page.getByRole('menuitem').first().boundingBox();
  for (let i = 0; i < 40 && !(await opt.isVisible().catch(() => false)); i++) {
    if (firstBox) await page.mouse.move(firstBox.x + 50, firstBox.y + 100);
    await page.mouse.wheel(0, 300);
    await page.waitForTimeout(400);
  }
  await opt.click();
  await page.waitForTimeout(3000);
}
async function uploadAll(page: Page, n = 5) {
  const docs = ['amended-articles.pdf', 'amended-by-laws.pdf', 'endorsed-certificates.pdf', 'government-ids.pdf', 'sec-approved-amendment.pdf'];
  for (let i = 0; i < n; i++) {
    const chooser = page.waitForEvent('filechooser', { timeout: 10_000 }).catch(() => null);
    await page.getByRole('button', { name: 'Upload', exact: true }).first().click();
    const fc = await chooser;
    if (fc) await fc.setFiles(pdf(docs[i]));
    await page.waitForTimeout(2000);
  }
}
/** Clicks Add and reports whether a POST was made and what the form says. */
async function tryAdd(page: Page, tag: string, shot: (n: string) => Promise<void>) {
  let posted = '';
  const h = (r: import('@playwright/test').Response) => { if (r.request().method() === 'POST' && /company-amendments$/.test(r.url())) posted = `${r.status()} ${r.request().postData()?.slice(0, 600)}`; };
  page.on('response', h);
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.waitForTimeout(3000);
  page.off('response', h);
  await shot(`add-${tag}`);
  const open = await page.getByRole('dialog').last().isVisible().catch(() => false);
  console.log(`TRY ADD ${tag}: posted=${posted || 'no'} dialogOpen=${open} text=${open ? (await formText(page)).slice(0, 400) : ''}`);
  const errs = await page.getByText(/required|must|cannot|invalid|exceed|less than|at least/i).allInnerTexts().catch(() => []);
  console.log(`TRY ADD ${tag} messages: ${JSON.stringify(errs.slice(0, 10))}`);
  return !!posted;
}

test('amendment validations', async ({ page }) => {
  test.setTimeout(900_000);
  logApiQuiet(page, 'user');
  const shot = shooter(page, 'val');
  await warmUp(page);
  const company = process.env.PROBE_COMPANY || 'TESTCO10151701';
  await openAmendment(page);
  // 1. nothing at all
  if (await tryAdd(page, 'empty', shot)) return;
  // 2. company + type + name, no documents
  await pickCompanyScrolled(page, company);
  await page.getByRole('checkbox').nth(0).click();
  await page.waitForTimeout(1000);
  await typeIn(page, page.getByRole('textbox', { name: 'Enter amended company name' }), 'Probe no documents');
  await header(page);
  if (await tryAdd(page, 'no-docs', shot)) return;
  // 3. four documents
  await uploadAll(page, 4);
  if (await tryAdd(page, '4-docs', shot)) return;
  // 4. 5 docs but empty amended name
  await uploadAll(page, 1);
  await typeIn(page, page.getByRole('textbox', { name: 'Enter amended company name' }), '');
  await page.keyboard.press('Control+A'); await page.keyboard.press('Delete');
  await header(page);
  if (await tryAdd(page, 'empty-name', shot)) return;
  // 5. 5 docs, no type ticked
  await page.getByRole('checkbox').nth(0).click();
  await page.waitForTimeout(1000);
  if (await tryAdd(page, 'no-type', shot)) return;
  // 6. Company Shares: stock type menu, authorized below issued
  await page.getByRole('checkbox').nth(2).click();
  await page.waitForTimeout(1500);
  const st = page.getByRole('button', { name: /^Test Common|^Common|^Redeemable|^Preferred/ }).first();
  console.log(`STOCK TYPE BTN: ${await st.getAttribute('aria-label').catch(() => '')} ${await st.innerText().catch(() => '')}`);
  await st.click().catch(() => undefined);
  await page.waitForTimeout(1500);
  console.log(`STOCK TYPE MENU: ${JSON.stringify(await menuItems(page))}`);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(800);
  const nums = page.locator('input:not([aria-label])');
  console.log(`SHARES inputs=${JSON.stringify(await inputs(page))}`);
  console.log(`SHARES text=${(await formText(page)).replace(/^.*Company shares information/, '').replace(/Documents to upload.*$/, '')}`);
  const fillNum = async (i: number, v: string) => { const b = (await nums.nth(i).boundingBox())!; await page.mouse.click(b.x + 40, b.y + b.height / 2); await page.keyboard.press('Control+A'); await page.keyboard.type(v, { delay: 40 }); await page.waitForTimeout(800); };
  await fillNum(0, '1');
  await fillNum(1, '2');
  await header(page);
  console.log(`SHARES after 1: text=${(await formText(page)).replace(/^.*Company shares information/, '').replace(/Documents to upload.*$/, '')}`);
  if (await tryAdd(page, 'auth-below-issued', shot)) return;
  if (!process.env.PROBE_SUBMIT) return;
  await fillNum(0, '1003000');
  await fillNum(1, '2');
  await header(page);
  console.log(`SHARES valid: text=${(await formText(page)).replace(/^.*Company shares information/, '').replace(/Documents to upload.*$/, '')}`);
  await tryAdd(page, 'shares-valid', shot);
});

test('amendment statuses', async ({ page }) => {
  test.setTimeout(300_000);
  await warmUp(page);
  const seen = page.waitForRequest((r) => /\/api\//.test(r.url()) && !!r.headers().authorization, { timeout: 60_000 });
  await new TransactionPage(page).openTransactions();
  const req = await seen;
  const base = req.url().replace(/\/api\/.*/, '/api');
  const headers = { authorization: req.headers().authorization };
  for (let i = 1; i <= Number(process.env.PROBE_MAX || 16); i++) {
    const ref = `AMD-${String(i).padStart(6, '0')}`;
    const res = await page.request.get(`${base}/transactions/${ref}`, { headers });
    const t = await res.json().catch(() => ({})) as { status?: string; approvals?: Array<{ level: number; decision: string; actorName: string }>; remarks?: string };
    console.log(`STATUS ${ref} ${res.status()} ${t.status} approvals=${JSON.stringify((t.approvals ?? []).map((a) => `${a.level}:${a.decision}:${a.actorName}`))} remarks=${t.remarks}`);
  }
  for (let i = 1; i <= Number(process.env.PROBE_MAX || 16); i++) {
    const ref = `AMD-${String(i).padStart(6, '0')}`;
    const res = await page.request.get(`${base}/transactions/company-amendments/${ref}`, { headers });
    console.log(`RECORD ${ref} ${res.status()} ${(await res.text()).slice(0, 400)}`);
  }
  const c = await page.request.get(`${base}/companies?status=ACTIVE&page=0&size=100&sort=name&direction=asc&q=TESTCO10151701`, { headers });
  console.log(`COMPANY ${(await c.text()).slice(0, 600)}`);
  const sc = await page.request.get(`${base}/companies/TESTCO10151701/share-classes`, { headers });
  console.log(`SHARES ${(await sc.text()).slice(0, 1500)}`);
  const h = await page.request.get(`${base}/transactions/company-amendments/history/TESTCO10151701`, { headers });
  console.log(`HISTORY ${(await h.text()).slice(0, 6000)}`);
});

test('amendment form', async ({ page }) => {
  test.setTimeout(900_000);
  logApi(page, 'user');
  const shot = shooter(page, 'form');
  await warmUp(page);
  const tp = new TransactionPage(page);
  await tp.openTransactions();
  await shot('transactions');
  console.log(`TX PAGE BUTTONS: ${JSON.stringify(await allButtons(page))}`);
  await tp.addTransaction.click();
  await page.waitForTimeout(2000);
  await shot('add-menu');
  console.log(`MENU: ${JSON.stringify(await menuItems(page))} BUTTONS: ${JSON.stringify(await allButtons(page))}`);
  await page.getByRole('menuitem', { name: /^Companies/ }).or(page.getByRole('button', { name: /^Companies/ })).last().click();
  await page.waitForTimeout(3000);
  await shot('companies-form');
  await dump(page, 'companies');
  const tab = tp.typeOption('Amendment');
  console.log(`AMENDMENT OPTION visible=${await tab.isVisible().catch(() => false)} ${await tab.ariaSnapshot().catch(() => '')}`);
  if (!(await tab.isVisible().catch(() => false))) return;
  await tab.click();
  await page.waitForTimeout(3000);
  await shot('amendment-form');
  await dump(page, 'amendment');

  const company = process.env.PROBE_COMPANY || ownTxData().company;
  const code = page.getByRole('textbox', { name: /company/i }).first();
  console.log(`COMPANY FIELD: ${await code.ariaSnapshot().catch((e) => `ERR ${e}`)}`);
  await typeIn(page, code, company).catch((e) => console.log(`COMPANY TYPE ERR ${String(e).slice(0, 200)}`));
  for (let i = 0; i < 3 && !(await page.getByRole('button', { name: new RegExp(company) }).count()); i++) await header(page);
  await shot('company-suggestions');
  console.log(`BUTTONS (suggestions): ${JSON.stringify(await allButtons(page))}`);
  await page.getByRole('button', { name: new RegExp(company) }).last().click().catch((e) => console.log(`COMPANY PICK ERR ${String(e).slice(0, 200)}`));
  await page.waitForTimeout(3000);
  await header(page);
  await shot('company-picked');
  await dump(page, 'company-picked');

  // Amendment Type: dropdown or buttons
  const typeBtn = page.getByRole('button', { name: /amendment type|select (an )?amendment|select a type/i }).first();
  if (await typeBtn.isVisible().catch(() => false)) {
    await typeBtn.click();
    await page.waitForTimeout(1500);
    await shot('type-open');
    console.log(`TYPE MENU: ${JSON.stringify(await menuItems(page))}`);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(800);
  }
  for (const t of (process.env.PROBE_TYPES || 'Company name,Company Address,Company Shares').split(',')) {
    const re = new RegExp(`^${t}`, 'i');
    const direct = page.getByRole('button', { name: re }).or(page.getByRole('radio', { name: re })).or(page.getByRole('tab', { name: re })).first();
    if (await typeBtn.isVisible().catch(() => false)) {
      await typeBtn.click().catch(() => undefined);
      await page.waitForTimeout(1200);
      await page.getByRole('menuitem', { name: re }).first().click().catch((e) => console.log(`TYPE ${t} ERR ${String(e).slice(0, 150)}`));
    } else await direct.click().catch((e) => console.log(`TYPE ${t} ERR ${String(e).slice(0, 150)}`));
    await page.waitForTimeout(2500);
    await shot(`type-${t}`);
    await dump(page, `type ${t}`);
    if (/shares/i.test(t)) {
      const st = page.getByRole('button', { name: /stock type|select a stock/i }).first();
      if (await st.isVisible().catch(() => false)) {
        await st.click().catch(() => undefined);
        await page.waitForTimeout(1500);
        console.log(`STOCK TYPE MENU: ${JSON.stringify(await menuItems(page))}`);
        const first = page.getByRole('menuitem').first();
        if (await first.isVisible().catch(() => false)) { await first.click(); await page.waitForTimeout(2500); }
        await shot('stock-type-picked');
        await dump(page, 'stock-type-picked');
      }
    }
  }
  // Scroll the dialog to the bottom to see History / documents / buttons
  const dbox = await page.getByRole('dialog').last().boundingBox();
  if (dbox) { await page.mouse.move(dbox.x + dbox.width / 2, dbox.y + dbox.height / 2); for (let i = 0; i < 6; i++) { await page.mouse.wheel(0, 400); await page.waitForTimeout(400); } }
  await shot('bottom');
  await dump(page, 'bottom');
});
