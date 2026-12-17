import { test, expect } from '@playwright/test';
import { StockTypesPage, TEST_STOCK_TYPE_NAME } from './pages/MaintenancePage';
import { uniqueStamp } from './helpers/testData';

// Test titles must start with the test case ID from the dashboard so it can map results.
// Runs with the saved Admin session. Admin is a System role (cannot be edited): per Role Management it has add/change only on
// the Settings data (stock_type, config, user, role); it has no company, stockholder or share rights, so the master data Admin
// manages is the Stock Types list in Settings (Maintenance is not in the Admin menu, see TC-126).

test.describe('Admin master data', () => {
  test('TC-123 Verify Admin can manage master data', async ({ page }) => {
    const types = new StockTypesPage(page);
    const name = `${TEST_STOCK_TYPE_NAME} ${uniqueStamp('stocktype')}`;
    await types.openTab();
    await types.create(name);
    await types.search(name);
    await expect(types.row(name), 'the new stock type is listed').toHaveCount(1);

    const renamed = `${TEST_STOCK_TYPE_NAME} ${uniqueStamp('stocktype')}`;
    await types.row(name).getByRole('button', { name: 'Edit' }).click();
    await expect(types.dialog).toBeVisible();
    await types.setName(renamed);
    await types.save();
    await expect(types.dialog).toBeHidden({ timeout: 15_000 });
    await types.search(renamed);
    await expect(types.row(renamed), 'the edit is saved').toHaveCount(1);
  });
});
