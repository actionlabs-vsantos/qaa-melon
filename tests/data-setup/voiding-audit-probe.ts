import fs from 'node:fs';
import type { Browser, Page } from '@playwright/test';
import { test } from '../fixtures';
import { STORAGE_STATE } from '../../playwright.config';
import { openAsRole } from '../helpers/roles';
import type { Role } from '../helpers/testUsers';
import { enableFlutterSemantics, gotoWithRetry } from '../helpers/flutter';
import { VoidPage } from '../pages/VoidPage';
import { AuditTrailPage } from '../pages/AuditTrailPage';

// TEMPORARY discovery probe for TR-015 / STS-54 (Voiding Audit Trail): finds where Dev shows the voiding audit trail,
// which roles see it, its export, and the API calls behind it. Read-only: nothing is saved.
// Run: npx playwright test -c playwright.voiding-audit-probe.config.ts   (VA_ROLES=firstApprover,admin  VA_REF=VOID-000152)

const OUT = 'C:/Users/v.santos/AppData/Local/Temp/voiding-audit-probe';
fs.mkdirSync(OUT, { recursive: true });
const REF = process.env.VA_REF || 'VOID-000152';
const ROLES = (process.env.VA_ROLES || 'firstApprover,secondApprover,user,admin').split(',') as Array<Role | 'admin'>;

async function dump(page: Page, name: string) {
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: true });
  const snap = await page.locator('body').ariaSnapshot().catch(() => '');
  fs.writeFileSync(`${OUT}/${name}.txt`, `${page.url()}\n\n${snap}`);
  console.log(`----- ${name} ${page.url()}\n${snap.slice(0, 5000)}`);
}

function watchApi(page: Page, tag: string) {
  page.on('response', async (r) => {
    const u = r.url();
    if (!/\/api\//.test(u) || /notifications|auth\/session/.test(u)) return;
    const body = /audit|void|report|pdf|export/i.test(u) ? ` RES=${(await r.text().catch(() => '<binary>')).slice(0, 2500)}` : '';
    console.log(`[${tag}] API ${r.request().method()} ${r.status()} ${u} ${r.headers()['content-type'] ?? ''}${body}`);
  });
}

async function session(browser: Browser, role: Role | 'admin') {
  if (role !== 'admin') return openAsRole(browser, role);
  const ctx = await browser.newContext({ storageState: STORAGE_STATE });
  return { page: await ctx.newPage(), close: () => ctx.close() };
}

test('voiding entries in the activity audit trail', async ({ browser }) => {
  test.setTimeout(600_000);
  const { page, close } = await session(browser, (process.env.VA_ENTRY_ROLE as Role) || 'firstApprover');
  try {
    const at = new AuditTrailPage(page);
    await at.open();
    for (const [q, field] of [[REF, 'Entity'], ['certificate.void', 'Action'], ['void', 'Action']] as const) {
      const { items, total } = await at.entries(q, field, 30);
      console.log(`ENTRIES ${field}="${q}" total=${total}`);
      for (const e of items.slice(0, field === 'Entity' ? 30 : 6)) console.log(`  ${JSON.stringify(e).slice(0, 2500)}`);
    }
    const one = (await at.entries(REF, 'Entity', 30)).items.find((e) => e.action === 'certificate.void');
    if (one) {
      console.log(`DETAIL ${(await (await at.entry(one.id)).text()).slice(0, 3000)}`);
      for (const m of ['PUT', 'PATCH', 'DELETE'] as const) console.log(`${m} /audit/${one.id} -> ${await at.tryChange(m, one.id)}`);
      await at.search(REF, 'Entity');
      const row = at.rows.filter({ hasText: 'certificate.void' }).first();
      console.log(`ROW ACTIONS: ${JSON.stringify(await at.rowActionNames(row))}`);
      await page.getByRole('menuitem', { name: 'View', exact: true }).click();
      await dump(page, 'entry-view');
    }
    const buttons = await page.getByRole('button').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()).filter(Boolean));
    console.log(`PAGE BUTTONS: ${JSON.stringify(buttons)}`);
  } finally {
    await close();
  }
});

for (const role of ROLES) {
  test(`voiding audit trail as ${role}`, async ({ browser }) => {
    test.setTimeout(900_000);
    const { page, close } = await session(browser, role);
    watchApi(page, role);
    page.on('download', (d) => console.log(`[${role}] DOWNLOAD ${d.suggestedFilename()} ${d.url()}`));
    try {
      await gotoWithRetry(page, '/');
      await enableFlutterSemantics(page);
      await page.waitForTimeout(4000);
      const buttons = await page.getByRole('button').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()).filter(Boolean));
      console.log(`[${role}] SIDEBAR BUTTONS: ${JSON.stringify(buttons)}`);
      // Expand the Reports group and list its items.
      const reports = page.getByRole('group', { name: 'Reports', exact: true }).getByRole('button').first();
      if (await reports.isVisible().catch(() => false)) { await reports.click(); await page.waitForTimeout(1500); }
      const after = await page.getByRole('button').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()).filter(Boolean));
      console.log(`[${role}] AFTER REPORTS: ${JSON.stringify(after.filter((b) => !buttons.includes(b)))}`);
      await dump(page, `${role}-home`);
      for (const item of after.filter((b) => /void|audit|report|trail|log/i.test(b))) {
        await gotoWithRetry(page, '/');
        await enableFlutterSemantics(page);
        await page.waitForTimeout(3000);
        const it = page.getByRole('button', { name: item, exact: true }).first();
        if (!(await it.isVisible().catch(() => false))) {
          const g = page.getByRole('group', { name: 'Reports', exact: true }).getByRole('button').first();
          if (await g.isVisible().catch(() => false)) { await g.click(); await page.waitForTimeout(1500); }
        }
        await it.click().catch((e) => console.log(`[${role}] cannot click ${item}: ${String(e).slice(0, 150)}`));
        await dump(page, `${role}-menu-${item.replace(/\W+/g, '-')}`);
      }
      for (const path of ['/reports/audit-trail', '/reports/voiding-audit-trail']) {
        await gotoWithRetry(page, path);
        await enableFlutterSemantics(page);
        await dump(page, `${role}-url${path.replace(/\W+/g, '-')}`);
      }
      // The voided request itself: list row menu and its page.
      const vp = new VoidPage(page);
      try {
        console.log(`[${role}] ROW ${REF}: ${await vp.voidRowText(REF)}`);
        await vp.listRow(REF).getByRole('button', { name: 'View' }).click();
        await page.waitForTimeout(1500);
        const items = await page.getByRole('menuitem').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()));
        console.log(`[${role}] ROW MENU: ${JSON.stringify(items)}`);
        const dl = page.waitForEvent('download', { timeout: 30_000 }).catch(() => null);
        await page.getByRole('menuitem', { name: 'Download PDF' }).click().catch(() => page.keyboard.press('Escape'));
        const file = await dl;
        if (file) {
          const path = `${OUT}/${role}-${file.suggestedFilename()}`;
          await file.saveAs(path);
          console.log(`[${role}] SAVED ${path}`);
        }
        await page.waitForTimeout(2000);
        await dump(page, `${role}-after-download`);
        await page.keyboard.press('Escape');
        await vp.openVoid(REF);
        await dump(page, `${role}-void-page`);
      } catch (e) { console.log(`[${role}] void page: ${String(e).slice(0, 300)}`); }
    } finally {
      await close();
    }
  });
}
