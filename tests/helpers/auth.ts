import { Page, expect } from '@playwright/test';
import { enableFlutterSemantics, gotoWithRetry } from './flutter';

// Flutter stores the session token in localStorage once sign-in completes.
export const hasSessionToken = (page: Page) =>
  page
    .evaluate(() => Object.keys(localStorage).some((k) => k.includes('session.token')))
    .catch(() => false); // page may be mid-navigation

export const USERNAME_FIELD = 'input[name="username"], input#username, input[type="email"], input[autocomplete="username"]';

/**
 * The STS backend's PingOne login link: it sends the browser straight to the PingOne form and back to the app afterwards.
 * Taken from the Test data tab (Environments, the /api/auth/.../login item; see testDataTab.ts), then STS_LOGIN_URL in .env.
 */
export const PINGONE_LOGIN_URL =
  process.env.STS_LOGIN_URL || 'https://ap-sts-ms-dev.int.np.sofa.aboitizpower.com/api/auth/pingone/login';

/**
 * Signs in through the PingOne form. Returns immediately if the page already has a session. `startPath` is the page
 * opened first: by default the PingOne login link (the app's home page sometimes stays on its loading spinner); a
 * deep link (e.g. '/maintenance') is opened as is, for the cases that check where the user lands after sign-in.
 */
export async function signInViaPingOne(page: Page, username: string, password: string, startPath = '/') {
  await gotoWithRetry(page, startPath === '/' ? PINGONE_LOGIN_URL : startPath);
  const usernameField = page.locator(USERNAME_FIELD).first();

  await expect
    .poll(async () => (await usernameField.isVisible()) || (await hasSessionToken(page)), { timeout: 30_000 })
    .toBeTruthy();

  if (await usernameField.isVisible()) {
    // Dev signs in through the company PingOne (myapps) with real accounts: never type a guessed password there.
    if (!username || !password) throw new Error('PingOne asked to sign in again (no saved session or it has expired) and no password is set for this account');
    await usernameField.fill(username);
    // PingOne may be a one-page or two-page flow (username -> Next -> password), and when it still remembers the
    // account it signs in straight after Next without asking for the password at all.
    const passwordField = page.locator('input[type="password"]').first();
    if (!(await passwordField.isVisible())) {
      await page.getByRole('button', { name: /next|continue|sign ?on|sign ?in|log ?in/i }).first().click();
      await expect
        .poll(async () => (await passwordField.isVisible()) || (await hasSessionToken(page)), { timeout: 30_000, message: 'PingOne showed neither a password field nor a signed-in session after Next' })
        .toBeTruthy();
    }
    if (await passwordField.isVisible()) {
      await passwordField.fill(password);
      await page.getByRole('button', { name: /sign ?on|sign ?in|log ?in|submit|continue/i }).first().click();
    }
    // If MFA / a passkey PIN is required, complete it manually in a headed browser.
    await expect
      .poll(() => hasSessionToken(page), { timeout: 120_000, message: 'PingOne did not return to STS after the password (passkey PIN / MFA needed?)' })
      .toBeTruthy();
  }
  await enableFlutterSemantics(page);
}
