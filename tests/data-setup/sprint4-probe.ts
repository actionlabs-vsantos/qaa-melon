import fs from 'node:fs';
import type { Page } from '@playwright/test';
import { test } from '../fixtures';
import { openAsRole, Role } from '../helpers/roles';
import { enableFlutterSemantics, gotoWithRetry, typeInto } from '../helpers/flutter';
import { ReportsPage } from '../pages/ReportsPage';

// TEMPORARY discovery probe for Sprint 4 (STS-31 replacement audit log, STS-51 certificate history inquiry, STS-52
// standard reports, STS-181 UAT corrections): dumps the Reports / Inquiry screens and their items. Read-only: nothing is saved.
// Run: npx playwright test -c playwright.sprint4-probe.config.ts   (PROBE_PATHS=/reports,/inquiry  PROBE_ROLE=user)

const OUT = 'C:/Users/v.santos/AppData/Local/Temp/sprint4-probe';
fs.mkdirSync(OUT, { recursive: true });

async function dump(page: Page, name: string) {
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: true });
  const snap = await page.locator('body').ariaSnapshot().catch(() => '');
  fs.writeFileSync(`${OUT}/${name}.txt`, `${page.url()}\n\n${snap}`);
  // Print only the main area (the sidebar is the same on every screen).
  const main = snap.split('\n').filter((l) => !/^\s+- (button|group)( "(Transactions|Maintenance|Company Listing|Stockholder Listing|Certificate Listing|Stockholding Per Stockholder|Consolidated Stockholdings|Stockholdings Per Stock Certificate|Subscription Payment Report|Not Fully Paid Subscription Report|Direct Issue Report|Transfer Report|Stock Certificate Replacement Report|Amendment Report|Activity Audit Trail|Transaction History|Stock Certificate History|Inquiry|Reports|Settings)")?:?$/.test(l)).join('\n');
  console.log(`----- ${name} ${page.url()}\n${main.slice(0, 4000)}`);
}

const safe = (s: string) => s.replace(/[^a-z0-9]+/gi, '-').slice(0, 50);

test('sprint 4 screens', async ({ browser }) => {
  test.setTimeout(900_000);
  const { page, close } = await openAsRole(browser, (process.env.PROBE_ROLE as Role) || 'user');
  const api: string[] = [];
  page.on('response', (r) => { if (/\/api\//.test(r.url())) api.push(`${r.request().method()} ${r.status()} ${r.url()}`); });
  try {
    for (const path of (process.env.PROBE_PATHS ?? '/reports,/inquiry').split(',')) {
      await gotoWithRetry(page, path);
      await enableFlutterSemantics(page);
      await page.waitForTimeout(4000);
      await dump(page, `page${safe(path)}`);
    }
    // Expand the sidebar groups (PROBE_GROUPS) to list their items.
    for (const g of (process.env.PROBE_GROUPS ?? 'Reports,Inquiry').split(',').filter(Boolean)) {
      await page.getByRole('group', { name: g }).getByRole('button').first().click().catch(() => console.log(`GROUP NOT CLICKABLE: ${g}`));
      await dump(page, `group-${safe(g)}`);
    }
    // Every item the PROBE_ITEMS list names (menu / tab / card text) on the PROBE_ITEMS_PATH page.
    const items = (process.env.PROBE_ITEMS ?? '').split('|').filter(Boolean);
    for (const item of items) {
      let target = page.getByRole('button', { name: item, exact: true }).first();
      if (!(await target.isVisible().catch(() => false))) {
        for (const g of ['Reports', 'Inquiry']) await page.getByRole('group', { name: g }).getByRole('button').first().click().catch(() => {});
        await page.waitForTimeout(1000);
        target = page.getByRole('button', { name: item, exact: true }).first();
      }
      if (!(await target.isVisible().catch(() => false))) { console.log(`ITEM NOT FOUND: ${item}`); continue; }
      await target.click();
      await dump(page, `item-${safe(item)}`);
    }
  } finally {
    fs.writeFileSync(`${OUT}/api.txt`, api.join('\n'));
    await close();
  }
});

test('company share figures (STS-222)', async ({ browser }) => {
  // PROBE_SHARES="APDE|TESTCO1028100626": the /api/company-shares records of those companies vs their stockholdings. Read-only.
  test.skip(!process.env.PROBE_SHARES, 'PROBE_SHARES not set');
  test.setTimeout(300_000);
  const { page, close } = await openAsRole(browser, 'user');
  try {
    const rp = new ReportsPage(page);
    await rp.open('company-listing');
    const { base, headers } = await rp.ensureApi();
    for (const code of process.env.PROBE_SHARES!.split('|')) {
      const res = await page.request.get(`${base}/company-shares?companyCode=${code}&size=200`, { headers });
      const body = await res.json();
      const list = (Array.isArray(body) ? body : body.content ?? []).filter((r: { companyCode: string }) => r.companyCode === code);
      console.log(`----- ${code} company-shares (${res.status()})`);
      for (const r of list) console.log(JSON.stringify(r));
      const held = await rp.data<{ sharesSubscribed: number }>('consolidated-stockholding', { companyCode: code });
      console.log(`consolidated-stockholding sharesSubscribed total: ${held.reduce((s, r) => s + r.sharesSubscribed, 0)}`);
    }
  } finally {
    await close();
  }
});

test('report interactions (STS-52)', async ({ browser }) => {
  // PROBE_REPORTS=1: pickers, company selection and Print of the report screens. Read-only.
  test.skip(!process.env.PROBE_REPORTS, 'PROBE_REPORTS not set');
  test.setTimeout(900_000);
  const { page, close } = await openAsRole(browser, 'user');
  const api: string[] = [];
  page.on('response', (r) => { if (/\/api\/(reports|stockholders|companies\?q|documents)/.test(r.url())) api.push(`${r.request().method()} ${r.status()} ${r.headers()['content-type'] ?? ''} ${r.url()}`); });
  page.on('popup', (p) => api.push(`POPUP ${p.url()}`));
  page.on('download', (d) => api.push(`DOWNLOAD ${d.suggestedFilename()}`));
  const company = process.env.PROBE_COMPANY ?? 'TESTCO1028100626';
  const open = async (path: string) => { await gotoWithRetry(page, path); await enableFlutterSemantics(page); await page.waitForTimeout(4000); };
  const pickCompany = async (name: string, text: string) => {
    const box = page.getByRole('textbox', { name: /Search by company code or name|Search company code/ }).first();
    const b = (await box.boundingBox())!;
    await page.mouse.click(b.x + b.width / 3, b.y + b.height / 2);
    await page.waitForTimeout(800);
    await page.keyboard.type(text, { delay: 60 });
    await page.waitForTimeout(2500);
    await dump(page, `${name}-suggest`);
    const opt = page.getByRole('option').or(page.getByRole('menuitem')).or(page.getByRole('button', { name: new RegExp(text) })).first();
    if (!(await opt.isVisible().catch(() => false))) { await page.keyboard.press('Enter'); await page.waitForTimeout(2500); await dump(page, `${name}-enter`); }
    if (await opt.isVisible().catch(() => false)) { await opt.click(); await page.waitForTimeout(3000); } else console.log(`NO SUGGESTION ${name}`);
    await dump(page, `${name}-selected`);
  };
  try {
    if (process.env.PROBE_REFOCUS) {
      const log: string[] = [];
      page.on('response', async (r) => { if (/\/api\/(companies|stockholders)\?status=ACTIVE/.test(r.url())) log.push(`${r.url()}\n${(await r.text().catch(() => '')).slice(0, 600)}`); });
      await open('/reports/consolidated-stockholding');
      const box = page.getByRole('textbox', { name: 'Search by company code or name' });
      const b = (await box.boundingBox())!;
      await page.mouse.click(b.x + b.width / 3, b.y + b.height / 2);
      await page.waitForTimeout(800);
      await page.keyboard.type(process.env.PROBE_REFOCUS, { delay: 30 });
      await page.waitForTimeout(3000);
      await dump(page, 'refocus-typed');
      await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
      await page.waitForTimeout(3000);
      await dump(page, 'refocus-clicked');
      await page.keyboard.press('End');
      await page.keyboard.press('Backspace');
      await page.keyboard.type(process.env.PROBE_REFOCUS.slice(-1));
      await page.waitForTimeout(3000);
      await dump(page, 'refocus-retyped');
      console.log(log.join('\n\n'));
      return;
    }
    if (process.env.PROBE_TYPE) {
      const all: string[] = [];
      page.on('request', (r) => { if (/\/api\//.test(r.url())) all.push(`${Date.now()} ${r.method()} ${r.url()}`); });
      for (const path of ['/reports/consolidated-stockholding', '/reports/certificate-listing', '/reports/stockholding-per-stockholder']) {
        await open(path);
        all.push(`--- ${path} loaded`);
        const box = page.getByRole('textbox').first();
        const b = (await box.boundingBox())!;
        await page.mouse.click(b.x + b.width / 3, b.y + b.height / 2);
        await page.waitForTimeout(1500);
        all.push('--- clicked');
        await dump(page, `type${safe(path)}-focus`);
        for (const ch of process.env.PROBE_TYPE) { await page.keyboard.type(ch); await page.waitForTimeout(400); }
        await page.waitForTimeout(4000);
        all.push('--- typed');
        await dump(page, `type${safe(path)}-typed`);
        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('Enter');
        await page.waitForTimeout(4000);
        all.push('--- down+enter');
        await dump(page, `type${safe(path)}-enter`);
      }
      fs.writeFileSync(`${OUT}/api-type.txt`, all.join('\n'));
      console.log(all.join('\n'));
      return;
    }
    if (process.env.PROBE_API) {
      let auth = ''; let base = '';
      page.on('request', (r) => { const h = r.headers().authorization; if (h && /\/api\//.test(r.url())) { auth = h; base = r.url().replace(/\/api\/.*/, '/api'); } });
      await open('/reports/consolidated-stockholding');
      const box = page.getByRole('textbox', { name: 'Search by company code or name' });
      const b = (await box.boundingBox())!;
      await page.mouse.click(b.x + b.width / 3, b.y + b.height / 2);
      await page.waitForTimeout(800);
      await page.keyboard.type('TESTCO10281', { delay: 80 });
      await page.waitForTimeout(3000);
      await dump(page, 'cons-partial');
      await page.keyboard.type('00626', { delay: 80 });
      await page.keyboard.press('Tab');
      await page.waitForTimeout(3000);
      await dump(page, 'cons-tab');
      const out: string[] = [];
      for (const q of (process.env.PROBE_API).split('|')) {
        const res = await page.request.get(`${base}${q}`, { headers: { authorization: auth } });
        const body = await res.text();
        out.push(`=== ${q} -> ${res.status()} ${res.headers()['content-type']}\n${process.env.PROBE_API_FULL ? body : body.slice(0, 3000)}`);
      }
      fs.writeFileSync(`${OUT}/api-probe.txt`, out.join('\n\n'));
      console.log(out.join('\n\n').slice(0, 12000));
      return;
    }
    if (process.env.PROBE_PICK_PATHS) {
      // PROBE_PICK_PATHS=/reports/a,/reports/b: open each, pick PROBE_COMPANY and dump the preview.
      for (const path of process.env.PROBE_PICK_PATHS.split(',')) {
        await open(path);
        await pickCompany(`pick${safe(path)}`, company);
        await page.waitForTimeout(3000);
        await dump(page, `pick${safe(path)}-preview`);
      }
      return;
    }
    if (process.env.PROBE_ONLY_PICK) {
      for (const [name, path, co] of [['tr', '/reports/transfer', 'TESTCO1029013120'], ['cons', '/reports/consolidated-stockholding', company]]) {
        await open(path);
        await pickCompany(name, co);
      }
      if (await page.getByRole('button', { name: 'Print', exact: true }).isEnabled()) {
        await page.getByRole('button', { name: 'Print', exact: true }).click();
        await page.waitForTimeout(6000);
      }
      return;
    }
    await open('/reports/company-listing');
    await page.getByRole('button', { name: 'All companies' }).click();
    await dump(page, 'cl-companies-open');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'All stock types' }).click();
    await dump(page, 'cl-stocktypes-open');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Print', exact: true }).click();
    await page.waitForTimeout(5000);
    await dump(page, 'cl-print');
    await page.keyboard.press('Escape');

    await open('/reports/stockholder-listing');
    await page.getByRole('button', { name: 'Both', exact: true }).click();
    await dump(page, 'sl-status-open');
    await page.keyboard.press('Escape');

    await open('/reports/stockholding-per-stockholder');
    const sh = page.getByRole('textbox', { name: 'Search by stockholder code or name' });
    await typeInto(page, sh, '10281007');
    await page.waitForTimeout(2500);
    await dump(page, 'sps-suggest');
    const o = page.getByRole('option').or(page.getByRole('menuitem')).first();
    if (await o.isVisible().catch(() => false)) { await o.click(); await page.waitForTimeout(3000); }
    await dump(page, 'sps-selected');

    for (const [name, path] of [['cons', '/reports/consolidated-stockholding'], ['det', '/reports/detailed-stockholding'], ['tr', '/reports/transfer'], ['cert', '/reports/certificate-listing']]) {
      await open(path);
      await pickCompany(name, company);
    }
    await page.getByRole('button', { name: 'Print', exact: true }).click();
    await page.waitForTimeout(6000);
    await dump(page, 'cert-print');
    await page.keyboard.press('Escape');

    await open('/reports/subscription-payment');
    await pickCompany('sp', company);
    await page.getByRole('button', { name: 'Export to PDF' }).click().catch(() => {});
    await page.waitForTimeout(5000);
    await dump(page, 'sp-export');
  } finally {
    fs.writeFileSync(`${OUT}/api-reports.txt`, api.join('\n'));
    await close();
  }
});

test('maintenance add forms (STS-181)', async ({ page }) => {
  // Admin session (default storage state). Opens each "Add a record" form (nothing is saved) and dumps its fields.
  test.skip(!process.env.PROBE_FORMS, 'PROBE_FORMS not set');
  test.setTimeout(600_000);
  const close = async () => {};
  try {
    for (const entry of ['Companies', 'Stockholders', 'Company Shares']) {
      await gotoWithRetry(page, '/maintenance');
      await enableFlutterSemantics(page);
      await page.waitForTimeout(4000);
      await page.getByRole('button', { name: 'Add a record' }).first().click();
      await page.waitForTimeout(1000);
      await page.getByRole('button', { name: entry, exact: true }).last().click();
      await page.waitForTimeout(2000);
      await dump(page, `form-${safe(entry)}`);
      const dialog = page.getByRole('dialog').first();
      const html = await dialog.innerText().catch(() => '');
      fs.writeFileSync(`${OUT}/form-${safe(entry)}-text.txt`, html);
      console.log(`TEXT ${entry}:\n${html.slice(0, 3000)}`);
      if (entry === 'Stockholders') {
        // Nationality: open the picker and look for a search box.
        await dialog.getByRole('button').nth(2).click().catch(() => {});
        await page.waitForTimeout(1500);
        await dump(page, 'form-nationality-open');
        await page.keyboard.press('Escape');
      }
    }
  } finally {
    await close();
  }
});
