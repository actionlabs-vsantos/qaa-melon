import fs from 'node:fs';
import { test } from '../fixtures';
import { openAsRole } from '../helpers/roles';
import { enableFlutterSemantics, gotoWithRetry, typeInto } from '../helpers/flutter';

// TEMPORARY probe (STS-223): why the Stockholder type-ahead on Reports > Stockholder Listing shows no suggestion
// list under Playwright while it works by hand. Read-only. Run: npx playwright test -c playwright.sh-search-probe.config.ts

const OUT = 'C:/Users/v.santos/AppData/Local/Temp/sh-search-probe';
fs.mkdirSync(OUT, { recursive: true });
const TEXT = process.env.PROBE_TEXT ?? 'Dela Rosa';

test('stockholder search variants', async ({ browser }) => {
  test.setTimeout(600_000);
  const { page, close } = await openAsRole(browser, 'user');
  const log: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') log.push(`   console.${m.type()}: ${m.text().slice(0, 400)}`); });
  page.on('pageerror', (e) => log.push(`   pageerror: ${String(e).slice(0, 400)}`));
  log.push(`browser: ${browser.browserType().name()} ${browser.version()}`);
  page.on('response', async (r) => {
    if (/\/api\/(stockholders|companies)\?/.test(r.url())) log.push(`   lookup ${r.status()} ${r.url()}\n   ${(await r.text().catch(() => '')).slice(0, 300)}`);
  });
  const field = () => page.getByRole('textbox', { name: process.env.PROBE_FIELD ?? 'Search by stockholder code or name' });
  const fresh = async () => {
    await gotoWithRetry(page, process.env.PROBE_PATH ?? '/reports/stockholder-listing');
    await enableFlutterSemantics(page);
    await page.waitForTimeout(4000);
  };
  const check = async (name: string) => {
    await page.waitForTimeout(2500);
    await page.screenshot({ path: `${OUT}/v-${name}.png` });
    const snap = await page.locator('body').ariaSnapshot().catch(() => '');
    const hits = snap.split('\n').filter((l) => /·|menuitem|option/i.test(l) || (new RegExp(TEXT, 'i').test(l) && !/textbox/.test(l)));
    fs.writeFileSync(`${OUT}/v-${name}.txt`, snap.split('\n').filter((l) => !/- (row|cell|columnheader)/.test(l)).join('\n'));
    log.push(`${name}: ${hits.length} suggestion lines${hits.length ? '\n' + hits.slice(0, 4).join('\n') : ''}`);
  };
  try {
    // A: typeInto (click centre, Ctrl+A, Delete, type)
    await fresh();
    await typeInto(page, field(), TEXT);
    await check('A-typeInto');
    // B: then ArrowDown
    await page.keyboard.press('ArrowDown');
    await check('B-arrowdown');
    // C: then one more key (type a space and remove it)
    await page.keyboard.type(' ', { delay: 100 });
    await page.keyboard.press('Backspace');
    await check('C-extra-key');
    // D: fresh page, click the field and wait before typing slowly
    await fresh();
    await field().click();
    await page.waitForTimeout(2000);
    await page.keyboard.type(TEXT, { delay: 200 });
    await check('D-slow');
    // E: fresh page, larger window
    await page.setViewportSize({ width: 1600, height: 900 });
    await fresh();
    await typeInto(page, field(), TEXT);
    await check('E-1600x900');
    // F: fresh page, no semantics tree (click by position like a person)
    await page.setViewportSize({ width: 1280, height: 720 });
    await gotoWithRetry(page, '/reports/stockholder-listing');
    await page.waitForTimeout(6000);
    await page.mouse.click(560, 250);
    await page.waitForTimeout(1000);
    await page.keyboard.type(TEXT, { delay: 100 });
    await check('F-no-semantics');
  } finally {
    fs.writeFileSync(`${OUT}/variants.txt`, log.join('\n'));
    await close();
  }
});
