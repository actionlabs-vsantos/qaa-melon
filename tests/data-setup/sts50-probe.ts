import fs from 'node:fs';
import type { Page } from '@playwright/test';
import { test } from '../fixtures';
import { openAsRole } from '../helpers/roles';
import { enableFlutterSemantics, gotoWithRetry, typeInto } from '../helpers/flutter';

// TEMPORARY discovery probe for STS-50 (IR-001 Transaction History inquiry, /inquiry/transaction-history).
// Read-only: picks a company, searches, filters by type / stockholder / certificate and dumps the screen and API replies.
// Run: npx playwright test -c playwright.sts50-probe.config.ts   (PROBE_COMPANY, PROBE_STEPS=a|b)

const OUT = 'C:/Users/v.santos/AppData/Local/Temp/sts50-probe';
fs.mkdirSync(OUT, { recursive: true });
const PATH = '/inquiry/transaction-history';

async function dump(page: Page, name: string) {
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: true });
  const snap = await page.locator('body').ariaSnapshot().catch(() => '');
  fs.writeFileSync(`${OUT}/${name}.txt`, `${page.url()}\n\n${snap}`);
  const main = snap.split('\n').slice(6).join('\n');
  console.log(`----- ${name}\n${main.slice(0, 5000)}`);
}

test('transaction history inquiry', async ({ browser }) => {
  test.setTimeout(900_000);
  const { page, close } = await openAsRole(browser, 'user');
  const api: string[] = [];
  page.on('response', async (r) => {
    if (!/\/api\//.test(r.url()) || /notifications/.test(r.url())) return;
    const body = /inquiry|transaction/.test(r.url()) ? (await r.text().catch(() => '')).slice(0, 4000) : '';
    api.push(`${r.request().method()} ${r.status()} ${r.headers()['content-type'] ?? ''} ${r.url()}\n${body}`);
  });
  page.on('popup', (p) => api.push(`POPUP ${p.url()}`));
  page.on('download', (d) => api.push(`DOWNLOAD ${d.suggestedFilename()}`));
  const company = process.env.PROBE_COMPANY ?? 'TESTCO1028100626';
  const companyBox = () => page.getByRole('textbox', { name: 'Select a company' });
  const pick = async () => {
    await gotoWithRetry(page, PATH);
    await enableFlutterSemantics(page);
    await page.waitForTimeout(4000);
    const b = (await companyBox().boundingBox())!;
    await gotoWithRetry(page, PATH);
    await page.locator('flt-semantics-placeholder').waitFor({ state: 'attached', timeout: 30_000 });
    await page.waitForTimeout(5000);
    await page.mouse.click(b.x + b.width / 3, b.y + b.height / 2);
    await page.waitForTimeout(1500);
    await enableFlutterSemantics(page).catch(() => {});
    await page.waitForTimeout(1500);
    await dump(page, 'company-open');
    await disableAndType(b);
  };
  const disableAndType = async (b: { x: number; y: number; width: number; height: number }) => {
    await gotoWithRetry(page, PATH);
    await page.locator('flt-semantics-placeholder').waitFor({ state: 'attached', timeout: 30_000 });
    await page.waitForTimeout(5000);
    await page.mouse.click(b.x + b.width / 3, b.y + b.height / 2);
    await page.waitForTimeout(800);
    await page.keyboard.type(company, { delay: 40 });
    await page.waitForTimeout(3000);
    await page.screenshot({ path: `${OUT}/company-typed.png` });
    await page.mouse.click(b.x + b.width / 3, b.y + b.height + 30);
    await page.waitForTimeout(2500);
    await enableFlutterSemantics(page);
    await page.waitForTimeout(2000);
    await dump(page, 'company-picked');
  };
  const search = async (name: string) => {
    const btn = page.getByRole('button', { name: 'Search', exact: true });
    console.log(`Search enabled: ${await btn.isEnabled().catch(() => 'n/a')}`);
    await btn.click().catch((e) => console.log(`SEARCH CLICK FAILED ${e}`));
    await page.waitForTimeout(4000);
    await dump(page, name);
  };
  try {
    await pick();
    await search('search-all');
    const box = (t: string) => page.getByRole('checkbox', { name: new RegExp(`^${t}`) });
    for (const step of (process.env.PROBE_STEPS ?? 'type:Transfer|type:Direct issue|sh|cert|rowcheck').split('|')) {
      if (step.startsWith('type:')) {
        const types = step.slice(5).split(',');
        for (const t of types) await box(t).click();
        await page.waitForTimeout(1500);
        await dump(page, `type-${types.join('+')}-checked`);
        console.log(`checked: ${await Promise.all(types.map((t) => box(t).isChecked()))}`);
        await search(`search-type-${types.join('+')}`);
        for (const t of types) await box(t).click();
        await page.waitForTimeout(1000);
      } else if (step.startsWith('autotype:')) {
        // Does ticking a type filter the results without Search?
        const t = step.slice(9);
        await box(t).click();
        await page.waitForTimeout(4000);
        await dump(page, `autotype-${t}`);
        await box(t).click();
        await page.waitForTimeout(3000);
      } else if (step.startsWith('certno:')) {
        await typeInto(page, page.getByRole('textbox', { name: 'Search certificate no.' }), step.slice(7));
        await page.waitForTimeout(2500);
        await dump(page, 'cert-typed');
        await page.keyboard.press('Escape');
        await search('search-cert');
      } else if (step === 'actions') {
        const btn = page.getByRole('row').filter({ hasText: process.env.PROBE_ROW ?? 'TRF-000038' }).getByRole('button', { name: 'Actions', exact: true });
        await btn.scrollIntoViewIfNeeded();
        console.log(`actions box ${JSON.stringify(await btn.boundingBox())}`);
        await btn.click();
        await page.waitForTimeout(300);
        await page.screenshot({ path: `${OUT}/actions-quick.png` });
        console.log(`after actions url ${page.url()}`);
        await page.waitForTimeout(1200);
        await dump(page, 'actions-open');
        const first = page.getByRole('menuitem').first();
        if (await first.isVisible().catch(() => false)) {
          await first.click();
          await page.waitForTimeout(4000);
          await dump(page, 'actions-first-item');
          await page.keyboard.press('Escape');
        }
      } else if (step.startsWith('pdf')) {
        const pdf = page.waitForResponse((r) => /pdf/i.test(r.url()) || /pdf/.test(r.headers()['content-type'] ?? ''), { timeout: 30_000 }).catch(() => null);
        const tab = page.context().waitForEvent('page', { timeout: 20_000 }).catch(() => null);
        await page.getByRole('button', { name: /^Generate report \(PDF\)/ }).click();
        const r = await pdf;
        if (r) {
          const body = await r.body().catch(() => Buffer.from(''));
          fs.writeFileSync(`${OUT}/${step}.pdf`, body);
          console.log(`PDF ${r.status()} ${r.headers()['content-type']} ${r.headers()['content-disposition'] ?? ''} ${body.length} ${r.url()}`);
        } else console.log('NO PDF RESPONSE');
        const t = await tab;
        console.log(`PDF tab: ${t?.url() ?? 'none'}`);
        await t?.close();
        await dump(page, step);
        await page.keyboard.press('Escape');
      } else if (step === 'clear') {
        await page.getByRole('button', { name: 'Clear', exact: true }).last().click();
        await page.waitForTimeout(2500);
        await dump(page, 'cleared');
      } else if (step === 'sh') {
        await typeInto(page, page.getByRole('textbox', { name: 'Search code or name' }), process.env.PROBE_SH ?? '1120135038');
        await page.waitForTimeout(2500);
        await dump(page, 'sh-typed');
        await page.keyboard.press('Escape');
        await search('search-sh');
      } else if (step === 'cert') {
        await page.getByRole('button', { name: 'Clear' }).click();
        await page.waitForTimeout(2000);
        await dump(page, 'cleared');
      } else if (step === 'rowcheck') {
        const boxes = page.getByRole('checkbox');
        console.log(`checkboxes: ${await boxes.count()}`);
        await dump(page, 'rowcheck');
      }
    }
  } finally {
    fs.writeFileSync(`${OUT}/api.txt`, api.join('\n\n'));
    await close();
  }
});
