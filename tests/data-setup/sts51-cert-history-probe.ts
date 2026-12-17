import fs from 'node:fs';
import type { Page } from '@playwright/test';
import { test } from '@playwright/test';
import { openAsRole, Role } from '../helpers/roles';
import { enableFlutterSemantics, gotoWithRetry, typeInto } from '../helpers/flutter';

// TEMPORARY discovery probe for STS-51 (Inquiry > Stock Certificate History). Read-only: only searches.
// Signs in on its own (openAsRole), so it does not depend on / overwrite the shared .auth files.
// Run: npx playwright test -c playwright.sts51-probe.config.ts   (PROBE_COMPANY, PROBE_CERTS "64|999999", PROBE_ROLE)

const OUT = 'C:/Users/v.santos/AppData/Local/Temp/sts51-probe';
fs.mkdirSync(OUT, { recursive: true });

async function dump(page: Page, name: string) {
  await page.waitForTimeout(2000);
  await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: true });
  const snap = await page.locator('body').ariaSnapshot().catch(() => '');
  fs.writeFileSync(`${OUT}/${name}.txt`, `${page.url()}\n\n${snap}`);
  // The main area follows the level-2 heading; the sidebar comes before it.
  const main = snap.slice(Math.max(0, snap.indexOf('[level=2]') - 200));
  console.log(`----- ${name} ${page.url()}\n${main.slice(0, 5000)}`);
}

test('certificate history inquiry', async ({ browser }) => {
  test.setTimeout(900_000);
  const { page, close } = await openAsRole(browser, (process.env.PROBE_ROLE as Role) || 'user');
  const api: string[] = [];
  page.on('response', async (r) => {
    if (!/\/api\//.test(r.url()) || /\.(js|png)$/.test(r.url())) return;
    const ct = r.headers()['content-type'] ?? '';
    const body = /json/.test(ct) ? (await r.text().catch(() => '')).slice(0, 3000) : ct;
    api.push(`${r.request().method()} ${r.status()} ${r.url()}\n${body}\n`);
  });
  page.on('popup', (p) => api.push(`POPUP ${p.url()}`));
  page.on('download', (d) => api.push(`DOWNLOAD ${d.suggestedFilename()}`));
  const company = process.env.PROBE_COMPANY ?? 'TESTCO1028100626';
  try {
    for (const cert of (process.env.PROBE_CERTS ?? '64|999999').split('|')) {
      await gotoWithRetry(page, '/inquiry/certificate-history');
      await enableFlutterSemantics(page);
      await page.waitForTimeout(4000);
      await dump(page, `c${cert}-0-open`);
      const boxes = page.getByRole('textbox');
      console.log('TEXTBOXES', await boxes.evaluateAll((els) => els.map((e) => e.getAttribute('aria-label'))));
      // Type-aheads only keep their suggestion list open with semantics off: take the positions, reload, work by mouse.
      const co = (await page.getByRole('textbox', { name: 'e.g. CO-001' }).boundingBox())!;
      const ce = (await page.getByRole('textbox', { name: 'Search certificate no.' }).boundingBox())!;
      const se = (await page.getByRole('button', { name: 'Search', exact: true }).boundingBox())!;
      await gotoWithRetry(page, '/inquiry/certificate-history');
      await page.locator('flt-semantics-placeholder').waitFor({ state: 'attached', timeout: 30_000 });
      await page.waitForTimeout(5000);
      await page.mouse.click(co.x + co.width / 3, co.y + co.height / 2);
      await page.waitForTimeout(800);
      await page.keyboard.type(company, { delay: 30 });
      await page.waitForTimeout(3000);
      await page.screenshot({ path: `${OUT}/c${cert}-1a-company-suggest.png` });
      await page.mouse.click(co.x + co.width / 3, co.y + co.height + 30);
      await page.waitForTimeout(3000);
      await page.screenshot({ path: `${OUT}/c${cert}-1b-company-picked.png` });
      await page.mouse.click(ce.x + ce.width / 3, ce.y + ce.height / 2);
      await page.waitForTimeout(800);
      await page.keyboard.type(cert, { delay: 60 });
      await page.waitForTimeout(3000);
      await page.screenshot({ path: `${OUT}/c${cert}-3a-cert-suggest.png` });
      if (process.env.PROBE_PICK_CERT !== '0') {
        await page.mouse.click(ce.x + ce.width / 3, ce.y + ce.height + 30);
        await page.waitForTimeout(3000);
      }
      await page.screenshot({ path: `${OUT}/c${cert}-3b-cert-picked.png` });
      await enableFlutterSemantics(page);
      await dump(page, `c${cert}-3-cert`);
      if (cert === (process.env.PROBE_CERTS ?? '64').split('|')[0]) {
        await page.getByRole('button', { name: /All types/ }).first().click().catch(() => console.log('NO STOCK TYPE BUTTON'));
        await page.waitForTimeout(1500);
        await dump(page, `c${cert}-2-stocktypes`);
        await page.keyboard.press('Escape');
      }
      const search = page.getByRole('button', { name: 'Search', exact: true });
      if (await search.isEnabled().catch(() => false)) await search.click();
      else { console.log('SEARCH DISABLED, clicking its position anyway'); await page.mouse.click(se.x + se.width / 2, se.y + se.height / 2); }
      await page.waitForTimeout(6000);
      await dump(page, `c${cert}-4-search`);
      const more = page.getByRole('button', { name: /PDF|Download|Generate|Print/ });
      console.log('PDF BUTTONS', await more.evaluateAll((els) => els.map((e) => e.getAttribute('aria-label'))));
      if (process.env.PROBE_PDF && (await more.count())) {
        await more.first().click();
        await page.waitForTimeout(8000);
        await dump(page, `c${cert}-5-pdf`);
      }
    }
  } finally {
    fs.writeFileSync(`${OUT}/api.txt`, api.join('\n'));
    await close();
  }
});

test('api reads', async ({ browser }) => {
  // PROBE_API="transactions/transfers/TRF-000038|inquiry/certificate-history?companyCode=...&certificateNo=189": raw replies. Read-only.
  test.skip(!process.env.PROBE_API, 'PROBE_API not set');
  test.setTimeout(300_000);
  const { page, close } = await openAsRole(browser, 'user');
  let auth = ''; let base = '';
  page.on('request', (r) => { const a = r.headers().authorization; if (a && /\/api\//.test(r.url())) { auth = a; base = r.url().replace(/\/api\/.*/, '/api'); } });
  try {
    await gotoWithRetry(page, '/inquiry/certificate-history');
    await enableFlutterSemantics(page);
    await page.waitForTimeout(5000);
    const out: string[] = [];
    for (const q of process.env.PROBE_API!.split('|')) {
      const res = await page.request.get(`${base}/${q}`, { headers: { authorization: auth } });
      out.push(`=== ${q} -> ${res.status()}\n${(await res.text()).slice(0, 4000)}`);
    }
    fs.writeFileSync(`${OUT}/api-reads.txt`, out.join('\n\n'));
    console.log(out.join('\n\n'));
  } finally {
    await close();
  }
});

test('open replacement', async ({ browser }) => {
  // PROBE_REPLACED=189: search the replaced certificate, click "Open <new>" and record what happens. Read-only.
  test.skip(!process.env.PROBE_REPLACED, 'PROBE_REPLACED not set');
  test.setTimeout(300_000);
  const { CertificateHistoryPage } = await import('../pages/CertificateHistoryPage');
  const { page, close } = await openAsRole(browser, 'user');
  const api: string[] = [];
  page.on('request', (r) => { if (/\/api\/inquiry/.test(r.url())) api.push(`${Date.now()} ${r.method()} ${r.url()}`); });
  try {
    const ch = new CertificateHistoryPage(page);
    const { history } = await ch.find(process.env.PROBE_COMPANY ?? 'TESTCO1028100626', process.env.PROBE_REPLACED!);
    console.log('REPLY', JSON.stringify(history));
    api.push('--- click');
    const open = page.getByRole('button', { name: new RegExp(`^Open ${history.replacedByCertificateNumber}`) });
    await open.click();
    await page.waitForTimeout(6000);
    await dump(page, 'open-replacement-1');
    api.push('--- second click by mouse');
    const b = await open.boundingBox().catch(() => null);
    if (b) { await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2); await page.waitForTimeout(6000); }
    await dump(page, 'open-replacement-2');
    console.log(api.join('\n'));
  } finally {
    await close();
  }
});
