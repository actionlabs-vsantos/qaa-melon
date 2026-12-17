import fs from 'node:fs';
import type { Page } from '@playwright/test';
import { test } from '../fixtures';
import { openAsRole } from '../helpers/roles';
import { AmendmentPage } from '../pages/AmendmentPage';
import { AmendmentHistoryPage } from '../pages/AmendmentHistoryPage';
import { amendedAddress } from '../pages/AmendmentPage';
import { CompanyPage, keepCompany, newCompanyData } from '../pages/CompanyPage';
import { approverAccount } from '../helpers/approverRoles';
import { apiGet } from '../helpers/certificateRecords';
import { dateStamp } from '../helpers/testData';

// TEMPORARY probe for STS-286 Amendment History (2026-11-21): the History of the Amendment form, an amendment's details
// (Documents, Approval trail) and the document preview. Read-only: nothing is saved. Signs in by itself (no setup project),
// so it does not touch the shared .auth files. Run: npx playwright test -c playwright.sts286-probe.config.ts
// PROBE_COMPANY=<code> (default TESTCO10151701).

const OUT = 'C:/Users/v.santos/AppData/Local/Temp/sts286-probe';
fs.mkdirSync(OUT, { recursive: true });
const log = (k: string, v: unknown) => console.log(`##### ${k}\n${typeof v === 'string' ? v : JSON.stringify(v, null, 1)}`);
let n = 0;
async function snap(page: Page, name: string) {
  const f = `${OUT}/${String(++n).padStart(2, '0')}-${name}`;
  await page.screenshot({ path: `${f}.png`, fullPage: true });
  fs.writeFileSync(`${f}.txt`, await page.locator('body').ariaSnapshot().catch(() => ''));
  console.log(`----- ${f}`);
}

test('pending amendment repro', async ({ browser }, testInfo) => {
  // PROBE_REPRO=1: TC-876 on brand-new data. New company -> one posted name amendment -> one pending address amendment ->
  // History table + history API (status, source) + details of both. Writes to Dev (1 company, 2 amendments).
  test.skip(!process.env.PROBE_REPRO, 'PROBE_REPRO not set');
  test.setTimeout(1_200_000);
  const { page, close } = await openAsRole(browser, 'user');
  try {
    const d = newCompanyData({ remarks: 'STS-286 TC-876 repro company (automation)' });
    const co = new CompanyPage(page);
    await co.openCompanies();
    await co.create(d);
    keepCompany(d.code);
    log('company', d.code);
    const ap = new AmendmentPage(page);
    await ap.openTransactions();
    const posted = await ap.create(testInfo, { types: ['Company name'], name: `${d.name} AMD${dateStamp()}`, remarks: 'TC-876 repro posted' }, d.code);
    const t1 = await AmendmentPage.asRole(browser, await approverAccount(browser, 'firstApprover'), (x) => x.decideOn(posted.transactionId, 'Approve', 'Endorsed for testing'));
    let status = t1.status;
    if (!/Posted/i.test(status)) status = (await AmendmentPage.asRole(browser, await approverAccount(browser, 'secondApprover'), (x) => x.decideOn(posted.transactionId, 'Approve', 'Approved for testing'))).status;
    log('posted', { ref: posted.transactionId, status });
    await ap.openTransactions();
    const pending = await ap.create(testInfo, { types: ['Company Address'], address: amendedAddress(), remarks: 'TC-876 repro left pending' }, d.code);
    log('pending', { ref: pending.transactionId, status: pending.status });
    log('history api', (await ap.history(d.code)).map((h) => ({ ref: h.transactionId, field: h.fieldName, status: (h as unknown as { status: string }).status })));
    for (const ref of [posted.transactionId, pending.transactionId]) {
      const t = await apiGet<{ status: string; source: string; legacyId: string | null }>(page, `transactions/company-amendments/${ref}`);
      log(`${ref} record`, { status: t.status, source: t.source, legacyId: t.legacyId });
    }
    const hp = new AmendmentHistoryPage(page);
    await hp.openHistory(d.code);
    log('history table', await hp.historyTable());
    await snap(page, 'repro-history');
    const actions = await hp.actionsFor(pending.transactionId).catch(() => null);
    if (actions) await actions.scrollIntoViewIfNeeded().catch(() => {});
    await page.screenshot({ path: `${OUT}/repro-history-pending-row.png` });
    log('pending details', await hp.viewDetails(pending.transactionId));
    await page.screenshot({ path: `${OUT}/repro-pending-details.png` });
  } finally {
    await close();
  }
});

test('history api', async ({ browser }) => {
  // PROBE_API_COMPANY=<code>: the form History data (GET .../company-amendments/history/<code>) right after sign-in. Read-only.
  test.skip(!process.env.PROBE_API_COMPANY, 'PROBE_API_COMPANY not set');
  test.setTimeout(300_000);
  const { page, close } = await openAsRole(browser, 'user');
  try {
    const rows = await apiGet<Array<{ transactionId: string; fieldName: string; status: string }>>(page, `transactions/company-amendments/history/${process.env.PROBE_API_COMPANY}`);
    log('history api', rows.map((r) => ({ ref: r.transactionId, field: r.fieldName, status: r.status })));
  } finally {
    await close();
  }
});

test('amendment details by ref', async ({ browser }) => {
  // PROBE_REF=AMD-000066 PROBE_COMPANY=<code>: the details of one listed amendment (status, approval trail). Read-only.
  test.skip(!process.env.PROBE_REF, 'PROBE_REF not set');
  test.setTimeout(300_000);
  const { page, close } = await openAsRole(browser, 'user');
  try {
    const hp = new AmendmentHistoryPage(page);
    await hp.openHistory(process.env.PROBE_COMPANY!);
    log('history', await hp.historyTable());
    for (const ref of process.env.PROBE_REF!.split(',')) {
      log(`${ref} details`, await hp.viewDetails(ref));
      await snap(page, `details-${ref}`);
      await hp.closeDetails();
    }
  } finally {
    await close();
  }
});

test('amendment history', async ({ browser }) => {
  test.skip(!!process.env.PROBE_REF, 'PROBE_REF set');
  test.setTimeout(600_000);
  const company = process.env.PROBE_COMPANY ?? 'TESTCO10151701';
  const { page, close } = await openAsRole(browser, 'user');
  const api: string[] = [];
  page.on('response', async (r) => {
    const u = r.url();
    if (!/\/api\/(transactions\/company-amendments|documents|reports\/amendment)/.test(u)) return;
    api.push(`${r.request().method()} ${r.status()} ${r.headers()['content-type'] ?? ''} ${u}\n${/json/.test(r.headers()['content-type'] ?? '') ? (await r.text().catch(() => '')).slice(0, 3000) : ''}`);
  });
  page.on('popup', (p) => api.push(`POPUP ${p.url()}`));
  page.on('download', (d) => api.push(`DOWNLOAD ${d.suggestedFilename()}`));
  try {
    const ap = new AmendmentPage(page);
    await ap.openTransactions();
    await ap.openForm();
    await ap.chooseCompanyCode(company);
    await snap(page, 'company-chosen');
    log('form text', await ap.formText());
    const actions = ap.form.getByRole('button', { name: 'Actions', exact: true });
    const nth = Number(process.env.PROBE_ROW ?? 0);
    const openMenu = async () => {
      await actions.nth(nth).scrollIntoViewIfNeeded().catch(() => {});
      await actions.nth(nth).click();
      await page.waitForTimeout(1500);
    };
    await openMenu();
    await snap(page, 'actions-menu');
    const items = await page.getByRole('menuitem').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()));
    log('menu items', items);
    for (const item of items) {
      if (!item) continue;
      await page.getByRole('menuitem', { name: item, exact: true }).click();
      await page.waitForTimeout(5000);
      await snap(page, `item-${item.replace(/[^a-z0-9]+/gi, '-')}`);
      const d = page.getByRole('dialog').last();
      log(`${item}: dialog text`, await d.innerText().catch(() => ''));
      log(`${item}: dialog buttons`, await d.getByRole('button').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim())));
      // Open the first document-like button inside (preview), then come back.
      const doc = d.getByRole('button', { name: /\.pdf|^View|Preview|^Open/i }).first();
      if (await doc.isVisible().catch(() => false)) {
        await doc.click();
        await page.waitForTimeout(5000);
        await snap(page, `item-${item.replace(/[^a-z0-9]+/gi, '-')}-doc`);
        log(`${item}: after doc`, await page.getByRole('dialog').last().innerText().catch(() => ''));
        await page.keyboard.press('Escape');
        await page.waitForTimeout(1000);
      }
      // Close the item's dialog (Close button or Escape) while the Amendment form stays.
      const closeBtn = page.getByRole('dialog').last().getByRole('button', { name: /^(Close|Done|Back)$/ }).first();
      if (await closeBtn.isVisible().catch(() => false) && (await page.getByRole('dialog').count()) > 1) await closeBtn.click();
      else if ((await page.getByRole('dialog').count()) > 1) await page.keyboard.press('Escape');
      await page.waitForTimeout(1500);
      if (!(await ap.form.isVisible().catch(() => false))) { log('stop', 'form closed'); break; }
      await openMenu();
    }
  } finally {
    fs.writeFileSync(`${OUT}/api.txt`, api.join('\n\n'));
    console.log(api.join('\n\n').slice(0, 15000));
    await close();
  }
});
