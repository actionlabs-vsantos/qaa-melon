import fs from 'node:fs';
import { test } from '@playwright/test';
import { enableFlutterSemantics, gotoWithRetry } from '../helpers/flutter';
import { TEST_USERS } from '../helpers/testUsers';

// TEMPORARY probe (2026-11-27): the redesigned user screen (Settings > Users & Roles > Manage user list) and the Edit user
// panel of the Viewer test account. READ-ONLY: nothing is ticked or saved, the panel is closed with Cancel.
test('user panel probe', async ({ page }) => {
  test.setTimeout(300_000);
  const out: string[] = [];
  const snap = async (label: string) => out.push(`=== ${label} ===\n` + (await page.locator('body').ariaSnapshot()));
  const email = TEST_USERS.viewer.stsEmail;
  await gotoWithRetry(page, '/settings');
  await enableFlutterSemantics(page);
  await page.getByRole('button', { name: 'Users & Roles Users & Roles' }).click();
  await page.waitForTimeout(2000);
  await page.getByRole('button', { name: 'Manage user list' }).click();
  await page.waitForTimeout(3000);
  out.push('URL ' + page.url());
  await snap('USER LIST');
  const search = page.getByRole('textbox').first();
  await search.click();
  await page.keyboard.type(email, { delay: 20 });
  await page.keyboard.press('Enter');
  await page.waitForTimeout(3000);
  await snap('AFTER SEARCH');
  const row = page.getByRole('row').filter({ hasText: email }).or(page.getByRole('row', { name: new RegExp(email.replace(/[.+]/g, '\\$&')) })).first();
  // The row has its own View / Edit / Deactivate buttons: click Edit by name only (never a positional button).
  await row.getByRole('button', { name: 'Edit', exact: true }).click().catch((e) => out.push('Edit button failed: ' + e));
  await page.waitForTimeout(4000);
  out.push('dialogs: ' + (await page.getByRole('dialog').count()) + ' alertdialogs: ' + (await page.getByRole('alertdialog').count()));
  await snap('EDIT PANEL');
  const roleField = page.getByRole('button', { name: /Role|Select a role/ }).or(page.getByRole('textbox', { name: /Role/ })).first();
  await roleField.click().catch((e) => out.push('role field failed: ' + e));
  await page.waitForTimeout(2000);
  await snap('ROLE DROPDOWN');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(800);
  await page.getByRole('button', { name: 'Cancel', exact: true }).click().catch((e) => out.push('cancel failed: ' + e));
  await page.waitForTimeout(1500);
  await snap('AFTER CANCEL');
  fs.mkdirSync('test-results/role-panel-probe', { recursive: true });
  fs.writeFileSync('test-results/role-panel-probe/user-snapshot.txt', out.join('\n\n'));
});
