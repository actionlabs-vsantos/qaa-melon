import { test, expect } from './fixtures';
import { UsersPage, newUserData } from './pages/UsersPage';
import { RolesPage, newRoleName } from './pages/RolesPage';
import { StockTypesPage, TEST_STOCK_TYPE_NAME } from './pages/MaintenancePage';
import { rolesTall } from './helpers/rolePermissions';
import { uniqueStamp } from './helpers/testData';
import {
  asRoleOnly, expectEveryModuleOpens, expectMaintenanceViewOnly, expectNoUserAndRoleManagement, expectSettingsReadOnly,
  firstRowActions, shot,
} from './helpers/roleAccess';
import { AppShell } from './pages/AppShell';

// SL-005 Role-based access, system role access (AC2..AC6, STS-53 final). Test titles start with the test case ID.
// Admin cases run with the saved Admin session; the other cases give a shared role test account (mrap_test1..4,
// tests/helpers/testUsers.ts) exactly the role under test (on the active account), sign in as it, and put its
// own roles back afterwards. Rights of several roles are merged, so each "cannot" check runs on a single-role account.
// The other system role cases are in role-permissions.spec.ts; transaction, approval, post and report rights (TC-274,
// 310, 311, 313, 314, 316, 317, 319, 546) can't be executed in dev yet and are Blocked in blocked-cases.spec.ts.

test.setTimeout(300_000);

test.describe('Admin (AC2)', () => {
  // Users can't be removed, only deactivated (by design, confirmed by the tester 2026-10-21): the check is that Remove is not offered.
  test('TC-308 Verify Admin can add, edit and deactivate users', async ({ page, userCleanup }) => {
    const up = new UsersPage(page);
    const u = newUserData({ roles: ['User'] }, 'rbacusr');
    await up.openUsers();
    await up.create(u);
    await up.search(u.email);
    const row = up.userRow(u.email);
    await expect(row, 'add: the new user is listed').toHaveCount(1);
    await expect(row).toContainText('Status: Active');

    await up.edit(u.email, { firstName: 'Edited' });
    await up.search(u.email);
    await expect(row, 'edit: the new name is listed').toContainText('Edited Tester');

    await up.rowAction(u.email, 'Deactivate');
    await up.confirmDeactivate();
    await up.search(u.email);
    await expect(row, 'deactivate: the user is listed as inactive').toContainText('Status: Inactive');

    await shot(page, 'admin-users-after-deactivate');
    await expect(row.getByRole('button', { name: 'Activate' }), 'the inactive user can be activated again').toBeVisible();
    await expect(row.getByRole('button', { name: /^(Remove|Delete)( user)?$/ }), 'no Remove: users are only deactivated').toHaveCount(0);
  });
});

// "Manage master data" is the Settings page: Users, Roles and Stock Types (SL-005 notes; TC-272 checks there is no Maintenance).
test.describe('Admin master data (AC2)', () => {
  test.use({ viewport: rolesTall }); // the role permission grid is read from the screen (rolePermissions.ts)

  test('TC-309 Verify Admin can manage master data', async ({ page, userCleanup, roleCleanup }) => {
    // Stock Types (Settings): add and edit.
    const types = new StockTypesPage(page);
    const name = `${TEST_STOCK_TYPE_NAME} ${uniqueStamp('stocktype')}`;
    await types.openTab();
    await expect.soft(types.addButton, 'Stock Types: Add is available').toBeVisible();
    await types.create(name);
    await types.search(name);
    await expect(types.row(name), 'Stock Types: the new record is listed').toHaveCount(1);
    const renamed = `${TEST_STOCK_TYPE_NAME} ${uniqueStamp('stocktype')}`;
    await types.row(name).getByRole('button', { name: 'Edit' }).click();
    await expect(types.dialog).toBeVisible();
    await types.setName(renamed);
    await types.save();
    await expect(types.dialog).toBeHidden({ timeout: 15_000 });
    await types.search(renamed);
    await expect.soft(types.row(renamed), 'Stock Types: the edit is saved').toHaveCount(1);

    // Users (User Management): add and edit.
    const up = new UsersPage(page);
    const u = newUserData({ roles: ['User'] }, 'rbacmdm');
    await up.openUsers();
    await up.create(u);
    await up.search(u.email);
    await expect(up.userRow(u.email), 'Users: the new user is listed').toHaveCount(1);
    await up.edit(u.email, { firstName: 'Edited' });
    await up.openUsers(); // the list is sometimes stale after a save on the same page until it is reloaded
    await up.search(u.email);
    await expect.soft(up.userRow(u.email), 'Users: the edit is saved').toContainText('Edited Tester');

    // Roles (Role Management): add a custom role and edit its permissions.
    const rp = new RolesPage(page);
    const role = newRoleName('rbacmdm');
    await rp.openRoles();
    await rp.create({ name: role, description: 'SL-005 automation (TC-309)', permissions: { Companies: ['List', 'View'] } });
    expect(await rp.rowInfo(role), 'Roles: the new role is listed').toMatchObject({ type: 'Custom', status: 'Active' });
    await rp.editPermissions(role, { Companies: ['Add'] });
    expect.soft(await rp.granted(role), 'Roles: the edit is saved').toEqual({ Companies: ['Add', 'List', 'View'] });
  });
});

test.describe('User, approvers and Viewer cannot manage users and roles', () => {
  test('TC-312 Verify User cannot open User Management or Role Management', async ({ page, browser }) => {
    await asRoleOnly(page, browser, 'User', (p) => expectNoUserAndRoleManagement(p, 'User'));
  });

  test('TC-315 Verify T1 Approver cannot manage users or roles', async ({ page, browser }) => {
    await asRoleOnly(page, browser, 'First Level Approver', (p) => expectNoUserAndRoleManagement(p, 'T1 Approver'));
  });

  // The T2 Approver role does not grant user or role management (an Admin + T2 account has it from Admin: TC-280).
  test('TC-318 Verify T2 Approver cannot manage users or roles', async ({ page, browser }) => {
    await asRoleOnly(page, browser, 'Second Level Approver', (p) => expectNoUserAndRoleManagement(p, 'T2 Approver'));
  });
});

test.describe('Viewer (AC6)', () => {
  test('TC-277 Verify Viewer can view and list all modules', async ({ page, browser }) => {
    await asRoleOnly(page, browser, 'Viewer', async (p) => {
      await expectEveryModuleOpens(p, 'Viewer');
      await expectMaintenanceViewOnly(p, 'Viewer');

      // Transactions: the list loads and a transaction can be viewed.
      const app = new AppShell(p);
      await app.goTo('Transactions', /\/transactions/);
      await p.waitForTimeout(3000);
      await shot(p, 'viewer-transactions');
      const actions = await firstRowActions(p);
      if (actions === null) test.info().annotations.push({ type: 'note', description: 'Transactions: no rows listed, View not checked' });
      else expect.soft(actions, 'Transactions: a transaction can be viewed').toContain('View');
    });
  });

  test('TC-320 Verify Viewer cannot change maintenance records, users, roles or settings', async ({ page, browser }) => {
    await asRoleOnly(page, browser, 'Viewer', async (p) => {
      await expectMaintenanceViewOnly(p, 'Viewer');
      await expectSettingsReadOnly(p, 'Viewer');
      await expectNoUserAndRoleManagement(p, 'Viewer');
    });
  });
});
