import fs from 'node:fs';
import { test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { USER_STATE } from '../helpers/roles';
import { SubscriptionPage } from '../pages/SubscriptionPage';
import { DirectIssuePage } from '../pages/DirectIssuePage';
import { txData as envTxData } from '../helpers/transactionData';
import { scrollIntoView } from '../helpers/flutter';

// TEMPORARY discovery probe for STS-41 (Certificate Issuance Validation): where does Dev stop a user who looks for the
// stock certificate of a not fully paid subscription, and with which message? Creates one not fully paid subscription
// (or uses REF=<SUB-...>), then checks its list actions and the Direct issue > Fully paid subscription source picker.
// Run: npx playwright test -c playwright.issuance-validation-probe.config.ts

const OUT = 'C:/Users/v.santos/AppData/Local/Temp/issuance-validation-probe';
fs.mkdirSync(OUT, { recursive: true });
const COMPANY = '1026260850';
const STOCKHOLDER = '1019165647';

function logApi(page: Page) {
  page.on('response', async (r) => {
    const u = r.url();
    if (!/\/api\//.test(u) || /auth\/session/.test(u)) return;
    if (!/subscri|certificat|direct-issues|print|audit/.test(u)) return;
    const body = r.request().method() === 'GET' ? '' : ` REQ=${(r.request().postData() ?? '').slice(0, 600)}`;
    console.log(`API ${r.request().method()} ${u} ${r.status()}${body} RES=${(await r.text().catch(() => '')).slice(0, 2500)}`);
  });
}

function shooter(page: Page) {
  let n = 0;
  return async (name: string) => {
    const file = `${OUT}/${String(++n).padStart(2, '0')}-${name.replace(/\W+/g, '-')}.png`;
    await page.screenshot({ path: file, fullPage: true });
    console.log(`----- ${n} ${name} (${file})\n${(await page.locator('body').ariaSnapshot().catch(() => '')).slice(0, 5000)}`);
  };
}

test.use({ storageState: USER_STATE });

test('diag: app load', async ({ page }) => {
  test.setTimeout(300_000);
  page.on('requestfailed', (r) => console.log(`FAILED ${r.url().slice(0, 150)} ${r.failure()?.errorText}`));
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log(`CONSOLE ${m.type()} ${m.text().slice(0, 300)}`); });
  page.on('pageerror', (e) => console.log(`PAGEERROR ${e.message.slice(0, 300)}`));
  for (let i = 0; i < 3; i++) {
    await page.goto('/transactions');
    const ok = await page.locator('flt-semantics-placeholder').waitFor({ state: 'attached', timeout: 30_000 }).then(() => true, () => false);
    console.log(`LOAD ${i} ${ok} url=${page.url()}`);
  }
});

test('not fully paid subscription: where certificate issuance is blocked', async ({ page }, testInfo) => {
  test.setTimeout(900_000);
  logApi(page);
  const shot = shooter(page);
  const d = envTxData();
  const data = { ...d, company: COMPANY, singleTypeCompany: COMPANY, stockholders: [STOCKHOLDER] };
  let ref = process.env.REF ?? '';
  const sub = new SubscriptionPage(page);
  if (!ref) ref = (await sub.create(testInfo, data, { shares: 1000, price: '1.00', paid: 250 })).ref;
  console.log(`REF ${ref}`);
  fs.writeFileSync(`${OUT}/ref.txt`, ref);

  let auth = '';
  page.on('request', (r) => { const h = r.headers().authorization; if (h && /ap-sts-ms/.test(r.url())) auth = h; });

  if (!process.env.SKIP_RP) {
  await sub.openList();
  console.log(`ROW ${await sub.rowText(ref).catch((e) => String(e))}`);
  await sub.openRecordPayment(ref);
  console.log(`RP BUTTONS ${JSON.stringify(await page.getByRole('button').evaluateAll((els) => els.map((e) => `${(e.getAttribute('aria-label') || e.textContent || '').trim()}${e.getAttribute('aria-disabled') === 'true' ? ' [disabled]' : ''}`)))}`);
  await shot('record-payment');
  const cdi = page.getByRole('button', { name: /direct issue/i }).first();
  if (await cdi.isVisible().catch(() => false)) {
    await cdi.click({ force: true }).catch(() => undefined);
    await page.waitForTimeout(2000);
    await shot('record-payment-create-direct-issue-click');
  }
  await page.keyboard.press('Escape');
  }

  const di =new DirectIssuePage(page);
  const search = async (text: string, name: string) => {
    const box = di.form.getByRole('textbox', { name: 'Select a fully paid subscription' }).or(di.form.getByRole('textbox').nth(2)).first();
    await scrollIntoView(page, box);
    await di.type(box, text, false);
    await page.waitForTimeout(2500);
    await shot(name);
    await page.mouse.click(5, 5);
    await page.waitForTimeout(1500);
    await shot(`${name}-blurred`);
  };
  await di.openForm();
  await di.chooseCompany(COMPANY);
  const sources = await di.chooseKind('Fully Paid Subscription');
  console.log(`SOURCES ${(sources as { refNumber: string }[]).map((s) => s.refNumber).join(',')} | includes ${ref}: ${JSON.stringify(sources).includes(ref)}`);
  if (!process.env.SKIP_SEARCH) {
    await search(ref, 'search-not-fully-paid-ref');
    await search('00134', 'search-not-fully-paid-subno');
    await search((sources as { refNumber: string }[])[0]?.refNumber ?? 'SUB-', 'search-fully-paid-ref');
  }

  // Server-side check: save a Fully paid subscription direct issue whose sourceSubscriptionId is swapped for the not
  // fully paid subscription's id.
  const nfpId = Number(process.env.NFP_ID || 61369);
  console.log(`OPTIONS ${JSON.stringify(await di.openSourceOptions())}`);
  await di.chooseSourceSubscription(COMPANY, sources);
  await shot('source-chosen');
  await di.fillIssuanceDates().catch((e) => console.log(`DATES ${e}`));
  await di.attachDocument(testInfo).catch((e) => console.log(`DOC ${e}`));
  await shot('filled');
  await page.route(/\/api\/transactions\/direct-issues$/, async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    const body = JSON.parse(route.request().postData() ?? '{}');
    console.log(`ORIGINAL REQ ${JSON.stringify(body)}`);
    body.sourceSubscriptionId = nfpId;
    await route.continue({ postData: JSON.stringify(body) });
  });
  const res = page.waitForResponse((r) => r.request().method() === 'POST' && /\/api\/transactions\/direct-issues$/.test(r.url()), { timeout: 20_000 }).catch(() => null);
  await di.saveButton.click();
  const r = await res;
  console.log(`SAVE ${r?.status()} ${await r?.text().catch(() => '')}`);
  await page.waitForTimeout(2500);
  await shot('after-save');

  if (auth) {
    const r = await page.request.get(`https://ap-sts-ms-dev.int.np.sofa.aboitizpower.com/api/audit?page=0&size=30&sort=timestamp&direction=desc&field=entityRef&q=${ref}`, { headers: { authorization: auth } });
    console.log(`AUDIT ${r.status()} ${(await r.text()).slice(0, 4000)}`);
    const r2 = await page.request.get(`https://ap-sts-ms-dev.int.np.sofa.aboitizpower.com/api/audit?page=0&size=15&sort=timestamp&direction=desc`, { headers: { authorization: auth } });
    console.log(`AUDIT-LATEST ${r2.status()} ${(await r2.text()).slice(0, 5000)}`);
  } else console.log('AUDIT no auth header seen');
});
