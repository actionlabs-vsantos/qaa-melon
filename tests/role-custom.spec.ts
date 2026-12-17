import { test, expect } from './fixtures';
import { Browser, Page } from '@playwright/test';
import { AppShell } from './pages/AppShell';
import { CompanyPage } from './pages/CompanyPage';
import { StockholdersPage } from './pages/MaintenancePage';
import { RolesPage, newRoleName } from './pages/RolesPage';
import { UsersPage, RoleName, newUserData } from './pages/UsersPage';
import { SYSTEM_ROLES, PermissionMatrix, rolesTall } from './helpers/rolePermissions';
import { withRoles, listedRow, listedRoles } from './helpers/rotateRoles';
import { openAsRole } from './helpers/roles';
import { enableFlutterSemantics } from './helpers/flutter';

// SL-005 Role-based access: Role Management and custom roles (AC10..AC18, STS-53 final). Test titles start with the test
// case ID. Runs as Admin. Cases that need a user holding a custom role give it to the shared Viewer test account
// (mrap_test4) through User Management (on the active account) and always put the Viewer role back (withRoles).
// Test roles are named rbac<MMDDHHmm>; they can't be deleted, so the roleCleanup fixture deactivates them afterwards
// (a role still held by an active user can't be deactivated, so request roleCleanup before userCleanup: users go first).

test.use({ viewport: rolesTall });
test.setTimeout(600_000);

const COMPANY_READ: PermissionMatrix = { Companies: ['List', 'View'] };
const NOT_PERMITTED = /not permitted|access denied|not authori[sz]ed|forbidden|no access|permission/i;

/** Gives the Viewer test account exactly `roles`, signs in as that user, runs `body`, then restores the account. */
async function asRoleUser(page: Page, browser: Browser, roles: string[], body: (p: Page) => Promise<void>) {
  await withRoles(page, 'viewer', roles, async ({ refused }) => {
    expect(refused ?? '', `[${roles.join(', ')}] can be assigned`).toBe('');
    const session = await openAsRole(browser, 'viewer');
    try {
      await body(session.page);
    } finally {
      await session.close();
    }
  });
}

/** Creates a custom role as Admin and returns its name. */
async function newRole(page: Page, permissions: PermissionMatrix, purpose = 'rbac') {
  const rp = new RolesPage(page);
  const name = newRoleName(purpose);
  await rp.openRoles();
  await rp.create({ name, description: `SL-005 automation (${Object.keys(permissions).join(', ')})`, permissions });
  return name;
}

/** The Maintenance page a custom-role user lands on, with the Companies tab loaded. */
async function companiesOf(p: Page) {
  const app = new AppShell(p);
  await expect(app.menu('Maintenance')).toBeVisible({ timeout: 30_000 });
  if (!/\/maintenance/.test(p.url())) await app.goTo('Maintenance', /\/maintenance/);
  await new CompanyPage(p).showCompaniesTab();
  await p.waitForTimeout(2000);
}

/** Saves a screenshot of the role user's page in the test's output folder and attaches it to the result. */
async function shot(p: Page, name: string) {
  const path = test.info().outputPath(name + '.png');
  await p.screenshot({ path });
  await test.info().attach(name, { path, contentType: 'image/png' });
}

/** The "access denied" style message on screen (it may sit in an accessibility label rather than in text), or ''. */
async function notPermittedMessage(p: Page) {
  const texts = await new RolesPage(p).messages();
  return texts.find((t) => NOT_PERMITTED.test(t)) ?? '';
}

/** Names of the Actions menu of the first company row. */
async function firstCompanyActions(p: Page) {
  await p.getByRole('row').filter({ has: p.getByRole('button', { name: 'Actions' }) }).first().getByRole('button', { name: 'Actions' }).click();
  const items = p.getByRole('menuitem');
  await expect(items.first()).toBeVisible();
  await p.waitForTimeout(800);
  const names = await items.evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()));
  await p.keyboard.press('Escape');
  return names;
}

test.describe('Role Management', () => {
  test('TC-294 Verify Role Management lists all roles with type, users and status', async ({ page, roleCleanup }) => {
    const name = await newRole(page, COMPANY_READ); // make sure at least one Custom role is listed
    const rp = new RolesPage(page);
    await rp.openRoles();
    // The Roles table on Settings > Users & Roles (headers are shown in capitals, e.g. "USERS").
    const headers = (await rp.headers()).map((h) => h.toLowerCase());
    for (const h of ['Role', 'Type', 'Users', 'Status']) expect.soft(headers, `column ${h}`).toContain(h.toLowerCase());
    for (const role of SYSTEM_ROLES) {
      const info = await rp.rowInfo(role);
      expect.soft(Number.isInteger(info.users), `${role} shows its number of users`).toBe(true);
      expect.soft(info.type, `${role} behaves as a System role (View only)`).toBe('System');
    }
    expect(await rp.rowInfo(name)).toEqual({ type: 'Custom', users: 0, status: 'Active' });
  });

  test('TC-295 Verify System roles cannot be edited or deactivated', async ({ page }) => {
    const rp = new RolesPage(page);
    await rp.openRoles();
    // Each row's actions are in its Actions menu: Edit and Deactivate must be absent or disabled for a System role.
    for (const role of SYSTEM_ROLES) {
      const actions = await rp.actions(role);
      expect.soft(actions, `${role} can be viewed`).toContain('View');
      for (const action of ['Edit', 'Deactivate']) {
        if (!actions.includes(action)) continue;
        await (await rp.showRow(role)).getByRole('button', { name: 'Actions' }).click();
        await expect.soft(page.getByRole('menuitem', { name: action, exact: true }), `${role}: ${action} is disabled`).toBeDisabled();
        await page.keyboard.press('Escape');
        await page.waitForTimeout(500);
      }
    }
    await rp.view('Admin');
    await expect.soft(rp.dialog.getByText(/System roles are locked/), 'the System role dialog says it is locked').toBeVisible();
    await expect(rp.dialog.getByRole('button', { name: 'Save', exact: true }), 'the System role dialog is read-only (no Save)').toHaveCount(0);
    await expect.soft(rp.dialog.getByRole('textbox', { name: 'Name *' }), 'the System role name cannot be edited').toHaveCount(0);
    await rp.closeDialog();
  });
});

test.describe('Custom roles', () => {
  test('TC-296 Verify a custom role cannot be saved without a name', async ({ page, roleCleanup }) => {
    const rp = new RolesPage(page);
    await rp.openRoles();
    const countText = async () => ((await rp.section.getAttribute('aria-label')) ?? '').match(/of (\d+) items/)?.[1] ?? '';
    const before = await countText();
    await rp.fillNew({ description: 'SL-005 automation, no name', permissions: { Companies: ['List'] } });
    await rp.save();
    await page.waitForTimeout(2000);
    await expect(page.getByText('Required', { exact: true }), 'Name shows "Required"').toBeVisible();
    await expect(rp.nameField, 'the role is not saved (still on the Add role page)').toBeVisible();
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await rp.waitForList();
    expect(await countText(), 'no new role is listed').toBe(before);
  });

  test('TC-297 Verify a custom role can be saved with a name and no description', async ({ page, roleCleanup }) => {
    const rp = new RolesPage(page);
    const name = newRoleName();
    await rp.openRoles();
    await rp.create({ name, permissions: COMPANY_READ });
    expect(await rp.rowInfo(name)).toEqual({ type: 'Custom', users: 0, status: 'Active' });
  });

  test('TC-298 Verify a custom role grants only the ticked module actions', async ({ page, roleCleanup }) => {
    const name = await newRole(page, { Companies: ['List', 'View', 'Add'] });
    expect(await new RolesPage(page).granted(name)).toEqual({ Companies: ['Add', 'List', 'View'] });
  });

  test('TC-299 Verify a user with a custom role can perform only the ticked actions', async ({ page, browser, roleCleanup }) => {
    const name = await newRole(page, COMPANY_READ);
    await asRoleUser(page, browser, [name], async (p) => {
      await companiesOf(p);
      expect.soft(await new CompanyPage(p).canAddCompany(), 'no adding a company without Companies Add').toBe(false);
      const actions = await firstCompanyActions(p);
      expect.soft(actions, 'company details can be viewed').toContain('View');
      expect.soft(actions, 'no Edit without company:change').not.toContain('Edit');
      expect.soft(actions, 'no Deactivate without company:change').not.toContain('Deactivate');
      const screens = await new AppShell(p).managementScreens();
      expect.soft(screens.users, 'User Management (Users table) is not shown').toBe(false);
      expect.soft(screens.roles, 'Role Management (Roles table) is not shown').toBe(false);
    });
  });

  test('TC-300 Verify a custom role can be assigned to any user', async ({ page, roleCleanup, userCleanup }) => {
    const name = await newRole(page, COMPANY_READ);
    const up = new UsersPage(page);
    // User, then the custom role added; Viewer, then the custom role; only the custom role. Roles are changed on the
    // active account (no deactivation needed).
    const users = [
      { data: newUserData({ roles: ['User'] }, 'rbacusr'), add: ['User', name] },
      { data: newUserData({ roles: ['Viewer'] }, 'rbacview'), add: ['Viewer', name] },
      { data: newUserData({ roles: [name] }, 'rbaconly'), add: [] as string[] },
    ];
    await up.openUsers();
    for (const u of users) {
      await up.create(u.data);
      if (u.add.length) {
        await up.search(u.data.email);
        await up.edit(u.data.email, { roles: u.add });
      }
      const listed = listedRoles(await listedRow(page, { email: u.data.email }), u.data.email);
      expect.soft(listed, `${u.data.email} lists the custom role`).toContain(name);
    }
  });

  test('TC-301 Verify an action not granted by any role is blocked with a message', async ({ page, browser, roleCleanup }) => {
    const name = await newRole(page, COMPANY_READ);
    await asRoleUser(page, browser, [name], async (p) => {
      await companiesOf(p);
      // Stockholders: no stockholder permission at all.
      const tab = p.getByRole('button', { name: 'Stockholders', exact: true });
      if (await tab.isVisible()) {
        await tab.click();
        await p.waitForTimeout(4000);
        expect.soft(await notPermittedMessage(p), 'Stockholders: a "not permitted" message is shown').not.toBe('');
        expect.soft(await new StockholdersPage(p).canAddStockholder(), 'no Add stockholder').toBe(false);
        await expect.soft(p.getByRole('row').filter({ has: p.getByRole('button', { name: 'Actions' }) }), 'no stockholder data is shown').toHaveCount(0);
        await shot(p, 'role-user-stockholders');
      }
      // User Management by direct URL.
      await p.goto('/settings/users');
      await enableFlutterSemantics(p);
      await p.waitForTimeout(4000);
      await shot(p, 'role-user-settings-users');
      await expect.soft(p.getByRole('button', { name: 'Add a user' }), 'no user management').toBeHidden();
      await expect.soft(p.getByText('virgelio.santos_actionlabs@aboitizpower.com'), 'no user data is shown').toBeHidden();
      expect.soft(await notPermittedMessage(p), `User Management by URL: a "not permitted" message is shown (landed on ${p.url()} without one)`).not.toBe('');
    });
  });

  test('TC-302 Verify a custom role with only list and view on roles cannot change roles', async ({ page, browser, roleCleanup }) => {
    const name = await newRole(page, { 'Role Management': ['List', 'View'] });
    await asRoleUser(page, browser, [name], async (p) => {
      const rp = new RolesPage(p);
      const screens = await rp.managementScreens();
      await shot(p, 'role-user-role-management');
      expect(screens.roles, 'Role Management (Roles table on Settings > Users & Roles) is offered with role:list').toBe(true);
      expect.soft(screens.addRole, 'no Add role without role:add').toBe(false);
      const actions = await rp.actions(name);
      expect.soft(actions, 'the role can be viewed').toContain('View');
      expect.soft(actions, 'no Edit without role:change').not.toContain('Edit');
      expect.soft(actions, 'no Deactivate without role:change').not.toContain('Deactivate');
    });
  });

  test('TC-548 Verify a custom role held by active users cannot be deactivated', async ({ page, roleCleanup }) => {
    const name = await newRole(page, COMPANY_READ);
    await withRoles(page, 'viewer', [name], async ({ refused }) => {
      expect(refused ?? '', 'the custom role can be assigned').toBe('');
      const rp = new RolesPage(page);
      await rp.openRoles();
      expect(await rp.rowInfo(name), 'the role is held by one active user').toMatchObject({ users: 1, status: 'Active' });
      const problem = await rp.deactivate(name);
      expect(problem, 'deactivating a role held by an active user is blocked (SL-005 AC17, STS-135)').not.toBe('');
      expect.soft(problem, 'the message says the role is held by active user(s)').toMatch(/held by \d+ active user/i);
      expect((await rp.rowInfo(name)).status, 'the role stays Active').toBe('Active');
    });
  });

  test('TC-549 Verify a custom role with no active users can be deactivated', async ({ page, roleCleanup }) => {
    const name = await newRole(page, COMPANY_READ);
    const rp = new RolesPage(page);
    await rp.openRoles();
    expect(await rp.rowInfo(name), 'the new role has no users').toMatchObject({ users: 0, status: 'Active' });
    expect(await rp.deactivate(name), 'a role with no active users can be deactivated').toBe('');
    expect((await rp.rowInfo(name)).status).toBe('Inactive');
  });

  test('TC-550 Verify a custom role can be saved together with any system role', async ({ page, roleCleanup, userCleanup }) => {
    // The role combination rules apply to system roles only (SL-005 AC13).
    const name = await newRole(page, COMPANY_READ);
    const up = new UsersPage(page);
    const starts: RoleName[][] = [['Admin', 'Second Level Approver'], ['User'], ['First Level Approver']];
    for (const start of starts) {
      const u = newUserData({ roles: start }, 'rbaccmb');
      await up.openUsers();
      await up.create(u);
      const wanted = [...start, name];
      expect.soft(await up.trySaveRoles(u.email, wanted), `${start.join(' + ')} + the custom role is saved (no combination error)`).toBe('');
      expect.soft(listedRoles(await listedRow(page, { email: u.email }), u.email).sort(), `${u.email} lists the custom role with its system roles`).toEqual([...wanted].sort());
    }
  });

  test('TC-551 Verify a custom role together with a system role gives the combined actions of both', async ({ page, browser, roleCleanup }) => {
    const name = await newRole(page, { Stockholders: ['List', 'View', 'Add'] });
    await asRoleUser(page, browser, ['Viewer', name], async (p) => {
      await companiesOf(p);
      expect.soft(await new CompanyPage(p).canAddCompany(), 'Viewer: Companies are view-only (no adding a company)').toBe(false);
      const actions = await firstCompanyActions(p);
      expect.soft(actions, 'Viewer: no Edit on companies').not.toContain('Edit');
      await p.getByRole('button', { name: 'Stockholders', exact: true }).click();
      await expect(p.getByText(/Loading stockholders/)).toBeHidden({ timeout: 90_000 });
      await shot(p, 'role-user-stockholders');
      await expect.soft(p.getByRole('group', { name: /^All stockholders/ }), 'custom role: stockholders are listed').toBeVisible({ timeout: 30_000 });
      await p.waitForTimeout(2000);
      expect.soft(await new StockholdersPage(p).canAddStockholder(), 'custom role: Add stockholder').toBe(true);
      const screens = await new AppShell(p).managementScreens();
      expect.soft(screens.users, 'no User Management (Users table)').toBe(false);
      expect.soft(screens.roles, 'no Role Management (Roles table)').toBe(false);
    });
  });

  test('TC-305 Verify changing a custom role applies to every user assigned to it', async ({ page, browser, roleCleanup }) => {
    const name = await newRole(page, COMPANY_READ);
    await withRoles(page, 'viewer', [name], async ({ refused }) => {
      expect(refused ?? '', 'the custom role can be assigned').toBe('');
      const signIn = async (check: (p: Page) => Promise<void>) => {
        const session = await openAsRole(browser, 'viewer');
        try {
          await companiesOf(session.page);
          await check(session.page);
        } finally {
          await session.close();
        }
      };
      await signIn(async (p) => expect(await new CompanyPage(p).canAddCompany(), 'before: a company cannot be added').toBe(false));
      const rp = new RolesPage(page);
      await rp.openRoles();
      await rp.editPermissions(name, { Companies: ['Add'] });
      expect(await rp.granted(name), 'company:add is now ticked').toEqual({ Companies: ['Add', 'List', 'View'] });
      await signIn(async (p) => expect(await new CompanyPage(p).canAddCompany(), 'after: a company can be added').toBe(true));
    });
  });

  // User + Viewer is an allowed system role pair (SL-005 AC7); Viewer adds nothing beyond User.
  test('TC-290 Verify User + Viewer roles can be saved together and give the union of their rights', async ({ page, browser }) => {
    await asRoleUser(page, browser, ['User', 'Viewer'], async (p) => {
      await companiesOf(p);
      expect.soft(await new CompanyPage(p).canAddCompany(), 'User role: a company can be added').toBe(true);
      await p.getByRole('button', { name: 'Stockholders', exact: true }).click();
      await expect(p.getByText(/Loading stockholders/)).toBeHidden({ timeout: 90_000 });
      await shot(p, 'role-user-stockholders');
      await expect.soft(p.getByRole('group', { name: /^All stockholders/ }), 'stockholders are listed').toBeVisible({ timeout: 30_000 });
      await p.waitForTimeout(2000);
      expect.soft(await new StockholdersPage(p).canAddStockholder(), 'User role: Add stockholder').toBe(true);
      const screens = await new AppShell(p).managementScreens();
      expect.soft(screens.users, 'no User Management (Users table)').toBe(false);
      expect.soft(screens.roles, 'no Role Management (Roles table)').toBe(false);
    });
  });
});

test.describe('Own role assignments', () => {
  test('TC-304 Verify an Admin cannot change their own role assignments', async ({ page }) => {
    const up = new UsersPage(page);
    await up.openUsers();
    // The signed-in user's name is shown in the header; their record is the row with exactly that name.
    const me = (await up.signedInUser()).name;
    expect(me, 'signed-in user name in the header').not.toBe('');
    await up.search(me);
    // Several records can share the name; the own record is the one whose Deactivate is replaced by "You cannot deactivate your own account".
    const row = page.getByRole('row').filter({ has: page.getByRole('button', { name: /cannot deactivate your own account/i }) });
    await expect(row, `the own user record ("${me}") is listed`).toHaveCount(1);
    const email = ((await row.getAttribute('aria-label')) ?? (await row.innerText())).match(/\S+@\S+?\.com/)?.[0] ?? '';
    const before = listedRoles(await listedRow(page, { email }), email);
    expect(before, 'own record holds Admin').toContain('Admin');

    await up.search(email);
    await up.rowAction(email, 'Edit');
    await expect(up.roleCheckbox('Admin')).toBeVisible();
    await page.waitForTimeout(2500); // current roles are filled in after the dialog opens
    // Never risk the Admin role: only toggle Viewer (added, or removed when the account already holds it), and only when
    // Admin is shown ticked.
    if ((await up.roleCheckbox('Admin').getAttribute('aria-checked')) !== 'true') {
      await up.cancelDialog();
      throw new Error('Own Edit dialog does not show Admin ticked; not saving anything');
    }
    const hadViewer = (await up.roleCheckbox('Viewer').getAttribute('aria-checked')) === 'true';
    let saved = false;
    let body = '';
    if (await up.roleCheckbox('Viewer').isDisabled()) {
      // The own record's role checkboxes are disabled (seen 2026-10-31): the change cannot be made at all.
      test.info().annotations.push({ type: 'note', description: 'Own Edit dialog: the Viewer role checkbox is disabled, so the own roles cannot be changed.' });
      await up.cancelDialog();
    } else {
      const response = page.waitForResponse((r) => /\/api\/users\/\d+$/.test(r.url()) && r.request().method() === 'PUT', { timeout: 15_000 }).catch(() => null);
      await up.roleCheckbox('Viewer').click();
      await up.save();
      const res = await response;
      await page.waitForTimeout(2000);
      saved = !!res && res.ok();
      body = res ? await res.text().catch(() => '') : '';
      if (await up.dialog.isVisible()) await up.cancelDialog();
    }

    if (saved) {
      // Not blocked: put Viewer back as it was (Admin stays ticked) before failing.
      await up.search(email);
      await up.rowAction(email, 'Edit');
      await expect(up.roleCheckbox('Admin')).toBeVisible();
      await page.waitForTimeout(2500);
      const hasViewer = (await up.roleCheckbox('Viewer').getAttribute('aria-checked')) === 'true';
      if (hasViewer !== hadViewer && (await up.roleCheckbox('Admin').getAttribute('aria-checked')) === 'true') {
        await up.roleCheckbox('Viewer').click();
        await up.save();
        await expect(up.dialog).toBeHidden({ timeout: 15_000 });
      } else {
        await up.cancelDialog();
      }
    }
    const after = listedRoles(await listedRow(page, { email }), email);
    expect(saved, `changing own roles must be blocked (the app saved it${saved ? `; roles now restored to [${after.join(', ')}]` : ''})`).toBe(false);
    expect.soft(body, 'refused because it is the own record, not for another reason').not.toMatch(/sod_conflict/);
    // Role changes on active accounts are allowed (AC8), so a refusal mentioning deactivation is not the own-record block (AC18).
    expect.soft(body, 'refused because it is the own record, not with a deactivation message').not.toMatch(/deactivat/i);
    expect(after.sort(), 'own roles are unchanged').toEqual(before.sort());
  });
});
