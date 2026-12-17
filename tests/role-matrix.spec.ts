import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { AppShell, MenuItem } from './pages/AppShell';
import { UsersPage, RoleName, SystemRoleName, newUserData } from './pages/UsersPage';
import { RolesPage, newRoleName } from './pages/RolesPage';
import { listedRoles, listedRow } from './helpers/rotateRoles';
import { openAsRole, Role, roleCredentials } from './helpers/roles';

// Test titles must start with the test case ID from the dashboard so it can map results.
// SL-005 system role access per role (TC-271..278, 308..320, 547) is in role-access.spec.ts and role-permissions.spec.ts;
// combinations that need a sign-in (TC-280, 539) and role changes that need a sign-in (TC-544, 545) are in
// role-rotation.spec.ts. This file: menus per role (TC-146), role combinations (AC7) and role changes on an active account (AC8).

test.setTimeout(300_000); // the role change cases create users and save several edits, each with a list reload

const COMMON_MENUS: MenuItem[] =['Transactions', 'Maintenance', 'Inquiry', 'Reports', 'Settings'];

/**
 * Runs the menu checks; if one fails, attaches the page as it is right then (the menu bar), named 'screenshot' so the
 * dashboard shows it. The automatic failure screenshot would show the last page of the test (Settings) instead.
 */
async function withMenuShot(page: Page, check: () => Promise<void>) {
  try {
    await check();
  } catch (e) {
    const path = test.info().outputPath('menus.png');
    await page.screenshot({ path }).catch(() => undefined);
    await test.info().attach('screenshot', { path, contentType: 'image/png' });
    throw e;
  }
}

test('TC-146 Verify menus shown match the assigned role', async ({ page, browser }) => {
  // Admin: every menu, plus user and role management (the Users and Roles tables on Settings > Users & Roles).
  const admin = new AppShell(page);
  await admin.open();
  await withMenuShot(page, async () => {
    for (const menu of COMMON_MENUS) await expect(admin.menu(menu), `Admin sees ${menu}`).toBeVisible();
  });
  expect(await admin.managementScreens(), 'Admin sees User Management and Role Management').toMatchObject({ users: true, roles: true });

  // Every other role: the common menus only.
  const roles = (['user', 'firstApprover', 'secondApprover', 'viewer'] as Role[]).filter((r) => roleCredentials(r));
  test.skip(roles.length === 0, 'Set at least one non-admin role account in .env (USER_*, FIRST_APPROVER_*, ...)');
  for (const role of roles) {
    const session = await openAsRole(browser, role);
    try {
      const app = new AppShell(session.page);
      await withMenuShot(session.page, async () => {
        for (const menu of COMMON_MENUS) await expect(app.menu(menu), `${role} sees ${menu}`).toBeVisible();
      });
      expect(await app.managementScreens(), `${role} must not see User Management or Role Management`).toMatchObject({ users: false, roles: false });
    } finally {
      await session.close();
    }
  }
});

// SL-005 AC7 (STS-53 final): allowed system role combinations are Admin + T2, Admin + T2 + Viewer, User + Viewer,
// T1 + Viewer and T2 + Viewer; every other combination is refused with an error and nothing is saved, whatever the order.
// AC8 (tester update 2026-10-23): roles are changed on the active account, no deactivation needed. These cases use
// throwaway users (rbaccmb / rbacchg...), created Active with their first roles.
const T1: SystemRoleName = 'First Level Approver';
const T2: SystemRoleName = 'Second Level Approver';

/** A new user holding `roles` (Active), remembered for the userCleanup fixture. */
async function newUserWith(up: UsersPage, roles: RoleName[], purpose = 'rbaccmb') {
  const u = newUserData({ roles }, purpose);
  await up.openUsers();
  await up.create(u);
  return u.email;
}

/** The roles listed for a user, sorted. */
async function rolesOf(page: Page, email: string) {
  return listedRoles(await listedRow(page, { email }), email).sort();
}

/** On a user holding `start`, saving `wanted` is refused with a message and the user keeps `start`. */
async function expectRefused(up: UsersPage, email: string, start: RoleName[], wanted: RoleName[]) {
  const what = wanted.join(' + ');
  const refused = await up.trySaveRoles(email, wanted);
  expect.soft(refused, `${what}: refused with an error that the combination is not allowed`).not.toBe('');
  expect.soft(await rolesOf(up.page, email), `${what}: nothing is saved, the user keeps ${start.join(' + ')}`).toEqual([...start].sort());
}

/** Saving `wanted` succeeds and the user lists exactly those roles. */
async function expectSaved(up: UsersPage, email: string, wanted: RoleName[]) {
  const what = wanted.join(' + ');
  expect(await up.trySaveRoles(email, wanted), `${what}: the combination is saved`).toBe('');
  expect(await rolesOf(up.page, email), `${what}: the user lists these roles`).toEqual([...wanted].sort());
}

/** An active throwaway user holding `start`, then each `add` is tried on it in turn (refused each time). */
async function refusedOn(up: UsersPage, start: RoleName[], ...adds: RoleName[][]) {
  const email = await newUserWith(up, start);
  for (const add of adds) await expectRefused(up, email, start, [...start, ...add]);
}

async function savedOn(up: UsersPage, start: RoleName[], add: RoleName[]) {
  const email = await newUserWith(up, start);
  await expectSaved(up, email, [...start, ...add]);
}

test.describe('Role combinations (AC7)', () => {
  test('TC-279 Verify Admin + User roles cannot be saved together', async ({ page, userCleanup }) => {
    await refusedOn(new UsersPage(page), ['Admin'], ['User']);
  });

  test('TC-281 Verify T1 Approver + T2 Approver roles cannot be saved together', async ({ page, userCleanup }) => {
    await refusedOn(new UsersPage(page), [T1], [T2]);
  });

  // Viewer is allowed next to some roles, but it never makes a not-allowed pair valid.
  test('TC-282 Verify adding Viewer does not make a not-allowed combination valid', async ({ page, userCleanup }) => {
    const up = new UsersPage(page);
    await refusedOn(up, ['User'], [T1, 'Viewer']);
    await refusedOn(up, [T1], [T2, 'Viewer']);
    await refusedOn(up, ['Admin'], ['User', 'Viewer']);
  });

  test('TC-283 Verify User + T1 Approver roles cannot be saved together', async ({ page, userCleanup }) => {
    await refusedOn(new UsersPage(page), ['User'], [T1]);
  });

  test('TC-284 Verify User + T2 Approver roles cannot be saved together', async ({ page, userCleanup }) => {
    await refusedOn(new UsersPage(page), ['User'], [T2]);
  });

  test('TC-285 Verify a not-allowed role combination picked in one save is rejected', async ({ page, userCleanup }) => {
    const up = new UsersPage(page);
    const u = newUserData({ roles: ['User', T1] }, 'rbaccmb');
    await up.openUsers();
    await up.openAddDialog();
    await up.fillDetails(u);
    await up.setRoles(u.roles);
    await up.save();
    await page.waitForTimeout(3000);
    await expect(up.dialog, 'User + T1 Approver in one save is refused (the dialog stays open)').toBeVisible();
    // The refusal is a toast next to the dialog ("This role combination isn't allowed. Tap to see why."), not inside it.
    const notAllowed = /combination|not allowed|isn't allowed|conflict/i;
    await expect.soft(page.getByText(notAllowed).or(page.getByLabel(notAllowed)).first(), 'the error says the combination is not allowed').toBeVisible();
    await up.cancelDialog();
    await up.search(u.email);
    await expect(up.userRow(u.email), 'the user is not created').toHaveCount(0);
  });

  test('TC-537 Verify Admin + T1 Approver roles cannot be saved together', async ({ page, userCleanup }) => {
    await refusedOn(new UsersPage(page), ['Admin'], [T1]);
  });

  test('TC-538 Verify Admin + Viewer roles cannot be saved together without T2 Approver', async ({ page, userCleanup }) => {
    await refusedOn(new UsersPage(page), ['Admin'], ['Viewer']);
  });

  test('TC-540 Verify T1 Approver + Viewer roles can be saved together', async ({ page, userCleanup }) => {
    await savedOn(new UsersPage(page), [T1], ['Viewer']);
  });

  test('TC-541 Verify T2 Approver + Viewer roles can be saved together', async ({ page, userCleanup }) => {
    await savedOn(new UsersPage(page), [T2], ['Viewer']);
  });
});

test.describe('Role changes on an active account (AC8)', () => {
  test('TC-542 Verify roles can be added, removed or replaced on an active account', async ({ page, userCleanup }) => {
    const up = new UsersPage(page);
    const first = await newUserWith(up, ['User', 'Viewer'], 'rbacchg');
    const second = await newUserWith(up, ['User'], 'rbacchg');
    // Each change starts from the roles the previous one saved (remove Viewer, then User -> T1 Approver + Viewer).
    const tries: [string, string, RoleName[]][] = [
      ['remove Viewer', first, ['User']],
      ['replace User with T1 Approver (and add Viewer back)', first, [T1, 'Viewer']],
      ['add Viewer', second, ['User', 'Viewer']],
    ];
    for (const [what, email, wanted] of tries) {
      expect.soft(await up.trySaveRoles(email, wanted), `${what} on an active account is saved`).toBe('');
      expect.soft(await rolesOf(page, email), `${what}: the user lists the new roles`).toEqual([...wanted].sort());
    }
    for (const email of [first, second]) expect.soft(await up.statusOf(email), `${email} stays Active`).toBe('Active');
  });

  test('TC-543 Verify a custom role can be added or removed on an active account', async ({ page, roleCleanup, userCleanup }) => {
    const rp = new RolesPage(page);
    const role = newRoleName('rbac');
    await rp.openRoles();
    await rp.create({ name: role, description: 'SL-005 automation (TC-543)', permissions: { Companies: ['List', 'View'] } });
    const up = new UsersPage(page);
    const without = await newUserWith(up, ['User'], 'rbacchg');
    const holder = await newUserWith(up, ['User', role], 'rbacchg');
    const tries: [string, string, RoleName[]][] = [
      ['add the custom role', without, ['User', role]],
      ['remove the custom role', holder, ['User']],
    ];
    for (const [what, email, wanted] of tries) {
      expect.soft(await up.trySaveRoles(email, wanted), `${what} on an active account is saved`).toBe('');
      expect.soft(await rolesOf(page, email), `${what}: the user lists the new roles`).toEqual([...wanted].sort());
      expect.soft(await up.statusOf(email), `${what}: the user stays Active`).toBe('Active');
    }
  });
});
