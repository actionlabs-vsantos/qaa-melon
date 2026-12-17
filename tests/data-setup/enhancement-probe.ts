import fs from 'node:fs';
import type { Page } from '@playwright/test';
import { test } from '../fixtures';
import { openAsRole, Role } from '../helpers/roles';
import { enableFlutterSemantics, gotoWithRetry, typeInto } from '../helpers/flutter';
import { ReportsPage } from '../pages/ReportsPage';
import { CompanyPage, keepCompany, newCompanyData } from '../pages/CompanyPage';
import { findRow, listStatus, openList, statusIn } from '../helpers/statusPill';
import { ShareClassesPage, StockholdersPage, keepStockholder, newStockholderData } from '../pages/MaintenancePage';
import { AmendmentPage } from '../pages/AmendmentPage';
import { DirectIssuePage } from '../pages/DirectIssuePage';
import { ReplacementPage } from '../pages/ReplacementPage';
import { apiFetch } from '../helpers/certificateRecords';
import { pdfItems } from '../helpers/pdfText';
import { txData } from '../helpers/transactionData';

// TEMPORARY discovery probe for the Enhancement "For QA Testing" tickets (2026-12-09: STS-263/264/266, 287, 290, 305,
// 240, 344 sub-tasks 345-360, 363). Read-only unless a test says otherwise: dumps screens (aria snapshot + screenshot).
// Run: npx playwright test -c playwright.enhancement-probe.config.ts -g "<test>"   (PROBE_ROLE=user|firstApprover|...)

const OUT = 'C:/Users/v.santos/AppData/Local/Temp/enh-probe';
fs.mkdirSync(OUT, { recursive: true });
const safe = (s: string) => s.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').slice(0, 60);

export async function dump(page: Page, name: string, print = true) {
  await page.waitForTimeout(2000);
  await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: true });
  const snap = await page.locator('body').ariaSnapshot().catch(() => '');
  fs.writeFileSync(`${OUT}/${name}.txt`, `${page.url()}\n\n${snap}`);
  if (print) console.log(`----- ${name} ${page.url()}\n${snap.slice(0, 3500)}`);
}

async function open(page: Page, path: string) {
  await gotoWithRetry(page, path);
  await enableFlutterSemantics(page);
  await page.waitForTimeout(4000);
}

test('report actions', async ({ browser }) => {
  // STS-345/348/352/357/360 PDFs, STS-349 Export CSV, STS-346 frozen header. Read-only.
  test.setTimeout(1_200_000);
  const { page, close } = await openAsRole(browser, 'user');
  const log: string[] = [];
  page.on('response', (r) => { if (/\/api\/reports\/.*\/(csv|xlsx?|excel|pdf)/.test(r.url())) log.push(`${r.status()} ${r.headers()['content-type'] ?? ''} ${r.url()}`); });
  page.on('download', (d) => log.push(`DOWNLOAD ${d.suggestedFilename()}`));
  const rp = new ReportsPage(page);
  const pdf = async (name: string) => {
    const { lines, url } = await rp.printPdf();
    fs.writeFileSync(`${OUT}/pdf-${name}.txt`, `${url}\n\n${lines.join('\n')}`);
    console.log(`===== PDF ${name} ${url}\n${lines.slice(0, 14).join('\n')}\n...\n${lines.slice(-6).join('\n')}`);
  };
  const targets = (process.env.PROBE_TARGETS ?? 'company,sps,cert,redemption,csv,freeze').split(',');
  try {
    if (targets.includes('company')) {
      await rp.open('company-listing');
      console.log('picked', await rp.pickCompany(process.env.PROBE_COMPANY ?? 'AESI'));
      await dump(page, 'act-company-listing', false);
      await pdf('company-listing');
    }
    if (targets.includes('sps')) {
      await rp.open('stockholding-per-stockholder');
      console.log('picked', await rp.searchAndSelect('stockholder', process.env.PROBE_STOCKHOLDER ?? '007.00000000'));
      await dump(page, 'act-sps', false);
      console.log('sps headers:', (await rp.headers()).join(' | '));
      await pdf('sps');
    }
    if (targets.includes('cert')) {
      await rp.open('certificate-listing');
      console.log('picked', await rp.pickCompany(process.env.PROBE_CERT_COMPANY ?? 'ABOVANT'));
      await dump(page, 'act-cert', false);
      console.log('cert preview rows:', (await rp.rowCells()).slice(0, 25).map((c) => c.slice(0, 4).join(' / ')).join('\n'));
      await pdf('cert');
    }
    if (targets.includes('redemption')) {
      await rp.open('redemption');
      console.log('picked', await rp.pickCompany(process.env.PROBE_RED_COMPANY ?? 'ARI'));
      await dump(page, 'act-redemption', false);
      console.log('redemption preview rows:', (await rp.rowCells()).map((c) => c.join(' / ')).join('\n'));
      await pdf('redemption');
    }
    if (targets.includes('csv')) {
      await rp.open('company-listing');
      const dl = page.waitForEvent('download', { timeout: 15_000 }).catch(() => null);
      await page.getByRole('button', { name: 'Export CSV' }).click();
      for (const t of [300, 1200]) { await page.waitForTimeout(t); await dump(page, `act-csv-${t}`, false); }
      const d = await dl;
      console.log('csv download:', d ? d.suggestedFilename() : 'none');
      const snap = fs.readFileSync(`${OUT}/act-csv-300.txt`, 'utf8') + fs.readFileSync(`${OUT}/act-csv-1200.txt`, 'utf8');
      console.log('csv messages:', snap.split('\n').filter((l) => /csv|export|error|fail|could not|download/i.test(l)).join('\n'));
      await page.getByRole('button', { name: 'Print', exact: true }).click();
      await page.waitForTimeout(1500);
      await dump(page, 'act-print-click', false);
      console.log('after Print:', fs.readFileSync(`${OUT}/act-print-click.txt`, 'utf8').split('\n').filter((l) => /dialog|PDF|CSV|Excel|format/i.test(l)).join('\n'));
    }
    if (targets.includes('freeze')) {
      await rp.open('certificate-listing');
      await page.waitForTimeout(3000);
      const header = page.getByRole('columnheader', { name: 'COMPANY CODE' }).first();
      const before = await header.boundingBox();
      const cell = page.getByRole('row').nth(3);
      const cb = await cell.boundingBox();
      await page.mouse.move(cb!.x + cb!.width / 2, cb!.y + cb!.height / 2);
      for (let i = 0; i < 6; i++) { await page.mouse.wheel(0, 400); await page.waitForTimeout(300); }
      await page.waitForTimeout(1500);
      await page.screenshot({ path: `${OUT}/act-freeze.png` });
      const after = await header.boundingBox().catch(() => null);
      console.log('header box before', JSON.stringify(before), 'after scroll', JSON.stringify(after), 'in viewport', after ? after.y >= 0 && after.y < 720 : false);
    }
  } finally {
    fs.writeFileSync(`${OUT}/api-actions.txt`, log.join('\n'));
    console.log('requests:\n' + log.join('\n'));
    await close();
  }
});

test('screens', async ({ browser }) => {
  // PROBE_ROLE + PROBE_PATHS: dumps each screen; PROBE_CLICKS="Add a record|Companies": clicks buttons in order after the
  // first path and dumps after each (nothing is saved: the probe never clicks Save / Submit). Read-only.
  test.setTimeout(900_000);
  const role = (process.env.PROBE_ROLE as Role) || 'user';
  const { page, close } = await openAsRole(browser, role);
  const api: string[] = [];
  page.on('response', (r) => { if (/\/api\//.test(r.url())) api.push(`${r.request().method()} ${r.status()} ${r.url()}`); });
  try {
    for (const p of (process.env.PROBE_PATHS ?? '/maintenance').split(',')) {
      await open(page, p);
      await dump(page, `${role}-${safe(p)}`);
    }
    for (const c of (process.env.PROBE_CLICKS ?? '').split('|').filter(Boolean)) {
      if (/save|submit|approve|return|reject|post|delete/i.test(c)) throw new Error(`probe refuses to click ${c}`);
      const [name, nth] = c.split('#');
      const target = page.getByRole('button', { name, exact: true }).or(page.getByRole('tab', { name, exact: true })).nth(Number(nth ?? 0));
      await target.click({ timeout: 10_000 }).catch((e) => console.log(`CLICK FAILED ${c}: ${(e as Error).message.split('\n')[0]}`));
      await dump(page, `${role}-click-${safe(c)}`);
    }
  } finally {
    fs.writeFileSync(`${OUT}/api-screens-${role}.txt`, api.join('\n'));
    await close();
  }
});

test('company creation', async ({ browser }) => {
  // STS-263: creates ONE test company as User (Dev test data, kept), then shows the T1 queue + Review dialog (no decision).
  test.setTimeout(900_000);
  const data = newCompanyData({ remarks: 'Enhancement STS-263 probe' });
  fs.writeFileSync(`${OUT}/company-creation.json`, JSON.stringify(data, null, 2));
  const user = await openAsRole(browser, 'user');
  const api: string[] = [];
  user.page.on('response', (r) => { if (/\/api\/compan/.test(r.url()) && r.request().method() !== 'GET') api.push(`${r.request().method()} ${r.status()} ${r.url()}`); });
  try {
    const cp = new CompanyPage(user.page);
    await cp.openMaintenance();
    await cp.openAddDialog();
    await cp.fillForm(data);
    await cp.save();
    for (const t of [300, 1500]) { await user.page.waitForTimeout(t); await dump(user.page, `cc-after-save-${t}`, false); }
    console.log('after save:', fs.readFileSync(`${OUT}/cc-after-save-300.txt`, 'utf8').split('\n').filter((l) => /text:|dialog|alert/.test(l)).slice(-15).join('\n'));
    keepCompany(data.code);
    await cp.search(data.code);
    await dump(user.page, 'cc-list-user');
    console.log('api:', api.join('\n'));
  } finally { await user.close(); }

  const t1 = await openAsRole(browser, 'firstApprover');
  try {
    await open(t1.page, '/approvals');
    await t1.page.getByRole('button', { name: 'Company creation' }).click();
    await dump(t1.page, 'cc-t1-queue');
    const row = t1.page.getByRole('row').filter({ hasText: data.code }).first();
    if (await row.isVisible().catch(() => false)) {
      await row.getByRole('button', { name: /Review/ }).click();
      await dump(t1.page, 'cc-t1-review');
    } else console.log('NOT IN T1 QUEUE');
  } finally { await t1.close(); }
});

test('api', async ({ browser }) => {
  // PROBE_API="/companies?q=X|/approvals?..." GET requests with the role's session (read-only), full bodies to api-get.txt.
  test.setTimeout(300_000);
  const { page, close } = await openAsRole(browser, (process.env.PROBE_ROLE as Role) || 'user');
  let auth = ''; let base = '';
  page.on('request', (r) => { const h = r.headers().authorization; if (h && /\/api\//.test(r.url())) { auth = h; base = r.url().replace(/\/api\/.*/, '/api'); } });
  try {
    await open(page, process.env.PROBE_OPEN ?? '/maintenance');
    if (!auth) await page.waitForRequest((r) => !!r.headers().authorization, { timeout: 30_000 });
    const out: string[] = [];
    for (const q of (process.env.PROBE_API ?? '').split('|').filter(Boolean)) {
      const res = await page.request.get(`${base}${q}`, { headers: { authorization: auth } });
      out.push(`=== ${q} -> ${res.status()}\n${(await res.text()).slice(0, Number(process.env.PROBE_MAX ?? 4000))}`);
    }
    fs.writeFileSync(`${OUT}/api-get.txt`, out.join('\n\n'));
    console.log(out.join('\n\n'));
  } finally { await close(); }
});

test('amendment list', async ({ browser }) => {
  // STS-305: Amendment list statuses and the row Actions of a Returned and a Posted amendment. Read-only.
  test.setTimeout(600_000);
  const { page, close } = await openAsRole(browser, 'user');
  try {
    await openList(page, 'Amendment');
    await dump(page, 'amd-list', false);
    const rows = page.getByRole('row');
    const n = await rows.count();
    const statuses: Record<string, string[]> = {};
    for (let i = 1; i < n; i++) {
      const t = ((await rows.nth(i).getAttribute('aria-label')) || (await rows.nth(i).ariaSnapshot().catch(() => '')) || '').replace(/\s+/g, ' ');
      const ref = t.match(/AMD-\d+/)?.[0];
      if (ref) (statuses[statusIn(t) || '?'] ??= []).push(ref);
    }
    console.log('amendment statuses on page 1:', JSON.stringify(statuses));
    console.log('list text:', fs.readFileSync(`${OUT}/amd-list.txt`, 'utf8').split('\n').filter((l) => /row "|columnheader|Showing/.test(l)).slice(0, 25).join('\n'));
    for (const st of ['Returned', 'Posted']) {
      const ref = statuses[st]?.[0];
      if (!ref) { console.log(`no ${st} row on page 1`); continue; }
      const row = page.getByRole('row', { name: new RegExp(`${ref}\\b`) }).first();
      await row.getByRole('button', { name: 'Actions' }).click();
      await page.waitForTimeout(1200);
      await dump(page, `amd-actions-${st}`, false);
      const items = await page.getByRole('menuitem').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()));
      console.log(`${st} ${ref} menu: ${items.join(' | ')}`);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(800);
    }
  } finally { await close(); }
});

test('amendment return flow', async ({ browser }, testInfo) => {
  // STS-305: own amendment (name change on the probe company) -> T1 Return -> User Edit + resubmit. Writes Dev test data.
  test.setTimeout(1_200_000);
  const company = process.env.PROBE_AMD_COMPANY ?? 'TESTCO1209093531';
  const state = `${OUT}/amendment-return.json`;
  const saved = fs.existsSync(state) ? JSON.parse(fs.readFileSync(state, 'utf8')) : {};
  const user = await openAsRole(browser, 'user');
  try {
    const ap = new AmendmentPage(user.page);
    if (!saved.ref) {
      const { ref, name } = await ap.submitNameChange(testInfo, company);
      Object.assign(saved, { ref, name, company });
      fs.writeFileSync(state, JSON.stringify(saved, null, 2));
      console.log('created', ref, name);
    }
    if (!saved.returned) {
      const r = await AmendmentPage.asRole(browser, 'firstApprover', (x) => x.decideOn(saved.ref, 'Return', 'Returned for correction (STS-305 check)'));
      saved.returned = r.status || 'done';
      fs.writeFileSync(state, JSON.stringify(saved, null, 2));
      console.log('T1 return reply status:', r.status);
    }
    const { status, text } = await listStatus(user.page, 'Amendment', saved.ref);
    console.log('list after return:', status, '|', text);
    const row = await findRow(user.page, 'Amendment', saved.ref);
    await row.getByRole('button', { name: 'Actions' }).click();
    await user.page.waitForTimeout(1000);
    const items = await user.page.getByRole('menuitem').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()));
    console.log('Returned actions:', items.join(' | '));
    await user.page.getByRole('menuitem', { name: 'Edit' }).click();
    await user.page.waitForTimeout(3000);
    await dump(user.page, 'amd-edit-open', false);
    const snap = fs.readFileSync(`${OUT}/amd-edit-open.txt`, 'utf8');
    console.log('edit form:', snap.split('\n').filter((l) => /button "|heading|textbox|text: .*(Return|comment|remark)/i.test(l)).slice(-40).join('\n'));
    if (process.env.PROBE_RESUBMIT) {
      const edited = `${saved.name} R`;
      await ap.type(ap.amendedName, edited);
      const resubmit = user.page.getByRole('button', { name: /^(Resubmit.*|Submit.*|Add)$/ }).last();
      console.log('resubmit button:', await resubmit.getAttribute('aria-label').catch(() => ''), await resubmit.innerText().catch(() => ''));
      user.page.on('request', (r) => { if (r.method() !== 'GET' && /\/api\//.test(r.url())) console.log('REQUEST', r.method(), r.url()); });
      user.page.on('requestfailed', (r) => console.log('REQUEST FAILED', r.method(), r.url(), r.failure()?.errorText));
      user.page.on('response', (r) => { if (r.request().method() !== 'GET' && /\/api\//.test(r.url())) console.log('RESPONSE', r.status(), r.request().method(), r.url()); });
      const reply = user.page.waitForResponse((r) => r.request().method() !== 'GET' && /company-amendments|transactions/.test(r.url()), { timeout: 30_000 }).catch(() => null);
      await resubmit.click();
      const res = await reply;
      console.log('resubmit reply:', res?.request().method(), res?.status(), res?.url(), (await res?.text().catch(() => ''))?.slice(0, 400));
      await user.page.waitForTimeout(3000);
      await dump(user.page, 'amd-after-resubmit', false);
      const after = await listStatus(user.page, 'Amendment', saved.ref);
      console.log('list after resubmit:', after.status, '|', after.text);
      saved.resubmitted = after.status;
      fs.writeFileSync(state, JSON.stringify(saved, null, 2));
    }
  } finally { await user.close(); }
});

test('amendment issued shares', async ({ browser }) => {
  // STS-363: Company Shares amendment form - Issued shares vs the company's share records. Read-only (form cancelled).
  test.setTimeout(600_000);
  const company = process.env.PROBE_SHARES_COMPANY ?? 'TESTCO10151701';
  const { page, close } = await openAsRole(browser, 'user');
  try {
    const ap = new AmendmentPage(page);
    const classes = await ap.shareClasses(company);
    console.log('share classes:', JSON.stringify(classes));
    await ap.openForm();
    await ap.chooseCompanyCode(company);
    await ap.tick('Company Shares');
    for (const st of [...new Set(classes.map((c) => c.stockType))]) {
      await ap.chooseSharesStockType(st, company);
      const lines = await ap.formLines();
      const at = lines.findIndex((l) => /^Issued shares/i.test(l));
      console.log(`${st}: form around Issued shares ->`, lines.slice(Math.max(0, at - 12), at + 6).join(' | '));
      await dump(page, `amd-shares-${safe(st)}`, false);
    }
  } finally { await close(); }
});

/** The notification items in the bell panel of a role (read-only). */
async function bell(browser: import('@playwright/test').Browser, role: Role) {
  const { page, close } = await openAsRole(browser, role);
  try {
    await open(page, '/transactions');
    await page.getByRole('button', { name: /^Notifications/ }).first().click();
    await page.waitForTimeout(2500);
    const snap = await page.locator('body').ariaSnapshot();
    return snap.split('\n').map((l) => l.trim()).filter((l) => /^- button ".*\d{4}-\d{2}-\d{2}/.test(l)).map((l) => l.replace(/^- button "|"$/g, ''));
  } finally { await close(); }
}

test('notifications flow', async ({ browser }, testInfo) => {
  // STS-287: own name amendment -> T1 approve -> T2 approve (-> post) with the bells of user / T1 / T2 after each step.
  test.setTimeout(1_800_000);
  const company = process.env.PROBE_AMD_COMPANY ?? 'TESTCO1209093531';
  const state = `${OUT}/notifications-flow.json`;
  const s = fs.existsSync(state) ? JSON.parse(fs.readFileSync(state, 'utf8')) : {};
  const save = () => fs.writeFileSync(state, JSON.stringify(s, null, 2));
  const bells = async (step: string) => {
    for (const r of ['user', 'firstApprover', 'secondApprover'] as Role[]) {
      const all = await bell(browser, r);
      console.log(`[${step}] ${r}: ${all.length} items; latest 6:\n    ${all.slice(0, 6).join('\n    ')}`);
    }
  };
  if (!s.ref) {
    const { ref } = await AmendmentPage.asRole(browser, 'user', (ap) => ap.submitNameChange(testInfo, company));
    s.ref = ref; save();
    console.log('created', ref);
  }
  if (!s.t1) {
    const r = await AmendmentPage.asRole(browser, 'firstApprover', (x) => x.decideOn(s.ref, 'Approve', 'Endorsed (STS-287 check)'));
    s.t1 = r.status; save();
    console.log('after T1:', r.status);
    await bells('after T1 approve');
  }
  if (!s.t2) {
    const r = await AmendmentPage.asRole(browser, 'secondApprover', (x) => x.decideOn(s.ref, 'Approve', 'Approved (STS-287 check)'));
    s.t2 = r.status; save();
    console.log('after T2:', r.status);
    await bells('after T2 approve');
  }
  if (process.env.PROBE_BELLS) await bells('now');
  const { page, close } = await openAsRole(browser, 'user');
  try {
    const st = await listStatus(page, 'Amendment', s.ref);
    console.log('list status now:', st.status);
    s.listStatus = st.status; save();
  } finally { await close(); }
});

test('notifications direct issue', async ({ browser }, testInfo) => {
  // STS-287 on a direct issue (one approval level, then manual posting): T1 approve -> bells -> post -> bells.
  // PROBE_DI = a test direct issue pending T1, or "new" = make one on the probe company. Writes Dev test data.
  test.setTimeout(1_800_000);
  const state = `${OUT}/${process.env.PROBE_DI_STATE ?? 'notifications-di'}.json`;
  const s = fs.existsSync(state) ? JSON.parse(fs.readFileSync(state, 'utf8')) : {};
  const save = () => fs.writeFileSync(state, JSON.stringify(s, null, 2));
  if (!s.ref && process.env.PROBE_DI === 'new') {
    const { page, close } = await openAsRole(browser, 'user');
    try {
      const d = { ...txData(), company: 'TESTCO1209100652', stockType: 'Common', stockholders: ['1209101016'] };
      s.ref = (await new DirectIssuePage(page).create(testInfo, d, { shares: 100, remarks: 'STS-287 notification check' })).ref; save();
      console.log('created', s.ref);
    } finally { await close(); }
  }
  s.ref ??= process.env.PROBE_DI ?? 'DIR-000896';
  const ref: string = s.ref;
  const bellRoles = (process.env.PROBE_BELL_ROLES ?? 'user,firstApprover,secondApprover').split(',') as Role[];
  const bells = async (step: string) => {
    for (const r of bellRoles) {
      const mine = (await bell(browser, r)).filter((t) => t.includes(ref));
      console.log(`[${step}] ${r}: ${mine.join(' || ') || '(nothing for ' + ref + ')'}`);
      (s.bells ??= {})[`${step}/${r}`] = mine; save();
    }
  };
  if (!s.approved) {
    await bells('before');
    const r = await AmendmentPage.asRole(browser, 'firstApprover', (x) => x.decideOn(ref, 'Approve', 'Endorsed (STS-287 check)'));
    s.approved = r.status || 'done'; save();
    console.log('after T1:', r.status);
    await bells('after T1 approve');
  }
  if (!s.posted) {
    await DirectIssuePage.asRole(browser, 'firstApprover', (dp) => dp.postTransaction(ref));
    s.posted = 'done'; save();
    console.log('posted');
    await bells('after posting');
  }
});

/** The T1 queue rows under a type chip (read-only); opens the Review dialog of the row matching `match` when given. */
async function t1Queue(browser: import('@playwright/test').Browser, chip: string, match?: string, dumpName?: string) {
  const { page, close } = await openAsRole(browser, 'firstApprover');
  try {
    await open(page, '/approvals');
    await page.getByRole('button', { name: chip, exact: true }).click();
    await page.waitForTimeout(3000);
    const rows = await page.getByRole('row').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').replace(/\s+/g, ' ').trim()));
    if (match && dumpName) {
      const row = page.getByRole('row').filter({ hasText: match }).first();
      if (await row.isVisible().catch(() => false)) {
        await row.getByRole('button', { name: /Review/ }).click();
        await dump(page, dumpName, false);
      }
    }
    return rows.slice(1);
  } finally { await close(); }
}

/** T1 decides on a maintenance request (Approvals > chip > Review): Endorse or Return with a comment. Writes Dev data. */
async function t1Decide(browser: import('@playwright/test').Browser, chip: string, match: string, action: 'Endorse' | 'Return to encoder', comment: string) {
  const { page, close } = await openAsRole(browser, 'firstApprover');
  const writes: string[] = [];
  page.on('response', (r) => { if (r.request().method() !== 'GET' && /\/api\//.test(r.url()) && !/audit\/navigation/.test(r.url())) writes.push(`${r.request().method()} ${r.status()} ${r.url()}`); });
  try {
    await open(page, '/approvals');
    await page.getByRole('button', { name: chip, exact: true }).click();
    await page.waitForTimeout(3000);
    await page.getByRole('row').filter({ hasText: match }).first().getByRole('button', { name: /Review/ }).click();
    await page.waitForTimeout(2500);
    const box = page.getByRole('textbox', { name: 'Add a note for the encoder' });
    if (await box.isVisible().catch(() => false)) { await typeInto(page, box, comment); await page.waitForTimeout(500); }
    await page.getByRole('button', { name: action, exact: true }).last().click();
    await page.waitForTimeout(1500);
    const confirm = page.getByRole('alertdialog').or(page.getByRole('dialog')).last();
    const remarks = confirm.getByRole('textbox').first();
    if (await remarks.isVisible({ timeout: 2000 }).catch(() => false) && !(await remarks.inputValue().catch(() => ''))) await typeInto(page, remarks, comment);
    const ok = confirm.getByRole('button', { name: /^(Endorse|Return|Confirm|Yes|Submit)/ }).last();
    if (await ok.isVisible({ timeout: 2000 }).catch(() => false) && await ok.isEnabled().catch(() => false)) await ok.click();
    let msg = '';
    for (let i = 0; i < 15 && !msg; i++) { msg = ((await page.locator('body').ariaSnapshot().catch(() => '')).match(/.*(endorsed|approved|returned|activated|success).*/i)?.[0] ?? ''); if (!msg) await page.waitForTimeout(300); }
    await page.waitForTimeout(2000);
    await dump(page, `t1-${safe(chip)}-${safe(action)}`, false);
    return { msg: msg.trim(), writes };
  } finally { await close(); }
}

test('issued shares data', async ({ browser }, testInfo) => {
  // STS-363 own data: direct issue of PROBE_SHARES (10,000) Common shares on the probe company -> T1 approve -> post,
  // share record after each step, then the Company Shares amendment form (cancelled). Writes Dev test data.
  test.setTimeout(1_800_000);
  const company = process.env.PROBE_363_COMPANY ?? 'TESTCO1209100652';
  const holder = process.env.PROBE_363_HOLDER ?? '1209101016';
  const shares = Number(process.env.PROBE_SHARES ?? 10000);
  const state = `${OUT}/issued-shares.json`;
  const s = fs.existsSync(state) ? JSON.parse(fs.readFileSync(state, 'utf8')) : {};
  const save = () => fs.writeFileSync(state, JSON.stringify(s, null, 2));
  const record = async (step: string) => {
    const { page, close } = await openAsRole(browser, 'user');
    try {
      const c = (await new AmendmentPage(page).shareClasses(company)).find((x) => x.stockType === 'Common') as unknown as Record<string, number>;
      const line = `authorized ${c.authorizedShares} issued ${c.issuedShares} subscribed ${c.subscribedShares} totalIssued ${c.totalIssuedShares} outstanding ${c.outstandingShares} available ${c.availableAuthorizedShares}`;
      console.log(`[${step}] ${company} Common: ${line}`);
      (s.records ??= {})[step] = line; save();
    } finally { await close(); }
  };
  if (!s.records) await record('before');
  const d = { ...txData(), company, stockType: 'Common', stockholders: [holder] };
  if (!s.ref) {
    const { page, close } = await openAsRole(browser, 'user');
    try {
      const dp = new DirectIssuePage(page);
      const { ref, certificate } = await dp.create(testInfo, d, { shares, remarks: 'STS-363 own data: 10,000 shares' });
      s.ref = ref; s.certificate = certificate; save();
      console.log('direct issue', ref, 'certificate', certificate);
    } finally { await close(); }
    await record('submitted (printed)');
  }
  if (!s.approved) {
    await DirectIssuePage.reviewAs(browser, 'firstApprover', s.ref, 'Approve', 'Approved (STS-363 check)');
    s.approved = true; save();
    await record('approved');
  }
  if (!s.posted) {
    await DirectIssuePage.asRole(browser, 'firstApprover', (dp) => dp.postTransaction(s.ref));
    s.posted = true; save();
    await record('posted');
  }
  const { page, close } = await openAsRole(browser, 'user');
  try {
    const ap = new AmendmentPage(page);
    await ap.shareClasses(company);
    await ap.openForm();
    await ap.chooseCompanyCode(company);
    await ap.tick('Company Shares');
    await ap.chooseSharesStockType('Common', company);
    const lines = await ap.formLines();
    const at = lines.findIndex((l) => /^Issued shares/i.test(l));
    console.log('amendment form:', lines.slice(Math.max(0, at - 10), at + 5).join(' | '));
    await dump(page, 'issued-shares-form', false);
  } finally { await close(); }
});

test('replacement print ux', async ({ browser }, testInfo) => {
  // STS-361: Print certificate dialog of a direct issue (reference) vs a replacement, own data on the probe company.
  // PROBE_361_STEP=di,rep,print,after. Writes Dev test data (a saved DI, a replacement; "print" prints the replacement).
  test.setTimeout(1_800_000);
  const company = 'TESTCO1209100652';
  const steps = (process.env.PROBE_361_STEP ?? 'di,rep').split(',');
  const state = `${OUT}/sts361.json`;
  const s = fs.existsSync(state) ? JSON.parse(fs.readFileSync(state, 'utf8')) : {};
  const save = () => fs.writeFileSync(state, JSON.stringify(s, null, 2));
  const dialogText = async (page: Page, name: string) => {
    await page.waitForTimeout(2500);
    await dump(page, name, false);
    const lines = fs.readFileSync(`${OUT}/${name}.txt`, 'utf8').split('\n');
    const start = lines.findIndex((l) => /Print certificate|Certificate preview/i.test(l));
    console.log(`===== ${name}\n` + lines.slice(Math.max(0, start), start + 70).filter((l) => /text:|button "|textbox|checkbox|radio|heading|group "/.test(l)).join('\n'));
  };
  const { page, close } = await openAsRole(browser, 'user');
  try {
    if (steps.includes('di')) {
      const dp = new DirectIssuePage(page);
      if (!s.di) {
        const d = { ...txData(), company, stockType: 'Common', stockholders: ['1209101016'] };
        s.di = (await dp.create(testInfo, d, { shares: 50, remarks: 'STS-361 reference print dialog', draft: true })).ref; save();
        console.log('saved direct issue', s.di);
      }
      await dp.openPrint(s.di);
      await dialogText(page, 'sts361-di-print');
      await page.keyboard.press('Escape');
    }
    if (steps.includes('rep')) {
      const rp = new ReplacementPage(page);
      if (!s.rep) {
        s.rep = (await rp.replace(company, '1', testInfo, { remarks: 'STS-361 print UX check', stockType: 'Common' })).id; save();
        console.log('saved replacement', s.rep);
      }
      await rp.openPrint(s.rep);
      await dialogText(page, 'sts361-rep-print');
      await page.keyboard.press('Escape');
    }
    if (steps.includes('print') && !s.printed) {
      const rp = new ReplacementPage(page);
      const r = await rp.print(s.rep);
      s.printed = JSON.stringify(r).slice(0, 300); save();
      console.log('printed', s.printed);
    }
    if (steps.includes('after')) {
      for (const ref of [s.rep, s.di].filter(Boolean)) {
        await open(page, `/transactions/${ref}`);
        await dump(page, `sts361-page-${ref}`, false);
        console.log(`===== page ${ref}\n` + fs.readFileSync(`${OUT}/sts361-page-${ref}.txt`, 'utf8').split('\n').filter((l) => /text:|button "/.test(l)).slice(8, 45).join('\n'));
      }
    }
  } finally { await close(); }
});

test('hypercare', async ({ browser }, testInfo) => {
  // STS-365..368 (Hypercare sub-tasks of STS-364) on own data, company TESTCO1209100652 (Common). PROBE_HC_STEP picks
  // the steps: report, preprinted, review, approve, holder, longprint, trf. Writes Dev test data.
  test.setTimeout(2_400_000);
  const company = 'TESTCO1209100652';
  const steps = (process.env.PROBE_HC_STEP ?? 'report,preprinted,report,review').split(',');
  const state = `${OUT}/hypercare.json`;
  const s = fs.existsSync(state) ? JSON.parse(fs.readFileSync(state, 'utf8')) : { di: 'DIR-000902' };
  const save = () => fs.writeFileSync(state, JSON.stringify(s, null, 2));
  const report = async (label: string) => {
    const { page, close } = await openAsRole(browser, 'user');
    try {
      const rp = new ReportsPage(page);
      await rp.open('certificate-listing');
      const rows = await rp.data<Record<string, unknown>>('certificate-listing', { companyCode: company, fromDate: '1900-01-01', toDate: '2026-12-31', page: '0', size: '200' });
      const lines = rows.map((r) => `${r.stockType} #${r.stockCertNo ?? r.certificateNo ?? r.certificateNumber} ${r.stockholderName} ${r.noOfShares ?? r.numberOfShares ?? r.shares} ${r.certificateStatus ?? r.status}`);
      console.log(`[report ${label}] ${rows.length} rows:\n  ${lines.join('\n  ')}`);
      (s.report ??= {})[label] = lines; save();
      if (!s.reportKeys) { s.reportKeys = Object.keys(rows[0] ?? {}); save(); console.log('row keys', s.reportKeys.join(',')); }
    } finally { await close(); }
  };
  const printDump = async (page: Page, name: string) => {
    await page.waitForTimeout(2000);
    await dump(page, name, false);
    const t = fs.readFileSync(`${OUT}/${name}.txt`, 'utf8');
    console.log(`----- ${name}: ` + t.split('\n').filter((l) => /error|changed|reload|alert|text: .*(certif|number)|button "(Print|Preview|Close)/i.test(l)).slice(0, 15).join('\n'));
  };
  const stepsDone = new Set<string>();
  for (const step of steps) {
    const again = stepsDone.has(step);
    stepsDone.add(step);
    if (step === 'report') await report(again ? `after-${[...stepsDone].join('+')}` : `before-${s.di}-${s.printed ? 'printed' : 'saved'}${s.posted ? '-posted' : ''}`);
    if (step === 'preprinted' && !s.printed) {
      const { page, close } = await openAsRole(browser, 'user');
      const replies: string[] = [];
      page.on('response', async (r) => { if (r.request().method() === 'POST' && /certificates\/print/.test(r.url())) replies.push(`${r.status()} ${r.url()} ${(await r.text().catch(() => '')).slice(0, 300)}`); });
      page.on('popup', (p) => p.close().catch(() => undefined));
      try {
        const dp = new DirectIssuePage(page);
        await dp.openPrint(s.di);
        await dp.printOption('Pre-printed form').click();
        await page.waitForTimeout(800);
        await page.getByRole('button', { name: 'Preview', exact: true }).last().click();
        await page.waitForTimeout(5000);
        await page.screenshot({ path: `${OUT}/hc-preprinted-preview.png` });
        await printDump(page, 'hc-preprinted-preview');
        const print = page.getByRole('button', { name: /^Print( certificates?)?$/i }).last();
        if (await print.isEnabled().catch(() => false)) { await print.click(); await page.waitForTimeout(6000); }
        await printDump(page, 'hc-preprinted-after');
        await page.screenshot({ path: `${OUT}/hc-preprinted-after.png` });
        console.log('print replies:\n  ' + replies.join('\n  '));
        s.printed = replies.find((r) => /^2\d\d .*certificates\/print /.test(r) || /^2\d\d .*\/print$/.test(r.split(' ')[1] ?? '')) ? 'ok' : replies.join(' | ') || 'no request'; save();
        const st = await listStatus(page, 'Direct issue', s.di).catch(() => null);
        console.log('DI status after print:', st?.status);
      } finally { await close(); }
    }
    if (step === 'systemprint' && s.printed !== 'ok') {
      const { page, close } = await openAsRole(browser, 'user');
      try {
        const no = await new DirectIssuePage(page).printCertificate(s.di, { option: 'System template' });
        s.printed = 'ok'; s.certNo = no; save();
        console.log('printed', s.di, 'System template, certificate', no, 'status', (await listStatus(page, 'Direct issue', s.di)).status);
      } finally { await close(); }
    }
    if (step === 'review') {
      const { page, close } = await openAsRole(browser, 'firstApprover');
      try {
        for (const ref of (process.env.PROBE_REVIEW_REFS ?? `${s.di},REP-000847`).split(',')) {
          const tp = new AmendmentPage(page);
          await tp.openApproval(ref).catch((e) => console.log(`openApproval ${ref}: ${(e as Error).message.split('\n')[0]}`));
          await page.waitForTimeout(2500);
          await dump(page, `hc-review-${ref}`, false);
          const t = fs.readFileSync(`${OUT}/hc-review-${ref}.txt`, 'utf8');
          console.log(`----- review ${ref}:\n` + t.split('\n').filter((l) => /text:|cell "|columnheader/.test(l)).slice(0, 25).join('\n'));
          await page.keyboard.press('Escape');
        }
      } finally { await close(); }
    }
    if (step === 'approve' && !s.posted) {
      await DirectIssuePage.reviewAs(browser, 'firstApprover', s.di, 'Approve', 'Approved (STS-365 check)');
      await DirectIssuePage.asRole(browser, 'firstApprover', (dp) => dp.postTransaction(s.di));
      s.posted = true; save();
      console.log('approved and posted', s.di);
    }
    if (step === 'holder' && !s.holder) {
      const { page, close } = await openAsRole(browser, 'user');
      try {
        const sp = new StockholdersPage(page);
        await sp.openTab();
        const stamp = new Date().toISOString().slice(5, 16).replace(/\D/g, '');
        const data = newStockholderData({ type: 'Corporate', name: `Bayside Renewables Holdings, Inc. (Formerly: Philippine Hydropower Corporation) ${stamp}`, remarks: 'STS-366 long name check' });
        const { stockholderCode } = await sp.create(data);
        s.holder = { code: stockholderCode || data.code, name: data.name }; save();
        keepStockholder(s.holder.code);
        console.log('long-name holder', JSON.stringify(s.holder));
      } finally { await close(); }
    }
    if (step === 'preprinted2' && !s.pre2) {
      const { page, close } = await openAsRole(browser, 'user');
      const replies: string[] = [];
      page.on('response', async (r) => { if (r.request().method() === 'POST' && /certificates\/print$/.test(r.url())) replies.push(`${r.status()} ${(await r.text().catch(() => '')).slice(0, 300)}`); });
      try {
        const dp = new DirectIssuePage(page);
        const d = { ...txData(), company, stockType: 'Common', stockholders: ['12091010'] };
        const ref = (await dp.create(testInfo, d, { shares: 25, remarks: 'STS-367 pre-printed retry', draft: true })).ref;
        s.pre2 = { ref }; save();
        try {
          const no = await dp.printCertificate(ref, { option: 'Pre-printed form' });
          s.pre2.result = `printed certificate ${no}`;
        } catch (e) {
          s.pre2.result = `FAILED: ${(e as Error).message.split('\n')[0]}`;
          await page.screenshot({ path: `${OUT}/hc-preprinted2-fail.png` });
        }
        s.pre2.replies = replies; save();
        console.log('pre-printed retry', ref, s.pre2.result, '\n  ', replies.join('\n   '));
      } finally { await close(); }
    }
    if (step === 'approveholder' && !s.holderApproved) {
      const r = await t1Decide(browser, 'Stockholder creation', process.env.PROBE_HOLDER_MDM ?? 'MDM-000013', 'Endorse', 'Checked (STS-366 test stockholder)');
      s.holderApproved = r.msg || 'clicked'; save();
      console.log('holder approval:', r.msg, r.writes.join(' | '));
    }
    if (step === 'longprint' && !s.longDi) {
      const { page, close } = await openAsRole(browser, 'user');
      page.on('popup', (p) => p.close().catch(() => undefined));
      try {
        const dp = new DirectIssuePage(page);
        const d = { ...txData(), company, stockType: 'Common', stockholders: [process.env.PROBE_HOLDER_SEARCH ?? s.holder.name.split(' ').pop()] };
        s.longDi = (await dp.create(testInfo, d, { shares: 4994, remarks: 'STS-366 long name certificate', draft: true })).ref; save();
        await dp.openPrint(s.longDi);
        await page.getByRole('button', { name: 'Preview', exact: true }).last().click();
        await page.waitForTimeout(6000);
        await page.screenshot({ path: `${OUT}/hc-longname-preview.png` });
        const print = page.getByRole('button', { name: /^Print( certificates?)?$/i }).last();
        const printed = page.waitForResponse((r) => r.request().method() === 'POST' && /\/api\/certificates\/print$/.test(r.url()), { timeout: 45_000 }).catch(() => null);
        await print.click();
        console.log('long-name print:', (await printed)?.status());
      } finally { await close(); }
    }
    if (step === 'longpdf') {
      const { page, close } = await openAsRole(browser, 'user');
      try {
        for (const mode of ['SystemTemplate', 'VecoPrePrinted']) {
          const res = await apiFetch(page, `certificates/print/${s.longDi}/document?mode=${mode}`);
          console.log(`PDF ${mode}: ${res.status()} ${res.headers()['content-type']}`);
          if (!res.ok()) { console.log((await res.text()).slice(0, 300)); continue; }
          const pdf = await res.body();
          fs.writeFileSync(`${OUT}/hc-longname-${mode}.pdf`, pdf);
          const items = pdfItems(pdf).filter((i) => i.text.trim());
          console.log(items.map((i) => `${i.x.toFixed(0)},${i.y.toFixed(0)} ${i.text}`).join('\n'));
        }
      } finally { await close(); }
    }
    if (step === 'trf') {
      const { page, close } = await openAsRole(browser, 'firstApprover');
      try {
        await open(page, '/approvals');
        await page.getByRole('button', { name: 'Transfer', exact: true }).click();
        await page.waitForTimeout(3000);
        const rows = await page.getByRole('row').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').replace(/\s+/g, ' ').trim()));
        console.log('T1 Transfer queue (first 8):\n  ' + rows.slice(1, 9).join('\n  '));
        const row = page.getByRole('row').filter({ hasText: process.env.PROBE_TRF ?? 'TRF-010581' }).first();
        const target = (await row.isVisible().catch(() => false)) ? row : page.getByRole('row').nth(1);
        await target.getByRole('button', { name: /Review/ }).click();
        await page.waitForTimeout(3000);
        await dump(page, 'hc-review-trf', false);
        console.log('----- transfer review:\n' + fs.readFileSync(`${OUT}/hc-review-trf.txt`, 'utf8').split('\n').filter((l) => /text:|cell "|columnheader/.test(l)).slice(0, 30).join('\n'));
      } finally { await close(); }
    }
  }
});

test('maintenance resubmit', async ({ browser }) => {
  // Encoder side of returned maintenance requests: bell, request page, Resubmit for Approval (PROBE_RESUBMIT_REF). Writes Dev data.
  test.setTimeout(900_000);
  if (!process.env.PROBE_SKIP_BELL) {
    const b = await openAsRole(browser, 'viewer');
    try {
      await open(b.page, '/transactions');
      await b.page.getByRole('button', { name: /^Notifications/ }).first().click();
      await b.page.waitForTimeout(2500);
      await dump(b.page, 'resub-bell', false);
      console.log('encoder bell panel:\n' + fs.readFileSync(`${OUT}/resub-bell.txt`, 'utf8').split('\n').filter((l) => /MDM|Notifications|Unread|returned|Returned/i.test(l)).join('\n'));
    } finally { await b.close(); }
  }
  const ref = process.env.PROBE_RESUBMIT_REF ?? 'MDM-000006';
  const { page, close } = await openAsRole(browser, (process.env.PROBE_ROLE as Role) || 'viewer');
  page.on('request', (r) => { if (r.method() !== 'GET' && /\/api\//.test(r.url()) && !/navigation/.test(r.url())) console.log('REQUEST', r.method(), r.url()); });
  page.on('requestfailed', (r) => console.log('REQUEST FAILED', r.method(), r.url(), r.failure()?.errorText));
  page.on('response', (r) => { if (r.request().method() !== 'GET' && /\/api\//.test(r.url()) && !/navigation/.test(r.url())) console.log('RESPONSE', r.status(), r.url()); });
  try {
    await open(page, `/transactions/${ref}`);
    await dump(page, `resub-${ref}`, false);
    console.log('page text:', fs.readFileSync(`${OUT}/resub-${ref}.txt`, 'utf8').split('\n').filter((l) => /text:|button "|textbox/.test(l)).slice(6, 40).join('\n'));
    if (process.env.PROBE_DO_RESUBMIT) {
      await page.getByRole('button', { name: 'Resubmit for Approval' }).click();
      await page.waitForTimeout(2500);
      await dump(page, `resub-${ref}-clicked`, false);
      console.log('after click:', fs.readFileSync(`${OUT}/resub-${ref}-clicked.txt`, 'utf8').split('\n').filter((l) => /text:|button "|textbox|dialog/.test(l)).slice(6, 50).join('\n'));
    }
  } finally { await close(); }
});

test('maintenance approval', async ({ browser }) => {
  // STS-263/264/266 with the User-only encoder (+3, key 'viewer' since 2026-12-09): creates a company, a stockholder and a
  // company share record (Dev test data, kept) and reads their status + the T1 queue. PROBE_STEP=company|stockholder|share.
  test.setTimeout(1_800_000);
  const state = `${OUT}/maintenance-approval.json`;
  const s = fs.existsSync(state) ? JSON.parse(fs.readFileSync(state, 'utf8')) : {};
  const save = () => fs.writeFileSync(state, JSON.stringify(s, null, 2));
  const steps = (process.env.PROBE_STEP ?? 'company').split(',');
  const enc = await openAsRole(browser, 'viewer');
  const writes: string[] = [];
  enc.page.on('response', (r) => { if (r.request().method() !== 'GET' && /\/api\/(compan|stockholder|share)/.test(r.url())) writes.push(`${r.request().method()} ${r.status()} ${r.url()}`); });
  try {
    if (steps.includes('company') && !s.company) {
      const data = newCompanyData({ remarks: 'Enhancement STS-263 (User-only encoder)' });
      const cp = new CompanyPage(enc.page);
      await cp.openMaintenance();
      await cp.openAddDialog();
      await cp.fillForm(data);
      const toast = enc.page.locator('body');
      await cp.save();
      let msg = '';
      for (let i = 0; i < 12 && !msg; i++) { msg = ((await toast.ariaSnapshot().catch(() => '')).match(/.*(approv|pending|created|saved|submitted).*/i)?.[0] ?? ''); if (!msg) await enc.page.waitForTimeout(300); }
      console.log('company save message:', msg.trim());
      await enc.page.waitForTimeout(2000);
      await dump(enc.page, 'ma-company-after-save', false);
      keepCompany(data.code);
      s.company = data.code; save();
      await cp.search(data.code).catch(() => {});
      await cp.setStatusFilter('All').catch(() => {});
      await dump(enc.page, 'ma-company-list', false);
      console.log('company list rows:', (await enc.page.getByRole('row').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') || ''))).filter((t) => t.includes(data.code)).join(' || ') || '(not listed)');
    }
    const message = async () => {
      let msg = '';
      for (let i = 0; i < 15 && !msg; i++) { msg = ((await enc.page.locator('body').ariaSnapshot().catch(() => '')).match(/.*(approval|pending|created|saved|submitted).*/i)?.[0] ?? ''); if (!msg) await enc.page.waitForTimeout(300); }
      return msg.trim();
    };
    for (const key of ['stockholder', 'stockholder2']) {
      if (!steps.includes(key) || s[key]) continue;
      const sp = new StockholdersPage(enc.page);
      await sp.openTab();
      const data = newStockholderData({ remarks: `Enhancement STS-264 (User-only encoder) ${key}` });
      await sp.openAddDialog();
      await sp.fillForm(data);
      const res = await sp.saveAndCapture(15_000);
      const body = res ? await res.text().catch(() => '') : '';
      console.log(`${key}: save ${res?.status()} ${body.slice(0, 300)}\n  message: ${await message()}`);
      s[key] = { name: data.name, code: (body.match(/"stockholderCode":"([^"]+)"/) ?? [])[1] ?? data.code }; save();
      keepStockholder(s[key].code);
      await enc.page.waitForTimeout(1500);
    }
    for (const [key, stockType] of [['share', 'Common'], ['share2', 'Redeemable Preferred']] as const) {
      if (!steps.includes(key) || s[key]) continue;
      const sh = new ShareClassesPage(enc.page);
      await sh.openList();
      await sh.openAddDialogFor(s.company);
      await sh.fillForm({ stockType, authorized: '20000', par: '1' });
      const res = await sh.saveAndCapture();
      console.log(`${key}: save ${res?.status()} ${(await res?.text().catch(() => ''))?.slice(0, 300)}\n  message: ${await message()}`);
      s[key] = { company: s.company, stockType }; save();
      await enc.page.waitForTimeout(1500);
    }
    if (steps.includes('company2') && !s.company2) {
      const data = newCompanyData({ remarks: 'Enhancement STS-263 return test (User-only encoder)' });
      const cp = new CompanyPage(enc.page);
      await cp.openMaintenance();
      await cp.openAddDialog();
      await cp.fillForm(data);
      await cp.save();
      console.log('company2 message:', await message());
      keepCompany(data.code);
      s.company2 = data.code; save();
    }
    console.log('writes:', writes.join('\n'));
  } finally { await enc.close(); }
  for (const chip of ['Company creation', 'Stockholder creation', 'Company share creation']) {
    if (steps.includes('queues')) console.log(`T1 ${chip}:`, (await t1Queue(browser, chip)).join(' || ') || '(empty)');
  }
  const decisions: Array<[string, string, string, 'Endorse' | 'Return to encoder']> = [
    ['dec-stockholder', 'Stockholder creation', process.env.MDM_STOCKHOLDER ?? 'MDM-000002', 'Endorse'],
    ['dec-stockholder2', 'Stockholder creation', process.env.MDM_STOCKHOLDER2 ?? 'MDM-000003', 'Return to encoder'],
    ['dec-share', 'Company share creation', process.env.MDM_SHARE ?? 'MDM-000004', 'Endorse'],
    ['dec-share2', 'Company share creation', process.env.MDM_SHARE2 ?? 'MDM-000005', 'Return to encoder'],
    ['dec-company2', 'Company creation', process.env.MDM_COMPANY2 ?? 'MDM-000006', 'Return to encoder'],
  ];
  for (const [key, chip, match, action] of decisions) {
    if (!steps.includes(key) || s[key] || !match) continue;
    const r = await t1Decide(browser, chip, match, action, `${action === 'Endorse' ? 'Checked' : 'Please correct the record'} (Enhancement ${key})`);
    console.log(`${key} (${action}):`, r.msg, '\n   ', r.writes.join('\n    '));
    s[key] = r.msg || 'clicked'; save();
  }
  if (steps.includes('approve-company') && s.company && !s.companyApproved) {
    const r = await t1Decide(browser, 'Company creation', s.company, 'Endorse', 'Company record checked (STS-263)');
    console.log('T1 endorse company:', r.msg, '\n  ', r.writes.join('\n   '));
    s.companyApproved = r.msg || 'clicked'; save();
    const u = await openAsRole(browser, 'viewer');
    try {
      const cp = new CompanyPage(u.page);
      await cp.openMaintenance();
      await cp.search(s.company).catch(() => {});
      console.log('company list after endorse:', (await u.page.getByRole('row').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') || ''))).filter((t) => t.includes(s.company)).join(' || ') || '(not listed)');
    } finally { await u.close(); }
  }
  if (s.company) {
    const q = await t1Queue(browser, 'Company creation', s.company, 'ma-company-review');
    console.log('T1 Company creation queue:', q.join(' || ') || '(empty)');
    if (fs.existsSync(`${OUT}/ma-company-review.txt`)) console.log('review:', fs.readFileSync(`${OUT}/ma-company-review.txt`, 'utf8').split('\n').filter((l) => /button "|text:/.test(l)).slice(-25).join('\n'));
  }
});

test('reports', async ({ browser }) => {
  test.setTimeout(1_200_000);
  const { page, close } = await openAsRole(browser, (process.env.PROBE_ROLE as Role) || 'user');
  const api: string[] = [];
  page.on('response', (r) => { if (/\/api\//.test(r.url())) api.push(`${r.request().method()} ${r.status()} ${r.headers()['content-type'] ?? ''} ${r.url()}`); });
  page.on('popup', (p) => api.push(`POPUP ${p.url()}`));
  page.on('download', (d) => api.push(`DOWNLOAD ${d.suggestedFilename()}`));
  try {
    await open(page, '/reports');
    await dump(page, 'reports-landing');
    const paths = (process.env.PROBE_PATHS ?? 'company-listing,stockholder-listing,certificate-listing,stockholding-per-stockholder,consolidated-stockholding,detailed-stockholding,subscription-payment,not-fully-paid-subscription,direct-issue,transfer,replacement,redemption,amendment').split(',');
    for (const p of paths) {
      await open(page, `/reports/${p}`);
      await dump(page, `report-${p}`, false);
      const snap = fs.readFileSync(`${OUT}/report-${p}.txt`, 'utf8');
      // Header area + the action buttons only.
      console.log(`===== ${p}\n` + snap.split('\n').filter((l) => /heading|text:|button "(Print|Export|Download|CSV|Excel|PDF|Columns)|columnheader/i.test(l)).slice(0, 40).join('\n'));
      if (process.env.PROBE_PRINT) {
        const print = page.getByRole('button', { name: /^(Print|Export)/ }).first();
        if (await print.isEnabled().catch(() => false)) {
          await print.click();
          await page.waitForTimeout(2500);
          await dump(page, `report-${p}-print`);
          await page.keyboard.press('Escape');
        } else console.log(`(print disabled on ${p})`);
      }
    }
  } finally {
    fs.writeFileSync(`${OUT}/api-reports.txt`, api.join('\n'));
    await close();
  }
});

test('retest 1213', async ({ browser }, testInfo) => {
  // 2026-12-13 retest of the For QA Testing tickets on own data (company TESTCO1209100652, Common, holder 12091010):
  // PROBE_RT_STEP = preprinted (STS-372), systemprint, rep (STS-373 setup), report (STS-373), review (STS-371/368),
  // company + trail (STS-369), void (STS-341). Writes Dev test data (direct issue, replacement, company).
  test.setTimeout(2_400_000);
  const company = 'TESTCO1209100652';
  const state = `${OUT}/retest-1213.json`;
  const s = fs.existsSync(state) ? JSON.parse(fs.readFileSync(state, 'utf8')) : {};
  const save = () => fs.writeFileSync(state, JSON.stringify(s, null, 2));
  const lines = (name: string, re: RegExp, n = 40) => fs.readFileSync(`${OUT}/${name}.txt`, 'utf8').split('\n').filter((l) => re.test(l)).slice(0, n).join('\n');
  for (const step of (process.env.PROBE_RT_STEP ?? 'preprinted').split(',')) {
    if (step === 'preprinted' && !s.pre) {
      const { page, close } = await openAsRole(browser, 'user');
      const replies: string[] = [];
      page.on('response', async (r) => { if (r.request().method() === 'POST' && /certificates\/print$/.test(r.url())) replies.push(`${r.status()} ${(await r.text().catch(() => '')).slice(0, 300)}`); });
      page.on('popup', (p) => p.close().catch(() => undefined));
      try {
        const dp = new DirectIssuePage(page);
        s.pre = { ref: (await dp.create(testInfo, { ...txData(), company, stockType: 'Common', stockholders: ['12091010'] }, { shares: 25, remarks: 'STS-372 pre-printed retest', draft: true })).ref }; save();
        try {
          s.pre.result = `printed certificate ${await dp.printCertificate(s.pre.ref, { option: 'Pre-printed form' })}`;
        } catch (e) {
          s.pre.result = `FAILED: ${(e as Error).message.split('\n')[0]}`;
          await dump(page, 'rt-preprinted-fail', false);
          s.pre.screen = lines('rt-preprinted-fail', /text:|alert/, 20);
        }
        s.pre.replies = replies;
        s.pre.status = (await listStatus(page, 'Direct issue', s.pre.ref).catch(() => null))?.text;
        save();
        console.log('STS-372', JSON.stringify(s.pre, null, 2));
      } finally { await close(); }
    }
    if (step === 'systemprint' && s.pre && !/^printed/.test(s.pre.result)) {
      const { page, close } = await openAsRole(browser, 'user');
      page.on('popup', (p) => p.close().catch(() => undefined));
      try {
        s.pre.system = `printed certificate ${await new DirectIssuePage(page).printCertificate(s.pre.ref, { option: 'System template' })}`; save();
        console.log('system template print', s.pre.ref, s.pre.system);
      } finally { await close(); }
    }
    if (step === 'rep' && !s.rep) {
      const { page, close } = await openAsRole(browser, 'user');
      page.on('popup', (p) => p.close().catch(() => undefined));
      try {
        const rp = new ReplacementPage(page);
        s.rep = { id: (await rp.replace(company, process.env.PROBE_RT_CERT ?? '3', testInfo, { remarks: 'STS-373 retest', stockType: 'Common' })).id }; save();
        s.rep.printed = JSON.stringify(await rp.print(s.rep.id)).slice(0, 300);
        s.rep.status = (await listStatus(page, 'Replacement', s.rep.id).catch(() => null))?.text; save();
        console.log('STS-373 replacement', JSON.stringify(s.rep, null, 2));
      } finally { await close(); }
    }
    if (step === 'report') {
      const { page, close } = await openAsRole(browser, 'user');
      try {
        const rp = new ReportsPage(page);
        await rp.open('certificate-listing');
        const rows = await rp.data<Record<string, unknown>>('certificate-listing', { companyCode: company, fromDate: '1900-01-01', toDate: '2026-12-31', page: '0', size: '200' });
        s.report = rows.map((r) => `${r.stockType} #${r.stockCertNo ?? r.certificateNo ?? r.certificateNumber} ${r.stockholderName} ${r.noOfShares ?? r.numberOfShares ?? r.shares} ${r.certificateStatus ?? r.status}`); save();
        console.log(`STS-373 Certificate Listing ${company}: ${rows.length} rows\n  ${s.report.join('\n  ')}`);
        await page.screenshot({ path: `${OUT}/rt-cert-listing.png`, fullPage: true });
      } finally { await close(); }
    }
    if (step === 'review') {
      const { page, close } = await openAsRole(browser, 'firstApprover');
      try {
        for (const ref of (process.env.PROBE_RT_REFS ?? [s.pre?.ref, s.rep?.id].filter(Boolean).join(',')).split(',')) {
          await new AmendmentPage(page).openApproval(ref).catch((e) => console.log(`openApproval ${ref}: ${(e as Error).message.split('\n')[0]}`));
          await page.waitForTimeout(3000);
          await dump(page, `rt-review-${ref}`, false);
          console.log(`----- STS-371 review ${ref}:\n` + lines(`rt-review-${ref}`, /text:|cell "|columnheader|heading/, 45));
          await page.keyboard.press('Escape');
          await page.waitForTimeout(1000);
        }
      } finally { await close(); }
    }
    if (step === 'company' && !s.company) {
      const { page, close } = await openAsRole(browser, 'viewer');
      try {
        const data = newCompanyData({ remarks: 'STS-369 approval trail retest' });
        const cp = new CompanyPage(page);
        await cp.openMaintenance();
        await cp.openAddDialog();
        await cp.fillForm(data);
        await cp.save();
        keepCompany(data.code);
        s.company = data.code; save();
        await page.waitForTimeout(3000);
        console.log('STS-369 company saved', data.code);
      } finally { await close(); }
    }
    if (step === 'trail') {
      const match = process.env.PROBE_RT_COMPANY ?? s.company;
      const q = await t1Queue(browser, 'Company creation', match, 'rt-company-review');
      console.log('T1 Company creation queue:', q.slice(0, 5).join(' || '));
      if (fs.existsSync(`${OUT}/rt-company-review.txt`)) console.log('----- STS-369 review:\n' + lines('rt-company-review', /text:|heading/, 60));
    }
    if (step === 'void') {
      const { page, close } = await openAsRole(browser, 'user');
      try {
        await openList(page, 'Voiding');
        await dump(page, 'rt-void-list', false);
        console.log('void list:\n' + lines('rt-void-list', /row "|columnheader/, 12));
        // The Voiding list has a View button per row (no Actions menu).
        for (const ref of (process.env.PROBE_RT_VOIDS ?? 'VOID-000195,VOID-000192').split(',')) {
          await page.getByRole('row', { name: new RegExp(`^${ref}\\b`) }).first().getByRole('button', { name: 'View' }).click();
          await page.waitForTimeout(1200);
          // The row's View button opens a menu: View, View audit log, Print transaction, Download PDF.
          await page.getByRole('menuitem', { name: 'View', exact: true }).or(page.getByRole('button', { name: 'View', exact: true }).last()).first().click();
          await page.waitForTimeout(3500);
          await dump(page, `rt-void-${ref}`, false);
          console.log(`----- STS-341 void details ${ref} (${page.url()}):\n` + lines(`rt-void-${ref}`, /text:|heading|columnheader|cell "|button "/, 70));
          await page.keyboard.press('Escape');
          await page.waitForTimeout(800);
          if (!/\/transactions(\?|$)/.test(page.url()) && !(await page.getByRole('row', { name: /^VOID-/ }).first().isVisible().catch(() => false))) await openList(page, 'Voiding');
        }
      } finally { await close(); }
    }
  }
});
