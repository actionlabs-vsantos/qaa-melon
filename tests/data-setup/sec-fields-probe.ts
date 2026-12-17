import fs from 'node:fs';
import type { Locator, Page } from '@playwright/test';
import { test, runAsUser } from '../fixtures';
import { StockholdersPage, ShareClassesPage } from '../pages/MaintenancePage';

// TEMPORARY discovery probe for STS-179 (SEC regulated fields disabled on Edit): opens Edit on existing stockholder and
// company share rows as the User role and records every field (enabled / disabled) and the dialog text. Nothing is saved.
// Run: npx playwright test -c playwright.sec-fields-probe.config.ts

const OUT = 'C:/Users/v.santos/AppData/Local/Temp/sec-fields-probe';
fs.mkdirSync(OUT, { recursive: true });

runAsUser();

async function dump(page: Page, scope: Locator, name: string) {
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: true });
  const boxes = scope.getByRole('textbox');
  const rows: string[] = [];
  for (let i = 0; i < (await boxes.count()); i++) {
    const b = boxes.nth(i);
    rows.push(`${i} editable=${await b.isEditable().catch(() => '?')} disabled=${await b.isDisabled().catch(() => '?')}`);
  }
  const snap = await scope.ariaSnapshot().catch(() => '');
  fs.writeFileSync(`${OUT}/${name}.txt`, `${rows.join('\n')}\n\n${snap}`);
  console.log(`----- ${name}\n${rows.join('\n')}\n${snap.slice(0, 7000)}`);
}

const firstActions = (page: Page) => page.getByRole('row').filter({ has: page.getByRole('button', { name: 'Actions' }) }).first().getByRole('button', { name: 'Actions' });

test('stockholder edit', async ({ page }) => {
  const sp = new StockholdersPage(page);
  await sp.openTab();
  await sp.waitForList();
  await firstActions(page).click();
  console.log(`----- stockholder actions: ${await sp.menuItemNames()}`);
  await page.getByRole('menuitem', { name: 'Edit', exact: true }).click();
  await sp.dialog.waitFor();
  await dump(page, sp.dialog, 'stockholder-edit');
  await page.keyboard.press('Escape');
});

test('company share edit', async ({ page }) => {
  const shares = new ShareClassesPage(page);
  await shares.openList();
  await page.waitForTimeout(2000);
  await dump(page, page.locator('body'), 'share-list');
  await firstActions(page).click();
  const items = page.getByRole('menuitem');
  await items.first().waitFor();
  const names = await items.evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()));
  console.log(`----- share row actions: ${names.join(', ')}`);
  const edit = names.find((a) => /edit/i.test(a));
  await page.getByRole('menuitem', { name: edit ?? 'View' }).click();
  await shares.dialog.waitFor();
  await dump(page, shares.dialog, edit ? 'share-edit' : 'share-view');
});
