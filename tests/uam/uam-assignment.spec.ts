import { test, expect } from '../fixtures';
import { Page } from '@playwright/test';
import { UsersPage, RoleName, newUserData } from '../pages/UsersPage';
import { withRoles, setUserRoles, listedRow, listedRoles } from '../helpers/rotateRoles';
import { openAsRole } from '../helpers/roles';
import { TEST_USERS, ALL_ROLES } from '../helpers/testUsers';
import { rolesTall } from '../helpers/rolePermissions';
import { signedInRoles } from '../helpers/roleAccess';
import { PROBE, MODULE_SIGHT, asProbe, blocked, canAddTransaction, canPost, customRole, managementAccess, menus, note, shot } from './framework';

// UAM-112..137 (🔐 Access tab): role assignment. Combination rules (STS-178 AC7, final list of 2026-10-22/11-27),
// combined rights (AC1, AC14), role changes on an active account (rule of 2026-10-23: no deactivation needed, rights at
// the next sign-in) and the account lifecycle (STS-22). All on the probe account, always restored (withRoles); the main
// account is only read (UAM-135/136 never save or confirm anything on it).

test.use({ viewport: rolesTall });
test.setTimeout(10 * 60_000);

const PROBE_EMAIL = TEST_USERS[PROBE].stsEmail;
const MAIN_EMAIL = TEST_USERS.user.stsEmail;

/**
 * Saves exactly `roles` on the probe and checks they are accepted (listed, still Active) or refused (message, and the
 * probe keeps the Viewer role it held before: trySaveRoles re-ticks every box, so nothing is blanked on a refusal).
 */
async function combination(page: Page, roles: RoleName[], allowed: boolean) {
  if (allowed) {
    await withRoles(page, PROBE, roles, async ({ refused }) => {
      expect(refused ?? '', `[${roles.join(' + ')}] is saved without an error`).toBe('');
      const listed = listedRoles(await listedRow(page, PROBE), PROBE_EMAIL);
      expect.soft(listed.sort(), 'the row lists exactly these roles').toEqual([...roles].sort());
      expect.soft(await new UsersPage(page).statusOf(PROBE_EMAIL), 'the account stays Active').toBe('Active');
    });
    return;
  }
  await withRoles(page, PROBE, ['Viewer'], async () => {
    const refused = await new UsersPage(page).trySaveRoles(PROBE_EMAIL, roles);
    note(`Answer: ${refused || 'saved'}`);
    expect(refused, `[${roles.join(' + ')}] is refused with a message`).not.toBe('');
    expect.soft(listedRoles(await listedRow(page, PROBE), PROBE_EMAIL), 'nothing saved: the probe keeps Viewer').toEqual(['Viewer']);
  });
}

// ---------------------------------------------------------------- Allowed / not allowed combinations (AC7)

test('UAM-112 Allowed combination Admin + Second Level Approver can be saved', ({ page }) => combination(page, ['Admin', 'Second Level Approver'], true));
test('UAM-113 Allowed combination User + Viewer can be saved', ({ page }) => combination(page, ['User', 'Viewer'], true));
test('UAM-114 Allowed combination First Level Approver + Viewer can be saved', ({ page }) => combination(page, ['First Level Approver', 'Viewer'], true));
test('UAM-115 Allowed combination Second Level Approver + Viewer can be saved', ({ page }) => combination(page, ['Second Level Approver', 'Viewer'], true));
test('UAM-116 Not-allowed combination Admin + User is refused', ({ page }) => combination(page, ['Admin', 'User'], false));
test('UAM-117 Not-allowed combination Admin + First Level Approver is refused', ({ page }) => combination(page, ['Admin', 'First Level Approver'], false));
test('UAM-118 Not-allowed combination Admin + Viewer is refused', ({ page }) => combination(page, ['Admin', 'Viewer'], false));
test('UAM-119 Not-allowed combination User + First Level Approver is refused', ({ page }) => combination(page, ['User', 'First Level Approver'], false));
test('UAM-120 Not-allowed combination User + Second Level Approver is refused', ({ page }) => combination(page, ['User', 'Second Level Approver'], false));
test('UAM-121 Not-allowed combination First Level Approver + Second Level Approver is refused', ({ page }) => combination(page, ['First Level Approver', 'Second Level Approver'], false));
test('UAM-122 Three roles Admin + Second Level Approver + Viewer are refused', ({ page }) => combination(page, ['Admin', 'Second Level Approver', 'Viewer'], false));

test('UAM-123 A not-allowed combination built over two saves is refused', async ({ page }) => {
  await withRoles(page, PROBE, ['User'], async ({ refused }) => {
    expect(refused ?? '', 'save 1: User alone').toBe('');
    const second = await new UsersPage(page).trySaveRoles(PROBE_EMAIL, ['User', 'First Level Approver']);
    expect(second, 'save 2: adding First Level Approver to User is refused').not.toBe('');
    const listed = listedRoles(await listedRow(page, PROBE), PROBE_EMAIL);
    expect.soft(listed, 'the account keeps User only').toEqual(['User']);
  });
});

test('UAM-124 A custom role can be saved with any system role', async ({ page, roleCleanup }) => {
  const role = await customRole(page, { Companies: ['List', 'View'] });
  await withRoles(page, PROBE, ['User', role], async ({ refused }) => {
    expect.soft(refused ?? '', 'User + custom role').toBe('');
    for (const sys of ['First Level Approver', 'Admin'] as RoleName[]) {
      const r = await setUserRoles(page, PROBE, [sys, role]);
      expect.soft(r.refused ?? '', `${sys} + custom role`).toBe('');
    }
  });
});

// ---------------------------------------------------------------- Combined rights (AC1, AC14)

test('UAM-125 Admin + Second Level Approver gets the rights of both roles', async ({ page, browser }) => {
  await asProbe(page, browser, ['Admin', 'Second Level Approver'], async (p) => {
    const m = await managementAccess(p);
    expect.soft(m.users && m.roles, 'User and Role Management (Admin)').toBe(true);
    expect.soft(await menus(p), 'Approvals (T2)').toContain('Approvals');
    expect.soft(await canAddTransaction(p), 'still no Add a transaction').toBe(false);
  });
});

test('UAM-126 User + Viewer keeps the User rights', async ({ page, browser }) => {
  await asProbe(page, browser, ['User', 'Viewer'], async (p) => {
    expect.soft(await canAddTransaction(p), 'Add a transaction').toBe(true);
    expect.soft((await MODULE_SIGHT.Companies(p)).Add, 'Maintenance Add a record').toBe(true);
  });
});

test('UAM-127 First Level Approver + Viewer keeps the approval and posting rights', async ({ page, browser }) => {
  await asProbe(page, browser, ['First Level Approver', 'Viewer'], async (p) => {
    expect.soft(await menus(p), 'Approvals').toContain('Approvals');
    expect.soft(await canPost(p), 'posting checkboxes').toBe(true);
    expect.soft(await canAddTransaction(p), 'no Add a transaction').toBe(false);
  });
});

test('UAM-128 Custom role + Viewer gets the ticked actions on top of view-only', async ({ page, browser, roleCleanup }) => {
  const role = await customRole(page, { Stockholders: ['List', 'View', 'Add'] });
  await asProbe(page, browser, ['Viewer', role], async (p) => {
    expect.soft((await MODULE_SIGHT.Stockholders(p)).Add, 'Stockholders Add a record (custom role)').toBe(true);
    expect.soft((await MODULE_SIGHT.Companies(p)).Add, 'Companies: no Add a record').toBe(false);
  });
});

// ---------------------------------------------------------------- Role changes (STS-25 AC2, rule of 2026-10-23)

/** Signs in as the probe in a fresh browser and runs `body` (the roles are whatever the probe holds now). */
async function signedInProbe(browser: import('@playwright/test').Browser, body: (p: Page) => Promise<void>) {
  const s = await openAsRole(browser, PROBE);
  try { await body(s.page); } finally { await s.close(); }
}

test('UAM-129 An added role applies at the next sign-in and the account stays Active', async ({ page, browser }) => {
  await withRoles(page, PROBE, ['Viewer'], async () => {
    await signedInProbe(browser, async (p) => expect.soft(await canAddTransaction(p), 'Viewer: no Add a transaction').toBe(false));
    const r = await setUserRoles(page, PROBE, ['User', 'Viewer']);
    expect(r.refused ?? '', 'User added').toBe('');
    expect.soft(await new UsersPage(page).statusOf(PROBE_EMAIL), 'still Active').toBe('Active');
    await signedInProbe(browser, async (p) => expect(await canAddTransaction(p), 'after signing in again: Add a transaction').toBe(true));
  });
});

test('UAM-130 A removed role is gone at the next sign-in', async ({ page, browser }) => {
  await withRoles(page, PROBE, ['User'], async () => {
    await signedInProbe(browser, async (p) => expect.soft(await canAddTransaction(p), 'User: Add a transaction').toBe(true));
    const r = await setUserRoles(page, PROBE, ['Viewer']);
    expect(r.refused ?? '', 'User replaced by Viewer').toBe('');
    await signedInProbe(browser, async (p) => {
      expect.soft(await canAddTransaction(p), 'after signing in again: no Add a transaction').toBe(false);
      expect.soft((await MODULE_SIGHT.Companies(p)).Add, 'no Add a record').toBeFalsy();
    });
  });
});

test('UAM-131 A role change keeps an inactive account inactive', async ({ page, userCleanup }) => {
  const up = new UsersPage(page);
  const data = newUserData({ roles: ['Viewer'] }, 'uamstat');
  await up.openUsers();
  await up.create(data);
  await up.deactivateIfActive(data.email);
  const r = await setUserRoles(page, { email: data.email }, ['User']);
  expect(r.refused ?? '', 'the roles of an inactive account can be changed').toBe('');
  expect(await up.statusOf(data.email), 'still Inactive after the role change').toBe('Inactive');
});

test('UAM-132 A user cannot be saved without any role', async ({ page, userCleanup }) => {
  const up = new UsersPage(page);
  const data = newUserData({ roles: [] }, 'uamnorol');
  await up.openUsers();
  await up.openAddDialog();
  await up.fillDetails(data);
  await up.setRoles([]);
  await up.save();
  await page.waitForTimeout(3000);
  await shot(page, 'no-role');
  const stillOpen = await up.editor.or(up.emailField).first().isVisible();
  if (stillOpen) await up.cancelDialog();
  expect.soft(stillOpen, 'the panel stays open (save refused)').toBe(true);
  await up.openUsers();
  await up.search(data.email);
  await expect(up.userRow(data.email), 'no user without a role was added').toHaveCount(0);
});

// ---------------------------------------------------------------- Account lifecycle (STS-22)

test('UAM-133 A deactivated account cannot use the system', async ({ page, browser }) => {
  await withRoles(page, PROBE, ['Viewer'], async () => {
    await new UsersPage(page).deactivateIfActive(PROBE_EMAIL);
    let s: Awaited<ReturnType<typeof openAsRole>> | undefined;
    try {
      s = await openAsRole(browser, PROBE);
    } catch (e) {
      const msg = (e as Error).message;
      if (/expired|password|passkey|save a new session|open-sts-dev-chrome/i.test(msg)) blocked(`The probe's PingOne session could not be used, so the inactive sign-in was not tried: ${msg.split('\n')[0]}`);
      note(`Signing in as the inactive account failed: ${msg.split('\n')[0]}`);
      return; // refused at sign-in
    }
    try {
      await s.page.waitForTimeout(5000);
      await shot(s.page, 'inactive-sign-in');
      const shown = await menus(s.page).catch(() => [] as string[]);
      expect(shown, 'the inactive account is offered no module').toEqual([]);
    } finally {
      await s.close();
    }
  }); // withRoles activates the probe again
});

test('UAM-134 A reactivated account signs in with its roles', async ({ page, browser }) => {
  await withRoles(page, PROBE, ['Viewer'], async () => {
    const up = new UsersPage(page);
    await up.deactivateIfActive(PROBE_EMAIL);
    await up.activate(PROBE_EMAIL);
    await signedInProbe(browser, async (p) => {
      expect(await signedInRoles(p), 'header shows VIEWER only').toEqual(['VIEWER']);
      expect.soft(await canAddTransaction(p), 'view-only: no Add a transaction').toBe(false);
    });
  });
});

test('UAM-135 An Admin cannot change their own roles', async ({ page }) => {
  // Read only: the main account is never saved here (a save could strip its roles).
  const up = new UsersPage(page);
  await up.openUsers();
  await up.search(MAIN_EMAIL);
  const edit = up.userRow(MAIN_EMAIL).first().getByRole('button', { name: 'Edit' });
  if (!(await edit.isVisible().catch(() => false)) || !(await edit.isEnabled().catch(() => false))) return note('Edit is not offered on the own record');
  await edit.click();
  await expect(up.editor).toBeVisible();
  await page.waitForTimeout(2500);
  const boxes = await up.roleNames();
  const enabled: string[] = [];
  for (const r of boxes) {
    const box = up.roleCheckbox(r);
    if ((await box.isEnabled().catch(() => false)) && (await box.getAttribute('aria-disabled')) !== 'true') enabled.push(r);
  }
  const notice = await up.panel.getByText(/own (roles|account)|yourself|cannot change/i).first().innerText().catch(() => '');
  await shot(page, 'own-record-edit');
  await up.cancelDialog();
  expect(enabled.length === 0 || !!notice, `own role boxes are locked or a notice says so (enabled: ${enabled.join(', ') || 'none'}). Not saved by the automation: if enabled, try a save by hand`).toBe(true);
});

test('UAM-136 An Admin cannot deactivate their own account', async ({ page }) => {
  // Never clicks Deactivate on the main account.
  const up = new UsersPage(page);
  await up.openUsers();
  await up.search(MAIN_EMAIL);
  const btn = up.userRow(MAIN_EMAIL).first().getByRole('button', { name: 'Deactivate' });
  await shot(page, 'own-row');
  const offered = (await btn.isVisible().catch(() => false)) && (await btn.isEnabled().catch(() => false));
  expect(offered, 'Deactivate is not offered (or disabled) on the own record').toBe(false);
});

test('UAM-137 The user list shows each account\'s roles and status', async ({ page }) => {
  const up = new UsersPage(page);
  const emails = [...new Set(ALL_ROLES.map((r) => TEST_USERS[r].stsEmail))];
  for (const email of emails) {
    const row = await listedRow(page, { email });
    if (!row) { expect.soft(row, `${email} is listed`).not.toBe(''); continue; }
    expect.soft(listedRoles(row, email).length, `${email}: roles shown`).toBeGreaterThan(0);
    expect.soft(row, `${email}: status shown`).toMatch(/Active|Inactive/);
  }
  await up.openUsers();
  await shot(page, 'user-list');
});
