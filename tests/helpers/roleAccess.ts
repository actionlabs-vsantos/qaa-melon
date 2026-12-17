import { Browser, Page, expect, test } from '@playwright/test';
import { AppShell, MenuItem } from '../pages/AppShell';
import { CompanyPage } from '../pages/CompanyPage';
import { RolesPage } from '../pages/RolesPage';
import { RoleName } from '../pages/UsersPage';
import { ShareClassesPage, StockholdersPage, StockTypesPage } from '../pages/MaintenancePage';
import { enableFlutterSemantics } from './flutter';
import { missingRoleMessage, openAsRole, Role, roleCredentials, TEST_USERS } from './roles';
import { withRoles } from './rotateRoles';

// Shared steps of the SL-005 system role access cases (role-access.spec.ts, role-permissions.spec.ts).
// Rights of several roles are merged, and "cannot" means the role does not grant the right, so every negative check runs
// on an account that holds only the role under test (SL-005 notes, confirmed by the tester 2026-10-22).

export const NOT_PERMITTED = /not permitted|access denied|not authori[sz]ed|forbidden|no access|permission/i;

/** The modules of the side menu. */
export const MODULES: MenuItem[] = ['Transactions', 'Maintenance', 'Inquiry', 'Reports', 'Settings'];

/** A system role and the test account that is given exactly that role. */
export const ACCOUNT_OF: Record<'User' | 'First Level Approver' | 'Second Level Approver' | 'Viewer', Role> = {
  User: 'user',
  'First Level Approver': 'firstApprover',
  'Second Level Approver': 'secondApprover',
  Viewer: 'viewer',
};

/**
 * Admin (`page`) gives the shared test account `account` exactly `roles` (on the active account), the test signs
 * in as it in a fresh browser and runs `body`; the account's own roles are always put back (withRoles).
 */
export async function asAccount(page: Page, browser: Browser, account: Role, roles: RoleName[], body: (p: Page) => Promise<void>) {
  test.skip(!roleCredentials(account), missingRoleMessage(account));
  await withRoles(page, account, roles, async ({ refused }) => {
    expect(refused ?? '', `[${roles.join(', ')}] can be assigned to the ${account} test account`).toBe('');
    const session = await openAsRole(browser, account);
    try {
      await body(session.page);
    } finally {
      await session.close();
    }
  });
}

/** "<role> role only": the role's own test account holds exactly that system role. */
export async function asRoleOnly(page: Page, browser: Browser, role: keyof typeof ACCOUNT_OF, body: (p: Page) => Promise<void>) {
  await asAccount(page, browser, ACCOUNT_OF[role], [role], body);
}

/** Saves a screenshot of the page in the test's output folder and attaches it to the result. */
export async function shot(p: Page, name: string) {
  const path = test.info().outputPath(name + '.png');
  await p.screenshot({ path });
  await test.info().attach(name, { path, contentType: 'image/png' });
}

/** The "not permitted" style message on screen (it may sit in an accessibility label rather than in text), or ''. */
export async function notPermittedMessage(p: Page) {
  return (await new RolesPage(p).messages()).find((t) => NOT_PERMITTED.test(t)) ?? '';
}

/** Waits until the app has loaded for the signed-in account (some menu is shown). */
export async function appLoaded(p: Page) {
  const app = new AppShell(p);
  await expect(app.menu('Maintenance').or(app.menu('Transactions')).or(app.menu('Settings')).first(), 'the app has loaded').toBeVisible({ timeout: 30_000 });
  return app;
}

/** Opens every module of the menu in turn: each is shown and opens without a "not permitted" message. */
export async function expectEveryModuleOpens(p: Page, who: string) {
  const app = await appLoaded(p);
  for (const module of MODULES) {
    await expect.soft(app.menu(module), `${who}: ${module} is in the menu`).toBeVisible();
    if (!(await app.menu(module).isVisible())) continue;
    await app.menu(module).click();
    await p.waitForTimeout(2500);
    expect.soft(await notPermittedMessage(p), `${who}: ${module} opens without a "not permitted" message`).toBe('');
  }
}

/** Names of the Actions menu of the first listed row, or null when the list has no rows. */
export async function firstRowActions(p: Page): Promise<string[] | null> {
  const rows = p.getByRole('row').filter({ has: p.getByRole('button', { name: 'Actions' }) });
  if ((await rows.count()) === 0) return null;
  await rows.first().getByRole('button', { name: 'Actions' }).click();
  const names = await new StockholdersPage(p).menuItemNames();
  await p.keyboard.press('Escape');
  return names;
}

/** Opens Maintenance on the Companies tab. */
export async function openMaintenance(p: Page) {
  const app = new AppShell(p);
  await app.open();
  await app.goTo('Maintenance', /\/maintenance/);
  await new CompanyPage(p).showCompaniesTab();
  await p.waitForTimeout(2000);
}

/**
 * Maintenance is view and list only for this account: Companies, Stockholders and Company Shares are listed, a record can
 * be viewed, and there is no Add, Edit or Deactivate.
 */
export async function expectMaintenanceViewOnly(p: Page, who: string) {
  const check = (actions: string[] | null, module: string) => {
    if (actions === null) return test.info().annotations.push({ type: 'note', description: `${who} ${module}: no rows listed, View / Edit / Deactivate not checked` });
    expect.soft(actions, `${who} ${module}: a record can be viewed`).toContain('View');
    for (const a of ['Edit', 'Deactivate', 'Delete']) expect.soft(actions, `${who} ${module}: no ${a}`).not.toContain(a);
  };

  await openMaintenance(p);
  expect.soft(await new CompanyPage(p).canAddCompany(), `${who} Companies: no adding a company`).toBe(false);
  check(await firstRowActions(p), 'Companies');

  const sp = new StockholdersPage(p);
  await p.getByRole('button', { name: 'Stockholders', exact: true }).click();
  await sp.waitForList();
  await p.waitForTimeout(2000);
  await expect.soft(sp.addButton, `${who} Stockholders: no Add a record`).toBeHidden();
  check(await firstRowActions(p), 'Stockholders');

  const shares = new ShareClassesPage(p);
  await p.getByRole('button', { name: 'Company Shares', exact: true }).click();
  await shares.waitForList();
  await p.waitForTimeout(2000);
  if (await shares.addButton.isVisible()) await expect.soft(shares.addButton, `${who} Company Shares: Add a record is disabled`).toBeDisabled();
  check(await firstRowActions(p), 'Company Shares');
  await shot(p, `${who}-maintenance`);
}

/** Settings master data (Stock Types) offers no Add or Edit to this account. */
export async function expectSettingsReadOnly(p: Page, who: string) {
  const types = new StockTypesPage(p);
  await types.openSettingsTab();
  await p.waitForTimeout(2500);
  await expect.soft(types.addButton, `${who} Stock Types: no Add`).toBeHidden();
  await expect.soft(p.getByRole('row').getByRole('button', { name: 'Edit' }), `${who} Stock Types: no Edit`).toHaveCount(0);
}

/** No Add transaction or Submit on Transactions (or no Transactions module at all). */
export async function expectNoSubmit(p: Page, who: string) {
  const app = await appLoaded(p);
  if (!(await app.menu('Transactions').isVisible())) {
    test.info().annotations.push({ type: 'note', description: `${who}: Transactions is not in the menu` });
    return;
  }
  await app.goTo('Transactions', /\/transactions/);
  await p.waitForTimeout(3000);
  await expect.soft(p.getByRole('button', { name: /^(Add transaction|Add transfer|Submit)/ }), `${who}: no Add transaction / Submit`).toHaveCount(0);
  await shot(p, `${who}-transactions`);
}

/** User Management and Role Management are not offered, and their URLs are refused with a "not permitted" message. */
export async function expectNoUserAndRoleManagement(p: Page, who: string) {
  const app = await appLoaded(p);
  const screens = await app.managementScreens();
  expect.soft(screens.users, `${who}: no User Management (Users table)`).toBe(false);
  expect.soft(screens.roles, `${who}: no Role Management (Roles table)`).toBe(false);
  expect.soft(screens.addUser || screens.addRole, `${who}: no Add user / Add role`).toBe(false);

  for (const url of ['/settings/users', '/settings/roles']) {
    await p.goto(url);
    await enableFlutterSemantics(p);
    await p.waitForTimeout(4000);
    await shot(p, `${who}${url.replace(/\//g, '-')}`);
    const where = `${who} opening ${url}`;
    await expect.soft(p.getByRole('button', { name: /^Add (a )?(user|role)$/ }), `${where}: no Add user / Add role`).toBeHidden();
    await expect.soft(p.getByText(TEST_USERS.user.stsEmail), `${where}: no user data is shown`).toBeHidden();
    await expect.soft(p.getByRole('group', { name: /^(Users People who can access|Roles What each role can do)/ }), `${where}: no Users or Roles table`).toHaveCount(0);
    expect.soft(await notPermittedMessage(p), `${where}: a message that access is not permitted is shown (landed on ${p.url()} without one)`).not.toBe('');
  }
}

/** The role codes of the signed-in account, as shown next to the user name in the header (e.g. ['ADMIN', 'USER']). */
export async function signedInRoles(p: Page): Promise<string[]> {
  const app = await appLoaded(p);
  return (await app.signedInUser()).roles.map((r) => r.toUpperCase());
}

/**
 * Runs `body` as an account that holds only the Admin role. The admin session (`page`) is used when it is Admin only;
 * otherwise (the tester's admin account holds every system role since 2026-10-30) the Viewer test account (mrap_test4)
 * is set to Admin only for the check and given its Viewer role back afterwards (tester, 2026-10-30).
 */
export async function asAdminOnly(page: Page, browser: Browser, body: (p: Page) => Promise<void>) {
  await new AppShell(page).open();
  const roles = await signedInRoles(page);
  if (roles.length === 1 && roles[0] === 'ADMIN') return body(page);
  test.info().annotations.push({ type: 'note', description: `The admin account holds [${roles.join(', ') || 'unknown'}], not Admin only: checked on the Viewer test account set to Admin only.` });
  await asAccount(page, browser, 'viewer', ['Admin'], async (p) => {
    expect(await signedInRoles(p), 'the Viewer test account now signs in as Admin only').toEqual(['ADMIN']);
    await body(p);
  });
}
