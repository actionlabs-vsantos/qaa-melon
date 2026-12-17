import fs from 'node:fs';
import { test, expect } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';
import { USER_STATE, openAsRole } from '../helpers/roles';
import type { Role } from '../helpers/testUsers';
import { DirectIssuePage } from '../pages/DirectIssuePage';
import { TransactionPage } from '../pages/TransactionPage';
import { ownTxData, prepareTxData } from '../helpers/reusableTxData';
import { shareRecordsOf } from '../helpers/shareRecords';
import { enableFlutterSemantics, gotoWithRetry, typeInto } from '../helpers/flutter';

// TEMPORARY discovery probe for TR-016 / STS-45 (Transaction void: undo / correction request & approval).
// Maps the screens and logs the API replies. The "flow" test makes its own posted direct issue on the automation's
// reusable company and raises / approves an undo request on it (state in .auth/undo-probe.json, resumable).
// Run: npx playwright test -c playwright.redemption-data.config.ts tests/data-setup/undo-probe.ts -g "<title>"

const OUT = 'C:/Users/v.santos/AppData/Local/Temp/undo-probe';
fs.mkdirSync(OUT, { recursive: true });
const FILE = process.env.UNDO_STATE_FILE || '.auth/undo-probe.json';
type State = Record<string, string | boolean | undefined>;
const load = (): State => { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return {}; } };
const save = (s: State) => fs.writeFileSync(FILE, JSON.stringify(s, null, 2));

function logApi(page: Page, tag: string) {
  page.on('response', async (r) => {
    const u = r.url();
    if (!/\/api\//.test(u) || /notifications|auth\/session|\.js$/.test(u)) return;
    if (r.request().method() === 'GET' && !/void|transactions\/[A-Z]{3}-|approvals|audit|certificates|share/.test(u)) return;
    const body = r.request().method() !== 'GET' ? ` REQ=${(r.request().postData() ?? '').slice(0, 600)}` : '';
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

/** Opens the row's Actions menu on the Direct issue list (paging until the row shows) and returns its items. */
async function rowActions(page: Page, ref: string) {
  const dp = new DirectIssuePage(page);
  await dp.openList();
  for (let p = 0; p < 20 && !(await dp.listRow(ref).count()); p++) {
    await page.getByRole('button', { name: 'Next', exact: true }).click();
    await page.waitForTimeout(2000);
  }
  const row = dp.listRow(ref);
  await expect(row, `${ref} in the Direct issue list`).toBeVisible({ timeout: 20_000 });
  console.log(`ROW ${ref}: ${await row.ariaSnapshot().catch(() => '')}`);
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt) await page.keyboard.press('Escape');
    await row.getByRole('button', { name: 'Actions' }).click();
    await page.getByRole('menuitem', { name: 'View' }).waitFor({ timeout: 5000 }).catch(() => undefined);
    await page.waitForTimeout(1000);
    if ((await menuItems(page)).length > 1) break;
  }
  const items = await menuItems(page);
  console.log(`ACTIONS ${ref}: ${JSON.stringify(items)}`);
  return items;
}

async function printCertificate(page: Page, ref: string) {
  const items = await rowActions(page, ref);
  if (!items.includes('Print certificate')) { await page.keyboard.press('Escape'); return; }
  await page.getByRole('menuitem', { name: 'Print certificate' }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog.getByRole('radio', { name: /System-generated template/ })).toBeVisible();
  const names = dialog.getByRole('textbox', { name: 'Name' });
  for (const [i, n] of ['Juan Dela Cruz', 'Maria Santos', 'Pedro Reyes'].entries()) await typeInto(page, names.nth(i), n);
  const printed = page.waitForResponse((r) => r.request().method() === 'POST' && /\/api\/certificates\/print/.test(r.url()), { timeout: 20_000 });
  page.once('popup', (p) => { p.close().catch(() => undefined); });
  await dialog.getByRole('button', { name: 'Print' }).click();
  const res = await printed;
  console.log(`PRINT ${ref}: ${res.status()} ${(await res.text()).slice(0, 500)}`);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(1000);
}

async function postTransaction(page: Page, ref: string) {
  const items = await rowActions(page, ref);
  if (!items.includes('Post transaction')) { await page.keyboard.press('Escape'); return false; }
  const posted = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith(`/transactions/${ref}/mark-printed`), { timeout: 20_000 });
  await page.getByRole('menuitem', { name: 'Post transaction' }).click();
  const confirm = page.getByRole('alertdialog').getByRole('button', { name: /^(Post|Confirm|Yes)/i }).last();
  if (await confirm.isVisible({ timeout: 2000 }).catch(() => false)) await confirm.click();
  const res = await posted;
  console.log(`POST ${ref}: ${res.status()} ${(await res.text()).slice(0, 500)}`);
  return res.ok();
}

async function records(page: Page, company: string, tag: string) {
  const r = await shareRecordsOf(page, company).catch((e) => `ERR ${e}`);
  console.log(`SHARE RECORDS ${tag}: ${JSON.stringify(r)}`);
}

/** Signs in as a role and logs what it sees for the ref: Direct issue row + actions, details, Approvals. */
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
    await tp.openTransactions();
    await shot('transactions');
  } finally {
    await close();
  }
}

for (const role of ['user', 'firstApprover', 'secondApprover', 'viewer'] as Role[]) {
  test(`route as ${role}`, async ({ browser }) => {
    test.setTimeout(600_000);
    const refs = (process.env.UNDO_REFS || (load().ref as string)).split(',');
    const { page, close } = await openAsRole(browser, role);
    logApi(page, role);
    const shot = shooter(page, `route-${role}`);
    const buttons = () => page.getByRole('button').evaluateAll((els) => els.map((e) => `${(e.getAttribute('aria-label') || e.textContent || '').trim()}${e.getAttribute('aria-disabled') === 'true' ? ' [disabled]' : ''}`).filter(Boolean));
    try {
      await new TransactionPage(page).openTransactions();
      for (const ref of refs) {
        await gotoWithRetry(page, `/transactions/${ref}`);
        await enableFlutterSemantics(page);
        await page.waitForTimeout(5000);
        await shot(ref);
        const b = await buttons();
        console.log(`ROUTE BUTTONS ${role} ${ref}: ${JSON.stringify(b)}`);
        const undo = page.getByRole('button', { name: /undo|correction/i }).first();
        if (role === 'user' && process.env.UNDO_OPEN && (await undo.isVisible().catch(() => false))) {
          await undo.click();
          await page.waitForTimeout(2500);
          const dialog = page.getByRole('alertdialog').or(page.getByRole('dialog')).last();
          await shot(`${ref}-undo-dialog`, dialog);
          console.log(`UNDO DIALOG BUTTONS: ${JSON.stringify(await dialog.getByRole('button').evaluateAll((els) => els.map((e) => `${(e.getAttribute('aria-label') || e.textContent || '').trim()}${e.getAttribute('aria-disabled') === 'true' ? ' [disabled]' : ''}`)))}`);
          await dialog.getByRole('button', { name: 'Cancel', exact: true }).click().catch(() => undefined);
        }
      }
    } finally {
      await close();
    }
  });
}

test('raise undo', async ({ browser }) => {
  test.setTimeout(600_000);
  const s = load();
  const ref = (process.env.UNDO_REF || s.ref) as string;
  const { page, close } = await openAsRole(browser, 'user');
  logApi(page, 'user');
  const shot = shooter(page, `raise-${ref}`);
  const dlgButtons = (d: ReturnType<Page['getByRole']>) => d.getByRole('button').evaluateAll((els) => els.map((e) => `${(e.getAttribute('aria-label') || e.textContent || '').trim()}${e.getAttribute('aria-disabled') === 'true' ? ' [disabled]' : ''}`));
  try {
    await new TransactionPage(page).openTransactions();
    await records(page, s.company as string, 'before undo');
    await gotoWithRetry(page, `/transactions/${ref}`);
    await enableFlutterSemantics(page);
    await page.waitForTimeout(5000);
    await page.getByRole('button', { name: 'Undo / Correction Request' }).click();
    await page.waitForTimeout(2000);
    const dialog = page.getByRole('alertdialog').last();
    const box = dialog.getByRole('textbox').first();
    await typeInto(page, box, '   ');
    await page.waitForTimeout(800);
    console.log(`BUTTONS spaces: ${JSON.stringify(await dlgButtons(dialog))}`);
    await typeInto(page, box, 'x'.repeat(600));
    await page.waitForTimeout(800);
    console.log(`REASON 600 chars kept: ${(await box.inputValue().catch(() => '')).length}`);
    await typeInto(page, box, 'Internal encoding error: wrong number of shares (TR-016 probe)');
    await page.waitForTimeout(800);
    console.log(`BUTTONS reason: ${JSON.stringify(await dlgButtons(dialog))}`);
    await shot('filled', dialog);
    const req = page.waitForResponse((r) => r.url().endsWith(`/transactions/${ref}/void-request`), { timeout: 20_000 }).catch(() => null);
    await dialog.getByRole('button', { name: 'Submit Request' }).click();
    const res = await req;
    s.voidRef = ((await res?.json().catch(() => ({}))) as { id?: string })?.id ?? s.voidRef;
    save(s);
    await page.waitForTimeout(5000);
    await shot('after-submit');
    s.requested = true; save(s);
    await page.reload();
    await enableFlutterSemantics(page);
    await page.waitForTimeout(5000);
    await shot('reloaded');
    const again = page.getByRole('button', { name: 'Undo / Correction Request' });
    console.log(`UNDO button after request: ${await again.isVisible().catch(() => false)} enabled=${await again.isEnabled().catch(() => false)}`);
    await records(page, s.company as string, 'pending undo');
  } finally {
    await close();
  }
  for (const role of ['firstApprover', 'secondApprover'] as Role[]) {
    const text = await TransactionPage.notificationsOf(browser, role).catch((e) => `ERR ${String(e).slice(0, 200)}`);
    console.log(`NOTIFICATIONS ${role} after request:\n${String(text).slice(0, 1500)}`);
  }
});

test('api', async ({ browser }) => {
  // UNDO_GET=path1,path2 (relative to /api), read with the User session's own Authorization header.
  test.setTimeout(300_000);
  const { page, close } = await openAsRole(browser, (process.env.UNDO_ROLE as Role) || 'user');
  try {
    let auth: Record<string, string> = {};
    let base = '';
    page.on('request', (r) => {
      const h = r.headers();
      if (/\/api\//.test(r.url()) && h.authorization && !base) { auth = { authorization: h.authorization }; base = r.url().replace(/\/api\/.*/, '/api'); }
    });
    await new TransactionPage(page).openTransactions();
    await page.waitForTimeout(2000);
    if (!base) {
      // Cookie based: use the page's request context and guess the base from a response.
      const r = await page.waitForResponse((x) => /\/api\//.test(x.url()), { timeout: 15_000 }).catch(() => null);
      base = r ? r.url().replace(/\/api\/.*/, '/api') : '';
    }
    console.log(`BASE ${base} auth=${Object.keys(auth).length > 0}`);
    for (const p of (process.env.UNDO_GET ?? '').split(',').filter(Boolean)) {
      const res = await page.request.get(`${base}/${p}`, { headers: auth });
      console.log(`GET ${p} ${res.status()} ${(await res.text()).slice(0, 4000)}`);
    }
  } finally {
    await close();
  }
});

/** Transactions > Companies tab, one type chip, optionally filtered by company; returns the rows' text. */
async function companiesTab(page: Page, type: string, company = '') {
  const tp = new TransactionPage(page);
  await tp.openTransactions();
  await page.getByRole('button', { name: 'Companies', exact: true }).first().click();
  await page.waitForTimeout(2000);
  await page.getByRole('button', { name: `${type} ${type}`, exact: true }).click();
  await page.waitForTimeout(2500);
  if (company) {
    const box = page.getByRole('textbox', { name: 'Type company code or name' });
    await typeInto(page, box, company);
    await page.waitForTimeout(2000);
    const option = page.getByRole('button', { name: new RegExp(`\\(${company}\\)|^${company}`) }).last();
    if (await option.isVisible().catch(() => false)) await option.click();
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await page.waitForTimeout(3000);
  }
  return page.getByRole('row').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()));
}

for (const role of ['user', 'firstApprover', 'secondApprover', 'viewer'] as Role[]) {
  test(`tab as ${role}`, async ({ browser }) => {
    test.setTimeout(900_000);
    const s = load();
    const { page, close } = await openAsRole(browser, role);
    logApi(page, role);
    const shot = shooter(page, `tab-${role}`);
    const buttons = () => page.getByRole('button').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()).filter(Boolean));
    try {
      for (const [type, company] of ([['Direct issue', s.company], ['Subscription', ''], ['Void', '']] as Array<[string, string]>).filter(([t]) => !process.env.UNDO_TYPES || process.env.UNDO_TYPES.split(',').includes(t))) {
        const rows = await companiesTab(page, type, company);
        console.log(`ROWS ${role} ${type}:\n${rows.slice(0, 12).join('\n')}`);
        await shot(`${type}-list`);
        const seen = new Set<string>();
        for (const r of rows.slice(1, 25)) {
          const ref = r.match(/[A-Z]{3}-\d+/)?.[0];
          const st = r.match(/Status: (\S+)/)?.[1] ?? '';
          if (!ref || seen.has(st)) continue;
          seen.add(st);
          const row = page.getByRole('row', { name: new RegExp(ref) }).first();
          await row.getByRole('button', { name: 'Actions' }).click();
          await page.waitForTimeout(1500);
          const items = await menuItems(page);
          console.log(`MENU ${role} ${type} ${ref} [${st}]: ${JSON.stringify(items)}`);
          if (items.some((i) => /undo|correct|void|revers/i.test(i))) await shot(`${type}-${ref}-menu`);
          await page.keyboard.press('Escape');
          await page.waitForTimeout(500);
          if (/^Posted/.test(st)) {
            const view = async () => {
              await row.getByRole('button', { name: 'Actions' }).click();
              await page.waitForTimeout(1200);
              const v = page.getByRole('menuitem', { name: /^View/ }).first();
              if (!(await v.isVisible().catch(() => false))) return false;
              await v.click();
              await page.waitForTimeout(3000);
              return true;
            };
            if (await view()) {
              await shot(`${type}-${ref}-view`);
              console.log(`VIEW BUTTONS ${role} ${type} ${ref}: ${JSON.stringify(await buttons())}`);
              await page.keyboard.press('Escape');
              const close = page.getByRole('button', { name: /^(Close|Back to transactions)/ }).first();
              if (await close.isVisible().catch(() => false)) await close.click();
              await page.waitForTimeout(1000);
            }
          }
        }
      }
    } finally {
      await close();
    }
  });
}

for (const role of ['user', 'firstApprover', 'secondApprover'] as Role[]) {
  test(`search as ${role}`, async ({ browser }) => {
    test.setTimeout(600_000);
    const s = load();
    const ref = (process.env.UNDO_REF || s.ref) as string;
    const { page, close } = await openAsRole(browser, role);
    logApi(page, role);
    const shot = shooter(page, `search-${role}`);
    const buttons = () => page.getByRole('button').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()).filter(Boolean));
    try {
      const tp = new TransactionPage(page);
      await tp.openTransactions();
      await tp.addTransaction.click();
      await page.waitForTimeout(1500);
      console.log(`ADD MENU ${role}: ${JSON.stringify(await menuItems(page))}`);
      await shot('add-menu');
      await page.keyboard.press('Escape');
      for (const [tab, q] of [['Companies', s.company], ['Stockholders', '1028100735']] as const) {
        await page.getByRole('button', { name: tab, exact: true }).click();
        await page.waitForTimeout(1500);
        const box = page.getByRole('textbox').first();
        await typeInto(page, box, String(q));
        await page.waitForTimeout(2500);
        await shot(`${tab}-typed`);
        const option = page.getByRole('button', { name: new RegExp(String(q)) }).last();
        if (await option.isVisible().catch(() => false)) await option.click();
        else await page.keyboard.press('Enter');
        await page.waitForTimeout(3000);
        await shot(`${tab}-results`);
        const row = page.getByRole('row', { name: new RegExp(ref) }).first();
        if (await row.isVisible().catch(() => false)) {
          const menu = row.getByRole('button', { name: 'Actions' });
          if (await menu.isVisible().catch(() => false)) {
            await menu.click();
            await page.waitForTimeout(1500);
            console.log(`${tab} ROW ACTIONS ${role}: ${JSON.stringify(await menuItems(page))}`);
            await shot(`${tab}-menu`);
            await page.keyboard.press('Escape');
          }
          await row.click().catch(() => undefined);
          await page.waitForTimeout(2500);
          await shot(`${tab}-opened`);
          console.log(`${tab} OPENED BUTTONS ${role}: ${JSON.stringify(await buttons())}`);
          break;
        } else console.log(`${ref} not in ${tab} results for ${role}`);
      }
    } finally {
      await close();
    }
  });
}

for (const role of ['user', 'firstApprover', 'secondApprover', 'viewer'] as Role[]) {
  test(`look as ${role}`, async ({ browser }) => {
    test.setTimeout(600_000);
    const ref = (process.env.UNDO_REF || load().ref) as string;
    const { page, close } = await openAsRole(browser, role);
    logApi(page, role);
    const shot = shooter(page, `look-${role}`);
    const buttons = () => page.getByRole('button').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()).filter(Boolean));
    try {
      const tp = new TransactionPage(page);
      await tp.openTransactions();
      await shot('transactions');
      const row = tp.listRow(ref);
      if (await row.isVisible({ timeout: 15_000 }).catch(() => false)) {
        const menu = row.getByRole('button', { name: 'Actions' });
        if (await menu.isVisible().catch(() => false)) {
          await menu.click();
          await page.waitForTimeout(1500);
          console.log(`TX ACTIONS ${role}: ${JSON.stringify(await menuItems(page))}`);
          await shot('tx-menu');
          await page.keyboard.press('Escape');
        }
        await tp.openDetails(ref);
        await shot('tx-details');
        console.log(`TX DETAILS BUTTONS ${role}: ${JSON.stringify(await buttons())}`);
      } else console.log(`${ref} NOT in Transactions list for ${role}`);
      await rowActions(page, ref).catch((e) => console.log(`DI ERR ${String(e).slice(0, 200)}`));
      await page.keyboard.press('Escape');
      await new DirectIssuePage(page).openDetails(ref).catch(() => undefined);
      await shot('di-details');
      console.log(`DI DETAILS BUTTONS ${role}: ${JSON.stringify(await buttons())}`);
    } finally {
      await close();
    }
  });
}

test.describe(() => {
  test.use({ storageState: USER_STATE });

  test('map existing posted rows', async ({ page }) => {
    test.setTimeout(600_000);
    logApi(page, 'user');
    const dp = new DirectIssuePage(page);
    await dp.openList();
    const rows = await dp.listRowsText();
    console.log(`DI ROWS:\n${rows.join('\n')}`);
    const posted = rows.map((r) => r.match(/DIR-\d+/)?.[0]).filter((r, i) => r && /Posted/.test(rows[i]));
    if (posted[0]) {
      await rowActions(page, posted[0]!);
      await shooter(page, 'existing')('posted-actions');
    }
  });

  test('flow', async ({ page, browser }, testInfo) => {
    test.setTimeout(3 * 60 * 60_000);
    const s = load();
    logApi(page, 'user');
    const shot = shooter(page, 'flow');
    await prepareTxData(browser);
    const d = ownTxData();
    s.company = d.company;

    // 1. A posted direct issue of our own.
    if (!s.ref) {
      await records(page, d.company, 'before DI');
      const { ref } = await DirectIssuePage.approved(page, browser, testInfo, d, { shares: 1000, remarks: 'TR-016 undo probe' });
      s.ref = ref; save(s);
    }
    const ref = s.ref as string;
    if (!s.printed) { await printCertificate(page, ref); s.printed = true; save(s); }
    if (!s.posted) {
      const a = await openAsRole(browser, 'firstApprover');
      logApi(a.page, 'firstApprover');
      try { s.posted = await postTransaction(a.page, ref); save(s); } finally { await a.close(); }
    }
    await records(page, d.company, 'after post');
    await page.getByRole('menuitem').count();

    // 2. The undo entry for the User role.
    const items = await rowActions(page, ref);
    await shot('posted-actions');
    const undoItem = page.getByRole('menuitem', { name: /undo|correction|void|revers/i }).first();
    if (!(await undoItem.isVisible().catch(() => false))) {
      await page.keyboard.press('Escape');
      await new DirectIssuePage(page).openList();
      await new DirectIssuePage(page).openDetails(ref);
      await shot('details');
      console.log(`DETAILS BUTTONS: ${JSON.stringify(await page.getByRole('button').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim())))}`);
    }
    console.log(`UNDO in row menu: ${items.join(' | ')}`);

    if (!s.requested) {
      const entry = (await undoItem.isVisible().catch(() => false)) ? undoItem
        : page.getByRole('button', { name: /undo|correction/i }).first();
      if (!(await entry.isVisible().catch(() => false))) { console.log('NO UNDO ENTRY FOUND'); return; }
      await entry.click();
      await page.waitForTimeout(2000);
      const dialog = page.getByRole('alertdialog').or(page.getByRole('dialog')).last();
      await shot('undo-dialog', dialog);
      const btns = () => dialog.getByRole('button').evaluateAll((els) => els.map((e) => `${(e.getAttribute('aria-label') || e.textContent || '').trim()}${e.getAttribute('aria-disabled') === 'true' ? ' [disabled]' : ''}`));
      console.log(`UNDO BUTTONS blank: ${JSON.stringify(await btns())}`);
      const submit = dialog.getByRole('button', { name: /^Submit/i }).last();
      if (await submit.isEnabled().catch(() => false)) {
        await submit.click();
        await page.waitForTimeout(1500);
        await shot('undo-blank-submit', dialog);
      }
      await typeInto(page, dialog.getByRole('textbox').first(), '   ');
      await page.waitForTimeout(500);
      console.log(`UNDO BUTTONS spaces: ${JSON.stringify(await btns())}`);
      await typeInto(page, dialog.getByRole('textbox').first(), 'Internal encoding error: wrong number of shares (TR-016 probe)');
      await page.waitForTimeout(500);
      console.log(`UNDO BUTTONS reason: ${JSON.stringify(await btns())}`);
      await shot('undo-filled', dialog);
      await submit.click();
      await page.waitForTimeout(4000);
      await shot('undo-after-submit');
      s.requested = true; save(s);
      // A second request on the same transaction.
      const again = await rowActions(page, ref);
      console.log(`ACTIONS while pending: ${JSON.stringify(again)}`);
      await page.keyboard.press('Escape');
      await new DirectIssuePage(page).openDetails(ref);
      await shot('details-pending');
    }
    await records(page, d.company, 'pending');

    // 3. What each role sees while pending.
    if (!s.endorsed) {
      for (const role of ['viewer', 'secondApprover', 'firstApprover'] as Role[]) await lookAs(browser, role, ref, 'pending');
    }
  });

  test('decide', async ({ page, browser }) => {
    // Run with UNDO_STEP=endorse | approve | reject1 | reject2 (one per run, after "flow").
    test.setTimeout(60 * 60_000);
    const s = load();
    const ref = (process.env.UNDO_REF || s.ref) as string;
    const voidRef = (process.env.UNDO_VOID || s.voidRef) as string;
    const step = process.env.UNDO_STEP ?? '';
    const role: Role = step === 'approve' || step === 'reject2' || step === 'peek2' ? 'secondApprover' : 'firstApprover';
    const { page: p, close } = await openAsRole(browser, role);
    logApi(p, role);
    const shot = shooter(p, `decide-${step}-${voidRef}`);
    const btns = () => p.getByRole('button').evaluateAll((els) => els.map((e) => `${(e.getAttribute('aria-label') || e.textContent || '').trim()}${e.getAttribute('aria-disabled') === 'true' ? ' [disabled]' : ''}`).filter(Boolean));
    try {
      const tp = new TransactionPage(p);
      await tp.openTransactions();
      await tp.approvalsMenu.click();
      await p.waitForTimeout(3000);
      await shot('approvals');
      const row = p.getByRole('row', { name: new RegExp(voidRef) }).first();
      const listed = await row.isVisible().catch(() => false);
      console.log(`${voidRef} IN APPROVALS for ${role}: ${listed}`);
      // The VOID page itself, opened by its route.
      await gotoWithRetry(p, `/transactions/${voidRef}`);
      await enableFlutterSemantics(p);
      await p.waitForTimeout(5000);
      await shot('void-page');
      console.log(`VOID PAGE BUTTONS ${role}: ${JSON.stringify(await btns())}`);
      if (/^peek/.test(step)) return;
      const action = /^reject/.test(step) ? /^Reject/i : /^return/.test(step) ? /^Return/i : /^(Endorse|Approve)/i;
      const button = p.getByRole('button', { name: action }).last();
      if (!(await button.isVisible().catch(() => false))) { console.log(`NO ${action} on the VOID page for ${role}`); return; }
      await button.click();
      await p.waitForTimeout(1500);
      const dialog = p.getByRole('alertdialog').or(p.getByRole('dialog')).last();
      if (await dialog.isVisible().catch(() => false)) {
        await shot('confirm', dialog);
        const box = dialog.getByRole('textbox').first();
        if (await box.isVisible().catch(() => false)) await typeInto(p, box, /^re(ject|turn)/.test(step) ? 'Not an encoding error (TR-016 probe)' : 'OK (TR-016 probe)');
        await dialog.getByRole('button', { name: /^(Endorse|Approve|Reject|Return|Confirm|Yes|Submit)/i }).last().click();
      }
      await p.waitForTimeout(4000);
      await shot('after');
      s[step] = true; save(s);
    } finally {
      await close();
    }
    if (/^peek/.test(step)) return;
    logApi(page, 'user');
    await records(page, s.company as string, `after ${step}`);
    const ushot = shooter(page, `decide-${step}-user`);
    for (const r of [ref, voidRef]) {
      await gotoWithRetry(page, `/transactions/${r}`);
      await enableFlutterSemantics(page);
      await page.waitForTimeout(5000);
      await ushot(r);
    }
    await rowActions(page, ref).catch(() => undefined);
    await page.keyboard.press('Escape');
    for (const role of ['user', 'secondApprover'] as Role[]) {
      const text = await TransactionPage.notificationsOf(browser, role).catch((e) => `ERR ${String(e).slice(0, 200)}`);
      console.log(`NOTIFICATIONS ${role} after ${step}:\n${String(text).slice(0, 1500)}`);
    }
  });
});
