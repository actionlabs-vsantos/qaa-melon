import { Browser, BrowserContext, Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { signInViaPingOne } from './auth';
import { routeGstatic } from './gstatic';
import { Role, loginFor } from './testUsers';

// Since 2026-12-09 Dev signs in through the company PingOne (myapps.aboitizpower.com), the same one as production, with
// the tester's own accounts. That sign-in may ask for a passkey PIN, which a script cannot give. So every account has a
// session file in .auth/dev/ that the tester saves once after signing in by hand (open-sts-dev-chrome.bat, then
// npx tsx tests/data-setup/save-dev-session.ts <account>). The file holds the STS token and the PingOne cookies: a new
// context opens the PingOne login link with it and PingOne signs straight back in, without the form, until its own
// session ends. After each sign-in the refreshed session is written back to the file.
//
// Accounts: virgelio.santos_actionlabs (all roles) = Admin and User; +1 = First Level Approver; +2 = Second (Final)
// Level Approver; +3 = Viewer.

export type Account = Role | 'admin';

export const DEV_SESSION_DIR = '.auth/dev';

/** Saved session per account; Admin and User are the same person (the main account holds every role). */
export const DEV_SESSIONS: Record<Account, string> = {
  admin: `${DEV_SESSION_DIR}/main.json`,
  user: `${DEV_SESSION_DIR}/main.json`,
  firstApprover: `${DEV_SESSION_DIR}/firstApprover.json`,
  secondApprover: `${DEV_SESSION_DIR}/finalApprover.json`,
  viewer: `${DEV_SESSION_DIR}/viewer.json`,
};

/** Names accepted by save-dev-session.ts. */
export const SESSION_NAMES: Record<string, string> = {
  main: DEV_SESSIONS.admin,
  firstApprover: DEV_SESSIONS.firstApprover,
  finalApprover: DEV_SESSIONS.secondApprover,
  viewer: DEV_SESSIONS.viewer,
};

export const hasDevSession = (who: Account) => fs.existsSync(DEV_SESSIONS[who]);

export const signInHelp = (who: Account) =>
  `run open-sts-dev-chrome.bat and sign in to Dev there as ${who === 'admin' || who === 'user' ? 'the main account' : `the ${Object.keys(SESSION_NAMES).find((k) => SESSION_NAMES[k] === DEV_SESSIONS[who])} account`} ` +
  `(its window saves the session by itself)`;

/** PingOne login and password of an account; the password is only what the Test data tab / .env give (never a default). */
export function credentialsOf(who: Account): { username: string; password: string } {
  if (who === 'admin') return { username: process.env.STS_USERNAME ?? '', password: process.env.STS_PASSWORD ?? '' };
  return loginFor(who);
}

/**
 * Signs a page in as an account: with its saved Dev session when there is one, otherwise through the PingOne form.
 * Fails with the steps to save a new session when PingOne wants more than the saved session (or a password) can give.
 */
export async function signInAs(context: BrowserContext, page: Page, who: Account) {
  const { username, password } = credentialsOf(who);
  try {
    await signInViaPingOne(page, username, password);
  } catch (e) {
    throw new Error(`Could not sign in as ${who}: ${(e as Error).message.split('\n')[0]}. To fix it, ${signInHelp(who)}`);
  }
  if (hasDevSession(who)) await saveSession(context, DEV_SESSIONS[who]);
}

/** A fresh context signed in as the account (its saved Dev session loaded first). */
export async function openSignedIn(browser: Browser, who: Account): Promise<{ context: BrowserContext; page: Page; close: () => Promise<void> }> {
  const context = await browser.newContext({ storageState: hasDevSession(who) ? DEV_SESSIONS[who] : { cookies: [], origins: [] } });
  await routeGstatic(context);
  const page = await context.newPage();
  try {
    await signInAs(context, page, who);
  } catch (e) {
    await context.close();
    throw e;
  }
  return { context, page, close: () => context.close() };
}

export async function saveSession(context: BrowserContext, file: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  await context.storageState({ path: file });
}
