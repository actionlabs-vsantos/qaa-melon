import { test, expect, Page, Browser } from '@playwright/test';
import { AppShell } from './pages/AppShell';
import { CompanyPage } from './pages/CompanyPage';
import { enableFlutterSemantics } from './helpers/flutter';
import { missingRoleMessage, openAsRole, Role, roleCredentials, TEST_USERS } from './helpers/roles';

// Role-based tests. Each needs that role's test account in .env (USER_*, FIRST_APPROVER_*, SECOND_APPROVER_*,
// VIEWER_*); without it the test is skipped. Not automated: TC-125/127..130/132..135/137..139/141 need
// transactions in specific approval states, TC-146 needs the role matrix.

async function asRole<T>(browser: Browser, role: Role, body: (page: Page) => Promise<T>) {
  test.skip(!roleCredentials(role), missingRoleMessage(role));
  const session = await openAsRole(browser, role);
  try {
    return await body(session.page);
  } finally {
    await session.close();
  }
}

async function expectNoUserAndRoleManagement(page: Page) {
  const app = new AppShell(page);
  await expect(app.menu('Transactions')).toBeVisible(); // proves the app loaded for this role
  // User and Role Management are the Users and Roles tables on Settings > Users & Roles.
  const screens = await app.managementScreens();
  expect.soft(screens.users, 'no Users table (User Management)').toBe(false);
  expect.soft(screens.roles, 'no Roles table (Role Management)').toBe(false);
}

test.describe('User and role management is hidden from non-admin roles', () => {
  test('TC-131 Verify User cannot access User Management', async ({ browser }) => {
    await asRole(browser, 'user', expectNoUserAndRoleManagement);
  });

  test('TC-136 Verify T1 Approver cannot manage users and roles', async ({ browser }) => {
    await asRole(browser, 'firstApprover', expectNoUserAndRoleManagement);
  });

  test('TC-140 Verify T2 Approver cannot manage users and roles', async ({ browser }) => {
    await asRole(browser, 'secondApprover', expectNoUserAndRoleManagement);
  });

  test('TC-144 Verify Viewer cannot manage users and roles', async ({ browser }) => {
    await asRole(browser, 'viewer', expectNoUserAndRoleManagement);
  });
});

test('TC-145 Verify non-Admin users cannot open User Management by direct URL', async ({ browser }) => {
  const roles = (['user', 'firstApprover', 'secondApprover', 'viewer'] as Role[]).filter((r) => roleCredentials(r));
  test.skip(roles.length === 0, 'No role test users configured (tests/helpers/testUsers.ts)');
  for (const role of roles) {
    const session = await openAsRole(browser, role);
    try {
      await session.page.goto('/settings/users');
      await enableFlutterSemantics(session.page);
      const page = session.page;
      // Accepted as "no access" (agreed for now): either the page is not shown at all (access denied / redirect), or the
      // page shell opens but the backend refuses the user list ("Could not load users.") and no user data is shown.
      // The page title/subtitle still rendering for non-admins is a known gap, not a failure of this case.
      const denied = page.getByText(/access denied|not authori[sz]ed|forbidden|no access/i);
      const loadError = page.getByRole('group', { name: /Could not load users/ });
      await expect(
        denied.or(loadError),
        `${role} must be denied or get a load error`,
      ).toBeVisible({ timeout: 15000 }).catch(async () => {
        // Redirected away: the User Management page content is simply not there.
        await expect(page.getByText('User management — assign one or more roles per user'), `${role} must not see the user list`).toBeHidden();
      });
      await expect(page.getByText(TEST_USERS.user.stsEmail), `${role} must not see user data`).toBeHidden();
      await expect(page.getByRole('button', { name: /^(Add|Invite|New) user/i }), `${role} must not get user actions`).toBeHidden();
    } finally {
      await session.close();
    }
  }
});

test.describe('Viewer is read-only', () => {
  test('TC-142 Verify Viewer cannot submit or approve transactions', async ({ browser }) => {
    await asRole(browser, 'viewer', async (page) => {
      const app = new AppShell(page);
      await app.goTo('Transactions', /\/transactions/);
      await expect(page.getByRole('button', { name: 'Report (PDF)' })).toBeVisible(); // page loaded: a button can't be "hidden" before it renders
      await expect(page.getByRole('button', { name: 'Add transaction' })).toBeHidden();
    });
  });

  test('TC-143 Verify Viewer cannot make changes to maintenance modules', async ({ browser }) => {
    await asRole(browser, 'viewer', async (page) => {
      const app = new AppShell(page);
      await app.goTo('Maintenance', /\/maintenance/);
      await new CompanyPage(page).showCompaniesTab(); // page loaded: a button can't be "hidden" before it renders
      expect(await new CompanyPage(page).canAddCompany(), 'no adding a company').toBe(false);
    });
  });
});
