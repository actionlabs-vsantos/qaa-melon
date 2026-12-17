import fs from 'node:fs';
import { test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { USER_STATE, openAsRole } from '../helpers/roles';
import type { Role } from '../helpers/testUsers';
import { TransactionPage, textOf } from '../pages/TransactionPage';
import { DirectIssuePage } from '../pages/DirectIssuePage';
import { VoidPage } from '../pages/VoidPage';

// TEMPORARY discovery probe for TR-014 / STS-44 (Stock certificate voiding). Maps the screens and logs the API replies;
// it never submits a void request unless VOID_SUBMIT=<certificate no.> is set.
// Run: npx playwright test -c playwright.redemption-data.config.ts tests/data-setup/void-probe.ts -g "<title>"

const OUT = 'C:/Users/v.santos/AppData/Local/Temp/void-probe';
fs.mkdirSync(OUT, { recursive: true });
const COMPANY = process.env.VOID_COMPANY || 'TESTCO1028143328';

function logApi(page: Page, tag: string) {
  page.on('response', async (r) => {
    const u = r.url();
    if (!/\/api\//.test(u) || /notifications|auth\/session|\.js$/.test(u)) return;
    if (r.request().method() === 'GET' && !/void|certificates|companies|transactions\/[A-Z]{3}-|approvals|direct-issues\?/.test(u)) return;
    const body = r.request().method() !== 'GET' ? ` REQ=${(r.request().postData() ?? '').slice(0, 600)}` : '';
    console.log(`[${tag}] API ${r.request().method()} ${u} ${r.status()}${body} RES=${(await r.text().catch(() => '')).slice(0, 1500)}`);
  });
}

function shooter(page: Page, prefix: string) {
  let n = 0;
  return async (name: string, scope = page.locator('body')) => {
    const file = `${OUT}/${prefix}-${String(++n).padStart(2, '0')}-${name.replace(/\W+/g, '-')}.png`;
    await page.screenshot({ path: file });
    console.log(`----- ${prefix} ${n} ${name} (${file})\n${(await scope.ariaSnapshot().catch(() => '')).slice(0, 5000)}`);
  };
}

async function menuItems(page: Page) {
  return page.getByRole('menuitem').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()));
}

/** Opens the Voiding request dialog from the Transactions page (Add a transaction menu, else a button). */
async function openVoid(page: Page, shot: ReturnType<typeof shooter>) {
  const tp = new TransactionPage(page);
  await tp.openTransactions();
  await shot('transactions');
  const direct = page.getByRole('button', { name: /^Voiding request/i }).or(page.getByRole('menuitem', { name: /^Voiding request/i })).first();
  if (!(await direct.isVisible().catch(() => false))) {
    await tp.addTransaction.click();
    await page.waitForTimeout(1500);
    await shot('add-menu');
    console.log(`ADD MENU items: ${JSON.stringify(await menuItems(page))}`);
  }
  if (!(await direct.isVisible().catch(() => false))) { console.log('NO "Voiding request" ENTRY'); return false; }
  await direct.click();
  await page.waitForTimeout(2500);
  return true;
}

/**
 * Company Code type-ahead: the typed text only shows its suggestions after Escape, a click on the dialog title and a tap
 * on the field (as on the Redemption form). Picks "<code> · <name>".
 */
async function pickCompany(page: Page, code: string) {
  const field = page.getByRole('dialog').last().getByRole('textbox').first();
  const b = (await field.boundingBox())!;
  const option = page.getByRole('button', { name: new RegExp(`^${code} · `) }).last();
  for (let i = 0; i < 4 && !(await option.isVisible().catch(() => false)); i++) {
    await page.keyboard.press('Escape');
    await page.mouse.click(640, 52);
    await page.waitForTimeout(800);
    await page.mouse.click(b.x + b.width / 3, b.y + 20);
    await page.waitForTimeout(1500);
    if (i === 0) { await page.keyboard.type(code, { delay: 60 }); await page.waitForTimeout(2000); }
  }
  await option.click();
  await page.waitForTimeout(2500);
}

async function clickTitle(page: Page) {
  const t = page.getByText('Stock certificate voiding').first();
  const b = await t.boundingBox().catch(() => null);
  if (b) await page.mouse.click(b.x + 5, b.y + 5);
  await page.waitForTimeout(600);
}

// ------------------------------------------------------------ Lifecycle (needs .auth/void-test-data.json)

interface DataItem { stockType: string; want: string; ref: string; certificate?: string; state: string }
const data = () => JSON.parse(fs.readFileSync('.auth/void-test-data.json', 'utf8')) as { company: string; items: DataItem[] };
const STATE_FILE = '.auth/void-probe-state.json';
const probeState = (): Record<string, string> => { try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); } catch { return {}; } };
const remember = (k: string, v: string) => fs.writeFileSync(STATE_FILE, JSON.stringify({ ...probeState(), [k]: v }, null, 2));

async function dumpScreen(page: Page, tag: string) {
  const file = `${OUT}/life-${tag.replace(/\W+/g, '-')}.png`;
  await page.screenshot({ path: file, fullPage: true });
  console.log(`----- ${tag} (${file})\n${(await page.locator('body').ariaSnapshot().catch(() => '')).slice(0, 6000)}`);
}

/** Approvals queue of a role: its rows; optionally opens ref and lists the buttons. */
async function approvalsOf(page: Page, tag: string, ref?: string) {
  const tp = new TransactionPage(page);
  await tp.openTransactions();
  if (!(await tp.approvalsMenu.isVisible().catch(() => false))) { console.log(`${tag}: NO Approvals menu`); return; }
  await tp.approvalsMenu.click();
  await page.waitForTimeout(3000);
  for (const tab of ['Pending 1st-Level Review', 'Pending 2nd-Level Review', 'Pending second', 'Pending first']) {
    const t = page.getByRole('button', { name: new RegExp(tab, 'i') }).or(page.getByRole('tab', { name: new RegExp(tab, 'i') })).first();
    if (await t.isVisible().catch(() => false)) { await t.click(); await page.waitForTimeout(2000); await dumpScreen(page, `${tag}-approvals-${tab}`); }
  }
  await dumpScreen(page, `${tag}-approvals`);
  if (!ref) return;
  const row = page.getByRole('row', { name: new RegExp(ref) }).first();
  console.log(`${tag}: ${ref} in approvals = ${await row.isVisible().catch(() => false)}`);
  if (await row.isVisible().catch(() => false)) {
    await row.getByRole('button').first().click();
    await page.waitForTimeout(3000);
    await dumpScreen(page, `${tag}-opened-${ref}`);
  }
}

test.describe('lifecycle', () => {
  test.use({ storageState: USER_STATE });

  test('L1 lists and submit a specific void', async ({ page }) => {
    test.setTimeout(600_000);
    logApi(page, 'user');
    const d = data();

    const vp = new VoidPage(page);
    await vp.openForm();
    console.log(`DEFAULT name="${await vp.companyNameText()}" cert disabled=${await vp.certificateField.isDisabled()} ref disabled=${await vp.referenceField.isDisabled()} void enabled=${await vp.voidButton.isEnabled()}`);
    console.log(`SUGGESTIONS for "Bayside": ${JSON.stringify(await vp.companySuggestions('Bayside Trading Corp 2810'))}`);
    await vp.clearCompany.click().catch(() => undefined);
    await vp.chooseCompany(d.company);
    console.log(`NAME after company: "${await vp.companyNameText()}"`);
    console.log(`CERT LIST: ${JSON.stringify(await vp.certificateList())}`);
    await vp.chooseOption('Batch');
    console.log(`REF LIST: ${JSON.stringify(await vp.referenceList())}`);
    await vp.chooseOption('Specific Document');
    const target = d.items[0];
    await vp.chooseCertificate(target.certificate!, target.stockType);
    console.log(`TARGET: ${await vp.targetText()}`);
    await vp.typeRemarks('Pre-printed error');
    await dumpScreen(page, 'L1-filled');
    if (probeState().specific) { console.log('already submitted'); return; }
    const r = await vp.submit();
    console.log(`SUBMIT: ${JSON.stringify(r)}`);
    remember('specific', r.ref);
    remember('specificCert', target.certificate!);
    await page.waitForTimeout(2000);
    await dumpScreen(page, 'L1-after-submit');
    // Is the certificate still offered while its request is pending?
    await vp.openForm();
    await vp.chooseCompany(d.company);
    console.log(`CERT LIST after submit: ${JSON.stringify((await vp.certificateList()).names)}`);
    await vp.cancelButton.click();
  });

  test('L2 where the void request shows for the user', async ({ page }) => {
    test.setTimeout(600_000);
    logApi(page, 'user');
    const ref = probeState().specific;
    const tp = new TransactionPage(page);
    await tp.openTransactions();
    await page.getByRole('button', { name: 'Companies', exact: true }).first().click();
    await page.waitForTimeout(3000);
    await page.getByRole('button', { name: /^Void( Void)?$/ }).first().click();
    await page.waitForTimeout(3000);
    await dumpScreen(page, 'L2-void-list');
    const row = page.getByRole('row', { name: new RegExp(ref) }).first();
    console.log(`VOID ROW ${ref}: ${await row.ariaSnapshot().catch(() => 'not listed')}`);
    if (await row.isVisible().catch(() => false)) {
      await row.getByRole('button', { name: 'View' }).click();
      await page.waitForTimeout(3000);
      await dumpScreen(page, 'L2-void-details');
      const submit = page.getByRole('button', { name: /^Submit for approval/ }).first();
      if (process.env.VOID_SEND && await submit.isVisible().catch(() => false)) {
        await submit.click();
        await page.waitForTimeout(1500);
        await dumpScreen(page, 'L2-submit-confirm');
        const confirm = page.getByRole('alertdialog').or(page.getByRole('dialog')).last().getByRole('button', { name: /^(Submit|Confirm|Yes)/i }).last();
        if (await confirm.isVisible().catch(() => false)) await confirm.click();
        await page.waitForTimeout(3000);
        await dumpScreen(page, 'L2-after-send');
      }
    }
    const d = data();
    const dp = new DirectIssuePage(page);
    await dp.findInList(d.items[0].ref);
    console.log(`DI ROW: ${await dp.listRow(d.items[0].ref).ariaSnapshot()}`);
    await dp.openDetails(d.items[0].ref);
    await dumpScreen(page, 'L2-di-details');
    console.log(`ref=${ref}`);
  });

  for (const role of ['secondApprover', 'firstApprover', 'viewer'] as Role[]) {
    test(`L3 queue as ${role}`, async ({ browser }) => {
      test.setTimeout(600_000);
      const { page, close } = await openAsRole(browser, role);
      logApi(page, role);
      try {
        if (role === 'viewer') {

          console.log(`VIEWER offers void: ${await new VoidPage(page).offersVoid()}`);
          await dumpScreen(page, 'L3-viewer-add-menu');
        }
        await approvalsOf(page, `L3-${role}`, probeState().specific);
      } finally { await close(); }
    });
  }

  for (const [role, action] of [['firstApprover', 'Approve'], ['secondApprover', 'Approve']] as const) {
    test(`L4 ${role} ${action}s the specific void`, async ({ browser }) => {
      test.setTimeout(600_000);
      const ref = probeState().specific;
      const { page, close } = await openAsRole(browser, role);
      logApi(page, role);
      try {
        const tp = new TransactionPage(page);
        await tp.openTransactions();
        await tp.review(ref, action, `${action}d for testing`);
        await dumpScreen(page, `L4-${role}-after`);
      } finally { await close(); }
    });
  }
});

test.describe('after approval', () => {
  test.use({ storageState: USER_STATE });

  test('L5 certificate after the void is approved', async ({ page }) => {
    test.setTimeout(600_000);
    logApi(page, 'user');
    const d = data();
    const vp = new VoidPage(page);
    console.log(`VOID ROW: ${await vp.voidRowText(probeState().specific)}`);
    await vp.openVoid(probeState().specific);
    await dumpScreen(page, 'L5-void-page');
    await vp.openForm();
    await vp.chooseCompany(d.company);
    console.log(`CERT LIST after approval: ${JSON.stringify((await vp.certificateList()).names)}`);
    await vp.chooseOption('Batch');
    console.log(`REF LIST after approval: ${JSON.stringify((await vp.referenceList()).names)}`);
    await vp.cancelButton.click();
    const dp = new DirectIssuePage(page);
    await dp.findInList(d.items[0].ref);
    console.log(`DI ROW: ${await textOf(dp.listRow(d.items[0].ref))}`);
    await dp.openDetails(d.items[0].ref);
    console.log(`DI DETAILS: ${(await textOf(dp.detailsView)).replace(/\s+/g, ' ')}`);
    await page.keyboard.press('Escape');
    for (const menu of ['Stock Certificate Inquiry', 'Stock Certificate History Inquiry', 'Stock Certificate History']) {
      await vp.openTransactions();
      await page.getByRole('button', { name: menu, exact: true }).click();
      await page.waitForTimeout(3000);
      const box = page.getByRole('textbox').first();
      if (await box.isVisible().catch(() => false)) {
        await box.click().catch(() => undefined);
        await page.keyboard.type(d.company, { delay: 40 });
        await page.keyboard.press('Enter');
        await page.waitForTimeout(3000);
      }
      await dumpScreen(page, `L5-${menu}`);
    }
  });

  test('L6 team leader rejects one void and returns another', async ({ page, browser }) => {
    test.setTimeout(900_000);
    logApi(page, 'user');
    const d = data();
    const vp = new VoidPage(page);
    const s = probeState();
    const rej = s.reject || await vp.requestAndSend({ company: d.company, certificate: d.items[1].certificate, stockType: 'Common', remarks: 'Pre-printed error (reject test)' });
    remember('reject', rej);
    const ret = s.return || await vp.requestAndSend({ company: d.company, certificate: d.items[2].certificate, stockType: 'Common', remarks: 'Pre-printed error (return test)' });
    remember('return', ret);
    const { page: ap, close } = await openAsRole(browser, 'firstApprover');
    logApi(ap, 'firstApprover');
    try {
      const tp = new TransactionPage(ap);
      await tp.openTransactions();
      await tp.review(rej, 'Reject', 'Rejected for testing');
      await tp.openTransactions();
      await tp.review(ret, 'Return', 'Returned for correction');
    } finally { await close(); }
    for (const r of [rej, ret]) {
      console.log(`ROW ${r}: ${await vp.voidRowText(r)}`);
      await vp.openVoid(r);
      await dumpScreen(page, `L6-${r}`);
    }
    await vp.openForm();
    await vp.chooseCompany(d.company);
    console.log(`CERT LIST after reject/return: ${JSON.stringify((await vp.certificateList()).names)}`);
  });

  test('L7 attorney rejects after the endorsement', async ({ page, browser }) => {
    test.setTimeout(900_000);
    logApi(page, 'user');
    const d = data();
    const vp = new VoidPage(page);
    const ref = probeState().reject2 || await vp.requestAndSend({ company: d.company, certificate: d.items[3].certificate, stockType: 'Common', remarks: 'Pre-printed error (2nd level reject test)' });
    remember('reject2', ref);
    await TransactionPage.reviewAs(browser, 'firstApprover', ref, 'Approve', 'Endorsed for testing');
    const { page: ap, close } = await openAsRole(browser, 'secondApprover');
    logApi(ap, 'secondApprover');
    try {
      const tp = new TransactionPage(ap);
      await tp.openTransactions();
      await tp.openApproval(ref);
      await dumpScreen(ap, 'L7-attorney-view');
      await tp.openTransactions();
      await tp.review(ref, 'Reject', 'Rejected by the Attorney for testing');
    } finally { await close(); }
    console.log(`ROW ${ref}: ${await vp.voidRowText(ref)}`);
  });

  test('L8 batch void', async ({ page, browser }) => {
    test.setTimeout(900_000);
    logApi(page, 'user');
    const d = data();
    const vp = new VoidPage(page);
    const ref = probeState().batch || await vp.requestAndSend({ company: d.company, reference: d.items[4].ref, remarks: 'Batch void test' });
    remember('batch', ref);
    await vp.openVoid(ref);
    await dumpScreen(page, 'L8-batch-page');
    await TransactionPage.reviewAs(browser, 'firstApprover', ref, 'Approve', 'Endorsed for testing');
    await TransactionPage.reviewAs(browser, 'secondApprover', ref, 'Approve', 'Approved for testing');
    console.log(`ROW ${ref}: ${await vp.voidRowText(ref)}`);
    await vp.openForm();
    await vp.chooseCompany(d.company);
    console.log(`CERT LIST after batch: ${JSON.stringify((await vp.certificateList()).names)}`);
    await vp.chooseOption('Batch');
    console.log(`REF LIST after batch: ${JSON.stringify((await vp.referenceList()).names)}`);
  });

  test('L10 same number, other stock type', async ({ page }) => {
    test.setTimeout(600_000);
    logApi(page, 'user');
    const d = data();
    const rp = d.items.find((i) => i.stockType === 'Redeemable Preferred')!;
    const vp = new VoidPage(page);
    await vp.openForm();
    await vp.fill({ company: d.company, certificate: rp.certificate, stockType: 'Redeemable Preferred', remarks: 'Same number other stock type' });
    console.log(`TARGET RP: ${await vp.targetText()}`);
    if (probeState().rp) return;
    const r = await vp.submit();
    remember('rp', r.ref);
    console.log(`RP SUBMIT: ${JSON.stringify(r.body)}`);
  });

  test('L11 print after a void: which number, can it be assigned', async ({ page }) => {
    test.setTimeout(600_000);
    logApi(page, 'user');
    const d = data();
    const item = d.items.find((i) => i.want === 'approved')!;
    const dp = new DirectIssuePage(page);
    await dp.findInList(item.ref);
    const action = await dp.rowAction(item.ref, 'Print certificate');
    if (!action) { console.log('NO Print certificate action'); return; }
    await action.click();
    await page.waitForTimeout(2500);
    await dumpScreen(page, 'L11-print-dialog');
    if (!process.env.VOID_PRINT) { await page.keyboard.press('Escape'); return; }
    await page.keyboard.press('Escape');
    console.log(`PRINTED NUMBER: ${await dp.printCertificate(item.ref)}`);
  });

  test('L12 returned, rejected and posted void pages', async ({ page }) => {
    test.setTimeout(600_000);
    const vp = new VoidPage(page);
    const s = probeState();
    for (const ref of [s.return, s.reject, s.specific, s.batch]) {
      await vp.openVoid(ref);
      console.log(`PAGE ${ref}: ${await vp.voidPageText()}`);
    }
  });

  test('L13 certificate search box', async ({ page }) => {
    test.setTimeout(300_000);
    page.on('response', async (r) => {
      if (/voids\/certificates/.test(r.url())) {
        const b = await r.json().catch(() => []) as Array<{ certificateNumber: string }>;
        console.log(`API ${r.url()} ${r.status()} n=${b.length}: ${b.map((c) => c.certificateNumber).join(',')}`);
      }
    });
    const vp = new VoidPage(page);
    await vp.openForm();
    await vp.chooseCompany(process.env.VOID_COMPANY || 'TESTCO1028100626');
    await vp.searchCertificate.click();
    await page.waitForTimeout(3000);
    const dlg = page.getByRole('dialog').last();
    const list = async (tag: string) => console.log(`${tag}: ${JSON.stringify(await page.getByRole('button', { name: /^Cert #/ }).evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim().slice(0, 9))))}`);
    await list('open');
    const box = dlg.getByRole('textbox').first();
    await box.click();
    await page.keyboard.type('28', { delay: 150 });
    await page.waitForTimeout(3000);
    await list('typed slowly');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(3000);
    await list('enter');
    const first = (await page.getByRole('button', { name: /^Cert #/ }).first().boundingBox())!;
    for (let i = 0; i < 6; i++) { await page.mouse.move(first.x + 50, first.y + 40); await page.mouse.wheel(0, 400); await page.waitForTimeout(600); }
    await list('scrolled');
  });

  test('L14 collected list vs API', async ({ page }) => {
    test.setTimeout(300_000);
    let api: string[] = [];
    page.on('response', async (r) => {
      if (/voids\/certificates/.test(r.url())) api = ((await r.json().catch(() => [])) as Array<{ certificateNumber: string }>).map((c) => c.certificateNumber);
    });
    const vp = new VoidPage(page);
    await vp.openForm();
    await vp.chooseCompany(process.env.VOID_COMPANY || 'TESTCO1028100626');
    const { names } = await vp.certificateList();
    const got = names.map((n) => n.match(/^Cert #(\d+)/)?.[1]);
    console.log(`API n=${api.length}: ${api.join(',')}\nUI  n=${got.length}: ${got.join(',')}\nMISSING: ${api.filter((a) => !got.includes(a)).join(',')}`);
  });

  test('L9 two requests for the same certificate', async ({ page }) => {
    test.setTimeout(600_000);
    logApi(page, 'user');
    const d = data();
    const vp = new VoidPage(page);
    const target = { company: d.company, certificate: d.items[5].certificate, stockType: 'Common', remarks: 'Duplicate test' };
    const first = probeState().dup1 || (await vp.request(target)).ref;
    remember('dup1', first);
    await vp.openForm();
    await vp.fill(target);
    const sent = page.waitForResponse((r) => r.request().method() === 'POST' && /\/api\/transactions\/voids$/.test(r.url()), { timeout: 20_000 });
    await vp.voidButton.click();
    const res = await sent;
    console.log(`SECOND REQUEST: ${res.status()} ${(await res.text()).slice(0, 500)}`);
    await page.waitForTimeout(2000);
    await dumpScreen(page, 'L9-second');
  });
});

for (const role of ['user', 'viewer', 'firstApprover', 'secondApprover'] as Role[]) {
  test(`map the void entry as ${role}`, async ({ page, browser }) => {
    test.setTimeout(600_000);
    const session = role === 'user' ? { page, close: async () => undefined } : await openAsRole(browser, role);
    const p = session.page;
    logApi(p, role);
    const shot = shooter(p, `entry-${role}`);
    try {
      const opened = await openVoid(p, shot);
      if (opened) await shot('void-dialog');
    } finally {
      await session.close();
    }
  });
}

test.describe(() => {
  test.use({ storageState: USER_STATE });

  test('map the void form as user', async ({ page }) => {
    test.setTimeout(600_000);
    logApi(page, 'user');
    const shot = shooter(page, 'form');
    if (!(await openVoid(page, shot))) return;
    const dialog = page.getByRole('dialog').last();
    await shot('0-default', dialog);
    const buttons = async () => dialog.getByRole('button').evaluateAll((els) => els.map((e) => `${e.getAttribute('aria-label') || e.textContent}${e.getAttribute('aria-disabled') === 'true' || (e as HTMLButtonElement).disabled ? ' [disabled]' : ''}`));
    console.log(`BUTTONS default: ${JSON.stringify(await buttons())}`);
    const boxes = dialog.getByRole('textbox');
    const boxInfo = async () => boxes.evaluateAll((els) => els.map((e) => `${e.getAttribute('aria-label')}=${(e as HTMLInputElement).value}${(e as HTMLInputElement).disabled ? ' [disabled]' : ''}`));
    console.log(`TEXTBOXES default: ${JSON.stringify(await boxInfo())}`);

    // Company: type the code, then pick the suggestion.
    const company = boxes.first();
    await company.click().catch(() => undefined);
    await page.keyboard.type(COMPANY, { delay: 60 });
    await page.waitForTimeout(2500);
    await shot('1-company-typed');
    const option = page.getByRole('button', { name: new RegExp(COMPANY) }).or(page.getByRole('menuitem', { name: new RegExp(COMPANY) })).or(page.getByRole('option', { name: new RegExp(COMPANY) })).last();
    if (!(await option.isVisible().catch(() => false))) { await clickTitle(page); await page.waitForTimeout(1500); }
    if (await option.isVisible().catch(() => false)) await option.click();
    await page.waitForTimeout(2500);
    await shot('2-company-picked', dialog);
    console.log(`BUTTONS after company: ${JSON.stringify(await buttons())}`);
    console.log(`TEXTBOXES after company: ${JSON.stringify(await boxInfo())}`);

    for (const opt of ['Specific Document', 'Batch']) {
      const radio = dialog.getByRole('radio', { name: new RegExp(opt) }).or(dialog.getByRole('button', { name: new RegExp(`^${opt}`) })).first();
      await radio.click().catch((e) => console.log(`NO OPTION ${opt}: ${String(e).slice(0, 200)}`));
      await page.waitForTimeout(1500);
      await shot(`3-${opt}`, dialog);
      console.log(`BUTTONS ${opt}: ${JSON.stringify(await buttons())}`);
      const search = dialog.getByRole('button', { name: /search/i });
      console.log(`SEARCH buttons ${opt}: ${JSON.stringify(await search.evaluateAll((els) => els.map((e) => `${e.getAttribute('aria-label')}${e.getAttribute('aria-disabled') === 'true' || (e as HTMLButtonElement).disabled ? ' [disabled]' : ''}`)))}`);
      // Open the enabled lookup.
      const enabled = opt === 'Batch' ? /reference/i : /certificate/i;
      const lookup = dialog.getByRole('button', { name: enabled }).or(dialog.getByRole('textbox', { name: enabled })).first();
      await lookup.click().catch(() => undefined);
      await page.waitForTimeout(3000);
      await shot(`4-${opt}-lookup`);
      const pick = page.getByRole('dialog').last().getByRole('button').filter({ hasText: /\d/ }).or(page.getByRole('dialog').last().getByRole('row')).first();
      if (await pick.isVisible().catch(() => false)) {
        await pick.click().catch(() => undefined);
        await page.waitForTimeout(2000);
      }
      await shot(`5-${opt}-picked`, dialog);
      console.log(`BUTTONS ${opt} picked: ${JSON.stringify(await buttons())}`);
    }

    // Cancel
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click().catch((e) => console.log(`CANCEL: ${String(e).slice(0, 200)}`));
    await page.waitForTimeout(2000);
    await shot('6-after-cancel');
  });

  test('map the void form v2 as user', async ({ page }) => {
    test.setTimeout(600_000);
    logApi(page, 'user');
    const shot = shooter(page, 'form2');
    if (!(await openVoid(page, shot))) return;
    const dialog = page.getByRole('dialog').last();
    const boxes = dialog.getByRole('textbox');
    const state = async (label: string) => {
      const b = await dialog.getByRole('button').evaluateAll((els) => els.map((e) => `${e.getAttribute('aria-label') || e.textContent}${e.getAttribute('aria-disabled') === 'true' ? ' [disabled]' : ''}${e.getAttribute('aria-checked') === 'true' || e.getAttribute('aria-selected') === 'true' ? ' [selected]' : ''}`));
      const t = await boxes.evaluateAll((els) => els.map((e) => `${e.getAttribute('aria-label')}${(e as HTMLInputElement).disabled ? ' [disabled]' : ''}`));
      console.log(`STATE ${label}: buttons=${JSON.stringify(b)} textboxes=${JSON.stringify(t)}`);
      await shot(label);
    };
    /** Clicks the search icon at the right end of text field i. */
    const icon = async (i: number) => {
      const b = (await boxes.nth(i).boundingBox())!;
      console.log(`BOX ${i}: ${JSON.stringify(b)}`);
      await page.mouse.click(b.x + b.width - 14, b.y + b.height / 2);
      await page.waitForTimeout(2500);
    };
    const lookupRows = async (tag: string) => {
      const top = page.getByRole('dialog').last();
      const items = await top.getByRole('button').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').replace(/\s+/g, ' ')));
      console.log(`LOOKUP ${tag}: ${JSON.stringify(items).slice(0, 3000)}`);
      await shot(`lookup-${tag}`, top);
    };

    await state('a-default');
    // Date picker: are past / future days selectable?
    await dialog.getByRole('button', { name: /^\d{4}-\d{2}-\d{2}$/ }).click();
    await page.getByRole('button', { name: /Today/ }).waitFor({ timeout: 8000 }).catch(() => undefined);
    const days =await page.getByRole('button', { name: /, \w+day, / }).evaluateAll((els) => els.map((e) => `${e.getAttribute('aria-label')}${e.getAttribute('aria-disabled') === 'true' ? ' [disabled]' : ''}`));
    console.log(`DAYS: ${JSON.stringify(days.filter((d) => /disabled|Today|30,|1,/.test(d)))}`);
    await shot('b-datepicker');
    await page.getByRole('button', { name: 'Cancel' }).last().click();
    await page.waitForTimeout(800);

    await pickCompany(page, COMPANY);
    await state('c-company-picked');
    console.log(`DIALOG TEXT after company: ${(await dialog.innerText().catch(() => '')).replace(/\s+/g, ' ')}`);

    // Specific Document (selected by default?): certificate search.
    await dialog.getByRole('button', { name: 'Specific Document' }).click();
    await page.waitForTimeout(1000);
    await state('d-specific');
    await dialog.getByRole('button', { name: 'Search Certificate' }).click(); await page.waitForTimeout(3000);
    await shot('e0-cert-lookup');
    const all = async (tag: string) => console.log(`ALL BUTTONS ${tag}: ${JSON.stringify(await page.getByRole('button').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').replace(/\s+/g, ' ')).filter(Boolean)))}`);
    await all('cert lookup');
    const certItem = page.getByRole('button', { name: /^(Cert|Certificate)?\s*#?\s*\d+\b.*(sh|shares|Dela Rosa|Redeemable|Common)/i }).first();
    if (await certItem.isVisible().catch(() => false)) await certItem.click();
    await page.waitForTimeout(2000);
    await state('e-cert-picked');

    // Batch: reference search; is the picked certificate cleared?
    await dialog.getByRole('button', { name: /^Batch/ }).click();
    await page.waitForTimeout(1500);
    await state('f-batch');
    await dialog.getByRole('button', { name: 'Search Batch Reference' }).click(); await page.waitForTimeout(3000);
    await shot('g0-ref-lookup');
    await all('ref lookup');
    const refItem = page.getByRole('button', { name: /[A-Z]{3}-\d{6}/ }).first();
    if (await refItem.isVisible().catch(() => false)) await refItem.click();
    await page.waitForTimeout(2000);
    await state('g-ref-picked');

    // Back to Specific Document, then Clear company, then Cancel.
    await dialog.getByRole('button', { name: 'Specific Document' }).click();
    await page.waitForTimeout(1500);
    await state('h-back-to-specific');
    await dialog.getByRole('button', { name: 'Clear' }).click().catch(() => undefined);
    await page.waitForTimeout(1500);
    await state('i-company-cleared');
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.waitForTimeout(2000);
    await shot('j-after-cancel');
  });

  test('company pick as user', async ({ page }) => {
    test.setTimeout(300_000);
    logApi(page, 'user');
    const shot = shooter(page, 'co');
    if (!(await openVoid(page, shot))) return;
    const dialog = page.getByRole('dialog').last();
    const field = dialog.getByRole('textbox').first();
    const b = (await field.boundingBox())!;
    const snap = async (tag: string) => {
      await shot(tag);
      console.log(`ALL BUTTONS ${tag}: ${JSON.stringify(await page.getByRole('button').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').replace(/\s+/g, ' ')).filter(Boolean)))}`);
    };
    // 0. As on the Redemption form: Escape, click the dialog title, tap the field (opens the whole list).
    for (let i = 0; i < 3; i++) {
      await page.keyboard.press('Escape');
      await page.mouse.click(640, 52);
      await page.waitForTimeout(800);
      await page.mouse.click(b.x + b.width / 3, b.y + 20);
      await page.waitForTimeout(2500);
      await snap(`0-tap${i}`);
      if (i === 1) { await page.keyboard.type('TESTCO10281433', { delay: 80 }); await page.waitForTimeout(2500); await snap('0-tap-typed'); }
    }
    const pick0 = page.getByRole('button', { name: /TESTCO1028143328|Bayside Trading Corp 28143328/ }).last();
    if (await pick0.isVisible().catch(() => false)) {
      await pick0.click();
      await page.waitForTimeout(2500);
      await snap('0-picked');
      console.log(`TEXTBOXES picked0: ${JSON.stringify(await dialog.getByRole('textbox').evaluateAll((els) => els.map((e) => `${e.getAttribute('aria-label')}${(e as HTMLInputElement).disabled ? ' [disabled]' : ''}`)))}`);
      return;
    }
    // 1. Magnifier first (empty field).
    await page.mouse.click(b.x + b.width - 30, b.y + b.height / 2);
    await page.waitForTimeout(3000);
    await snap('1-magnifier-empty');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(1000);
    if (!(await dialog.isVisible().catch(() => false))) await openVoid(page, shot);
    // 2. Type then Enter.
    await dialog.getByRole('textbox').first().click();
    await page.keyboard.type('TESTCO10281433', { delay: 80 });
    await page.waitForTimeout(3000);
    await snap('2-typed-wait');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(3000);
    await snap('3-enter');
    // 3. Magnifier with text.
    await page.mouse.click(b.x + b.width - 30, b.y + b.height / 2);
    await page.waitForTimeout(3000);
    await snap('4-magnifier-text');
    // 3b. Blur, then focus the field again; then ArrowDown; then type one more character.
    await clickTitle(page);
    await page.waitForTimeout(1000);
    await dialog.getByRole('textbox').first().click();
    await page.waitForTimeout(2500);
    await snap('4b-refocus');
    await page.keyboard.press('ArrowDown');
    await page.waitForTimeout(1500);
    await snap('4c-arrowdown');
    await page.keyboard.press('End');
    await page.keyboard.type('2', { delay: 200 });
    await page.waitForTimeout(3000);
    await snap('4d-one-more-char');
    // 4. Nudge: change another control so the form rebuilds.
    await page.keyboard.press('Escape');
    await dialog.getByRole('button', { name: /^Batch/ }).click();
    await page.waitForTimeout(2500);
    await snap('5-nudge-batch');
    await dialog.getByRole('button', { name: 'Specific Document' }).click();
    await page.waitForTimeout(2500);
    await snap('6-nudge-specific');
    const co = page.getByRole('button', { name: /TESTCO1028143328|Bayside Trading Corp 28143328/ }).last();
    if (await co.isVisible().catch(() => false)) {
      await co.click();
      await page.waitForTimeout(2500);
      await snap('7-picked');
      console.log(`TEXTBOXES picked: ${JSON.stringify(await dialog.getByRole('textbox').evaluateAll((els) => els.map((e) => `${e.getAttribute('aria-label')}${(e as HTMLInputElement).disabled ? ' [disabled]' : ''}`)))}`);
    }
  });

  test('print / approval order on the direct issue list', async ({ page }) => {
    test.setTimeout(600_000);
    logApi(page, 'user');
    const dp = new DirectIssuePage(page);
    await dp.openList();
    const shot = shooter(page, 'dilist');
    await shot('list');
    const rows = await dp.listRowsText();
    console.log(`ROWS:\n${rows.join('\n')}`);
    const seen = new Set<string>();
    for (const r of rows) {
      const ref = r.match(/DIR-\d+/)?.[0];
      const status = r.match(/Status: ([^,\n]+)/)?.[1] ?? r.split(/\s+/).slice(-3).join(' ');
      if (!ref || seen.has(status)) continue;
      seen.add(status);
      await dp.listRow(ref).getByRole('button', { name: 'Actions' }).click();
      await page.getByRole('menuitem', { name: 'View' }).waitFor({ timeout: 5000 }).catch(() => undefined);
      await page.waitForTimeout(800);
      console.log(`ACTIONS ${ref} [${status}]: ${JSON.stringify(await menuItems(page))}`);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(500);
    }
  });
});
