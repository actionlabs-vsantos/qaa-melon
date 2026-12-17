import fs from 'node:fs';
import type { Browser, Page } from '@playwright/test';
import { test } from '../fixtures';
import { openAsRole, Role } from '../helpers/roles';
import { signInViaPingOne } from '../helpers/auth';
import { routeGstatic } from '../helpers/gstatic';
import { enableFlutterSemantics, gotoWithRetry } from '../helpers/flutter';
import { ReplacementPage } from '../pages/ReplacementPage';
import { AuditTrailPage, AuditEntry } from '../pages/AuditTrailPage';
import { CompanyPage, newCompanyData } from '../pages/CompanyPage';
import { ShareClassesPage, StockholdersPage, newStockholderData } from '../pages/MaintenancePage';
import { TxData, txData } from '../helpers/transactionData';
import { postedSource } from '../helpers/replacementData';
import { apiFetch, apiGet } from '../helpers/certificateRecords';

// TEMPORARY discovery probe for STS-31 (TR-006 Replacement Audit Log), 2026-11-21. Own data: new company + stockholder,
// one posted direct issue, a replacement of it (Lost/Destroyed + affidavit) printed, approved and posted. Then it looks for
// the replacement audit log (screens, API) and tries to change / delete its entries as every role. Signs in fresh per role
// (no setup project, no shared .auth files), so it can run next to other sessions.
// Run (PowerShell): npx playwright test -c playwright.sts31-probe.config.ts   (PROBE_REF=REP-nnnnnn reuses a replacement)

const OUT = 'C:/Users/v.santos/AppData/Local/Temp/sts31-probe';
fs.mkdirSync(OUT, { recursive: true });
const log = (s: string) => { console.log(`STS31 ${s}`); fs.appendFileSync(`${OUT}/result.txt`, `${s}\n`); };
const safe = (s: string) => s.replace(/[^a-z0-9]+/gi, '-').slice(0, 50);

async function dump(page: Page, name: string) {
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: true });
  const snap = await page.locator('body').ariaSnapshot().catch(() => '');
  fs.writeFileSync(`${OUT}/${name}.txt`, `${page.url()}\n\n${snap}`);
  log(`dump ${name} (${page.url()})`);
}

async function signIn(browser: Browser, role: Role | 'admin') {
  if (role !== 'admin') return openAsRole(browser, role);
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  await routeGstatic(context);
  const page = await context.newPage();
  await signInViaPingOne(page, process.env.STS_USERNAME!, process.env.STS_PASSWORD!);
  return { page, close: () => context.close() };
}

test('sts-31 audit log screen', async ({ browser }) => {
  // PROBE_SCREEN=REP-nnnnnn|DIR-nnnnnn: the replacement's Actions > View audit log, its API reply, change attempts per role,
  // and whether a direct issue (issuance) offers an audit log too. Read-only.
  test.skip(!process.env.PROBE_SCREEN, 'PROBE_SCREEN not set');
  test.setTimeout(1_200_000);
  const [ref, dir] = process.env.PROBE_SCREEN!.split('|');
  const { page, close } = await signIn(browser, 'user');
  const api: string[] = [];
  page.on('response', (r) => { if (/\/api\//.test(r.url())) api.push(`${r.request().method()} ${r.status()} ${r.url()}`); });
  page.on('popup', (p) => log(`POPUP ${p.url()}`));
  page.on('download', (d) => log(`DOWNLOAD ${d.suggestedFilename()}`));
  try {
    const full = await apiFetch(page, `transactions/replacements/${ref}/audit-log`);
    fs.writeFileSync(`${OUT}/audit-log-${ref}.json`, JSON.stringify(await full.json(), null, 2));
    log(`S1 audit-log API ${full.status()} -> audit-log-${ref}.json`);

    const rp = new ReplacementPage(page);
    await rp.openList();
    await rp.listRow(ref).getByRole('button', { name: 'Actions' }).click();
    await page.getByRole('menuitem', { name: 'View audit log' }).click();
    await page.waitForTimeout(4000);
    await dump(page, 'audit-log-dialog');
    const dialog = page.getByRole('dialog').last();
    log(`S2 dialog text: ${(await dialog.innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 3000)}`);
    log(`S2 dialog textboxes ${await dialog.getByRole('textbox').count()}, buttons: ${(await dialog.getByRole('button').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()))).join(', ')}`);
    const doc = dialog.getByRole('button', { name: /affidavit-of-loss\.pdf/ }).first();
    if (await doc.isVisible().catch(() => false)) {
      const n = api.length;
      await doc.click();
      await page.waitForTimeout(5000);
      log(`S3 document click -> api: ${api.slice(n).join(' | ') || 'none'}`);
      await dump(page, 'audit-log-doc');
      await page.keyboard.press('Escape');
    } else log('S3 no document button in the dialog');

    // Change attempts on the audit log endpoint, per role.
    for (const role of ['user', 'firstApprover', 'secondApprover', 'admin'] as const) {
      const s = role === 'user' ? { page, close: async () => {} } : await signIn(browser, role);
      try {
        const get = await apiFetch(s.page, `transactions/replacements/${ref}/audit-log`);
        const before = await get.text();
        const codes: string[] = [];
        for (const m of ['PUT', 'PATCH', 'DELETE', 'POST'] as const) {
          const { base, headers } = await new AuditTrailPage(s.page).ensureApi().catch(async () => { await new ReplacementPage(s.page).openTransactions(); return new AuditTrailPage(s.page).ensureApi(); });
          const res = await s.page.request.fetch(`${base}/transactions/replacements/${ref}/audit-log`, { method: m, headers: { ...headers, 'content-type': 'application/json' }, data: m === 'DELETE' ? undefined : { activity: [], initiatedBy: 'tampered' } });
          codes.push(`${m} ${res.status()}`);
        }
        const after = await (await apiFetch(s.page, `transactions/replacements/${ref}/audit-log`)).text();
        log(`S4 ${role}: GET ${get.status()}; ${codes.join(', ')}; unchanged ${before === after}`);
      } catch (e) {
        log(`S4 ${role}: ERROR ${(e as Error).message.split('\n')[0]}`);
      } finally { await s.close(); }
    }

    // Issuance: does a direct issue offer an audit log?
    if (dir) {
      for (const path of [`transactions/direct-issues/${dir}/audit-log`, `transactions/direct-issue/${dir}/audit-log`, `transactions/${dir}/audit-log`, `direct-issues/${dir}/audit-log`]) {
        const res = await apiFetch(page, path);
        log(`S5 GET ${path} -> ${res.status()} ${(await res.text()).slice(0, 300)}`);
      }
      const { DirectIssuePage } = await import('../pages/DirectIssuePage');
      const dp = new DirectIssuePage(page);
      await dp.findInList(dir);
      await dp.listRow(dir).getByRole('button', { name: /Actions|View/ }).first().click();
      await page.waitForTimeout(1500);
      log(`S5 ${dir} row menu: ${(await page.getByRole('menuitem').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()))).join(', ')}`);
      await dump(page, 'dir-row-menu');
      await page.keyboard.press('Escape');
    }
  } finally {
    fs.writeFileSync(`${OUT}/api-screen.txt`, api.join('\n'));
    await close();
  }
});

test('sts-31 replacement audit log', async ({ browser }, testInfo) => {
  test.skip(!!process.env.PROBE_SCREEN, 'screen probe only');
  test.setTimeout(2_400_000);
  const { page, close } = await signIn(browser, 'user');
  const api: string[] = [];
  page.on('response', (r) => { if (/\/api\//.test(r.url())) api.push(`${new Date().toISOString()} ${r.request().method()} ${r.status()} ${r.url()}`); });
  try {
    // 0. Strings in the Flutter bundle that name an audit log (which screens exist).
    const origin = new URL(page.url()).origin;
    const js = await (await page.request.get(`${origin}/main.dart.js`)).text().catch(() => '');
    const hits = new Set<string>();
    for (const m of js.matchAll(/["'][^"'\n]{0,60}(?:[Aa]udit|[Rr]eplacement [Ll]og|[Hh]istory)[^"'\n]{0,60}["']/g)) hits.add(m[0]);
    fs.writeFileSync(`${OUT}/bundle-strings.txt`, [...hits].join('\n'));
    log(`bundle: ${js.length} chars, ${hits.size} audit/history strings (bundle-strings.txt)`);

    let ref = process.env.PROBE_REF ?? '';
    let sourceRef = ''; let sourceCert = ''; let company = '';
    const t0 = new Date().toISOString();
    if (!ref) {
      // 1. Fresh company, stock type, stockholder; posted direct issue.
      const base = txData();
      const co = newCompanyData();
      await new CompanyPage(page).openCompanies();
      await new CompanyPage(page).create(co);
      await new ShareClassesPage(page).openList();
      await new ShareClassesPage(page).create(co.code, { stockType: base.stockType, authorized: '1000000', par: '1' });
      const sp = new StockholdersPage(page);
      await sp.openTab();
      const holder = newStockholderData();
      const { stockholderCode } = await sp.create(holder);
      company = co.code;
      const d = { ...base, company: co.code, stockholders: [stockholderCode || holder.code] } as TxData;
      log(`1. company ${co.code} (${co.name}), ${base.stockType} par 1; stockholder ${stockholderCode || holder.code} (${holder.name})`);
      const c1 = await postedSource(page, browser, testInfo, d, 1000);
      sourceRef = c1.issuedBy; sourceCert = c1.certificate;
      log(`2. ${c1.issuedBy} direct issue 1,000 sh -> certificate ${c1.certificate} posted`);

      // 2. Replacement (Lost/Destroyed + affidavit), print via Preview, T1 approve + post.
      const rp = new ReplacementPage(page);
      const saved = await rp.replace(co.code, c1.certificate, testInfo, { remarks: 'STS-31 audit log probe' });
      ref = saved.id;
      log(`3. ${ref} saved (${saved.status}) at ${new Date().toISOString()}`);
      await rp.openList();
      await rp.listRow(ref).getByRole('button', { name: 'Actions' }).click();
      await page.getByRole('menuitem', { name: /^Print certificate/ }).click();
      await page.getByRole('alertdialog').last().getByRole('button', { name: 'Preview', exact: true }).click();
      const printed = page.waitForResponse((r) => r.request().method() === 'POST' && new RegExp(`/transactions/replacements/${ref}/print$`).test(r.url()), { timeout: 30_000 });
      page.on('popup', (p) => { p.close().catch(() => undefined); });
      await page.getByRole('button', { name: /^Print certificate$/i }).last().click({ timeout: 30_000 });
      const newNo = String((await (await printed).json()).newCertificateNumber ?? '');
      await page.keyboard.press('Escape');
      log(`4. ${ref} printed -> new certificate ${newNo} at ${new Date().toISOString()}`);
      await ReplacementPage.approveAndPost(browser, ref);
      log(`5. ${ref} approved + posted by firstApprover at ${new Date().toISOString()}`);
    }
    fs.writeFileSync(`${OUT}/data.json`, JSON.stringify({ ref, sourceRef, sourceCert, company, t0 }, null, 2));

    // 3. The replacement record, its certificates and candidate audit endpoints.
    const rec = await apiGet<Record<string, unknown>>(page, `transactions/replacements/${ref}`);
    log(`record ${JSON.stringify(rec)}`);
    for (const path of [
      `certificates?transactionId=${ref}`,
      `transactions/${ref}`, `transactions/${ref}/history`, `transactions/${ref}/audit`, `transactions/${ref}/audit-log`,
      `transactions/replacements/${ref}/audit`, `transactions/replacements/${ref}/audit-log`, `transactions/replacements/${ref}/history`,
      `transactions/replacements/${ref}/documents`, `transactions/replacements/audit-log`, `audit/replacements`, `replacement-audit-log`,
      `reports/replacement-audit-log`, `reports/replacement?fromDate=1900-01-01&toDate=2026-12-31${company ? `&companyCode=${company}` : ''}`,
    ]) {
      const res = await apiFetch(page, path);
      log(`GET ${path} -> ${res.status()} ${(await res.text().catch(() => '')).slice(0, 1500)}`);
    }

    // 4. Activity Audit Trail entries of the replacement (and of the source direct issue).
    const at = new AuditTrailPage(page);
    await at.open();
    const byRef = await at.entries(ref, 'Entity', 100);
    fs.writeFileSync(`${OUT}/audit-${ref}.json`, JSON.stringify(byRef, null, 2));
    log(`audit entity=${ref}: ${byRef.total} -> ${byRef.items.map((e) => `${e.timestamp} ${e.actorEmail ?? e.actor} ${e.action} ${e.entityRef}`).join(' | ')}`);
    const anyRef = await at.entries(ref, 'Action', 100).catch(() => ({ items: [] as AuditEntry[], total: 0 }));
    log(`audit action~${ref}: ${anyRef.total}`);
    if (sourceRef) {
      const src = await at.entries(sourceRef, 'Entity', 100);
      fs.writeFileSync(`${OUT}/audit-${sourceRef}.json`, JSON.stringify(src, null, 2));
      log(`audit entity=${sourceRef}: ${src.total} -> ${src.items.map((e) => `${e.action} ${e.entityRef}`).join(' | ')}`);
    }
    const certHits = await at.entries('certificate', 'Action', 50);
    log(`recent certificate.* actions: ${certHits.items.slice(0, 15).map((e) => `${e.action} ${e.entityRef}`).join(' | ')}`);
    await at.search(ref, 'Entity');
    await dump(page, 'audit-trail-ref');
    const row = at.rows.first();
    if (await row.isVisible().catch(() => false)) {
      log(`audit row menu: ${(await at.rowActionNames(row)).join(', ')}`);
      await page.keyboard.press('Escape');
      await at.view(row);
      await dump(page, 'audit-view');
      await page.keyboard.press('Escape');
    }

    // 5. The replacement's own screens.
    const rp = new ReplacementPage(page);
    await rp.openTransaction(ref);
    await dump(page, 'rep-page');
    log(`rep page buttons: ${(await rp.pageActions(ref)).join(', ')}`);
    log(`rep list actions: ${(await rp.rowActions(ref)).join(', ')}`);
    await rp.openList();
    await rp.listRow(ref).getByRole('button', { name: 'Actions' }).click();
    const view = page.getByRole('menuitem', { name: /^View/ });
    if (await view.isVisible().catch(() => false)) { await view.click(); await dump(page, 'rep-view'); await page.keyboard.press('Escape'); }

    // 6. Sidebar (every group expanded) for an audit log item.
    await gotoWithRetry(page, '/');
    await enableFlutterSemantics(page);
    await page.waitForTimeout(3000);
    for (const g of ['Reports', 'Inquiry', 'Transactions', 'Maintenance', 'Settings']) await page.getByRole('group', { name: g, exact: true }).getByRole('button').first().click().catch(() => {});
    await dump(page, 'sidebar');

    // 7. Change / delete attempts on a replacement audit entry, per role.
    const target = byRef.items[0];
    if (target) {
      for (const role of ['user', 'firstApprover', 'secondApprover', 'admin'] as const) {
        const s = role === 'user' ? { page, close: async () => {} } : await signIn(browser, role);
        try {
          const a = new AuditTrailPage(s.page);
          await a.open().catch(() => undefined);
          const visible = await a.entries(ref, 'Entity', 100).then((r) => r.total).catch((e) => `error ${(e as Error).message.slice(0, 80)}`);
          const codes: string[] = [];
          for (const m of ['PUT', 'PATCH', 'DELETE'] as const) codes.push(`${m} ${await a.tryChange(m, target.id)}`);
          const after = await a.entry(target.id);
          const same = JSON.stringify(await after.json().catch(() => ({}))) === JSON.stringify(target);
          let menu = '';
          await a.search(ref, 'Entity').catch(() => undefined);
          if (await a.rows.first().isVisible().catch(() => false)) { menu = (await a.rowActionNames(a.rows.first())).join(', '); await s.page.keyboard.press('Escape'); }
          log(`7. ${role}: sees ${visible} entries of ${ref}; ${codes.join(', ')}; entry unchanged ${same}; row menu [${menu}]`);
          await dump(s.page, `audit-${role}`);
        } catch (e) {
          log(`7. ${role}: ERROR ${(e as Error).message.split('\n')[0]}`);
        } finally {
          await s.close();
        }
      }
    }
  } finally {
    fs.writeFileSync(`${OUT}/api.txt`, api.join('\n'));
    await close();
  }
});
