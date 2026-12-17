import fs from 'node:fs';
import { test } from '../fixtures';
import { openAsRole } from '../helpers/roles';
import { ReportsPage } from '../pages/ReportsPage';
import { AmendmentPage } from '../pages/AmendmentPage';
import { DirectIssuePage } from '../pages/DirectIssuePage';
import { SubscriptionPage } from '../pages/SubscriptionPage';
import { ShareClassesPage } from '../pages/MaintenancePage';
import { endorseCreation, CreationRequest } from '../helpers/maintenanceApproval';
import { apiFetch } from '../helpers/certificateRecords';
import { pdfLines } from '../helpers/pdfText';
import { shareRecordsOf, availableOf } from '../helpers/shareRecords';
import { txData } from '../helpers/transactionData';
import type { Page } from '@playwright/test';

// TEMPORARY retest of the Hypercare tickets For QA Testing on 2026-12-15 (STS-374, STS-375, STS-376 remark, STS-377).
// Read-only: forms are opened and left without saving, reports and PDFs are only read.
// Run: npx playwright test -c playwright.hypercare-retest.config.ts -g "<test>"
//   HC_COMPANY=<code>  company with issued shares (STS-374 / 375)
//   HC_REP=<REP-...>   printed replacement (STS-376 remark)
//   HC_LISTING=<code>  Certificate Listing company (STS-377, default VECO)

const OUT = 'C:/Users/v.santos/AppData/Local/Temp/hypercare-retest';
fs.mkdirSync(OUT, { recursive: true });
const log = (s: string) => { console.log(`HC ${s}`); fs.appendFileSync(`${OUT}/result.txt`, `${s}\n`); };

/** Screenshot + aria snapshot of the page; returns the snapshot text. */
async function dump(page: Page, name: string) {
  await page.waitForTimeout(2000);
  await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: true });
  const snap = await page.locator('body').ariaSnapshot().catch(() => '');
  fs.writeFileSync(`${OUT}/${name}.txt`, `${page.url()}\n\n${snap}`);
  return snap;
}

test('available shares and amendment issued shares', async ({ browser }) => {
  // STS-374 AC1/AC3 + STS-375: share record vs Direct issue / Subscription available vs Amendment Issued shares.
  test.setTimeout(900_000);
  const company = process.env.HC_COMPANY ?? 'TESTCO1028143328';
  const { page, close } = await openAsRole(browser, 'user');
  try {
    const records = await shareRecordsOf(page, company);
    for (const r of records) {
      log(`${company} ${r.stockType} record: authorized ${r.authorizedShares}, subscribed ${r.totalSubscribedShares}, issued ${r.totalIssuedShares}, redeemed ${r.totalRedeemedShares} -> expected available ${availableOf(r)}`);
    }
    const dp = new DirectIssuePage(page);
    await dp.openForm();
    await dp.chooseCompany(company);
    for (const r of records) {
      const shown = await dp.available(r.stockType);
      log(`${company} ${r.stockType} Direct issue form available: ${shown.authorized} (block: ${shown.text.replace(/\n/g, ' | ')})`);
    }
    await dump(page, `hc-di-${company}`);
    for (const r of records) {
      const f = await new SubscriptionPage(page).figuresFor({ ...txData(), company, stockType: r.stockType });
      log(`${company} ${r.stockType} Subscription form: authorized ${f.authorized}, subscribed ${f.subscribed}, available ${f.available}`);
    }
    await dump(page, `hc-sub-${company}`);
    const ap = new AmendmentPage(page);
    await ap.openForm();
    await ap.chooseCompanyCode(company);
    await ap.tick('Company Shares');
    const first = await ap.formLines();
    const at0 = first.findIndex((l) => /^Issued shares/i.test(l));
    log(`${company} Amendment form right after ticking Company shares: ${first.slice(Math.max(0, at0 - 8), at0 + 4).join(' | ')}`);
    await dump(page, `hc-amd-${company}-ticked`);
    for (const r of records) {
      const picked = await ap.chooseSharesStockType(r.stockType, company).then(() => true, (e) => { log(`stock type ${r.stockType} not picked: ${String(e).split('\n')[0]}`); return false; });
      if (!picked) continue;
      const lines = await ap.formLines();
      const at = lines.findIndex((l) => /^Issued shares/i.test(l));
      log(`${company} ${r.stockType} Amendment form around Issued shares: ${lines.slice(Math.max(0, at - 8), at + 4).join(' | ')}`);
      await dump(page, `hc-amd-${company}-${r.stockType.replace(/\W+/g, '-')}`);
    }
  } finally { await close(); }
});

test('company status', async ({ browser }) => {
  // Why a new company is not offered by the Company code search: its record with and without pending ones.
  const company = process.env.HC_COMPANY ?? '';
  const { page, close } = await openAsRole(browser, 'user');
  try {
    for (const q of [`companies?q=${company}&includePending=true`, `companies?status=ACTIVE&q=${company}&includePending=true`, `companies?q=${company}`]) {
      const res = await apiFetch(page, q);
      log(`GET ${q}: ${res.status()} ${(await res.text()).slice(0, 700)}`);
    }
  } finally { await close(); }
});

test('endorse creation', async ({ browser }) => {
  // T1 endorses the open creation request of HC_COMPANY (HC_CHIP: Company creation by default), then its status is read.
  test.setTimeout(300_000);
  const company = process.env.HC_COMPANY ?? '';
  test.skip(!company, 'HC_COMPANY not given');
  const refs = await endorseCreation(browser, (process.env.HC_CHIP ?? 'Company creation') as CreationRequest, company);
  log(`endorsed ${refs.join(', ') || 'nothing'} for ${company}`);
  const { page, close } = await openAsRole(browser, 'user');
  try {
    const res = await apiFetch(page, `companies?q=${company}&includePending=true`);
    log(`after endorsing: ${(await res.text()).slice(0, 300)}`);
  } finally { await close(); }
});

test('approvals queue', async ({ browser }) => {
  // What a role (HC_ROLE, default firstApprover) sees under an Approvals chip (HC_CHIP).
  test.setTimeout(300_000);
  const { page, close } = await openAsRole(browser, (process.env.HC_ROLE ?? 'firstApprover') as 'firstApprover');
  const api: string[] = [];
  page.on('response', async (r) => { if (/\/api\//.test(r.url()) && !/audit|notifications/.test(r.url())) api.push(`${r.request().method()} ${r.status()} ${r.url()} ${(await r.text().catch(() => '')).slice(0, 400)}`); });
  try {
    await page.getByRole('button', { name: 'Approvals', exact: true }).click();
    await page.waitForTimeout(3000);
    await page.getByRole('button', { name: process.env.HC_CHIP ?? 'Company creation', exact: true }).first().click();
    await page.waitForTimeout(3000);
    const snap = await dump(page, 'approvals-queue');
    log(`queue:\n${snap.split('\n').filter((l) => /row "|button "(For my|Returned|Approved)/.test(l)).slice(0, 25).join('\n')}`);
    log(`api:\n${api.filter((l) => /approval|transactions|mdm|maintenance/i.test(l)).slice(-8).join('\n')}`);
  } finally { await close(); }
});

test('next certificate number', async ({ browser }) => {
  // Does the company share record's nextCertificateNumber follow the shared sequence (originals + replacements)?
  const company = process.env.HC_COMPANY ?? '';
  const { page, close } = await openAsRole(browser, 'user');
  try {
    const res = await apiFetch(page, `company-shares?companyCode=${company}&page=0&size=50`);
    const body = await res.text();
    log(`company-shares ${res.status()}: ${body.slice(0, 200)}`);
    const rows = ((JSON.parse(body).content ?? JSON.parse(body)) as Array<Record<string, unknown>>).filter((r) => r.companyCode === company);
    for (const r of rows) log(`${company} ${r.stockType}: nextCertificateNumber ${r.nextCertificateNumber}; ${JSON.stringify(r)}`);
  } finally { await close(); }
});

test('amendment stock types', async ({ browser }) => {
  // STS-384: which stock type the Amendment form's Company shares information shows after picking a company, and whether
  // the Stock type list can switch before / after ticking Company shares. Read-only: the form is cancelled.
  test.setTimeout(600_000);
  const company = process.env.HC_COMPANY ?? 'TESTCO1215174732';
  const { page, close } = await openAsRole(browser, 'user');
  const typeButton = page.getByRole('button', { name: /^(Select stock type|Common|Redeemable Preferred|R\. Preferred|Preferred)$/ }).last();
  const section = async () => {
    const lines = await new AmendmentPage(page).formLines();
    const at = lines.findIndex((l) => /^Company shares information/i.test(l));
    return lines.slice(at, at + 22).join(' | ');
  };
  const openList = async (label: string) => {
    const shown = await typeButton.innerText().catch(() => '(no stock type button)');
    const enabled = await typeButton.isEnabled().catch(() => false);
    await typeButton.click({ timeout: 5000 }).catch((e) => log(`${label}: click failed ${String(e).split('\n')[0]}`));
    await page.waitForTimeout(1500);
    const items = await page.getByRole('menuitem').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim())).catch(() => [] as string[]);
    log(`${label}: button "${shown}" enabled=${enabled}; list items: ${JSON.stringify(items)}`);
    await dump(page, `amd384-${company}-${label}`);
    return items;
  };
  try {
    const ap = new AmendmentPage(page);
    log(`${company} share classes: ${JSON.stringify((await ap.shareClasses(company)).map((c) => `${c.stockType} auth ${c.authorizedShares} issued ${c.issuedShares}`))}`);
    await ap.openForm();
    await ap.chooseCompanyCode(company);
    log(`${company} after picking the company (nothing ticked): ${await section()}`);
    await dump(page, `amd384-${company}-picked`);
    const before = await openList('before-ticking');
    if (before.length) await page.keyboard.press('Escape');
    await ap.tick('Company Shares');
    log(`${company} after ticking Company shares: ${await section()}`);
    const current = (await typeButton.innerText().catch(() => '')).trim();
    const items = await openList('after-ticking');
    const other = items.map((t) => t.trim()).find((t) => t && !/^Select/.test(t) && t !== current);
    if (other) {
      await page.getByRole('menuitem', { name: other }).first().click();
      await page.waitForTimeout(2000);
      log(`${company} after choosing ${other}: ${await section()}`);
      await dump(page, `amd384-${company}-switched`);
    } else {
      await page.keyboard.press('Escape');
      log(`${company}: no other stock type to choose`);
    }
  } finally { await close(); }
});

test('add share records', async ({ browser }) => {
  // Data setup for the STS-376 numbering example: Common + other stock type share records on HC_COMPANY (1,000,000, par 1).
  test.setTimeout(600_000);
  const company = process.env.HC_COMPANY ?? '';
  test.skip(!company, 'HC_COMPANY not given');
  const { page, close } = await openAsRole(browser, 'user');
  page.on('response', async (r) => {
    if (/\/api\/companies\?/.test(r.url())) log(`search ${r.status()} ${r.url()} -> ${(await r.text().catch(() => '')).slice(0, 300)}`);
  });
  try {
    const d = txData();
    const shares = new ShareClassesPage(page);
    await shares.openList();
    const have = (await shareRecordsOf(page, company)).map((r) => r.stockType);
    for (const stockType of [d.stockType, d.otherStockType].filter((s) => !have.includes(s))) {
      await shares.create(company, { stockType, authorized: '1000000', par: '1' });
      log(`${company} share record ${stockType} added`);
    }
  } finally { await close(); }
});

test('replacement certificate remark', async ({ browser }) => {
  // STS-376 AC2: no "REPLACEMENT CERTIFICATE" text on the printed replacement (both print options).
  test.setTimeout(300_000);
  const ref = process.env.HC_REP ?? '';
  test.skip(!ref, 'HC_REP not given');
  const { page, close } = await openAsRole(browser, 'user');
  try {
    for (const mode of ['SystemTemplate', 'VecoPrePrinted']) {
      const res = await apiFetch(page, `certificates/print/${ref}/document?mode=${mode}`);
      if (!res.ok()) { log(`${ref} PDF ${mode}: ${res.status()} ${(await res.text()).slice(0, 200)}`); continue; }
      const pdf = await res.body();
      fs.writeFileSync(`${OUT}/${ref}-${mode}.pdf`, pdf);
      const lines = pdfLines(pdf);
      const remark = lines.filter((l) => /replacement/i.test(l));
      log(`${ref} PDF ${mode}: replacement text ${remark.length ? JSON.stringify(remark) : 'none'}; first lines: ${lines.slice(0, 12).join(' | ')}`);
    }
  } finally { await close(); }
});

test('certificate listing name and order', async ({ browser }) => {
  // STS-377: full company name in the header, certificate numbers in numeric order (preview and PDF).
  test.setTimeout(600_000);
  const company = process.env.HC_LISTING ?? 'VECO';
  const { page, close } = await openAsRole(browser, 'user');
  try {
    const rp = new ReportsPage(page);
    await rp.open('certificate-listing');
    log(`listing picked: ${await rp.pickCompany(company)}`);
    const snap = await dump(page, `hc-listing-${company}`);
    log(`listing preview header lines: ${snap.split('\n').filter((l) => /company/i.test(l)).slice(0, 8).join(' || ')}`);
    log(`listing preview first rows: ${(await rp.rowCells()).slice(0, 15).map((c) => c.slice(0, 3).join('/')).join(' ; ')}`);
    const { lines, url } = await rp.printPdf();
    fs.writeFileSync(`${OUT}/listing-${company}.txt`, `${url}\n\n${lines.join('\n')}`);
    log(`listing PDF first lines: ${lines.slice(0, 20).join(' | ')}`);
    const file = await apiFetch(page, url.replace(/^.*\/api\//, ''));
    fs.writeFileSync(`${OUT}/listing-${company}.pdf`, await file.body());
    log(`listing PDF saved: ${OUT}/listing-${company}.pdf (${file.status()})`);
  } finally { await close(); }
});
