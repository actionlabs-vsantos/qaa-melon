import { test as setup, expect } from '@playwright/test';
import { STORAGE_STATE } from '../playwright.config';
import fs from 'node:fs';
import { openSignedIn, saveSession } from './helpers/devSessions';
import { USER_STATE } from './helpers/roles';

// Signs in as the admin once and saves the session for the other tests. Dev uses the company PingOne since 2026-12-09:
// the sign-in comes from the saved session in .auth/dev/ (tests/helpers/devSessions.ts), the password form only when
// the Test data tab / .env give a password.
setup('authenticate via PingOne', async ({ browser }) => {
  // The dev backend occasionally answers "not authorized" right after a sign-in; one more attempt separates a blip from a real failure.
  for (let attempt = 1; ; attempt++) {
    const session = await openSignedIn(browser, 'admin').catch((e: Error) => e);
    if (session instanceof Error) {
      if (attempt >= 2) throw session;
      continue;
    }
    try {
      // Admin has no Transactions menu (it opens on User Management), so check for the signed-in shell instead.
      await expect(session.page.getByRole('button', { name: 'Sign out' })).toBeVisible({ timeout: 30_000 });
      await saveSession(session.context, STORAGE_STATE);
      return;
    } catch (e) {
      if (attempt >= 2) throw e;
    } finally {
      await session.close();
    }
  }
});

// Company, Stockholder and Company Share test cases run as the User role (Admin cannot change maintenance modules).
// A missing or failing User account must not stop the suite: it saves an empty session and those cases are reported as Blocked.
setup('authenticate User role via PingOne', async ({ browser }) => {
  fs.mkdirSync('.auth', { recursive: true });
  fs.writeFileSync(USER_STATE, JSON.stringify({ cookies: [], origins: [] })); // empty = not signed in; those cases are Blocked
  for (let attempt = 1; attempt <= 2; attempt++) {
    const session = await openSignedIn(browser, 'user').catch((e: Error) => e);
    if (session instanceof Error) {
      console.warn(`User sign-in attempt ${attempt} failed: ${session.message.split(String.fromCharCode(10))[0]}`);
      continue;
    }
    try {
      await expect(session.page.getByText('Transactions').first()).toBeVisible({ timeout: 30_000 });
      await saveSession(session.context, USER_STATE);
      return;
    } catch (e) {
      console.warn(`User sign-in attempt ${attempt} failed: ${(e as Error).message.split(String.fromCharCode(10))[0]}`);
    } finally {
      await session.close();
    }
  }
});
