import { test, expect, Page, Browser } from '@playwright/test';
import { hasSessionToken, signInViaPingOne, USERNAME_FIELD } from './helpers/auth';
import { enableFlutterSemantics, gotoWithRetry } from './helpers/flutter';
import { AppShell } from './pages/AppShell';
import { humanId } from './helpers/testData';
import { STORAGE_STATE } from '../playwright.config';
import { UsersPage, RoleName } from './pages/UsersPage';
import { missingRoleMessage, openAsRole, roleCredentials, Role } from './helpers/roles';
import { anyDialog } from './helpers/dialogs';

// Login (PingOne SSO) tests. They run in clean browser contexts instead of the saved admin session.
// Wrong-password attempts use the Viewer account and a made-up user, never the Admin account, so a lock-out
// cannot take the whole suite down.
// Not automated (see tests/blocked-cases.spec.ts): TC-183, 185, 191, 192, 196, 197, 200, 202, 291.

test.use({ storageState: { cookies: [], origins: [] } });

const WRONG_PASSWORD = 'Wrong-Password-123!';
const bad = 'Incorrect username or password';

/** Submits credentials on the PingOne form and returns the error text PingOne shows (or '' when none appears). */
async function failedLogin(page: Page, username: string): Promise<string> {
  await gotoWithRetry(page, '/');
  const user = page.locator(USERNAME_FIELD).first();
  await expect(user).toBeVisible({ timeout: 40_000 });
  await user.fill(username);
  const password = page.locator('input[type="password"]').first();
  if (!(await password.isVisible())) await page.getByRole('button', { name: /next|continue|sign ?on|sign ?in|log ?in/i }).first().click();
  await password.fill(WRONG_PASSWORD);
  await page.getByRole('button', { name: /sign ?on|sign ?in|log ?in|submit|continue/i }).first().click();
  await expect(page.getByText(/incorrect|invalid|unable|locked|not found|fail/i).first()).toBeVisible({ timeout: 20_000 });
  return (await page.locator('body').innerText()).replace(/\s+/g, ' ').trim();
}

const adminCreds = () => {
  const { STS_USERNAME, STS_PASSWORD } = process.env;
  expect(STS_USERNAME && STS_PASSWORD, 'Set STS_USERNAME and STS_PASSWORD in .env').toBeTruthy();
  return { username: STS_USERNAME!, password: STS_PASSWORD! };
};

const roleOrSkip = (role: Role) => {
  const creds = roleCredentials(role);
  test.skip(!creds, missingRoleMessage(role));
  return creds!;
};


/** Sets the roles of the User account (USER_USERNAME) as Admin, runs `body`, then puts the account back to the User role. */
async function withUserRoles(browser: Browser, roles: RoleName[], body: () => Promise<void>) {
  const creds = roleOrSkip('user');
  const admin = await browser.newContext({ storageState: STORAGE_STATE });
  const up = new UsersPage(await admin.newPage());
  let changed = false;
  try {
    await up.openUsers();
    await up.search(creds.username);
    await up.edit(creds.username, { roles });
    changed = true;
    await body();
  } finally {
    if (changed) {
      await up.openUsers().catch(() => {});
      await up.search(creds.username);
      await up.edit(creds.username, { roles: ['User'] });
    }
    await admin.close();
  }
}

test.describe('SSO authentication', () => {
  // TC-182 / 184 / 186 run as the User role (the cases' standard user): the Admin account has no Transactions menu and
  // lands on Settings.
  test('TC-182 Verify successful login via PingOne SSO (OIDC)', async ({ page }) => {
    const { username, password } = roleOrSkip('user');
    await signInViaPingOne(page, username, password);
    await expect(page).toHaveURL(/\/transactions/, { timeout: 30_000 });
    expect(await hasSessionToken(page)).toBe(true);
    await expect(new AppShell(page).menu('Transactions')).toBeVisible();
  });

  test('TC-184 Verify login with an existing active PingOne session', async ({ page }) => {
    const { username, password } = roleOrSkip('user');
    await signInViaPingOne(page, username, password);
    // Drop the app's own session but keep the PingOne cookies: the app must sign in again without asking for credentials.
    await page.evaluate(() => localStorage.clear());
    await gotoWithRetry(page, '/');
    await expect.poll(() => hasSessionToken(page), { timeout: 40_000 }).toBeTruthy();
    await expect(page.locator(USERNAME_FIELD)).toHaveCount(0);
    await enableFlutterSemantics(page);
    await expect(new AppShell(page).menu('Transactions')).toBeVisible();
  });

  // The app does not return to the requested page: a login lands on the Transaction page (the default main page).
  test('TC-186 Verify landing page after login from a protected deep link', async ({ page }) => {
    const { username, password } = roleOrSkip('user');
    await signInViaPingOne(page, username, password, '/maintenance');
    await expect(page).toHaveURL(/\/transactions/, { timeout: 30_000 });
  });
});

test.describe('Role-based access', () => {
  test('TC-187 Verify Admin role is mapped correctly after SSO login', async ({ page }) => {
    const { username, password } = adminCreds();
    await signInViaPingOne(page, username, password);
    const app = new AppShell(page);
    await expect(app.roleLabel(/^ADMIN$/), 'the Admin role is shown next to the user name').toBeVisible();
    await expect(app.menu('Settings')).toBeVisible();
    // User and Role Management are the Users and Roles tables on Settings > Users & Roles.
    expect(await app.managementScreens()).toMatchObject({ users: true, roles: true });
  });

  test('TC-188 Verify User role is mapped correctly after SSO login', async ({ browser }) => {
    roleOrSkip('user');
    const session = await openAsRole(browser, 'user');
    try {
      const app = new AppShell(session.page);
      await expect(app.roleLabel(/^USER/), 'the User role is shown next to the user name').toBeVisible();
      await expect(app.menu('Transactions')).toBeVisible();
      expect(await app.managementScreens(), 'no Users or Roles table (User / Role Management)').toMatchObject({ users: false, roles: false });
    } finally {
      await session.close();
    }
  });

  test('TC-190 Verify permissions for a user with multiple roles', async ({ browser }) => {
    await withUserRoles(browser, ['User', 'First Level Approver'], async () => {
      const session = await openAsRole(browser, 'user');
      try {
        const page = session.page;
        await expect(new AppShell(page).roleLabel(/T1_APPROVER/),'the First Level Approver role is applied (shown next to the user name)').toBeVisible();
        await expect(page.getByRole('button', { name: /Add transaction/ }), 'the User role permission is kept').toBeVisible();
        await expect(new AppShell(page).menu('Transactions')).toBeVisible();
        expect((await new AppShell(page).managementScreens()).users, 'no Admin permissions are added (no Users table)').toBe(false);
      } finally {
        await session.close();
      }
    });
  });

  test('TC-189 Verify restricted page is blocked via direct URL', async ({ browser }) => {
    const roles = (['user', 'viewer'] as Role[]).filter((r) => roleCredentials(r));
    test.skip(roles.length === 0, 'Set USER_* or VIEWER_* in .env to run this test');
    for (const role of roles) {
      const session = await openAsRole(browser, role);
      try {
        for (const url of ['/settings/users', '/settings/roles']) {
          await session.page.goto(url);
          await enableFlutterSemantics(session.page);
          await session.page.waitForTimeout(2500);
          // The page may show its empty shell, an error or a redirect; it only fails when user/role data or add controls appear.
          const where = `${role} opening ${url}`;
          await expect(session.page.getByRole('table').or(session.page.getByRole('row')).or(session.page.getByRole('grid')), where).toHaveCount(0);
          await expect(session.page.getByText(/@[\w-]+\.[\w.]+/), `${where}: no user e-mail addresses`).toHaveCount(0);
          await expect(session.page.getByRole('button', { name: /^Add (a )?(user|role)$/ }), where).toBeHidden();
        }
      } finally {
        await session.close();
      }
    }
  });
});

test.describe('Error handling', () => {
  test('TC-193 Verify login with invalid password', async ({ page }) => {
    const { username } = roleOrSkip('viewer');
    const text = await failedLogin(page, username);
    expect(text).toContain(bad);
    expect(await hasSessionToken(page)).toBe(false);
    await expect(page).toHaveURL(/pingone/);
  });

  test('TC-194 Verify login with non-existent user', async ({ page }) => {
    const text = await failedLogin(page, `${humanId('nouser')}@aboitiz.com`);
    expect(text).toContain(bad);
    expect(await hasSessionToken(page)).toBe(false);
  });

  // The User account is deactivated in User Management (the only way to disable an account from the app) and reactivated afterwards.
  test('TC-195 Verify login with disabled/locked account', async ({ browser }) => {
    const creds = roleOrSkip('user');
    const admin = await browser.newContext({ storageState: STORAGE_STATE });
    const up = new UsersPage(await admin.newPage());
    let deactivated = false;
    try {
      await up.openUsers();
      await up.search(creds.username);
      await up.rowAction(creds.username, 'Deactivate');
      await up.confirmDeactivate();
      deactivated = true;
      await up.search(creds.username);
      await expect(up.userRow(creds.username)).toContainText('Status: Inactive');

      const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
      try {
        const page = await context.newPage();
        await gotoWithRetry(page, '/');
        const user = page.locator(USERNAME_FIELD).first();
        await expect(user).toBeVisible({ timeout: 40_000 });
        await user.fill(creds.username);
        const password = page.locator('input[type="password"]').first();
        if (!(await password.isVisible())) await page.getByRole('button', { name: /next|continue|sign ?on|sign ?in|log ?in/i }).first().click();
        await password.fill(creds.password);
        await page.getByRole('button', { name: /sign ?on|sign ?in|log ?in|submit|continue/i }).first().click();
        await page.waitForTimeout(15_000);
        await enableFlutterSemantics(page).catch(() => {});
        expect(page.url(), 'the app reports the sign-in as unauthorized').toMatch(/error=unauthorized/);
        await enableFlutterSemantics(page).catch(() => {});
        // Flutter exposes the whole card as one labelled group, so the message is matched through it rather than with getByText.
        await expect(page.getByRole('group', { name: /not authorized to access this system\. Please contact your administrator/i }), 'a user-friendly message is displayed').toBeVisible();
        await expect(page.getByRole('group', { name: new RegExp(creds.username.replace(/\./g, '\\.')) }), 'the message names the account that was refused').toBeVisible();
        await expect(page.getByRole('button', { name: 'Logout' })).toBeVisible();
        expect(await hasSessionToken(page), 'a disabled account must not get a session').toBe(false);
        await expect(new AppShell(page).menu('Transactions'), 'no application access').toBeHidden();
      } finally {
        await context.close();
      }
    } finally {
      if (deactivated) {
        // Verified, retried reactivation: the shared User account must never be left inactive for the other suites.
        for (let attempt = 1; attempt <= 3; attempt++) {
          await up.openUsers().catch(() => {});
          await up.search(creds.username);
          if ((await up.userRow(creds.username).filter({ hasText: /Status: Active/ }).count()) > 0) break;
          await up.rowAction(creds.username, 'Activate').catch(() => {});
          await up.page.waitForTimeout(1000);
          if (await up.dialog.isVisible()) await up.dialog.getByRole('button', { name: 'Activate' }).click().catch(() => {});
          await up.page.waitForTimeout(1500);
        }
        await up.search(creds.username);
        await expect(up.userRow(creds.username), 'the User account must be reactivated').toContainText('Status: Active');
      }
      await admin.close();
    }
  });

  test('TC-198 Verify behavior when PingOne is unavailable', async ({ page, context }) => {
    await context.route(/pingone/, (route) => route.abort('connectionrefused'));
    await page.goto('/').catch(() => {}); // the redirect to the identity provider is expected to fail
    await page.waitForTimeout(8000);
    expect(await hasSessionToken(page)).toBe(false);
    await expect(page.locator(USERNAME_FIELD)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Transactions', exact: true }), 'no application data without PingOne').toBeHidden();
  });

  test('TC-199 Verify expired or tampered token/assertion is rejected', async ({ browser }) => {
    roleOrSkip('viewer');
    const session = await openAsRole(browser, 'viewer');
    try {
      const page = session.page;
      await page.evaluate(() => {
        for (const key of Object.keys(localStorage)) if (key.includes('session.token')) localStorage.setItem(key, '"tampered.invalid.token"');
      });
      await page.reload();
      await page.waitForTimeout(8000);
      const signedIn = (await new AppShell(page).menu('Transactions').count()) > 0 && !/pingone|sign-in/.test(page.url());
      expect(signedIn, 'a tampered token must not give access to the application').toBe(false);
    } finally {
      await session.close();
    }
  });
});

test.describe('Session and security', () => {
  test('TC-201 Verify logout ends the session', async ({ browser }) => {
    roleOrSkip('viewer');
    const session = await openAsRole(browser, 'viewer');
    try {
      const page = session.page;
      await page.getByRole('button', { name: 'Sign out' }).click();
      await anyDialog(page).getByRole('button', { name: 'Sign out' }).click(); // confirm
      await expect.poll(() => hasSessionToken(page), { timeout: 20_000 }).toBe(false);
      await page.goBack().catch(() => {});
      await page.goto('/maintenance').catch(() => {}); // the app redirects to its sign-in page mid-navigation
      await page.waitForTimeout(15_000); // give a silent single-sign-on round trip time to finish
      expect(await hasSessionToken(page), 'after logout the user must remain logged out; a protected page must not sign them back in').toBe(false);
    } finally {
      await session.close();
    }
  });

  test('TC-203 Verify no separate password login is available', async ({ page }) => {
    await gotoWithRetry(page, '/');
    await expect(page).toHaveURL(/pingone/, { timeout: 40_000 }); // sign-in is handled by the identity provider only
    const origin = new URL(process.env.BASE_URL!).origin;
    await page.goto(`${origin}/sign-in`).catch(() => {});
    await page.waitForTimeout(4000);
    if (page.url().startsWith(origin)) {
      await enableFlutterSemantics(page).catch(() => {});
      await expect(page.locator('input[type="password"]')).toHaveCount(0);
      await expect(page.getByRole('textbox', { name: /password/i })).toHaveCount(0);
    }
  });

  test('TC-204 Verify error messages do not expose sensitive information', async ({ page }) => {
    const { username } = roleOrSkip('viewer');
    const wrongPassword = await failedLogin(page, username);
    const unknownUser = await failedLogin(page, `${humanId('nouser')}@aboitiz.com`);
    expect(wrongPassword, 'the same message for a wrong password and an unknown user').toBe(unknownUser);
    expect(unknownUser).not.toMatch(/does not exist|no such user|not found|locked|disabled|exception|stack|sql|token/i);
    expect(unknownUser).not.toContain(WRONG_PASSWORD);
  });
});
