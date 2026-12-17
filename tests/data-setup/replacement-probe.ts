import fs from 'node:fs';
import { test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { USER_STATE } from '../helpers/roles';
import { TransactionPage } from '../pages/TransactionPage';
import { CertificateNumberingPage } from '../pages/CertificateNumberingPage';
import { ownTxData, prepareTxData } from '../helpers/reusableTxData';
import { typeInto } from '../helpers/flutter';

// TEMPORARY discovery probe for TR-004 (Jira STS-29, replacement sequencing): is there a Replacement transaction in Dev,
// what its form asks for, the Replacement list tab, and the Replacement rows of Settings > Certificate Numbering.
// Run: npx playwright test -c playwright.replacement-probe.config.ts -g "<title>"

const OUT = 'C:/Users/v.santos/AppData/Local/Temp/replacement-probe';
fs.mkdirSync(OUT, { recursive: true });

function logApi(page: Page, tag: string) {
  page.on('response', async (r) => {
    const u = r.url();
    if (!/\/api\//.test(u) || /notifications|auth\/session|\.js$/.test(u)) return;
    const body = r.request().method() !== 'GET' ? ` REQ=${(r.request().postData() ?? '').slice(0, 800)}` : '';
    const max = /replacements|certificates/.test(u) ? 30_000 : 1500;
    console.log(`[${tag}] API ${r.request().method()} ${u} ${r.status()}${body} RES=${(await r.text().catch(() => '')).slice(0, max)}`);
  });
}

function shooter(page: Page, prefix: string) {
  let n = 0;
  return async (name: string, scope = page.locator('body')) => {
    const file = `${OUT}/${prefix}-${String(++n).padStart(2, '0')}-${name.replace(/\W+/g, '-')}.png`;
    await page.screenshot({ path: file, fullPage: true });
    console.log(`----- ${prefix} ${n} ${name} (${file})\n${(await scope.ariaSnapshot().catch(() => '')).slice(0, 8000)}`);
  };
}

/** Loads the app once with a long wait (slow network: main.dart.js took ~40 s on 2026-11-06), so later loads hit the cache. */
async function warmUp(page: Page) {
  page.on('console', (m) => { if (m.type() !== 'debug') console.log(`CONSOLE ${m.type()}: ${m.text().slice(0, 300)}`); });
  page.on('pageerror', (e) => console.log(`PAGEERROR ${String(e).slice(0, 300)}`));
  page.on('requestfailed', (r) => console.log(`REQFAILED ${r.url().slice(0, 200)} ${r.failure()?.errorText}`));
  await page.goto('/', { timeout: 240_000 });
  await page.locator('flt-semantics-placeholder').waitFor({ state: 'attached', timeout: 240_000 });
}

const menuItems = (page: Page) => page.getByRole('menuitem').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()));

test.describe.configure({ mode: 'serial' });
test.use({ storageState: USER_STATE });

test('replacement form', async ({ page }) => {
  test.setTimeout(600_000);
  logApi(page, 'user');
  const shot = shooter(page, 'form');
  await warmUp(page);
  const tp = new TransactionPage(page);
  await tp.openCompanyTransaction();
  await shot('types');
  const opt = tp.typeOption('Replacement');
  console.log(`REPLACEMENT OPTION visible=${await opt.isVisible()} ${await opt.ariaSnapshot().catch(() => '')}`);
  if (!(await opt.isVisible())) return;
  await opt.click();
  await page.waitForTimeout(3000);
  await shot('replacement-form');
  const d = ownTxData();
  if (d?.company) {
    await tp.chooseCompany(d.company).catch((e) => console.log(`COMPANY ERR ${String(e).slice(0, 300)}`));
    await page.waitForTimeout(2500);
    await shot('company-picked');
    for (const name of ['Certificate', 'Search certificate', 'Search Certificate', 'Stockholder', 'Reason']) {
      const b = page.getByRole('button', { name: new RegExp(`^${name}`, 'i') }).first();
      if (!(await b.isVisible().catch(() => false))) continue;
      await b.click().catch(() => undefined);
      await page.waitForTimeout(2500);
      await shot(`after-${name}`);
      console.log(`MENU ${name}: ${JSON.stringify(await menuItems(page))}`);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(800);
    }
  }
});

// 2026-11-09: STS-173 For QA Testing; tester: Transactions > Add a transaction > Certificates shows the Replacement tab.
const PROBE_COMPANY = process.env.PROBE_COMPANY || 'TESTCO1028143328';
const buttons = (page: Page) => page.getByRole('button').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()).filter(Boolean));
const fields = (page: Page) => page.locator('input, textarea, [role=textbox], [role=combobox]').evaluateAll((els) => els.map((e) => `${e.tagName}/${e.getAttribute('role')}: label=${e.getAttribute('aria-label')} value=${(e as HTMLInputElement).value ?? ''} disabled=${e.getAttribute('aria-disabled') ?? (e as HTMLInputElement).disabled} ro=${e.getAttribute('aria-readonly') ?? (e as HTMLInputElement).readOnly}`));

test('certificate replacement form', async ({ page }) => {
  test.setTimeout(900_000);
  logApi(page, 'user');
  const shot = shooter(page, 'cert');
  await warmUp(page);
  const tp = new TransactionPage(page);
  await tp.openTransactions();
  await shot('transactions');
  await tp.addTransaction.click();
  await page.waitForTimeout(2000);
  await shot('add-menu');
  console.log(`MENU: ${JSON.stringify(await menuItems(page))}`);
  const certs = page.getByRole('menuitem', { name: /^Certificates/ }).or(page.getByRole('button', { name: /^Certificates/ })).last();
  await certs.click();
  await page.waitForTimeout(3000);
  await shot('certificates-form');
  console.log(`BUTTONS: ${JSON.stringify(await buttons(page))}`);
  console.log(`FIELDS: ${JSON.stringify(await fields(page), null, 1)}`);
  const tab = tp.typeOption('Replacement');
  if (await tab.isVisible().catch(() => false)) { await tab.click(); await page.waitForTimeout(2500); await shot('replacement-tab'); }
  console.log(`FIELDS after tab: ${JSON.stringify(await fields(page), null, 1)}`);
  console.log(`BUTTONS after tab: ${JSON.stringify(await buttons(page))}`);

  // Company code
  const company = page.getByRole('textbox', { name: /company/i }).or(page.getByRole('button', { name: /company/i })).first();
  console.log(`COMPANY FIELD: ${await company.ariaSnapshot().catch((e) => `ERR ${e}`)}`);
  await company.click().catch((e) => console.log(`COMPANY CLICK ERR ${String(e).slice(0, 200)}`));
  await page.waitForTimeout(800);
  await page.keyboard.type(PROBE_COMPANY.slice(0, 10), { delay: 60 });
  await page.waitForTimeout(3000);
  await shot('company-typed');
  console.log(`COMPANY MENU: ${JSON.stringify(await menuItems(page))}`);
  const opt = page.getByRole('menuitem', { name: new RegExp(PROBE_COMPANY) }).or(page.getByRole('option', { name: new RegExp(PROBE_COMPANY) })).or(page.getByRole('button', { name: new RegExp(PROBE_COMPANY) })).first();
  await opt.click({ timeout: 10_000 }).catch((e) => console.log(`COMPANY PICK ERR ${String(e).slice(0, 200)}`));
  await page.waitForTimeout(3000);
  await shot('company-picked');
  console.log(`FIELDS after company: ${JSON.stringify(await fields(page), null, 1)}`);

  // Source certificate
  const src = page.getByRole('textbox', { name: /certificate/i }).or(page.getByRole('button', { name: /source|certificate/i })).first();
  console.log(`SOURCE FIELD: ${await src.ariaSnapshot().catch((e) => `ERR ${e}`)}`);
  await src.click().catch((e) => console.log(`SOURCE CLICK ERR ${String(e).slice(0, 200)}`));
  await page.waitForTimeout(3000);
  await shot('source-open');
  console.log(`SOURCE MENU: ${JSON.stringify(await menuItems(page))}`);
  const first = page.getByRole('menuitem').or(page.getByRole('option')).first();
  if (await first.isVisible().catch(() => false)) {
    await first.click();
    await page.waitForTimeout(3000);
    await shot('source-picked');
    console.log(`FIELDS after source: ${JSON.stringify(await fields(page), null, 1)}`);
  }

  // Reason
  const reason = page.getByRole('button', { name: /reason/i }).or(page.getByRole('combobox', { name: /reason/i })).first();
  console.log(`REASON FIELD: ${await reason.ariaSnapshot().catch((e) => `ERR ${e}`)}`);
  if (await reason.isVisible().catch(() => false)) {
    await reason.click();
    await page.waitForTimeout(1500);
    await shot('reason-open');
    console.log(`REASON MENU: ${JSON.stringify(await menuItems(page))}`);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(800);
  }
  // Date
  const date = page.getByRole('button', { name: /date|\d{4}-\d{2}-\d{2}/i }).or(page.getByRole('textbox', { name: /date/i })).first();
  console.log(`DATE FIELD: ${await date.ariaSnapshot().catch((e) => `ERR ${e}`)}`);
  if (await date.isVisible().catch(() => false)) {
    await date.click();
    await page.waitForTimeout(1500);
    await shot('date-open');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(800);
  }
  await shot('final');
  console.log(`BUTTONS final: ${JSON.stringify(await page.getByRole('button').evaluateAll((els) => els.map((e) => `${(e.getAttribute('aria-label') || e.textContent || '').trim()} disabled=${e.getAttribute('aria-disabled')}`)))}`);
});

/** Clicks the dialog header (takes the focus off a field so Flutter draws the suggestions as buttons). */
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
const allButtons = (page: Page) => page.getByRole('button').evaluateAll((els) => els.map((e) => `${(e.getAttribute('aria-label') || e.textContent || '').trim().replace(/\s+/g, ' ')}${e.getAttribute('aria-disabled') === 'true' ? ' [disabled]' : ''}`));
const REF_FILE = `${OUT}/submitted.json`;

test('certificate replacement fill', async ({ page, browser }) => {
  test.setTimeout(900_000);
  logApi(page, 'user');
  const shot = shooter(page, 'fill');
  await warmUp(page);
  const company = process.env.PROBE_COMPANY || ownTxData().company;
  const tp = new TransactionPage(page);
  await tp.openTransactions();
  await tp.addTransaction.click();
  await page.waitForTimeout(1500);
  await page.getByRole('button', { name: /^Certificates/ }).last().click();
  await page.waitForTimeout(3000);
  const dialog = page.getByRole('dialog').last();

  // Cancel straight away: closes without saving?
  console.log(`CANCEL enabled=${await page.getByRole('button', { name: 'Cancel', exact: true }).isEnabled()}`);

  // Company
  await typeIn(page, page.getByRole('textbox', { name: 'Type company code or name' }), company);
  await shot('company-typed-before-blur');
  console.log(`BUTTONS (typed): ${JSON.stringify(await allButtons(page))}`);
  for (let i = 0; i < 3 && !(await page.getByRole('button', { name: new RegExp(company) }).count()); i++) await header(page);
  await shot('company-suggestions');
  console.log(`BUTTONS (suggestions): ${JSON.stringify(await allButtons(page))}`);
  await page.getByRole('button', { name: new RegExp(company) }).last().click().catch((e) => console.log(`COMPANY PICK ERR ${String(e).slice(0, 200)}`));
  await page.waitForTimeout(2500);
  await header(page);
  await shot('company-picked');

  // Source certificate: empty search first, then the list
  const src = page.getByRole('textbox', { name: 'Search certificates of this company' });
  const want = process.env.PROBE_CERT || '109';
  const dbox = (await dialog.boundingBox())!;
  await page.mouse.move(dbox.x + dbox.width / 2, dbox.y + dbox.height / 2);
  await page.mouse.wheel(0, 250);
  await page.waitForTimeout(1500);
  await shot('source-scrolled');
  const sb = (await src.boundingBox())!;
  console.log(`SRC BOX ${JSON.stringify(sb)}`);
  await page.mouse.click(sb.x + sb.width / 3, sb.y + sb.height / 2);
  await page.waitForTimeout(1500);
  console.log(`ACTIVE ${await page.evaluate(() => `${document.activeElement?.tagName} ${document.activeElement?.getAttribute('aria-label')}`)}`);
  await shot('source-focused');
  console.log(`BUTTONS (source focused): ${JSON.stringify(await allButtons(page))}`);
  await typeInto(page, src, want).catch((e) => console.log(`TYPEINTO ERR ${String(e).slice(0, 200)}`));
  await page.waitForTimeout(2000);
  await shot('source-typed');
  console.log(`SRC VALUE ${await src.inputValue().catch(() => '?')} BUTTONS (source typed): ${JSON.stringify(await allButtons(page))}`);
  for (let i = 0; i < 2 && !(await page.getByRole('button', { name: new RegExp(`^#?${want}\\b|${want} ·`) }).count()); i++) await header(page);
  await shot('source-1');
  const offered = (await allButtons(page)).filter((t) => /·|sh\b|shares|Dela|#\d/.test(t));
  console.log(`OFFERED (q=1): ${JSON.stringify(offered)}`);
  const pick = page.getByRole('button', { name: new RegExp(`^#?${want}\\b|${want} ·`) }).first();
  if (await pick.isVisible().catch(() => false)) {
    await pick.click();
    await page.waitForTimeout(3000);
    await header(page);
  }
  await shot('source-picked');
  console.log(`DIALOG TEXT after source:\n${await dialog.innerText().catch(() => '')}`);
  console.log(`FIELDS after source: ${JSON.stringify(await fields(page), null, 1)}`);

  // Reason
  await page.getByRole('button', { name: 'Select a reason' }).click();
  await page.waitForTimeout(1200);
  await page.getByRole('menuitem', { name: 'Lost/Destroyed' }).click();
  await page.waitForTimeout(1500);
  await shot('reason-picked');
  console.log(`BUTTONS (reason): ${JSON.stringify(await allButtons(page))}`);
  console.log(`DIALOG TEXT after reason:\n${await dialog.innerText().catch(() => '')}`);
  console.log(`FIELDS after reason: ${JSON.stringify(await fields(page), null, 1)}`);

  // Other reasons: what changes on the form?
  for (const r of ['Buy-back', 'Transferred', 'Lost/Destroyed']) {
    await page.getByRole('button', { name: /^(Lost\/Destroyed|Buy-back|Transferred|Select a reason)$/ }).first().click();
    await page.waitForTimeout(1000);
    await page.getByRole('menuitem', { name: r }).click();
    await page.waitForTimeout(1500);
    console.log(`REASON ${r} -> banner: ${(await dialog.innerText().catch(() => '')).split('\n').slice(0, 3).join(' | ')}`);
  }

  // Remarks + document
  await typeIn(page, page.getByRole('textbox', { name: 'Optional' }), 'Probe: certificate lost by the stockholder - affidavit received');
  await header(page);
  const pdf = `${OUT}/affidavit-of-loss.pdf`;
  fs.writeFileSync(pdf, '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Count 0/Kids[]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');
  console.log(`REPLACE before upload: ${await page.getByRole('button', { name: 'Replace', exact: true }).isEnabled()}`);
  const chooser = page.waitForEvent('filechooser', { timeout: 10_000 }).catch(() => null);
  await page.getByRole('button', { name: 'Upload' }).click();
  const fc = await chooser;
  if (fc) await fc.setFiles(pdf); else console.log('NO FILECHOOSER');
  await page.waitForTimeout(3000);
  await shot('uploaded');
  console.log(`BUTTONS (uploaded): ${JSON.stringify(await allButtons(page))}`);
  console.log(`DIALOG TEXT uploaded:\n${await dialog.innerText().catch(() => '')}`);

  if (!process.env.PROBE_SUBMIT) return;
  const saved = page.waitForResponse((r) => r.request().method() === 'POST' && /replacements/.test(r.url()), { timeout: 30_000 }).catch(() => null);
  await page.getByRole('button', { name: 'Replace', exact: true }).click();
  const res = await saved;
  const body = res ? await res.text() : '';
  console.log(`SUBMIT ${res?.status()} ${body.slice(0, 3000)}`);
  await page.waitForTimeout(4000);
  await shot('after-replace');
  const ref = body.match(/RPL-\d+/)?.[0] ?? '';
  fs.writeFileSync(REF_FILE, JSON.stringify({ ref, body }, null, 1));
  if (!ref) return;
  await page.goto(`/transactions/${ref}`);
  await page.waitForTimeout(6000);
  await page.locator('flt-semantics-placeholder').click({ force: true }).catch(() => undefined);
  await page.waitForTimeout(3000);
  await shot('tx-page');
  console.log(`TX BUTTONS: ${JSON.stringify(await allButtons(page))}`);
  await tp.openTransactions();
  await shot('list-after');
});

test('certificate replacement approval', async ({ browser }) => {
  test.setTimeout(900_000);
  const { ref } = JSON.parse(fs.readFileSync(REF_FILE, 'utf8')) as { ref: string };
  console.log(`REF ${ref}`);
  const roles = (process.env.PROBE_ROLES || 'user,firstApprover,user').split(',') as ('user' | 'firstApprover')[];
  for (const role of roles) {
    const { openAsRole } = await import('../helpers/roles');
    const { page, close } = await openAsRole(browser, role);
    logApi(page, role);
    const shot = shooter(page, `appr-${role}-${Date.now() % 100000}`);
    const tp = new TransactionPage(page);
    await tp.openTransactions();
    await shot('transactions');
    // The row's Actions menu on Transactions > Certificates > Replacement
    const row = page.getByRole('row', { name: new RegExp(ref) }).first();
    if (await row.isVisible().catch(() => false)) {
      console.log(`[${role}] ROW: ${await row.getAttribute('aria-label').catch(() => '')} ${await row.innerText().catch(() => '')}`.replace(/\s+/g, ' '));
      await row.getByRole('button', { name: 'Actions' }).click();
      await page.waitForTimeout(2000);
      await shot('row-actions');
      console.log(`[${role}] ROW ACTIONS: ${JSON.stringify(await menuItems(page))}`);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(800);
      if (role === 'user' && process.env.PROBE_PRINT && /Submitted|Returned/.test(await row.innerText().catch(() => ''))) {
        await row.getByRole('button', { name: 'Actions' }).click();
        await page.waitForTimeout(1500);
        await page.getByRole('menuitem', { name: /^Print certificate/ }).click();
        await page.waitForTimeout(3000);
        await shot('print-dialog');
        const pd = page.getByRole('alertdialog').last();
        console.log(`PRINT DIALOG: ${(await pd.innerText().catch(() => '')).replace(/\n/g, ' | ')}`);
        const printed = page.waitForResponse((r) => r.request().method() === 'POST' && (/\/api\/certificates\/print$/.test(r.url()) || r.url().includes(ref)), { timeout: 30_000 }).catch(() => null);
        page.once('popup', (p) => { console.log(`POPUP ${p.url()}`); p.close().catch(() => undefined); });
        await pd.getByRole('button', { name: /^Print( certificate)?$/ }).last().click();
        const pr = await printed;
        console.log(`PRINT ${pr?.status()} REQ=${pr?.request().postData()?.slice(0, 1500)} RES=${(await pr?.text().catch(() => ''))?.slice(0, 3000)}`);
        await page.waitForTimeout(2000);
        await shot('printed');
        console.log(`PRINT DIALOG after: ${(await pd.innerText().catch(() => '')).replace(/\n/g, ' | ')}`);
        await pd.getByRole('button', { name: 'Close', exact: true }).click().catch(() => page.keyboard.press('Escape'));
        await page.waitForTimeout(2000);
        await tp.openTransactions();
        console.log(`[${role}] ROW after print: ${await page.getByRole('row', { name: new RegExp(ref) }).first().innerText().catch(() => '')}`.replace(/\s+/g, ' '));
      }
      if (role === 'user' && process.env.PROBE_RECORDS) {
        const { certificatesOf } = await import('../helpers/certificateRecords');
        console.log(`RECORDS ${ref}: ${JSON.stringify(await certificatesOf(page, ref).catch((e) => `ERR ${e}`))}`);
        // The source certificate's own record: which transaction issued it? Try the lookups the app may offer.
        const auth = await page.waitForRequest((r) => /\/api\//.test(r.url()) && !!r.headers().authorization, { timeout: 60_000 }).catch(() => null);
        if (!auth) await tp.openTransactions();
        const req = auth ?? (await page.waitForRequest((r) => /\/api\//.test(r.url()) && !!r.headers().authorization, { timeout: 60_000 }));
        const base = req.url().replace(/\/api\/.*/, '/api');
        const headers = { authorization: req.headers().authorization };
        const company = process.env.PROBE_COMPANY || ownTxData().company;
        for (const q of [`certificates?companyCode=${company}`, `certificates?number=109`, `certificates?certificateNumber=109&companyCode=${company}`, `certificates/109`, `transactions/replacements/certificates?companyCode=${company}`, `transactions/voids/certificates?companyCode=${company}&q=109`, `transactions/replacements/${ref}`, `transactions/${ref}`, `certificates/numbering?companyCode=${company}`]) {
          const res = await page.request.get(`${base}/${q}`, { headers });
          const text = await res.text();
          const hit = text.indexOf('"109"');
          console.log(`LOOKUP ${q} ${res.status()} len=${text.length} ${hit >= 0 ? `...${text.slice(Math.max(0, hit - 300), hit + 400)}...` : text.slice(0, 600)}`);
        }
      }
    } else console.log(`[${role}] ROW NOT VISIBLE`);
    if (role === 'firstApprover') {
      await tp.approvalsMenu.click().catch(() => undefined);
      await page.waitForTimeout(3000);
      await shot('approvals');
      await tp.openApproval(ref).catch((e) => console.log(`OPEN APPROVAL ERR ${String(e).slice(0, 300)}`));
      await shot('approval-open');
      console.log(`APPR BUTTONS: ${JSON.stringify(await allButtons(page))}`);
      if (process.env.PROBE_APPROVE) {
        const { gotoWithRetry, enableFlutterSemantics } = await import('../helpers/flutter');
        await gotoWithRetry(page, `/transactions/${ref}`);
        await enableFlutterSemantics(page);
        await page.waitForTimeout(5000);
        const decided = page.waitForResponse((r) => r.request().method() !== 'GET' && r.url().includes(ref), { timeout: 30_000 }).catch(() => null);
        await page.getByRole('button', { name: 'Approve', exact: true }).last().click();
        await page.waitForTimeout(2000);
        await shot('approve-dialog');
        const ad = page.getByRole('alertdialog').or(page.getByRole('dialog')).last();
        console.log(`APPROVE DIALOG: ${(await ad.innerText().catch(() => '')).replace(/\n/g, ' | ')}`);
        const box = ad.getByRole('textbox').first();
        if (await box.isVisible().catch(() => false)) await typeInto(page, box, 'Probe approval').catch(() => undefined);
        const ok = ad.getByRole('button', { name: /^(Approve|Confirm|Yes)/ }).last();
        if (await ok.isVisible().catch(() => false)) await ok.click();
        const dr = await decided;
        console.log(`APPROVE REPLY ${dr?.status()} ${(await dr?.text().catch(() => ''))?.slice(0, 3000)}`);
        await gotoWithRetry(page, `/transactions/${ref}`);
        await enableFlutterSemantics(page);
        await page.waitForTimeout(5000);
        await shot('after-approve');
        console.log(`AFTER APPROVE BUTTONS: ${JSON.stringify(await allButtons(page))}`);
        if (process.env.PROBE_POST) {
          const post = page.getByRole('button', { name: /^(Mark printed|Post)/ }).first();
          if (await post.isVisible().catch(() => false)) {
            const r = page.waitForResponse((x) => x.request().method() === 'POST' && x.url().includes(ref), { timeout: 30_000 }).catch(() => null);
            await post.click();
            await page.waitForTimeout(1500);
            await shot('post-confirm');
            const confirm = page.getByRole('alertdialog').or(page.getByRole('dialog')).last().getByRole('button', { name: /^(Post|Confirm|Yes|Mark)/i }).last();
            if (await confirm.isVisible().catch(() => false)) await confirm.click();
            const pr = await r;
            console.log(`POST ${pr?.status()} ${(await pr?.text().catch(() => ''))?.slice(0, 3000)}`);
            await page.waitForTimeout(3000);
            await shot('after-post');
          }
        }
      }
    }
    {
      const { gotoWithRetry, enableFlutterSemantics } = await import('../helpers/flutter');
      await gotoWithRetry(page, `/transactions/${ref}`);
      await enableFlutterSemantics(page);
      await page.waitForTimeout(5000);
      await shot('tx-page');
      console.log(`[${role}] TX BUTTONS: ${JSON.stringify(await allButtons(page))}`);
      console.log(`[${role}] TX TEXT: ${(await tp.screenText()).replace(/\n/g, ' | ').slice(0, 3000)}`);
      if (role === 'user' && process.env.PROBE_SUBMIT_FOR_APPROVAL) {
        const b = page.getByRole('button', { name: /^Submit for approval/ });
        if (await b.isVisible().catch(() => false)) {
          const r = page.waitForResponse((x) => x.request().method() === 'POST' && x.url().includes(ref), { timeout: 30_000 }).catch(() => null);
          await b.click();
          await page.waitForTimeout(1500);
          const confirm = page.getByRole('alertdialog').or(page.getByRole('dialog')).last().getByRole('button', { name: /^(Submit|Confirm|Yes)/i }).last();
          if (await confirm.isVisible().catch(() => false)) await confirm.click();
          const pr = await r;
          console.log(`SUBMIT FOR APPROVAL ${pr?.status()} ${(await pr?.text().catch(() => ''))?.slice(0, 3000)}`);
          await page.waitForTimeout(3000);
          await shot('after-submit-for-approval');
        }
      }
    }
    await close();
  }
});

test('source list typing and scrolling', async ({ page }) => {
  test.setTimeout(600_000);
  logApi(page, 'user');
  const shot = shooter(page, 'list');
  const { ReplacementPage } = await import('../pages/ReplacementPage');
  const rp = new ReplacementPage(page);
  await rp.openForm();
  await rp.chooseCompanyCode(ownTxData().company);
  const names = () => page.getByRole('button', { name: / · [^·]+ · [\d,]+$/ }).evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim().split(' ')[0]));
  const b = (await rp.sourceCertificateField.boundingBox())!;
  await page.mouse.click(b.x + b.width / 3, b.y + b.height / 2);
  await page.waitForTimeout(1500);
  console.log(`ACTIVE after click: ${await page.evaluate(() => document.activeElement?.tagName)}`);
  await page.keyboard.type('2', { delay: 80 });
  await page.waitForTimeout(2500);
  await shot('typed-2');
  console.log(`NAMES after typing 2 (no blur): ${JSON.stringify(await names())}`);
  await rp.blur();
  await page.waitForTimeout(1500);
  await shot('typed-2-blur');
  console.log(`NAMES after typing 2 + blur: ${JSON.stringify(await names())}`);
  // Scroll over the middle of the list
  await page.mouse.click(b.x + b.width / 3, b.y + b.height / 2);
  await page.waitForTimeout(1200);
  await rp.blur();
  await page.waitForTimeout(1500);
  await shot('reopened');
  console.log(`NAMES reopened: ${JSON.stringify(await names())}`);
  const items = page.getByRole('button', { name: / · [^·]+ · [\d,]+$/ });
  if (await items.count()) {
    const third = (await items.nth(Math.min(2, (await items.count()) - 1)).boundingBox())!;
    for (let i = 0; i < 6; i++) { await page.mouse.move(third.x + 100, third.y + 10); await page.mouse.wheel(0, 200); await page.waitForTimeout(400); }
    await shot('scrolled');
    console.log(`NAMES after scroll: ${JSON.stringify(await names())}`);
  }
  console.log(`FORM TEXT:\n${await rp.form.innerText()}`);
});

test('source list focus by tab', async ({ page }) => {
  test.setTimeout(600_000);
  const shot = shooter(page, 'tab');
  const { ReplacementPage } = await import('../pages/ReplacementPage');
  const rp = new ReplacementPage(page);
  await rp.openForm();
  await rp.chooseCompanyCode(ownTxData().company);
  const names = () => page.getByRole('button', { name: / · [^·]+ · [\d,]+$/ }).evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim().split(/\s/)[0]));
  const active = () => page.evaluate(() => `${document.activeElement?.tagName}:${document.activeElement?.getAttribute('aria-label') ?? ''}`);
  // focus the company field, then Tab until the source field has the text focus
  const cb = (await rp.companyCodeField.boundingBox())!;
  await page.mouse.click(cb.x + cb.width / 3, cb.y + cb.height / 2);
  await page.waitForTimeout(800);
  console.log(`ACTIVE company: ${await active()}`);
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press('Tab');
    await page.waitForTimeout(500);
    console.log(`TAB ${i}: ${await active()} names=${(await names()).length}`);
    if (/INPUT:Search certificates/.test(await active()) || (await active()).startsWith('INPUT') && i > 0) break;
  }
  await page.keyboard.type('29', { delay: 80 });
  await page.waitForTimeout(2500);
  await shot('typed');
  console.log(`NAMES after tab+type: ${JSON.stringify(await names())}`);
  await rp.blur();
  await shot('typed-blur');
  console.log(`NAMES after blur: ${JSON.stringify(await names())}`);
  // Keyboard in the list
  await page.keyboard.press('End').catch(() => undefined);
  await page.waitForTimeout(800);
  console.log(`NAMES after End: ${JSON.stringify(await names())}`);
  // Taller viewport
  await page.setViewportSize({ width: 1280, height: 4000 });
  await page.waitForTimeout(3000);
  await rp.blur();
  const b = (await rp.sourceCertificateField.boundingBox())!;
  await page.mouse.click(b.x + b.width / 3, b.y + b.height / 2);
  await page.waitForTimeout(1200);
  await rp.blur();
  await page.waitForTimeout(2000);
  await shot('tall');
  console.log(`NAMES tall viewport (${(await names()).length}): ${JSON.stringify(await names())}`);
});

test('source search typing', async ({ page }) => {
  test.setTimeout(600_000);
  const shot = shooter(page, 'type');
  const { ReplacementPage } = await import('../pages/ReplacementPage');
  const rp = new ReplacementPage(page);
  await rp.openForm();
  const company = ownTxData().company;
  await rp.chooseCompanyCode(company);
  const want = process.env.PROBE_CERT || '2';
  const active = () => page.evaluate(() => `${document.activeElement?.tagName}:${document.activeElement?.getAttribute('aria-label') ?? ''}`);
  const offered = () => page.getByRole('button', { name: / · [^·]+ · [\d,]+$/ }).evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim().split(/\s/)[0]));
  const tries: Array<[string, () => Promise<void>]> = [
    ['focus then click again to close list', async () => { const b = (await rp.sourceCertificateField.boundingBox())!; await page.mouse.click(b.x + 60, b.y + b.height / 2); await page.waitForTimeout(1000); await rp.blur(); await page.waitForTimeout(1500); await page.mouse.click(b.x + 60, b.y + b.height / 2); await page.waitForTimeout(1000); await page.mouse.click(b.x + 60, b.y + b.height / 2); await page.waitForTimeout(1000); console.log(`  list after 2nd click: ${(await offered()).length}`); }],
    ['focus then Escape', async () => { const b = (await rp.sourceCertificateField.boundingBox())!; await page.mouse.click(b.x + 60, b.y + b.height / 2); await page.waitForTimeout(1000); await rp.blur(); await page.waitForTimeout(1500); await page.mouse.click(b.x + 60, b.y + b.height / 2); await page.waitForTimeout(800); await page.keyboard.press('Escape'); await page.waitForTimeout(800); console.log(`  list after Escape: ${(await offered()).length} active=${await active()}`); }],
    ['click while list open', async () => { const b = (await rp.sourceCertificateField.boundingBox())!; await page.mouse.click(b.x + 60, b.y + b.height / 2); await page.waitForTimeout(1000); await rp.blur(); await page.waitForTimeout(1500); console.log(`  list open: ${(await offered()).length}`); await page.mouse.click(b.x + 60, b.y + b.height / 2); }],
    ['locator click while list open', async () => { const b = (await rp.sourceCertificateField.boundingBox())!; await page.mouse.click(b.x + 60, b.y + b.height / 2); await page.waitForTimeout(1000); await rp.blur(); await page.waitForTimeout(1500); await rp.sourceCertificateField.click({ force: true }); }],
    ['tab from date', async () => { await rp.dateField.focus().catch(() => undefined); for (let i = 0; i < 4; i++) { await page.keyboard.press('Tab'); await page.waitForTimeout(400); if ((await active()).startsWith('INPUT')) break; } }],
    ['double click', async () => { const b = (await rp.sourceCertificateField.boundingBox())!; await page.mouse.click(b.x + 60, b.y + b.height / 2); await page.waitForTimeout(700); await page.mouse.click(b.x + 60, b.y + b.height / 2); }],
    ['dom focus', async () => { await rp.sourceCertificateField.evaluate((e) => (e as HTMLElement).focus()); }],
    ['locator click twice', async () => { await rp.sourceCertificateField.click({ force: true }); await page.waitForTimeout(700); await rp.sourceCertificateField.click({ force: true }); }],
    ['icon click', async () => { const b = (await rp.sourceCertificateField.boundingBox())!; await page.mouse.click(b.x + b.width - 20, b.y + b.height / 2); }],
  ];
  const mode = process.env.PROBE_TYPE || 'type';
  for (const [name, focus] of tries.slice(0, 2)) {
    await rp.blur();
    await focus().catch((e) => console.log(`${name} ERR ${String(e).slice(0, 150)}`));
    await page.waitForTimeout(1000);
    const a = await active();
    if (mode === 'insert') await page.keyboard.insertText(want);
    else if (mode === 'fill') await page.locator('input[aria-label="Search certificates of this company"]').fill(want).catch((e) => console.log(`FILL ERR ${String(e).slice(0, 200)}`));
    else if (mode === 'dom') await page.evaluate((v) => { const el = document.activeElement as HTMLInputElement; el.value = v; el.dispatchEvent(new InputEvent('input', { bubbles: true, data: v, inputType: 'insertText' })); }, want);
    else await page.keyboard.type(want, { delay: 80 });
    console.log(`  value now: ${await page.evaluate(() => (document.activeElement as HTMLInputElement)?.value)}`);
    console.log(`  inputs: ${await page.evaluate(() => [...document.querySelectorAll('input, textarea')].map((e) => {
      const p: string[] = []; let x: Element | null = e.parentElement; for (let i = 0; x && i < 3; i++, x = x.parentElement) p.push(x.tagName.toLowerCase() + (x.className ? '.' + String(x.className).split(' ')[0] : ''));
      return `${e.tagName}[${e.getAttribute('aria-label') ?? ''}] value="${(e as HTMLInputElement).value}" focused=${e === document.activeElement} in ${p.join('<')}`; }).join(' || '))}`);
    if (process.env.PROBE_ENTER) { await page.keyboard.press('Enter'); await page.waitForTimeout(2000); console.log(`  after Enter: offered=${JSON.stringify((await offered()).slice(0, 12))} msg=${await page.getByText(/no certificates of this company match/i).first().isVisible().catch(() => false)} buttons=${JSON.stringify((await page.getByRole('button').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()))).filter((t) => /^2b/.test(t)))}`); }
    await page.waitForTimeout(5000);
    await shot(name);
    console.log(`  buttons now: ${JSON.stringify((await page.getByRole('button').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim().replace(/\s+/g, ' ')))).filter((t) => t.startsWith(want)))}`);
    const msg = await page.getByText(/no certificates of this company match/i).first().isVisible().catch(() => false);
    console.log(`TRY ${name}: active=${a} offered=${JSON.stringify((await offered()).slice(0, 12))} noMatchMsg=${msg}`);
    await rp.blur();
    await page.waitForTimeout(1500);
    console.log(`TRY ${name} after blur: offered=${JSON.stringify((await offered()).slice(0, 12))} noMatchMsg=${await page.getByText(/no certificates of this company match/i).first().isVisible().catch(() => false)}`);
    if ((await offered()).some((x) => x === want)) { console.log(`WORKS: ${name}`); break; }
  }
});

test('source list tall viewport', async ({ page }) => {
  test.setTimeout(600_000);
  const shot = shooter(page, 'tall');
  const { ReplacementPage } = await import('../pages/ReplacementPage');
  const rp = new ReplacementPage(page);
  await rp.openForm();
  await rp.chooseCompanyCode(ownTxData().company);
  const total = (await rp.sourceCertificates(ownTxData().company)).length;
  const names = () => page.getByRole('button', { name: / · [^·]+ · [\d,]+$/ }).evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim().split(/\s/)[0]));
  await page.setViewportSize({ width: 1280, height: 6000 });
  await page.waitForTimeout(3000);
  await rp.blur();
  const b = (await rp.sourceCertificateField.boundingBox())!;
  await page.mouse.click(b.x + b.width / 3, b.y + b.height / 2);
  await page.waitForTimeout(1200);
  await rp.blur();
  await page.waitForTimeout(3000);
  const n = await names();
  console.log(`TALL total=${total} shown=${n.length} last=${n.slice(-5).join(',')}`);
  await page.setViewportSize({ width: 1280, height: 720 });
});

test('source certificate record', async ({ page }) => {
  test.setTimeout(300_000);
  await warmUp(page);
  const seen = page.waitForRequest((r) => /\/api\//.test(r.url()) && !!r.headers().authorization, { timeout: 60_000 });
  await new TransactionPage(page).openTransactions();
  const req = await seen;
  const base = req.url().replace(/\/api\/.*/, '/api');
  const headers = { authorization: req.headers().authorization };
  const company = process.env.PROBE_COMPANY || ownTxData().company;
  const cert = process.env.PROBE_CERT || '109';
  const all = (await (await page.request.get(`${base}/transactions`, { headers })).json()) as Array<{ id: string; companyCode: string; lines: Array<{ newCertificateNumber: string | null }> }>;
  const issuers = all.filter((t) => t.companyCode === company && t.lines.some((l) => l.newCertificateNumber === cert)).map((t) => t.id);
  console.log(`ISSUERS of ${cert}: ${issuers.join(', ') || 'none in /transactions'} (of ${all.length})`);
  const candidates = issuers.length ? issuers : all.filter((t) => t.companyCode === company && /^DIR-/.test(t.id)).map((t) => t.id);
  console.log(`SCANNING ${candidates.length} transactions`);
  for (let i = 0; i < candidates.length; i += 10) {
    const chunk = candidates.slice(i, i + 10);
    const found = await Promise.all(chunk.map(async (id) => {
      const recs = (await (await page.request.get(`${base}/certificates?transactionId=${id}`, { headers })).json().catch(() => [])) as Array<{ number: string }>;
      const hit = Array.isArray(recs) ? recs.find((r) => r.number === cert) : undefined;
      return hit ? `${id}: ${JSON.stringify(hit)}` : '';
    }));
    const hit = found.find(Boolean);
    if (hit) { console.log(`SOURCE RECORD ${hit}`); break; }
  }
});

test('replacement list and numbering', async ({ page, browser }) => {
  test.setTimeout(600_000);
  await warmUp(page);
  await prepareTxData(browser);
  logApi(page, 'user');
  const shot = shooter(page, 'list');
  const tp = new TransactionPage(page);
  await tp.openTransactions();
  await shot('transactions');
  for (const name of ['Companies', 'Certificates']) {
    const b = page.getByRole('button', { name, exact: true }).first();
    if (await b.isVisible().catch(() => false)) { await b.click(); await page.waitForTimeout(2500); await shot(`menu-${name}`); }
  }
  const tab = page.getByRole('button', { name: /^Replacement/ }).first();
  if (await tab.isVisible().catch(() => false)) {
    await tab.click();
    await page.waitForTimeout(3000);
    await shot('replacement-tab');
    const row = page.getByRole('row').filter({ has: page.getByRole('button', { name: 'Actions' }) }).first();
    if (await row.isVisible().catch(() => false)) {
      await row.getByRole('button', { name: 'Actions' }).click();
      await page.waitForTimeout(1500);
      console.log(`ROW ACTIONS: ${JSON.stringify(await menuItems(page))}`);
      await page.keyboard.press('Escape');
    }
  }
  const cn = new CertificateNumberingPage(page);
  await cn.openNumbering();
  await cn.filterByCompany(ownTxData().company).catch(() => undefined);
  await shot('numbering');
  console.log(`NUMBERING: ${JSON.stringify(await cn.rows(ownTxData().company).catch((e) => `ERR ${e}`))}`);
});
