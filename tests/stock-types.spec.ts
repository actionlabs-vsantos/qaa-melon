import { test, expect } from '@playwright/test';
import { StockTypesPage, TEST_STOCK_TYPE_NAME } from './pages/MaintenancePage';
import { uniqueStamp } from './helpers/testData';
import { missingRoleMessage, openAsRole, roleCredentials } from './helpers/roles';

// Test titles must start with the test case ID from the dashboard so it can map results.
// Stock types are maintained in Settings > Stock Types (moved from Maintenance); only Admin, or a role with the stock_type
// permissions, may use it. The cases run as Admin (the default session).
// A stock type has only an ID (assigned by the app) and a Name, and cannot be deleted. Tests therefore create ONE
// record named "Test Common ..." (TC-164) and reuse it afterwards (TC-169).
// A stock type is entered with only a Name (the Stock Code); the app rejects a duplicate name (TC-166).
// Not automated (see tests/blocked-cases.spec.ts): TC-167 (no separate Stock Type value to duplicate), TC-170 (would change data
// used by real share records), TC-171..176 (no par value or series on a stock type), TC-177, TC-180/181.

test.describe('Stock type maintenance', () => {
  test('TC-164 Verify Admin can add a new stock type', async ({ page }) => {
    const types = new StockTypesPage(page);
    const name = `${TEST_STOCK_TYPE_NAME} ${uniqueStamp('stocktype')}`;
    await types.openTab();
    await types.create(name);
    await types.search(name);
    const row = types.row(name);
    await expect(row).toHaveCount(1);
    await expect(row, 'the new stock type gets an assigned ID').toContainText(/^\s*\d+/);
  });

  test('TC-165 Verify mandatory fields when adding a stock type', async ({ page }) => {
    const types = new StockTypesPage(page);
    await types.openTab();
    await types.openAddDialog();
    const posts: string[] = [];
    page.on('request', (r) => { if (r.method() === 'POST') posts.push(r.url()); });
    await types.save();
    await page.waitForTimeout(1500);
    await expect(types.dialog.getByText('Required', { exact: true })).toBeVisible();
    await expect(types.dialog).toBeVisible();
    expect(posts, 'nothing may be saved').toHaveLength(0);
    await types.cancelDialog();
  });

  test('TC-166 Verify adding a stock type with a duplicate stock code', async ({ page }) => {
    const types = new StockTypesPage(page);
    const name = `${TEST_STOCK_TYPE_NAME} ${uniqueStamp('stocktype')}`;
    await types.openTab();
    await types.create(name); // the record that will be duplicated; stock types cannot be deleted, so it stays like TC-164's
    const res = await types.trySave(name);
    expect(res?.ok(), 'a duplicate name must not be created').toBeFalsy();
    await expect(types.dialog.getByText('Could not create the stock type. Stock type already exists.')).toBeVisible();
    await expect(types.dialog, 'the dialog stays open').toBeVisible();
    await types.cancelDialog();
    await types.search(name);
    await expect(types.row(name), 'still only one record with this name').toHaveCount(1);
  });

  test('TC-169 Verify Admin can edit a stock type', async ({ page }) => {
    const types = new StockTypesPage(page);
    await types.openTab();
    const row = await types.ensureTestType();
    const renamed = `${TEST_STOCK_TYPE_NAME} ${uniqueStamp('stocktype')}`;
    await row.getByRole('button', { name: 'Edit' }).click();
    await expect(types.dialog).toBeVisible();
    await types.setName(renamed);
    await types.save();
    await expect(types.dialog).toBeHidden({ timeout: 15_000 });
    await types.search(renamed);
    await expect(types.row(renamed)).toHaveCount(1);
  });

  test('TC-168 Verify non-Admin users cannot add or edit stock types', async ({ browser }) => {
    test.skip(!roleCredentials('viewer'), missingRoleMessage('viewer'));
    const session = await openAsRole(browser, 'viewer');
    try {
      const types = new StockTypesPage(session.page);
      await types.openSettingsTab();
      await expect(types.accessDenied, 'the stock type list is refused to a Viewer').toBeVisible({ timeout: 15_000 });
      await expect(types.addButton, 'a Viewer must not see Add').toBeHidden();
      await expect(session.page.getByRole('button', { name: 'Edit' }), 'a Viewer must not see Edit').toHaveCount(0);
    } finally {
      await session.close();
    }
  });
});

test.describe('Module integration', () => {
  test('TC-178 Verify a record with no Stock Type value is displayed correctly', async ({ page }) => {
    const types = new StockTypesPage(page);
    await types.openTab();
    const rows = await types.row(/\d/).allInnerTexts();
    expect(rows.length, 'the stock type list is not empty').toBeGreaterThan(0);
    for (const text of rows) {
      expect(text, 'no record may show the text NULL').not.toMatch(/\bnull\b/i);
      expect(text, 'every record shows a name').toMatch(/\d+\s+\S+/);
    }
  });
});
