import fs from 'node:fs';
import type { Page } from '@playwright/test';
import { test } from '../fixtures';
import { openAsRole, Role } from '../helpers/roles';
import { enableFlutterSemantics, gotoWithRetry } from '../helpers/flutter';

// TEMPORARY discovery probe for STS-167 (User Activity Audit Trail): finds where the audit trail is in Dev, which roles
// see it, its columns / filters / row actions, and the audit API calls behind it. Read-only: nothing is saved.
// Run: npx playwright test -c playwright.audit-probe.config.ts   (AUDIT_ROLES=admin,user,viewer  AUDIT_PATHS=/audit,...)

const OUT = 'C:/Users/v.santos/AppData/Local/Temp/audit-probe';
fs.mkdirSync(OUT, { recursive: true });

async function texts(page: Page) {
  return page.evaluate(() => {
    const out: string[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const t = (n.textContent || '').trim();
      if (t) out.push(t);
    }
    return out;
  });
}

async function dump(page: Page, name: string) {
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: true });
  const snap = await page.locator('body').ariaSnapshot().catch(() => '');
  fs.writeFileSync(`${OUT}/${name}.txt`, `${page.url()}\n\n${snap}`);
  console.log(`----- ${name} ${page.url()}\n${snap.slice(0, 6000)}`);
}

function watchApi(page: Page, log: string[]) {
  page.on('response', async (r) => {
    if (!/\/api\//.test(r.url()) || /\.(js|css|png)$/.test(r.url())) return;
    const line = `${r.request().method()} ${r.status()} ${r.url()}`;
    if (/audit|activity|log/i.test(r.url())) {
      const body = await r.text().catch(() => '');
      log.push(`${line}\n${body.slice(0, 3000)}`);
    } else log.push(line);
  });
}

test('audit trail details', async ({ browser }) => {
  // AUDIT_DETAIL_ROLE (default user): Search in options, row Actions, a search per "Search in" and the API query behind it.
  test.setTimeout(600_000);
  const { page, close } = await openAsRole(browser, (process.env.AUDIT_DETAIL_ROLE as Role) || 'user');
  const api: string[] = [];
  page.on('request', (r) => { if (/\/api\/audit/.test(r.url())) api.push(`${r.method()} ${r.url()} ${r.postData() ?? ''}`); });
  try {
    await gotoWithRetry(page, '/reports/audit-trail');
    await enableFlutterSemantics(page);
    await page.waitForTimeout(4000);
    await page.getByRole('button', { name: 'User', exact: true }).click();
    await page.waitForTimeout(1000);
    await dump(page, 'detail-searchin-open');
    const opts = await page.getByRole('menuitem').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()));
    console.log(`SEARCH IN OPTIONS: ${opts.join(' | ')}`);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(800);
    const actions = page.getByRole('row').filter({ has: page.getByRole('button', { name: 'Actions' }) }).first().getByRole('button', { name: 'Actions' });
    await actions.click();
    await page.waitForTimeout(1000);
    const items = await page.getByRole('menuitem').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()));
    console.log(`ROW ACTIONS: ${items.join(' | ')}`);
    await dump(page, 'detail-row-actions');
    if (items.length) {
      await page.getByRole('menuitem').first().click();
      await dump(page, 'detail-row-action-open');
      await page.keyboard.press('Escape');
      await page.waitForTimeout(800);
    }
    for (const opt of opts.length ? opts : ['User']) {
      await gotoWithRetry(page, '/reports/audit-trail');
      await enableFlutterSemantics(page);
      await page.waitForTimeout(3000);
      await page.getByRole('button', { name: 'User', exact: true }).click();
      await page.getByRole('menuitem', { name: opt, exact: true }).click().catch(() => {});
      const term = /action/i.test(opt) ? 'auth.login' : /entity/i.test(opt) ? 'company' : 'admin';
      const box = page.getByRole('textbox', { name: 'Search by user, action or entity' });
      await box.click();
      await page.keyboard.type(term, { delay: 30 });
      await page.getByRole('button', { name: 'Search', exact: true }).click();
      await dump(page, `detail-search-${opt.replace(/\W+/g, '_')}`);
    }
    // Date range: open the From picker to see its type.
    await page.getByRole('button', { name: 'From', exact: true }).click();
    await dump(page, 'detail-from-picker');
    await page.keyboard.press('Escape');
    // API filters and the action names used so far.
    const auth: Record<string, string> = {};
    const seen = await page.waitForRequest((r) => /\/api\//.test(r.url()) && !!r.headers().authorization, { timeout: 20_000 }).catch(() => null);
    if (!seen) {
      await gotoWithRetry(page, '/reports/audit-trail');
    }
    const hdr = seen?.headers().authorization ?? (await page.waitForRequest((r) => /\/api\//.test(r.url()), { timeout: 20_000 }).then((r) => r.headers().authorization).catch(() => undefined));
    if (hdr) auth.authorization = hdr;
    console.log(`AUTH header found: ${!!hdr}`);
    const base = 'https://ap-sts-ms-dev.int.np.sofa.aboitizpower.com/api';
    for (const q of (process.env.AUDIT_GET ?? '').split(',').filter(Boolean)) {
      const res = await page.request.get(`${base}/${q}`, { headers: auth });
      console.log(`GET ${q} ${res.status()} ${(await res.text()).slice(0, 3000)}`);
    }
  } finally {
    console.log(`AUDIT API CALLS:\n${api.join('\n')}`);
    await close();
  }
});

test('audit trail date range', async ({ browser }) => {
  // What the From / To calendar sends and what comes back, compared with the same period by hand from the unfiltered list.
  test.setTimeout(300_000);
  const { page, close } = await openAsRole(browser, 'user');
  const urls: string[] = [];
  page.on('response', async (r) => {
    if (/\/api\/audit\?/.test(r.url())) {
      const body = await r.json().catch(() => ({}));
      urls.push(`${r.url()} -> total ${body.total}; first ${body.items?.[0]?.timestamp}; last ${body.items?.[body.items?.length - 1]?.timestamp}`);
    }
  });
  try {
    await gotoWithRetry(page, '/reports/audit-trail');
    await enableFlutterSemantics(page);
    await page.waitForTimeout(4000);
    console.log(`BROWSER now=${await page.evaluate(() => new Date().toString())}`);
    for (const which of ['From', 'To']) {
      await page.getByRole('button', { name: which, exact: true }).first().click();
      await page.getByRole('button', { name: 'OK', exact: true }).click();
      await page.waitForTimeout(800);
    }
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await dump(page, 'date-range-today');
  } finally {
    console.log(`DATE RANGE CALLS:\n${urls.join('\n')}`);
    await close();
  }
});

const ROLES = (process.env.AUDIT_ROLES ?? 'admin,user,viewer').split(',').filter(Boolean);
const PATHS = (process.env.AUDIT_PATHS ?? '/audit-trail,/audit,/settings/audit-trail,/reports/audit-trail,/inquiry/audit-trail').split(',').filter(Boolean);

for (const role of ROLES) {
  test(`audit trail as ${role}`, async ({ page: adminPage, browser }) => {
    test.setTimeout(600_000);
    const own = role === 'admin' ? null : await openAsRole(browser, role as Role);
    const page = own ? own.page : adminPage;
    const api: string[] = [];
    watchApi(page, api);
    try {
      await gotoWithRetry(page, '/');
      await enableFlutterSemantics(page);
      await page.waitForTimeout(4000);
      // Expand every sidebar group so its sub-items show.
      for (const g of ['Inquiry', 'Reports', 'Settings', 'Maintenance']) {
        const grp = page.getByRole('group', { name: g, exact: true }).getByRole('button');
        if (await grp.first().isVisible().catch(() => false)) await grp.first().click().catch(() => {});
        await page.waitForTimeout(800);
      }
      await dump(page, `${role}-shell`);
      const all = await texts(page);
      console.log(`AUDIT TEXTS ${role}: ${all.filter((t) => /audit|activity|log/i.test(t)).join(' | ')}`);
      const entry = page.getByRole('button', { name: /audit/i }).or(page.getByRole('link', { name: /audit/i })).or(page.getByRole('tab', { name: /audit/i }));
      if (await entry.first().isVisible().catch(() => false)) {
        console.log(`ENTRY ${role}: ${await entry.first().getAttribute('aria-label').catch(() => '')}`);
        await entry.first().click();
        await dump(page, `${role}-audit-menu`);
      }
      // Settings tabs (Admin lands there; an Audit tab may live next to Users & Roles).
      await gotoWithRetry(page, '/settings');
      await enableFlutterSemantics(page);
      await dump(page, `${role}-settings`);
      const tab = page.getByRole('button', { name: /audit/i });
      if (await tab.first().isVisible().catch(() => false)) {
        await tab.first().click();
        await dump(page, `${role}-settings-audit`);
      }
      for (const p of PATHS) {
        await gotoWithRetry(page, p);
        await enableFlutterSemantics(page);
        await dump(page, `${role}-path${p.replace(/\W+/g, '_')}`);
      }
    } finally {
      fs.writeFileSync(`${OUT}/${role}-api.txt`, api.join('\n'));
      console.log(`API ${role}:\n${api.filter((l) => /audit|activity|log/i.test(l)).join('\n').slice(0, 8000)}`);
      if (own) await own.close();
    }
  });
}
