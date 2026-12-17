import { test, expect } from './fixtures';
import { AppShell } from './pages/AppShell';
import { UserManagementPage } from './pages/UserManagementPage';
import { UsersPage, UserData, newUserData } from './pages/UsersPage';
import { enableFlutterSemantics } from './helpers/flutter';
import { CompanyPage } from './pages/CompanyPage';
import { openAsRole, roleCredentials, Role, TEST_USERS } from './helpers/roles';

// Test titles must start with the test case ID from the dashboard so it can map results.
// Tests that create users use emails like newuser10130103@aboitizpower.com (purpose + date and time, max 16 characters before the @)
// and deactivate them afterwards (users can't be deleted).
// Not automated here: TC-114/116 (need a second live session), TC-110 (no Remove action in the UI).
// The configured user list (TC-118..121) is the user list opened with "Manage user list" on Settings > Users & Roles.
// Roles are changed on the active account, no deactivation needed (tester update 2026-10-23; TC-112, 113, 115).

test('SMOKE User Management page loads', async ({ page }) => {
  const users = new UserManagementPage(page);
  await users.openUserManagement();
  await users.expectLoaded();
});

test.describe('Create user', () => {
  test('TC-101 Verify creating a user with an email in the configured user list', async ({ page, userCleanup }) => {
    const up = new UsersPage(page);
    const u = newUserData({ roles: ['User'] }, 'newuser');
    await up.openUsers();
    await up.create(u);
    await up.search(u.email);
    const row = up.userRow(u.email);
    await expect(row).toHaveCount(1);
    await expect(row).toContainText('Status: Active');
    await expect(row).toContainText('User');
  });

  test('TC-102 Verify creating a user with an email not in the configured user list', async ({ page, userCleanup }) => {
    const up = new UsersPage(page);
    await up.openUsers();
    await up.openAddDialog();
    await up.fillDetails({ firstName: 'Unlisted', lastName: 'Tester', email: 'not.listed@company.com' });
    await up.setRoles(['User']);
    await up.save();
    await expect(up.dialog.getByText(/not allowed|not found|not in/i).first()).toBeVisible();
    await up.cancelDialog();
    await up.search('not.listed@company.com');
    await expect(up.userRow('not.listed@company.com')).toHaveCount(0);
  });

  test('TC-103 Verify creating a user with an invalid email format', async ({ page, userCleanup }) => {
    const up = new UsersPage(page);
    await up.openUsers();
    await up.openAddDialog();
    await up.setRoles(['User']);
    for (const bad of ['user@company', 'user.company.com']) {
      await up.fillDetails({ firstName: 'Bademail', lastName: 'Tester', email: bad });
      await up.save();
      await expect(up.dialog, `"${bad}" must be rejected`).toBeVisible();
      await expect(up.dialog.getByText(/enter an email address|valid email|invalid|not allowed/i).first()).toBeVisible();
    }
    await up.cancelDialog();
  });

  test('TC-104 Verify creating a user with an email that already has an account', async ({ ownedUser, page }) => {
    const { up, data } = ownedUser;
    await up.openAddDialog();
    await up.fillDetails({ firstName: 'Dupemail', lastName: 'Tester', email: data.email });
    await up.setRoles(['User']);
    await up.save();
    await expect(up.dialog).toBeVisible();
    await expect(up.dialog.getByText(/already|exists|duplicate/i).first()).toBeVisible();
    await up.cancelDialog();
    await up.search(data.email);
    await expect(up.userRow(data.email)).toHaveCount(1);
  });

  test('TC-105 Verify mandatory fields on user creation', async ({ page }) => {
    const up = new UsersPage(page);
    await up.openUsers();
    await up.openAddDialog();
    await up.save();
    await expect(up.dialog.getByText('Required', { exact: true })).toHaveCount(3); // first name, last name, email
    await expect(up.dialog).toBeVisible();
    await up.cancelDialog();
  });

  test('TC-106 Verify creating a user without assigning a role', async ({ page, userCleanup }) => {
    const up = new UsersPage(page);
    const u = newUserData({}, 'norole');
    await up.openUsers();
    await up.openAddDialog();
    await up.fillDetails(u);
    await up.save();
    await expect(up.dialog.getByText(/select at least one role/i).first()).toBeVisible();
    await up.cancelDialog();
    await up.search(u.email);
    await expect(up.userRow(u.email)).toHaveCount(0);
  });
});

// The configured user list is the user list opened with "Manage user list" on Settings > Users & Roles.
test.describe('Configured user list', () => {
  const aboitizPowerUser = (purpose: string): UserData => newUserData({}, purpose);

  test('TC-118 Verify Admin can add a new user to the configured user list', async ({ page, userCleanup }) => {
    const up = new UsersPage(page);
    const u = aboitizPowerUser('listadd');
    await up.openUsers();
    await up.create(u);
    await up.search(u.email);
    const row = up.userRow(u.email);
    await expect(row, 'the new email is in the list').toHaveCount(1);
    await expect(row).toContainText('Status: Active');
  });

  test('TC-119 Verify adding a duplicate email to the configured user list', async ({ page, userCleanup }) => {
    const up = new UsersPage(page);
    const u = aboitizPowerUser('dupemail');
    await up.openUsers();
    await up.create(u);
    await up.openAddDialog();
    await up.fillDetails({ firstName: 'Dupemail', lastName: 'Tester', email: u.email });
    await up.setRoles(['User']);
    await up.save();
    await expect(up.dialog.getByText('A user with this email already exists')).toBeVisible();
    await up.cancelDialog();
    await up.search(u.email);
    await expect(up.userRow(u.email), 'no duplicate entry is created').toHaveCount(1);
  });

  test('TC-120 Verify adding an invalid email format to the configured user list', async ({ page, userCleanup }) => {
    const up = new UsersPage(page);
    await up.openUsers();
    await up.openAddDialog();
    await up.fillDetails({ firstName: 'Bademail', lastName: 'Tester', email: 'user@company' });
    await up.setRoles(['User']);
    await up.save();
    await expect(up.dialog, 'the invalid email is rejected').toBeVisible();
    await expect(up.dialog.getByText(/enter an email address|valid email|invalid|not allowed/i).first()).toBeVisible();
    await up.cancelDialog();
    await up.search('user@company');
    await expect(up.userRow('user@company')).toHaveCount(0);
  });
});

test('TC-121 Verify non-Admin users cannot update the configured user list', async ({ browser }) => {
  const roles = (['user', 'firstApprover', 'secondApprover', 'viewer'] as Role[]).filter((r) => roleCredentials(r));
  test.skip(roles.length === 0, 'No role test users configured (tests/helpers/testUsers.ts)');
  for (const role of roles) {
    const session = await openAsRole(browser, role);
    try {
      const page = session.page;
      await expect(page.getByRole('button', { name: 'Manage user list' }), `${role} has no "Manage user list"`).toHaveCount(0);
      await page.goto('/settings/users');
      await enableFlutterSemantics(page);
      await page.waitForTimeout(3000);
      await expect(page.getByRole('button', { name: /^(Add a user|Add user)$/ }), `${role} must not get user actions`).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Edit' }), `${role} must not get Edit`).toHaveCount(0);
    } finally {
      await session.close();
    }
  }
});

test.describe('Edit, deactivate and roles', () => {
  test('TC-107 Verify editing an existing user account', async ({ ownedUser }) => {
    const { up, data } = ownedUser;
    await up.edit(data.email, { firstName: 'Edited', lastName: 'Renamed' });
    await up.search(data.email);
    const row = up.userRow(data.email);
    await expect(row).toContainText('Edited Renamed');
    await expect(row, 'editing the name must not remove the existing role').toContainText('User');
  });

  test('TC-108 Verify deactivating a user account', async ({ ownedUser }) => {
    const { up, data } = ownedUser;
    await up.search(data.email);
    await up.rowAction(data.email, 'Deactivate');
    await up.confirmDeactivate();
    await up.search(data.email);
    await expect(up.userRow(data.email)).toContainText('Status: Inactive');
  });

  // Uses the shared User account (mrap_test1) in a second live session; it is activated again afterwards, even when the test fails.
  test('TC-109 Verify deactivating a user who is currently logged in', async ({ page, browser }) => {
    test.setTimeout(240_000);
    const email = TEST_USERS.user.stsEmail;
    const up = new UsersPage(page);
    const session = await openAsRole(browser, 'user');
    let deactivated = false;
    try {
      const co = new CompanyPage(session.page);
      await co.openMaintenance();
      expect(await co.canAddCompany(), 'the User session works before deactivation (a company can be added)').toBe(true);

      await up.openUsers();
      await up.search(email);
      await up.rowAction(email, 'Deactivate');
      await up.confirmDeactivate();
      deactivated = true;
      await up.search(email);
      await expect(up.userRow(email)).toContainText('Status: Inactive');

      // Next action of the deactivated user: reload the app.
      await session.page.reload();
      // The "not authorized" screen may not expose Flutter semantics, so a failure to enable them is not an error here.
      await enableFlutterSemantics(session.page).catch(() => undefined);
      await session.page.waitForTimeout(5000);
      await expect(session.page.getByRole('button', { name: 'Add a record' }), 'the deactivated user must lose access').toHaveCount(0);
    } finally {
      try {
        if (deactivated) {
          await up.openUsers();
          await up.search(email);
          await up.rowAction(email, 'Activate');
          const confirm = up.dialog.getByRole('button', { name: 'Activate' });
          if (await confirm.count()) await confirm.click();
          await up.search(email);
          await expect(up.userRow(email)).toContainText('Status: Active');
        }
      } finally {
        await session.close();
      }
    }
  });

  test('TC-111 Verify cancelling deactivate/remove confirmation', async ({ ownedUser }) => {
    const { up, data } = ownedUser;
    await up.search(data.email);
    await up.rowAction(data.email, 'Deactivate');
    await expect(up.dialog).toContainText('Deactivate this user?');
    await up.cancelDialog();
    await expect(up.userRow(data.email)).toContainText('Status: Active');
  });

  test('TC-112 Verify assigning a single role to a user', async ({ ownedUser }) => {
    const { up, data } = ownedUser;
    await up.edit(data.email, { roles: ['First Level Approver'] });
    await up.search(data.email);
    const row = up.userRow(data.email);
    await expect(row).toContainText('First Level Approver');
    await expect(row).not.toContainText('Admin');
  });

  // User + Viewer is an allowed combination (STS-53 final).
  test('TC-113 Verify assigning multiple roles to a user', async ({ page, userCleanup }) => {
    const up = new UsersPage(page);
    const u = newUserData({ roles: ['User'] }, 'multirol');
    await up.openUsers();
    await up.create(u);
    await up.edit(u.email, { roles: ['User', 'Viewer'] });
    await up.search(u.email);
    const row = up.userRow(u.email);
    await expect(row).toContainText('User');
    await expect(row).toContainText('Viewer');
  });

  test('TC-115 Verify removing a role from a user with multiple roles', async ({ page, userCleanup }) => {
    const up = new UsersPage(page);
    const u = newUserData({ roles: ['User'] }, 'droprole');
    await up.openUsers();
    await up.create(u);
    await up.edit(u.email, { roles: ['User', 'Viewer'] }); // state after TC-113
    await up.search(u.email);
    const before = (await up.userRow(u.email).textContent()) ?? '';
    expect(before, 'the user must start with both roles').toContain('Viewer');
    expect(before, 'the user must start with both roles').toContain('User');
    await up.edit(u.email, { roles: ['User'] }); // remove the Viewer role
    await up.search(u.email);
    const row = up.userRow(u.email);
    await expect(row).not.toContainText('Viewer');
    await expect(row, 'the remaining role must be kept').toContainText('User');
  });

  test('TC-117 Verify T1 Approver and T2 Approver roles cannot be combined on one user', async ({ page, userCleanup }) => {
    const up = new UsersPage(page);
    const u = newUserData({ roles: ['First Level Approver'] }, 'bothappr');
    await up.openUsers();
    await up.create(u);
    await up.search(u.email);
    await up.rowAction(u.email, 'Edit');
    await expect(up.dialog).toBeVisible();
    await expect(up.roleCheckbox('Admin')).toBeVisible();
    await up.setRoles(['First Level Approver', 'Second Level Approver']);
    await up.save();
    await page.waitForTimeout(3000);
    await expect(up.dialog, 'T1 and T2 Approver must not be combined on one user').toBeVisible();
    await expect(up.dialog.getByText(/approver|not allowed|cannot|combine/i).first(), 'a clear message is shown').toBeVisible();
    await up.cancelDialog();
    await up.search(u.email);
    const row = up.userRow(u.email);
    await expect(row).toContainText('First Level Approver');
    await expect(row).not.toContainText('Second Level Approver');
  });
});

test.describe('Admin permissions', () => {
  test('TC-122 Verify Admin can access User Management, Role Management and Stock Transfer Configuration', async ({ page }) => {
    // User Management and Role Management are now the Users and Roles tables on Settings > Users & Roles;
    // Stock Transfer Configuration is the other Settings tabs (Stock Types, Approval Workflow, Certificate Numbering).
    const app = new AppShell(page);
    await app.open();
    await expect(page.getByRole('group', { name: 'Settings', exact: true })).toBeVisible();
    await app.settingsTab('Users & Roles');
    await expect(page.getByRole('button', { name: 'Manage user list' }), 'Users (User Management) opens').toBeVisible();
    await expect(page.getByRole('button', { name: 'Add role' }), 'Roles (Role Management) opens').toBeVisible();
    await app.settingsTab('Stock Types');
    await expect(page.getByText(/Reference list of stock types|The list of stock types used across/).first(), 'Stock Types opens').toBeVisible();
    await app.settingsTab('Approval Workflow');
    await expect(page.getByText('Approval workflow configuration', { exact: false }), 'Approval Workflow opens').toBeVisible();
  });

  // The Admin menu has only Reports and Settings: there is no transaction module to submit from.
  test('TC-124 Verify Admin cannot submit transactions', async ({ page }) => {
    const app = new AppShell(page);
    await app.open();
    await expect(app.menu('Transactions'), 'no Transactions menu for Admin').toHaveCount(0);
    await page.goto('/transactions');
    await expect(page, 'opening Transactions directly sends the Admin back to Settings').toHaveURL(/\/settings/);
    await expect(page.getByRole('button', { name: /add transaction|add transfer|submit/i })).toHaveCount(0);
  });

  test('TC-126 Verify Admin cannot make changes to maintenance modules', async ({ page }) => {
    const app = new AppShell(page);
    await app.open();
    await expect(app.menu('Maintenance'), 'no Maintenance menu for Admin').toHaveCount(0);
    await page.goto('/maintenance');
    await expect(page, 'opening Maintenance directly sends the Admin back to Settings').toHaveURL(/\/settings/);
    await expect(page.getByRole('button', { name: 'Add a record' }), 'no Add a record').toHaveCount(0);
  });
});
