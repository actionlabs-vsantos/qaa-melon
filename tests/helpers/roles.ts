import { Browser, Page } from '@playwright/test';
import fs from 'node:fs';
import { openSignedIn } from './devSessions';
import { Role, loginFor } from './testUsers';

// Role accounts come from tests/helpers/testUsers.ts (the registered STS users and their PingOne logins).
export type { Role } from './testUsers';
export { TEST_USERS } from './testUsers';

export function roleCredentials(role: Role) {
  return loginFor(role);
}

export const missingRoleMessage = (role: Role) =>
  `No sign-in available for the ${role} test user (see tests/helpers/testUsers.ts)`;

/** Opens a fresh browser context (no admin session) and signs in as the given role (its saved Dev session first, see devSessions.ts). */
export async function openAsRole(browser: Browser, role: Role): Promise<{ page: Page; close: () => Promise<void> }> {
  // PingOne occasionally stalls; one fresh attempt is enough to tell a flaky sign-in from a real failure.
  for (let attempt = 1; ; attempt++) {
    try {
      const { page, close } = await openSignedIn(browser, role);
      return { page, close };
    } catch (e) {
      if (attempt >= 2) throw e;
    }
  }
}

/**
 * Saved sign-in of the User account (written by auth.setup.ts). Company, Stockholder and Company Share cases run as User (R08).
 * USER_STATE_FILE gives a run its own copy: auth.setup.ts empties this file first, which makes a run going on at the same time skip its cases.
 */
export const USER_STATE = process.env.USER_STATE_FILE?.trim() || '.auth/role-user.json';

/** True when auth.setup.ts managed to sign in as the User account. */
export function userSessionReady(): boolean {
  try {
    return (JSON.parse(fs.readFileSync(USER_STATE, 'utf8')).origins ?? []).length > 0;
  } catch {
    return false;
  }
}

export const userSessionMessage = () =>
  roleCredentials('user')
    ? 'The User account could not sign in during setup (see the setup result); Company, Stockholder and Company Share cases run as User'
    : missingRoleMessage('user') + '; Company, Stockholder and Company Share cases run as User';
