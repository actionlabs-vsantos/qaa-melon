import fs from 'node:fs';
import type { Page } from '@playwright/test';
import { test, runAsUser } from '../fixtures';
import { AmendmentPage, AMENDMENT_COMPANY } from '../pages/AmendmentPage';

// TEMPORARY probe for STS-237 (2026-11-21): the rebuilt Amendment form in Dev (Company code search field, SEC approval
// date, Company shares fields). Run: npx playwright test -c playwright.sts237-probe.config.ts

const OUT = 'C:/Users/v.santos/AppData/Local/Temp/sts237-probe';
fs.mkdirSync(OUT, { recursive: true });
const log = (k: string, v: unknown) => console.log(`##### ${k}\n${typeof v === 'string' ? v : JSON.stringify(v, null, 1)}`);
let n = 0;
async function snap(page: Page, name: string) {
  const f = `${OUT}/${String(++n).padStart(2, '0')}-${name}`;
  await page.screenshot({ path: `${f}.png` });
  fs.writeFileSync(`${f}.txt`, await page.locator('body').ariaSnapshot().catch(() => ''));
  console.log(`----- ${f}`);
}

runAsUser();

test('amendment form', async ({ page }) => {
  test.setTimeout(600_000);
  page.on('response', async (r) => {
    const u = r.url();
    if (!/\/api\/(companies|transactions\/company-amendments)/.test(u)) return;
    console.log(`API ${r.request().method()} ${u} ${r.status()} ${(await r.text().catch(() => '')).slice(0, 600)}`);
  });
  const ap = new AmendmentPage(page);
  await ap.openTransactions();
  await ap.openForm();
  const form = ap.form;
  const code = form.getByRole('textbox').first();
  const b = (await code.boundingBox())!;
  await page.mouse.click(b.x + b.width / 3, b.y + b.height / 2);
  await page.waitForTimeout(800);
  await snap(page, 'code-focused');
  await page.keyboard.type(AMENDMENT_COMPANY, { delay: 40 });
  await page.waitForTimeout(2500);
  await snap(page, 'code-typed');
  log('menuitems', await page.getByRole('menuitem').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') || e.textContent)));
  log('buttons', await page.getByRole('button').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()).filter(Boolean)));
  // Search button
  await form.getByRole('button', { name: 'Search' }).click().catch((e) => log('search click', String(e)));
  await page.waitForTimeout(2500);
  await snap(page, 'search-clicked');
  log('menuitems after search', await page.getByRole('menuitem').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') || e.textContent)));
  log('form text', await ap.formText());
});

test('amendment form: dates and shares', async ({ page }) => {
  test.setTimeout(600_000);
  const ap = new AmendmentPage(page);
  await ap.openTransactions();
  await ap.openForm();
  await ap.form.getByRole('button', { name: 'MM/DD/YYYY' }).click();
  await page.waitForTimeout(1500);
  await snap(page, 'sec-date-open');
  log('buttons (date)', await page.getByRole('button').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()).filter(Boolean)));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(800);
  await ap.form.getByRole('group', { name: 'Company shares' }).getByRole('checkbox').click();
  await page.waitForTimeout(1500);
  await snap(page, 'shares-ticked');
  log('form text shares', await ap.formText());
});
