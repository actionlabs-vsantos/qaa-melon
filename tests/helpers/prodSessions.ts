import { Browser, Page, TestInfo } from '@playwright/test';
import fs from 'node:fs';
import { enableFlutterSemantics, gotoWithRetry } from './flutter';
import { routeGstatic } from './gstatic';
import { Role } from './testUsers';

// Production: the sign-in needs a passkey PIN, so the Sanity suite never signs in itself there. It loads sessions that the
// tester saved in .auth/prod/ after signing in by hand (open-sts-prod-chrome.bat, see the memory note on prod sign-in).

export const PROD_PROJECT = 'sanity-prod';
export const isProd = (testInfo: TestInfo) => testInfo.project.name === PROD_PROJECT;

export type ProdAccount = Role | 'admin';

/** Saved sessions: virgelio.santos_actionlabs (admin), +1 (user), +2 (first approver), +3 (final approver). No viewer on prod. */
export const PROD_SESSIONS: Record<ProdAccount, string | undefined> = {
  admin: '.auth/prod/state.json',
  user: '.auth/prod/user.json',
  firstApprover: '.auth/prod/firstApprover.json',
  secondApprover: '.auth/prod/finalApprover.json',
  viewer: '.auth/prod/viewer.json',
};

/** True when the saved session of an account exists (the Viewer's is saved only when the tester gives that account a Viewer role). */
export const hasProdSession = (who: ProdAccount) => !!PROD_SESSIONS[who] && fs.existsSync(PROD_SESSIONS[who]!);

export const prodSessionFile = (who: ProdAccount) => {
  const file = PROD_SESSIONS[who];
  if (!file) throw new Error(`No production account is set up for ${who}`);
  if (!fs.existsSync(file)) throw new Error(`The saved production session ${file} is missing: sign in again with open-sts-prod-chrome.bat`);
  return file;
};

/** Opens the app in a fresh context that holds a saved production session; fails clearly when the session has expired. */
export async function openProdSession(browser: Browser, who: ProdAccount): Promise<{ page: Page; close: () => Promise<void> }> {
  const context = await browser.newContext({ storageState: prodSessionFile(who) });
  await routeGstatic(context);
  const page = await context.newPage();
  try {
    await gotoWithRetry(page, '/');
    await enableFlutterSemantics(page);
    if (/myapps\.aboitizpower\.com|\/as\/authorize|pingone|pingidentity/i.test(page.url())) {
      throw new Error(`The saved production session of ${who} has expired: sign in again with open-sts-prod-chrome.bat`);
    }
  } catch (e) {
    await context.close();
    throw e;
  }
  return { page, close: () => context.close() };
}
