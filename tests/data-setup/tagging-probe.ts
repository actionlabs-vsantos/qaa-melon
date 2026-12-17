import fs from 'node:fs';
import { test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { USER_STATE } from '../helpers/roles';
import { TransactionPage } from '../pages/TransactionPage';
import { TransferPage } from '../pages/TransferPage';

// TEMPORARY discovery probe for TR-005 / STS-30 (Replacement Tagging): where a retired certificate's tag (Replaced /
// Cancelled / Transferred) is shown in Dev, and the certificate API data behind it. Read-only: nothing is saved.
// Run: npx playwright test -c playwright.tagging-probe.config.ts

const OUT = 'C:/Users/v.santos/AppData/Local/Temp/tagging-probe';
fs.mkdirSync(OUT, { recursive: true });

function logApi(page: Page, tag: string) {
  page.on('response', async (r) => {
    const u = r.url();
    if (!/\/api\//.test(u) || /notifications|auth\/session|\.js$/.test(u)) return;
    const interesting = /certificate|replac|retir|tag|redemption|transfer|void|inquiry/i.test(u);
    const body = interesting ? ` RES=${(await r.text().catch(() => '')).slice(0, 3000)}` : '';
    const line = `[${tag}] API ${r.request().method()} ${u} ${r.status()}${body}`;
    fs.appendFileSync(`${OUT}/api.txt`, `${line}\n`);
    if (interesting) console.log(line.slice(0, 3500));
  });
}

function shooter(page: Page, prefix: string) {
  let n = 0;
  return async (name: string) => {
    await page.waitForTimeout(2500);
    const file = `${OUT}/${prefix}-${String(++n).padStart(2, '0')}-${name.replace(/\W+/g, '-')}.png`;
    await page.screenshot({ path: file, fullPage: true });
    const snap = await page.locator('body').ariaSnapshot().catch(() => '');
    fs.writeFileSync(file.replace(/\.png$/, '.txt'), `${page.url()}\n\n${snap}`);
    console.log(`----- ${prefix} ${n} ${name} ${page.url()} (${file})\n${snap.slice(0, 5000)}`);
  };
}

const menuItems = (page: Page) => page.getByRole('menuitem').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()));

test.use({ storageState: USER_STATE });

test('tagging overview', async ({ page }) => {
  test.setTimeout(900_000);
  fs.writeFileSync(`${OUT}/api.txt`, '');
  logApi(page, 'user');
  const shot = shooter(page, 'user');
  const tp = new TransactionPage(page);
  await tp.openTransactions();
  for (const g of ['Inquiry', 'Reports', 'Settings']) {
    const grp = page.getByRole('group', { name: g, exact: true }).getByRole('button');
    if (await grp.first().isVisible().catch(() => false)) await grp.first().click().catch(() => {});
    await page.waitForTimeout(800);
  }
  await shot('shell');
  console.log(`BUTTONS: ${JSON.stringify(await page.getByRole('button').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()).filter(Boolean)))}`);

  // Certificates menu: list, row actions.
  const certs = page.getByRole('button', { name: 'Certificates', exact: true }).first();
  if (await certs.isVisible().catch(() => false)) {
    await certs.click();
    await shot('certificates');
    const rows = await page.getByRole('row').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()).filter(Boolean));
    console.log(`CERT ROWS (${rows.length}): ${rows.slice(0, 40).join('\n')}`);
    const firstActions = page.getByRole('row').getByRole('button', { name: 'Actions' }).first();
    if (await firstActions.isVisible().catch(() => false)) {
      await firstActions.click();
      await page.waitForTimeout(1500);
      console.log(`CERT ACTIONS: ${JSON.stringify(await menuItems(page))}`);
      await page.keyboard.press('Escape');
    }
  }

  // Transactions > Companies tabs, Replacement especially.
  await tp.openTransactions();
  const companies = page.getByRole('button', { name: 'Companies', exact: true }).first();
  if (await companies.isVisible().catch(() => false)) await companies.click();
  for (const name of ['Replacement', 'Redemption', 'Transfer', 'Void']) {
    const tab = page.getByRole('button', { name: new RegExp(`^${name}`) }).first();
    if (!(await tab.isVisible().catch(() => false))) { console.log(`TAB ${name}: not shown`); continue; }
    await tab.click();
    await shot(`tab-${name}`);
    const add = page.getByRole('button', { name: new RegExp(`(Add|New).*${name}|${name}.*(Add|New)`, 'i') }).first();
    if (name === 'Replacement' && await add.isVisible().catch(() => false)) {
      await add.click();
      await shot('replacement-form');
      await page.keyboard.press('Escape');
    }
  }

  // Add a transaction menu: is there a Replacement / Lost certificate type?
  const addTx = page.getByRole('button', { name: /Add a transaction/i }).first();
  if (await addTx.isVisible().catch(() => false)) {
    await addTx.click();
    await page.waitForTimeout(1500);
    console.log(`ADD TX ITEMS: ${JSON.stringify(await menuItems(page))}`);
    await shot('add-transaction');
    await page.keyboard.press('Escape');
  }

});

test('replacement type and where the tag shows', async ({ page }) => {
  test.setTimeout(900_000);
  logApi(page, 'user3');
  const shot = shooter(page, 'show');
  let auth = '';
  page.on('request', (r) => { const h = r.headers().authorization; if (h && /\/api\//.test(r.url())) auth = h; });
  await page.goto('/', { timeout: 240_000 });
  await page.locator('flt-semantics-placeholder').waitFor({ state: 'attached', timeout: 240_000 });
  const tp = new TransactionPage(page);
  await tp.openCompanyTransaction();
  console.log(`TYPE OPTIONS: ${JSON.stringify(await tp.typeOptions())}`);
  await shot('types');
  await page.keyboard.press('Escape');
  const api = 'https://ap-sts-ms-dev.int.np.sofa.aboitizpower.com/api';
  const get = async (p: string) => (await page.request.get(api + p, { headers: auth ? { authorization: auth } : {} })).text();
  const PROBE_PATHS = process.env.TAG_PATHS?.split(',') ?? ['/transactions/redemptions/certificates?companyCode=TESTCO1028143328', '/transactions/voids/certificates?companyCode=TESTCO1028143328',
    '/transactions/TRF-000005', '/certificates?transactionId=TRF-000005', '/transactions/DIR-000355', '/certificates?transactionId=RED-000024'];
  for (const p of PROBE_PATHS) {
    const body = await get(p);
    fs.appendFileSync(`${OUT}/show.txt`, `${p}\n${body}\n\n`);
    console.log(`GET ${p}: ${body.slice(0, 2500)}`);
  }
  // The transaction page of the direct issue whose certificate 14 was bought back (RED-000024).
  for (const ref of ['DIR-000355', 'RED-000024']) {
    await page.goto(`/transactions/${ref}`, { timeout: 120_000 });
    await page.waitForTimeout(5000);
    await shot(`page-${ref}`);
  }
});

test('replacement form', async ({ page }) => {
  test.setTimeout(900_000);
  logApi(page, 'user4');
  const shot = shooter(page, 'repl');
  await page.goto('/', { timeout: 240_000 });
  await page.locator('flt-semantics-placeholder').waitFor({ state: 'attached', timeout: 240_000 });
  const tp = new TransactionPage(page);
  await tp.openCompanyTransaction();
  await tp.typeOption('Replacement').click();
  await shot('form');
  await tp.chooseCompany(process.env.TAG_FORM_COMPANY ?? 'TESTCO1028143328').catch((e) => console.log(`COMPANY ERR ${String(e).slice(0, 300)}`));
  await shot('company');
  const dialog = page.getByRole('dialog').last();
  const buttons = await dialog.getByRole('button').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()));
  console.log(`FORM BUTTONS: ${JSON.stringify(buttons)}`);
  for (const name of buttons.filter((b) => /reason|search|certificate|select|type/i.test(b))) {
    await dialog.getByRole('button', { name, exact: true }).first().click().catch(() => undefined);
    await page.waitForTimeout(2500);
    await shot(`after-${name.slice(0, 30)}`);
    console.log(`MENU ${name}: ${JSON.stringify(await menuItems(page))}`);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(800);
  }
});

test('transfer kinds', async ({ page }) => {
  test.setTimeout(600_000);
  const shot = shooter(page, 'kinds');
  await page.goto('/', { timeout: 240_000 });
  await page.locator('flt-semantics-placeholder').waitFor({ state: 'attached', timeout: 240_000 });
  const tp = new TransactionPage(page);
  await tp.openCompanyTransaction();
  await tp.typeOption('Transfer').click();
  await page.waitForTimeout(3000);
  await shot('transfer-form');
  console.log(`TRANSFER BUTTONS: ${JSON.stringify(await page.getByRole('dialog').last().getByRole('button').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim())))}`);
});

test('transfer lookup', async ({ page }) => {
  test.setTimeout(600_000);
  const cert = process.env.TAG_CERT ?? '265';
  page.on('response', async (r) => {
    if (/\/transfers\/certificates|\/transactions\/transfers/.test(r.url())) console.log(`LOOKUP ${r.request().method()} ${r.url()} ${r.status()} ${(await r.text().catch(() => '')).slice(0, 800)}`);
  });
  await page.setViewportSize({ width: 1400, height: 1900 });
  const consoleLines: string[] = [];
  page.on('console', (m) => { if (m.type() !== 'log') consoleLines.push(`${m.type()}: ${m.text().slice(0, 300)}`); });
  page.on('pageerror', (e) => consoleLines.push(`pageerror: ${String(e).slice(0, 300)}`));
  const tp = new TransferPage(page);
  await tp.prepare('TESTCO1028100626', 'Common');
  await tp.enterCertificate(0, cert);
  await page.waitForTimeout(4000);
  const shot = shooter(page, 'lookup');
  await shot('after-enter');
  console.log(`ROW: ${await tp.sourceRow(0).ariaSnapshot()}`);
  const names0 = () => page.getByRole('button').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()).filter(Boolean));
  const row0 = async (tag: string) => { await shot(tag); console.log(`TRY ${tag}: ${JSON.stringify((await tp.sourceRow(0).innerText().catch(() => '')).replace(/\s+/g, ' '))} BUTTONS ${JSON.stringify((await names0()).filter((n) => /\d{2,}|Cert/.test(n)))}`); };
  // A: the type-ahead steps of the other fields (type, stay in the field, then leave it with Escape + a click on the title).
  await tp.type(tp.certificateInput(0), cert, false);
  await page.waitForTimeout(2500);
  await row0('A-typed');
  await tp.blur();
  await page.waitForTimeout(2500);
  await row0('A-blurred');
  // B: keyboard pick from a list that may be drawn out of sight.
  await tp.type(tp.certificateInput(0), cert, false);
  await page.waitForTimeout(2500);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(2500);
  await row0('B-keyboard');
  // C: Enter alone.
  await tp.type(tp.certificateInput(0), cert, false);
  await page.waitForTimeout(1500);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(2500);
  await row0('C-enter');
  // D: like a person: click the field, type, then Tab only (no Escape), and wait.
  const inp = tp.certificateInput(0);
  const ib = (await inp.boundingBox())!;
  await page.mouse.click(ib.x + ib.width / 3, ib.y + ib.height / 2);
  await page.waitForTimeout(600);
  await page.keyboard.press('Control+A');
  await page.keyboard.press('Delete');
  await page.waitForTimeout(800);
  await page.keyboard.type(cert, { delay: 200 });
  for (const ms of [300, 1000, 2000]) { await page.waitForTimeout(ms); await row0(`D-typed-${ms}`); }
  await page.keyboard.press('Tab');
  await page.waitForTimeout(5000);
  await row0('D-tab');
  // E: type again, then click on empty dialog space.
  await page.mouse.click(ib.x + ib.width / 3, ib.y + ib.height / 2);
  await page.waitForTimeout(600);
  await page.keyboard.press('Control+A');
  await page.keyboard.press('Delete');
  await page.keyboard.type(cert, { delay: 200 });
  await page.waitForTimeout(1500);
  await page.mouse.click(700, 1400);
  await page.waitForTimeout(5000);
  await row0('E-click-away');
  // F: a shared form certificate of transfer-test-data (made and looked up before).
  await page.mouse.click(ib.x + ib.width / 3, ib.y + ib.height / 2);
  await page.waitForTimeout(600);
  await page.keyboard.press('Control+A');
  await page.keyboard.press('Delete');
  await page.keyboard.type('64', { delay: 200 });
  await page.keyboard.press('Tab');
  await page.waitForTimeout(5000);
  await row0('F-old-cert-64');
  console.log(`CONSOLE: ${JSON.stringify(consoleLines.slice(-15))}`);
  // Is the result a suggestion to pick? Type without leaving the field and look at what is drawn.
  const input = tp.certificateInput(0);
  const b = (await input.boundingBox())!;
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  await page.waitForTimeout(500);
  await page.keyboard.press('Control+A');
  await page.keyboard.type(cert, { delay: 60 });
  await page.waitForTimeout(3000);
  await shot('typing');
  const names = () => page.getByRole('button').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()).filter(Boolean));
  console.log(`BUTTONS WHILE TYPING: ${JSON.stringify(await names())}`);
  const option = page.getByRole('button', { name: new RegExp(`\\b${cert}\\b`) }).or(page.getByRole('option', { name: new RegExp(`\\b${cert}\\b`) })).last();
  if (await option.isVisible().catch(() => false)) {
    await option.click();
    await page.waitForTimeout(2500);
    await shot('picked');
    console.log(`ROW AFTER PICK: ${await tp.sourceRow(0).ariaSnapshot()}`);
  }
  await tp.cancel();
});

const CO = process.env.TAG_COMPANY ?? 'TESTCO1028100626';

test('certificate data and reports', async ({ page }) => {
  test.setTimeout(900_000);
  logApi(page, 'user2');
  const shot = shooter(page, 'data');
  let auth = '';
  page.on('request', (r) => { const h = r.headers().authorization; if (h && /\/api\//.test(r.url())) auth = h; });
  await page.goto('/', { timeout: 240_000 });
  await page.locator('flt-semantics-placeholder').waitFor({ state: 'attached', timeout: 240_000 });
  const tp = new TransactionPage(page);
  await tp.openTransactions();
  await page.waitForTimeout(3000);
  const api = 'https://ap-sts-ms-dev.int.np.sofa.aboitizpower.com/api';
  const paths = [
    `/certificates?companyCode=${CO}`, `/certificates?company=${CO}`, '/certificates', `/certificates/companies/${CO}`,
    `/transactions/voids/certificates?companyCode=${CO}`, `/transactions/transfers/certificates?companyCode=${CO}`,
    `/transactions/redemptions/certificates?companyCode=${CO}`, `/companies/${CO}/certificates`, '/certificates/statuses',
    `/reports/certificates?companyCode=${CO}`, `/inquiry/certificates?companyCode=${CO}`, `/transactions/search?q=${CO}`,
    `/transactions?companyCode=${CO}&type=Transfer`, `/transactions?type=Redemption&companyCode=${CO}`,
  ];
  for (const p of paths) {
    const r = await page.request.get(api + p, { headers: auth ? { authorization: auth } : {} }).catch((e) => null);
    const body = r ? (await r.text().catch(() => '')) : 'ERR';
    const line = `DIRECT ${p} ${r?.status()} ${body.slice(0, 4000)}`;
    fs.appendFileSync(`${OUT}/direct.txt`, `${line}\n\n`);
    console.log(line.slice(0, 1500));
  }

  // Certificates of posted transfers / redemptions / direct issues (the retired originals and their replacements).
  const get = async (p: string) => {
    const r = await page.request.get(api + p, { headers: auth ? { authorization: auth } : {} });
    return { status: r.status(), body: await r.text() };
  };
  for (const type of ['Transfer', 'Redemption', 'DirectIssue', 'Direct issue', 'Replacement']) {
    const list = await get(`/transactions?type=${encodeURIComponent(type)}`);
    fs.writeFileSync(`${OUT}/tx-${type.replace(/\W/g, '')}.json`, list.body);
    let rows: { id: string; status: string }[] = [];
    try { rows = JSON.parse(list.body); } catch { /* not a list */ }
    console.log(`TX ${type} ${list.status} count=${Array.isArray(rows) ? rows.length : '?'} statuses=${JSON.stringify([...new Set((Array.isArray(rows) ? rows : []).map((r) => r.status))])}`);
    for (const r of (Array.isArray(rows) ? rows : []).filter((x) => /Posted|Approved/.test(x.status)).slice(-2)) {
      for (const p of [`/certificates?transactionId=${r.id}`, `/transactions/${r.id}`]) {
        const c = await get(p);
        fs.appendFileSync(`${OUT}/certs.txt`, `${p} ${c.status}\n${c.body.slice(0, 5000)}\n\n`);
        console.log(`CERT ${p} ${c.status} ${c.body.slice(0, 1200)}`);
      }
    }
  }

  // Every certificate of the companies that had a posted transfer / redemption: status of the retired source certificates.
  type Tx = { id: string; type: string; status: string; companyCode: string; lines?: { sourceCertificateNumber?: string; shareClassId?: string; redemptionType?: string }[] };
  const all: Tx[] = [];
  for (const type of ['Transfer', 'Redemption', 'DirectIssue', 'Subscription', 'Void']) {
    try { all.push(...(JSON.parse((await get(`/transactions?type=${type}`)).body) as Tx[])); } catch { /* skip */ }
  }
  const retiring = all.filter((t) => /Transfer|Redemption/.test(t.type) && t.status === 'Posted' && t.lines?.length);
  console.log(`RETIRING: ${retiring.map((t) => `${t.id}@${t.companyCode} src=${t.lines!.map((l) => `${l.sourceCertificateNumber}/${l.shareClassId}/${l.redemptionType ?? ''}`).join(',')}`).join(' | ')}`);
  const companies = [...new Set(retiring.map((t) => t.companyCode))];
  for (const t of all.filter((x) => companies.includes(x.companyCode) && x.type !== 'Void')) {
    const c = await get(`/certificates?transactionId=${t.id}`);
    if (c.body === '[]') continue;
    const line = `CERTS ${t.id} ${t.type} ${t.status} ${t.companyCode}: ${c.body}`;
    fs.appendFileSync(`${OUT}/company-certs.txt`, `${line}\n`);
    console.log(line.slice(0, 1500));
  }

  // Search box on Transactions: certificates / stockholders / companies.
  const box = page.getByRole('textbox').first();
  console.log(`SEARCH PLACEHOLDERS: ${JSON.stringify(await page.getByRole('textbox').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') || (e as HTMLInputElement).placeholder)))}`);
  console.log(`GROUP BUTTONS: ${JSON.stringify(await page.getByRole('group').first().getByRole('button').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim())))}`);
  await box.isVisible().catch(() => false);

  // Reports pages.
  for (const g of ['Reports']) {
    const grp = page.getByRole('group', { name: g, exact: true }).getByRole('button');
    if (await grp.first().isVisible().catch(() => false)) await grp.first().click().catch(() => {});
  }
  for (const name of ['Transaction Reports', 'Stockholder Reports']) {
    const b = page.getByRole('button', { name, exact: true }).first();
    if (!(await b.isVisible().catch(() => false))) { console.log(`MENU ${name}: not shown`); continue; }
    await b.click();
    await shot(name);
    const opts = page.getByRole('button', { name: /Report type|Select report|report/i });
    console.log(`REPORT BUTTONS ${name}: ${JSON.stringify(await page.getByRole('button').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()).filter(Boolean)))}`);
    await opts.count();
  }
});
