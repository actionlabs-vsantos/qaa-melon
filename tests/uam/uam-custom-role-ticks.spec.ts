import { test, expect } from '../fixtures';
import { Browser, Page } from '@playwright/test';
import { RolesPage } from '../pages/RolesPage';
import { RoleAction, RoleModule, PermissionMatrix, SYSTEM_ROLES, actionBox, openModule, presetOf, rolesTall, can } from '../helpers/rolePermissions';
import { withRoles } from '../helpers/rotateRoles';
import { openAsRole } from '../helpers/roles';
import { TEST_USERS } from '../helpers/testUsers';
import { PROBE, CATALOG, MODULE_SIGHT, asProbe, blocked, customRole, expectModuleMatches, note, shot } from './framework';

// UAM-001..089 (🔐 Access tab): custom role ticks. UAM-001..076 = one case per module and action: a custom role that
// ticks only that action (with List and View) is given ALONE to the probe account, and the probe must get exactly
// those actions on that module and nothing on another one. UAM-077..089 = how the ticks behave (presets, edits, union).
// Test roles are named uam<MMDDHHmm>ss and deactivated afterwards (roleCleanup).

test.use({ viewport: rolesTall });
test.setTimeout(15 * 60_000);

type Fx = { page: Page; browser: Browser; roleCleanup: void };

/** The role of a "no access" case still needs one tick to be saved: a module far from the one under test. */
const filler = (m: RoleModule): RoleModule => (m === 'Audit Logs' ? 'Reports' : 'Audit Logs');

/** A tick case: a custom role with `ticked` on `module`, alone on the probe account. */
// roleCleanup must be destructured: Playwright sets up only the fixtures a test function names.
const tick = (module: RoleModule, ticked: RoleAction[]) => async ({ page, browser, roleCleanup }: Fx) => {
  void roleCleanup;
  const permissions: PermissionMatrix = ticked.length ? { [module]: ticked } : { [filler(module)]: ['List'] };
  const role = await customRole(page, permissions);
  let unchecked: string[] = [];
  await asProbe(page, browser, [role], async (p) => {
    unchecked = await expectModuleMatches(p, module, ticked, CATALOG[module]);
  });
  if (unchecked.length) blocked(`${module}: ${unchecked.join(', ')} ticked, but the screens gave no way to see it (no data listed, or no screen check yet); every other check ran: confirm these by hand`);
};

// ---------------------------------------------------------------- UAM-001..076: one module action at a time

test('UAM-001 Companies - List tick grants List and nothing more', tick('Companies', ['List']));
test('UAM-002 Companies - View tick grants View (with List) and nothing more', tick('Companies', ['List', 'View']));
test('UAM-003 Companies - Add tick grants Add (with List + View) and nothing more', tick('Companies', ['List', 'View', 'Add']));
test('UAM-004 Companies - Edit tick grants Edit (with List + View) and nothing more', tick('Companies', ['List', 'View', 'Edit']));
test('UAM-005 Companies - no tick blocks the module', tick('Companies', []));
test('UAM-006 Stockholders - List tick grants List and nothing more', tick('Stockholders', ['List']));
test('UAM-007 Stockholders - View tick grants View (with List) and nothing more', tick('Stockholders', ['List', 'View']));
test('UAM-008 Stockholders - Add tick grants Add (with List + View) and nothing more', tick('Stockholders', ['List', 'View', 'Add']));
test('UAM-009 Stockholders - Edit tick grants Edit (with List + View) and nothing more', tick('Stockholders', ['List', 'View', 'Edit']));
test('UAM-010 Stockholders - View PII (Unmasked TIN) tick grants View PII (Unmasked TIN) (with List + View) and nothing more', tick('Stockholders', ['List', 'View', 'View PII (Unmasked TIN)']));
test('UAM-011 Stockholders - no tick blocks the module', tick('Stockholders', []));
test('UAM-012 Share Classes - List tick grants List and nothing more', tick('Share Classes', ['List']));
test('UAM-013 Share Classes - View tick grants View (with List) and nothing more', tick('Share Classes', ['List', 'View']));
test('UAM-014 Share Classes - Add tick grants Add (with List + View) and nothing more', tick('Share Classes', ['List', 'View', 'Add']));
test('UAM-015 Share Classes - Edit tick grants Edit (with List + View) and nothing more', tick('Share Classes', ['List', 'View', 'Edit']));
test('UAM-016 Share Classes - no tick blocks the module', tick('Share Classes', []));
test('UAM-017 Stock Types - List tick grants List and nothing more', tick('Stock Types', ['List']));
test('UAM-018 Stock Types - View tick grants View (with List) and nothing more', tick('Stock Types', ['List', 'View']));
test('UAM-019 Stock Types - Add tick grants Add (with List + View) and nothing more', tick('Stock Types', ['List', 'View', 'Add']));
test('UAM-020 Stock Types - Edit tick grants Edit (with List + View) and nothing more', tick('Stock Types', ['List', 'View', 'Edit']));
test('UAM-021 Stock Types - no tick blocks the module', tick('Stock Types', []));
test('UAM-022 Configuration - List tick grants List and nothing more', tick('Configuration', ['List']));
test('UAM-023 Configuration - View tick grants View (with List) and nothing more', tick('Configuration', ['List', 'View']));
test('UAM-024 Configuration - Add tick grants Add (with List + View) and nothing more', tick('Configuration', ['List', 'View', 'Add']));
test('UAM-025 Configuration - Edit tick grants Edit (with List + View) and nothing more', tick('Configuration', ['List', 'View', 'Edit']));
test('UAM-026 Configuration - no tick blocks the module', tick('Configuration', []));
test('UAM-027 Certificates - List tick grants List and nothing more', tick('Certificates', ['List']));
test('UAM-028 Certificates - View tick grants View (with List) and nothing more', tick('Certificates', ['List', 'View']));
test('UAM-029 Certificates - Add tick grants Add (with List + View) and nothing more', tick('Certificates', ['List', 'View', 'Add']));
test('UAM-030 Certificates - Edit tick grants Edit (with List + View) and nothing more', tick('Certificates', ['List', 'View', 'Edit']));
test('UAM-031 Certificates - no tick blocks the module', tick('Certificates', []));
test('UAM-032 Subscriptions - List tick grants List and nothing more', tick('Subscriptions', ['List']));
test('UAM-033 Subscriptions - View tick grants View (with List) and nothing more', tick('Subscriptions', ['List', 'View']));
test('UAM-034 Subscriptions - Add tick grants Add (with List + View) and nothing more', tick('Subscriptions', ['List', 'View', 'Add']));
test('UAM-035 Subscriptions - Edit tick grants Edit (with List + View) and nothing more', tick('Subscriptions', ['List', 'View', 'Edit']));
test('UAM-036 Subscriptions - Post tick grants Post (with List + View) and nothing more', tick('Subscriptions', ['List', 'View', 'Post']));
test('UAM-037 Subscriptions - Approve (Level 1) tick grants Approve (Level 1) (with List + View) and nothing more', tick('Subscriptions', ['List', 'View', 'Approve (Level 1)']));
test('UAM-038 Subscriptions - Approve (Level 2) tick grants Approve (Level 2) (with List + View) and nothing more', tick('Subscriptions', ['List', 'View', 'Approve (Level 2)']));
test('UAM-039 Subscriptions - no tick blocks the module', tick('Subscriptions', []));
test('UAM-040 Transactions - List tick grants List and nothing more', tick('Transactions', ['List']));
test('UAM-041 Transactions - View tick grants View (with List) and nothing more', tick('Transactions', ['List', 'View']));
test('UAM-042 Transactions - Add tick grants Add (with List + View) and nothing more', tick('Transactions', ['List', 'View', 'Add']));
test('UAM-043 Transactions - Edit tick grants Edit (with List + View) and nothing more', tick('Transactions', ['List', 'View', 'Edit']));
test('UAM-044 Transactions - Post tick grants Post (with List + View) and nothing more', tick('Transactions', ['List', 'View', 'Post']));
test('UAM-045 Transactions - Approve (Level 1) tick grants Approve (Level 1) (with List + View) and nothing more', tick('Transactions', ['List', 'View', 'Approve (Level 1)']));
test('UAM-046 Transactions - Approve (Level 2) tick grants Approve (Level 2) (with List + View) and nothing more', tick('Transactions', ['List', 'View', 'Approve (Level 2)']));
test('UAM-047 Transactions - Approve Exception tick grants Approve Exception (with List + View) and nothing more', tick('Transactions', ['List', 'View', 'Approve Exception']));
test('UAM-048 Transactions - no tick blocks the module', tick('Transactions', []));
test('UAM-049 Stock Payments - List tick grants List and nothing more', tick('Stock Payments', ['List']));
test('UAM-050 Stock Payments - View tick grants View (with List) and nothing more', tick('Stock Payments', ['List', 'View']));
test('UAM-051 Stock Payments - Add tick grants Add (with List + View) and nothing more', tick('Stock Payments', ['List', 'View', 'Add']));
test('UAM-052 Stock Payments - Edit tick grants Edit (with List + View) and nothing more', tick('Stock Payments', ['List', 'View', 'Edit']));
test('UAM-053 Stock Payments - no tick blocks the module', tick('Stock Payments', []));
test('UAM-054 Amendment - List tick grants List and nothing more', tick('Amendment', ['List']));
test('UAM-055 Amendment - View tick grants View (with List) and nothing more', tick('Amendment', ['List', 'View']));
test('UAM-056 Amendment - Add tick grants Add (with List + View) and nothing more', tick('Amendment', ['List', 'View', 'Add']));
test('UAM-057 Amendment - Change tick grants Change (with List + View) and nothing more', tick('Amendment', ['List', 'View', 'Change']));
test('UAM-058 Amendment - Post tick grants Post (with List + View) and nothing more', tick('Amendment', ['List', 'View', 'Post']));
test('UAM-059 Amendment - no tick blocks the module', tick('Amendment', []));
test('UAM-060 Reports - List tick grants List and nothing more', tick('Reports', ['List']));
test('UAM-061 Reports - View tick grants View (with List) and nothing more', tick('Reports', ['List', 'View']));
test('UAM-062 Reports - Generate tick grants Generate (with List + View) and nothing more', tick('Reports', ['List', 'View', 'Generate']));
test('UAM-063 Reports - no tick blocks the module', tick('Reports', []));
test('UAM-064 Audit Logs - List tick grants List and nothing more', tick('Audit Logs', ['List']));
test('UAM-065 Audit Logs - View tick grants View (with List) and nothing more', tick('Audit Logs', ['List', 'View']));
test('UAM-066 Audit Logs - no tick blocks the module', tick('Audit Logs', []));
test('UAM-067 User Management - List tick grants List and nothing more', tick('User Management', ['List']));
test('UAM-068 User Management - View tick grants View (with List) and nothing more', tick('User Management', ['List', 'View']));
test('UAM-069 User Management - Add tick grants Add (with List + View) and nothing more', tick('User Management', ['List', 'View', 'Add']));
test('UAM-070 User Management - Edit tick grants Edit (with List + View) and nothing more', tick('User Management', ['List', 'View', 'Edit']));
test('UAM-071 User Management - no tick blocks the module', tick('User Management', []));
test('UAM-072 Role Management - List tick grants List and nothing more', tick('Role Management', ['List']));
test('UAM-073 Role Management - View tick grants View (with List) and nothing more', tick('Role Management', ['List', 'View']));
test('UAM-074 Role Management - Add tick grants Add (with List + View) and nothing more', tick('Role Management', ['List', 'View', 'Add']));
test('UAM-075 Role Management - Edit tick grants Edit (with List + View) and nothing more', tick('Role Management', ['List', 'View', 'Edit']));
test('UAM-076 Role Management - no tick blocks the module', tick('Role Management', []));

// ---------------------------------------------------------------- UAM-077..089: how ticks behave

/** Opens Add role with a name and the Companies module open, without saving. */
async function newRoleOnCompanies(page: Page) {
  const rp = new RolesPage(page);
  await rp.openRoles();
  await rp.fillNew({ name: `uamp${Date.now() % 1e8}` });
  await openModule(page, 'Companies');
  return rp;
}

/** Picks an access preset for the open module; blocks when the dialog offers no such control. */
async function choosePreset(page: Page, preset: 'Full Access' | 'View Only' | 'No Access') {
  const control = page.getByRole('button', { name: new RegExp(`^${preset}$`, 'i') }).or(page.getByRole('radio', { name: new RegExp(`^${preset}`, 'i') })).or(page.getByRole('menuitem', { name: new RegExp(`^${preset}`, 'i') })).first();
  if (!(await control.isVisible().catch(() => false))) {
    const opener = page.getByRole('button', { name: /Access preset/i }).first();
    if (await opener.isVisible().catch(() => false)) await opener.click();
  }
  if (!(await control.isVisible().catch(() => false))) blocked(`The role panel shows no "${preset}" access preset control for Companies (seen 2026-10-30; may be gone in the redesigned panel)`);
  await control.click();
  await page.waitForTimeout(800);
}

async function ticked(page: Page, module: RoleModule) {
  const out: RoleAction[] = [];
  for (const a of CATALOG[module]) if ((await actionBox(page, a).getAttribute('aria-checked').catch(() => null)) === 'true') out.push(a);
  return out;
}

test('UAM-077 Access preset Full Access ticks every action of a module', async ({ page }) => {
  const rp = await newRoleOnCompanies(page);
  await choosePreset(page, 'Full Access');
  expect(await ticked(page, 'Companies')).toEqual(CATALOG.Companies);
  await shot(page, 'full-access');
  await rp.closeDialog();
});

test('UAM-078 Access preset View Only ticks only List and View', async ({ page }) => {
  const rp = await newRoleOnCompanies(page);
  await choosePreset(page, 'View Only');
  expect((await ticked(page, 'Companies')).sort()).toEqual(['List', 'View']);
  await rp.closeDialog();
});

test('UAM-079 Access preset No Access clears every tick of a module', async ({ page }) => {
  const rp = await newRoleOnCompanies(page);
  await rp.toggle({ Companies: ['List', 'View'] });
  await choosePreset(page, 'No Access');
  expect(await ticked(page, 'Companies')).toEqual([]);
  await rp.closeDialog();
});

test('UAM-080 Preset shows Custom (n/m) matching the ticked count', async ({ page }) => {
  const rp = await newRoleOnCompanies(page);
  await rp.toggle({ Companies: ['List', 'View'] });
  const preset = await presetOf(page, 'Companies');
  // Since 2026-11-27 the module header lists the ticked actions instead of "Custom (n/m)": both say 2 of 4.
  expect(preset, 'Companies header after ticking List and View').toMatch(/Custom \(2\/4\)|^(List, View|View, List)$/);
  await rp.closeDialog();
});

test('UAM-081 Unticking an action and saving removes it from the user at next sign-in', async ({ page, browser, roleCleanup }) => {
  const role = await customRole(page, { Companies: ['List', 'View', 'Add'] });
  await asProbe(page, browser, [role], async (p) => {
    expect.soft((await MODULE_SIGHT.Companies(p)).Add, 'before: Add a record offered').toBe(true);
  });
  await new RolesPage(page).editPermissions(role, { Companies: ['Add'] });
  await asProbe(page, browser, [role], async (p) => {
    expect((await MODULE_SIGHT.Companies(p)).Add, 'after unticking Add and signing in again: no Add a record').toBe(false);
  });
});

test('UAM-082 Ticking an extra action and saving adds it to the user at next sign-in', async ({ page, browser, roleCleanup }) => {
  const role = await customRole(page, { Companies: ['List', 'View'] });
  await asProbe(page, browser, [role], async (p) => {
    expect.soft((await MODULE_SIGHT.Companies(p)).Add, 'before: no Add a record').toBe(false);
  });
  await new RolesPage(page).editPermissions(role, { Companies: ['Add'] });
  await asProbe(page, browser, [role], async (p) => {
    expect((await MODULE_SIGHT.Companies(p)).Add, 'after ticking Add and signing in again: Add a record offered').toBe(true);
  });
});

test('UAM-083 Role edit applies to every user holding the custom role', async ({ page, browser, roleCleanup }) => {
  // Two holders: the probe (role alone) and the First Level Approver account (its own role + the custom role).
  const role = await customRole(page, { Stockholders: ['List', 'View'] });
  const approverRoles = [TEST_USERS.firstApprover.roleName];
  await withRoles(page, 'firstApprover', [...approverRoles, role], async ({ refused }) => {
    expect(refused ?? '', 'the custom role can be added to the approver account').toBe('');
    await new RolesPage(page).editPermissions(role, { Stockholders: ['Add'] });
    await asProbe(page, browser, [role], async (p) => {
      expect.soft((await MODULE_SIGHT.Stockholders(p)).Add, 'probe: Add a record after the edit').toBe(true);
    });
    const s = await openAsRole(browser, 'firstApprover');
    try {
      expect.soft((await MODULE_SIGHT.Stockholders(s.page)).Add, 'approver account: Add a record after the edit').toBe(true);
    } finally {
      await s.close();
    }
  });
});

test('UAM-084 Role with no tick at all cannot be saved or grants nothing', async ({ page, browser, roleCleanup }) => {
  const rp = new RolesPage(page);
  await rp.openRoles();
  const name = `uamnone${Date.now() % 1e6}`;
  await rp.fillNew({ name, description: 'UAM automation: no ticks' });
  await rp.save();
  await page.waitForTimeout(3000);
  if (await rp.permissionSearch.isVisible()) {
    note('The role with no tick was not saved (panel stayed open)');
    await shot(page, 'no-tick-refused');
    await rp.closeDialog();
    return;
  }
  note('The role with no tick was saved; checking it grants nothing');
  await asProbe(page, browser, [name], async (p) => {
    for (const m of ['Companies', 'Stockholders', 'User Management'] as RoleModule[]) {
      const s = await MODULE_SIGHT[m](p);
      expect.soft(s.listed && (s.Add || s.Edit), `${m}: nothing granted`).toBeFalsy();
    }
  });
});

test('UAM-085 Role name is required to save with ticks set', async ({ page }) => {
  const rp = new RolesPage(page);
  await rp.openRoles();
  await rp.fillNew({ permissions: { Companies: ['List'] } });
  await rp.save();
  await page.waitForTimeout(2500);
  await expect(rp.nameField, 'the panel stays open: the role is not saved without a name').toBeVisible();
  await shot(page, 'no-name');
  await rp.closeDialog();
});

test('UAM-086 Custom role plus a system role gives the combined ticks', async ({ page, browser, roleCleanup }) => {
  const role = await customRole(page, { Companies: ['List', 'View', 'Add'] });
  await asProbe(page, browser, ['Viewer', role], async (p) => {
    expect.soft((await MODULE_SIGHT.Companies(p)).Add, 'Companies Add (custom role)').toBe(true);
    const sh = await MODULE_SIGHT.Stockholders(p);
    expect.soft(sh.listed, 'Stockholders listed (Viewer)').toBe(true);
    expect.soft(sh.Add, 'Stockholders: no Add (neither role)').toBe(false);
  });
});

test('UAM-087 Two custom roles give the union of their ticks', async ({ page, browser, roleCleanup }) => {
  const a = await customRole(page, { Companies: ['List', 'View', 'Add'] });
  const b = await customRole(page, { Stockholders: ['List', 'View', 'Add'] });
  await asProbe(page, browser, [a, b], async (p) => {
    expect.soft((await MODULE_SIGHT.Companies(p)).Add, 'Companies Add (role A)').toBe(true);
    expect.soft((await MODULE_SIGHT.Stockholders(p)).Add, 'Stockholders Add (role B)').toBe(true);
  });
});

test('UAM-088 View dialog of a system role shows its ticks read-only', async ({ page }) => {
  const rp = new RolesPage(page);
  await rp.openRoles();
  for (const r of SYSTEM_ROLES) expect.soft(await rp.actions(r), `${r}: only View in its actions`).toEqual(['View']);
  await rp.view('Viewer');
  await expect.soft(rp.panel.getByRole('button', { name: 'Save', exact: true }), 'no Save on a system role').toHaveCount(0);
  await expect.soft(rp.panel.getByText(/locked/i).first(), '"System roles are locked"').toBeVisible();
  await shot(page, 'system-role-view');
  await rp.closeDialog();
});

test('UAM-089 Ticks of each system role match the System Role Access table', async ({ page }) => {
  // The STS-178 System Role Access table, as rules on the role grid ("cannot" = not ticked).
  const rp = new RolesPage(page);
  await rp.openRoles();
  const g: Record<string, PermissionMatrix> = {};
  for (const r of SYSTEM_ROLES) g[r] = await rp.granted(r);
  const rule = (role: string, module: RoleModule, action: RoleAction, want: boolean) =>
    expect.soft(can(g[role], module, action), `${role}: ${module} ${action} ${want ? 'granted' : 'not granted'}`).toBe(want);

  for (const m of ['User Management', 'Role Management'] as RoleModule[]) { rule('Admin', m, 'Add', true); rule('Admin', m, 'Edit', true); }
  for (const a of ['Add', 'Approve (Level 1)', 'Approve (Level 2)', 'Post'] as RoleAction[]) rule('Admin', 'Transactions', a, false);
  for (const m of ['Companies', 'Stockholders', 'Share Classes'] as RoleModule[]) rule('Admin', m, 'Add', false);

  rule('User', 'Transactions', 'Add', true);
  rule('User', 'Certificates', 'Add', true); // print
  for (const a of ['Approve (Level 1)', 'Approve (Level 2)', 'Post'] as RoleAction[]) rule('User', 'Transactions', a, false);
  rule('User', 'User Management', 'Add', false);

  rule('First Level Approver', 'Transactions', 'Approve (Level 1)', true);
  rule('First Level Approver', 'Transactions', 'Post', true);
  for (const a of ['Add', 'Approve (Level 2)'] as RoleAction[]) rule('First Level Approver', 'Transactions', a, false);
  rule('First Level Approver', 'Certificates', 'Add', false);
  rule('First Level Approver', 'User Management', 'Add', false);

  rule('Second Level Approver', 'Transactions', 'Approve (Level 2)', true);
  for (const a of ['Add', 'Post'] as RoleAction[]) rule('Second Level Approver', 'Transactions', a, false);
  rule('Second Level Approver', 'Certificates', 'Add', false);

  for (const [m, actions] of Object.entries(g.Viewer)) {
    const extra = actions!.filter((a) => a !== 'List' && a !== 'View');
    expect.soft(extra, `Viewer: ${m} only List / View`).toEqual([]);
  }
  await test.info().attach('system-role-grid.json', { body: JSON.stringify(g, null, 2), contentType: 'application/json' });
});
