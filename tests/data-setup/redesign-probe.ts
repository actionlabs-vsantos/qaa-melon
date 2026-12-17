import fs from 'node:fs';
import type { Page } from '@playwright/test';
import { test } from '../fixtures';
import { openAsRole } from '../helpers/roles';
import { ShareClassesPage } from '../pages/MaintenancePage';
import { anyDialog, filterBox } from '../helpers/dialogs';
import { typeInto } from '../helpers/flutter';

// TEMPORARY read-only probe (Dev redesign of 2026-11-24): Company Shares list row, row Actions, View and the Add form
// as the accessibility tree shows them. Nothing is saved. Run: npx playwright test -c playwright.redesign-probe.config.ts

const OUT = 'C:/Users/v.santos/AppData/Local/Temp/redesign-probe';
fs.mkdirSync(OUT, { recursive: true });
const COMPANY = process.env.PROBE_COMPANY ?? 'TESTCO1124171939';

async function dump(page: Page, name: string, scope = page.locator('body')) {
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${OUT}/${name}.png` });
  const snap = await scope.ariaSnapshot().catch((e) => `(no snapshot: ${e.message.split('\n')[0]})`);
  fs.writeFileSync(`${OUT}/${name}.txt`, snap);
  console.log(`===== ${name}\n${snap.slice(0, 5000)}`);
}

test('company shares screens', async ({ browser }) => {
  test.setTimeout(400_000);
  const { page } = await openAsRole(browser, 'user');
  const sc = new ShareClassesPage(page);
  await sc.openList();
  await typeInto(page, filterBox(page), COMPANY);
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await page.waitForTimeout(2500);
  await dump(page, 'shares-list', sc.resultsList());
  const row = page.getByRole('row').filter({ has: page.getByRole('button', { name: 'Actions' }) }).first();
  await row.getByRole('button', { name: 'Actions' }).click();
  await page.waitForTimeout(1000);
  console.log('ACTIONS', await page.getByRole('menuitem').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') || e.textContent)));
  await page.getByRole('menuitem', { name: 'View' }).click();
  await dump(page, 'shares-view', anyDialog(page).last());
  await anyDialog(page).last().getByRole('button', { name: 'Close' }).last().click();
  await page.waitForTimeout(1000);
  await sc.addButton.click();
  await page.waitForTimeout(1200);
  await page.getByRole('button', { name: 'Company Shares', exact: true }).last().click();
  await dump(page, 'shares-add', anyDialog(page).last());
});
