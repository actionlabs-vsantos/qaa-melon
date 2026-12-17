import { test, expect } from './fixtures';
import { Browser, Page } from '@playwright/test';
import { AppShell } from './pages/AppShell';
import { CompanyPage } from './pages/CompanyPage';
import { UsersPage } from './pages/UsersPage';
import { StockTypesPage } from './pages/MaintenancePage';
import { openAsRole, Role, TEST_USERS } from './helpers/roles';
import { setUserRoles, withRoles } from './helpers/rotateRoles';
import { expectMaintenanceViewOnly } from './helpers/roleAccess';
import { blocked } from './helpers/blocked';

// Role changes that need a real sign-in, on the shared role test users. Each case gives one of them the roles under test
// through User Management (as Admin), signs in as that user to see what the app really offers, then restores the original
// roles and leaves the account Active (tests/helpers/testUsers.ts, tests/helpers/rotateRoles.ts).
// SL-005 AC8/AC9 (tester update 2026-10-23): roles are changed on the active account (no deactivation), the status does
// not change, and the user has the new rights on the next sign-in. Combinations that need no sign-in are checked on
// throwaway users in role-matrix.spec.ts.

test.setTimeout(300_000);

const T1 = 'First Level Approver';
const T2 = 'Second Level Approver';
const NO_PENDING = 'Approve / Reject / Return on a transaction pending this approval level cannot be checked: no transaction in that state can be created in dev (the Add transfer form needs existing holdings).';

async function seen(page: Page) {
  const app = new AppShell(page);
  await expect(app.menu('Maintenance')).toBeVisible({ timeout: 30_000 }); // the app has loaded for this user
  // The User role's part of a combination is add/change on maintenance records.
  await app.goTo('Maintenance', /\/maintenance/);
  await new CompanyPage(page).showCompaniesTab();
  await page.waitForTimeout(2000);
  const canAdd = await new CompanyPage(page).canAddCompany();
  // User and Role Management are the Users and Roles tables on Settings > Users & Roles.
  const screens = await app.managementScreens();
  return { adminScreens: screens.users && screens.roles, canAdd };
}

/** Add transaction / Submit offered on Transactions. */
async function canSubmit(page: Page) {
  const app = new AppShell(page);
  await app.goTo('Transactions', /\/transactions/);
  await expect(page.getByRole('button', { name: 'Report (PDF)' }), 'Transactions has loaded').toBeVisible();
  return (await page.getByRole('button', { name: /^(Add transaction|Add transfer|Submit)/ }).count()) > 0;
}

/** Signs in as `role` in a fresh browser and runs `check` there. */
async function signedIn<T>(browser: Browser, role: Role, check: (p: Page) => Promise<T>): Promise<T> {
  const session = await openAsRole(browser, role);
  try {
    return await check(session.page);
  } finally {
    await session.close();
  }
}

const asUser = (browser: Browser, role: Role) => signedIn(browser, role, seen);

/** True when signing in as `role` does not get into the app (PingOne refuses it or the app does not load for it). */
async function signInRefused(browser: Browser, role: Role) {
  try {
    await (await openAsRole(browser, role)).close();
    return false;
  } catch {
    return true;
  }
}

/** The role change did not deactivate the account. */
async function expectStillActive(page: Page, role: Role) {
  expect(await new UsersPage(page).statusOf(TEST_USERS[role].stsEmail), 'the account stays Active after the role change').toBe('Active');
}

test('TC-116 Verify role changes take effect for the user', async ({ page, browser }) => {
  // The shared User account is set to Viewer (the precondition), then changed to User by Admin on the active account;
  // the user signs in again after each step. withRoles restores the original roles afterwards.
  await withRoles(page, 'user', ['Viewer'], async ({ refused }) => {
    expect(refused ?? '', 'Viewer must be saved').toBe('');
    const asViewer = await asUser(browser, 'user');
    expect.soft(asViewer.canAdd, 'Viewer: Add company is not available').toBe(false);

    const changed = await setUserRoles(page, 'user', ['User']);
    expect(changed.refused ?? '', 'the change from Viewer to User must be saved').toBe('');
    const asNewRole = await asUser(browser, 'user');
    expect.soft(asNewRole.canAdd, 'after the change to User: Add company is available').toBe(true);
    expect.soft(asNewRole.adminScreens, 'after the change to User: Admin screens are not available').toBe(false);
  });
});

test('TC-192 Verify role change in STS User Management is reflected on next login', async ({ page, browser }) => {
  // The shared role account starts as User (the precondition), Admin changes it to Viewer, and the user signs in again.
  // User and Viewer have different permissions (Add company on Maintenance). withRoles restores the original roles.
  await withRoles(page, 'user', ['User'], async ({ refused }) => {
    expect(refused ?? '', 'User must be saved').toBe('');
    const asUserRole = await asUser(browser, 'user');
    expect.soft(asUserRole.canAdd, 'User role: Add company is available').toBe(true);

    const changed = await setUserRoles(page, 'user', ['Viewer']);
    expect(changed.refused ?? '', 'the change from User to Viewer must be saved').toBe('');
    const asViewer = await asUser(browser, 'user');
    expect.soft(asViewer.canAdd, 'after re-login as Viewer: Add company is not available').toBe(false);
    expect.soft(asViewer.adminScreens, 'after re-login as Viewer: Admin screens are not available').toBe(false);
  });
});

/**
 * Rights of several roles are merged (SL-005 notes): an account holding Admin and T2 Approver (and Viewer) has the Admin
 * screens and Settings master data from Admin, and View and List on the Maintenance page from T2 Approver / Viewer.
 */
async function expectAdminAndApproverRights(p: Page, who: string) {
  const screens = await new AppShell(p).managementScreens();
  expect.soft(screens.users && screens.addUser, `${who}: User Management with Add user (Admin)`).toBe(true);
  expect.soft(screens.roles && screens.addRole, `${who}: Role Management with Add role (Admin)`).toBe(true);
  const types = new StockTypesPage(p);
  await types.openTab();
  await expect.soft(types.addButton, `${who}: Settings > Stock Types with Add (Admin)`).toBeVisible();
  await expectMaintenanceViewOnly(p, who);
}

test('TC-280 Verify Admin + T2 Approver roles can be saved together', async ({ page, browser }) => {
  await withRoles(page, 'secondApprover', ['Admin', T2], async ({ refused }) => {
    expect(refused ?? '', 'Admin + T2 Approver is saved').toBe('');
    await expectStillActive(page, 'secondApprover');
    await signedIn(browser, 'secondApprover', (p) => expectAdminAndApproverRights(p, 'Admin + T2'));
    if (test.info().errors.length === 0) blocked(`Admin + T2 Approver is saved, the account stays Active, and it gives the Admin screens and Settings plus View and List on Maintenance. ${NO_PENDING}`);
  });
});

test('TC-539 Verify Admin + T2 Approver + Viewer roles can be saved together', async ({ page, browser }) => {
  await withRoles(page, 'secondApprover', ['Admin', T2, 'Viewer'], async ({ refused }) => {
    expect(refused ?? '', 'Admin + T2 Approver + Viewer is saved').toBe('');
    await expectStillActive(page, 'secondApprover');
    await signedIn(browser, 'secondApprover', (p) => expectAdminAndApproverRights(p, 'Admin + T2 + Viewer'));
    if (test.info().errors.length === 0) blocked(`Admin + T2 Approver + Viewer is saved, the account stays Active, and it gives the Admin screens and Settings plus View and List on Maintenance. ${NO_PENDING}`);
  });
});

test('TC-544 Verify a role change on an active account applies when the user signs in again', async ({ page, browser }) => {
  // The shared User account: User (precondition) -> First Level Approver on the active account -> still Active -> sign in.
  await withRoles(page, 'user', ['User'], async ({ refused }) => {
    expect(refused ?? '', 'User must be saved (precondition)').toBe('');
    const changed = await setUserRoles(page, 'user', [T1]);
    expect(changed.refused ?? '', 'User -> T1 Approver on the active account is saved').toBe('');
    await expectStillActive(page, 'user');
    const s = await asUser(browser, 'user');
    expect.soft(s.canAdd, 'T1 Approver only: no Add company (the User rights are gone)').toBe(false);
    expect.soft(s.adminScreens, 'T1 Approver only: no Admin screens').toBe(false);
    expect.soft(await signedIn(browser, 'user', canSubmit), 'T1 Approver only: no Add transaction / Submit').toBe(false);
    if (test.info().errors.length === 0) blocked(`The new role is saved on the active account, the account stays Active, and the User rights are gone after signing in. ${NO_PENDING}`);
  });
});

test('TC-545 Verify a role change on an inactive account keeps it Inactive', async ({ page, browser }) => {
  // The shared Viewer account: Viewer (precondition) -> deactivate -> User -> still Inactive, sign-in refused -> activate
  // -> sign-in works with the User rights. withRoles restores Viewer and leaves the account Active.
  await withRoles(page, 'viewer', ['Viewer'], async ({ refused }) => {
    expect(refused ?? '', 'Viewer must be saved (precondition)').toBe('');
    const up = new UsersPage(page);
    const email = TEST_USERS.viewer.stsEmail;
    await up.deactivateIfActive(email);
    const changed = await setUserRoles(page, 'viewer', ['User']);
    expect(changed.refused ?? '', 'Viewer -> User on the inactive account is saved').toBe('');
    expect(await up.statusOf(email), 'the account stays Inactive after the role change').toBe('Inactive');
    expect(await signInRefused(browser, 'viewer'), 'signing in is refused while the account is Inactive').toBe(true);
    await up.activate(email);
    const s = await asUser(browser, 'viewer');
    expect(s.canAdd, 'after activation the user signs in with the User rights (Add company)').toBe(true);
  });
});
