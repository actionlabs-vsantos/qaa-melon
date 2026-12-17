import { chromium, Browser, BrowserContext, Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { SESSION_NAMES } from '../helpers/devSessions';
import { identifyAccount } from '../helpers/devAccount';

// Saves the Dev sign-in of the account that is signed in in the Chrome opened by open-sts-dev-chrome.bat (debug port
// 9222), for tests/helpers/devSessions.ts.
//   npx tsx tests/data-setup/save-dev-session.ts auto
//     Watches that Chrome: sign in the accounts one after another (myapps: username, password, passkey PIN, then the
//     "Stock Transfer System - Dev" tile); each one is recognised by its roles, saved and forgotten, until all are saved.
//   npx tsx tests/data-setup/save-dev-session.ts main | firstApprover | finalApprover | viewer
//     Saves the account signed in right now under that name.
// After saving, that Chrome forgets the STS / PingOne sign-in (cookies and storage only, no sign-out, so the saved
// session stays valid) and the next account can sign in in the same window.

const STS_ORIGIN = (process.env.BASE_URL || 'https://ap-sts-web-dev.int.np.sofa.aboitizpower.com').replace(/\/+$/, '');
const SIGN_IN_DOMAINS = /aboitizpower\.com|pingone|pingidentity/i;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function connect(waitMs: number): Promise<Browser> {
  const until = Date.now() + waitMs;
  for (;;) {
    const browser = await chromium.connectOverCDP('http://127.0.0.1:9222').catch(() => undefined);
    if (browser) return browser;
    if (Date.now() > until) {
      console.error('Chrome is not open on port 9222: start open-sts-dev-chrome.bat first.');
      process.exit(1);
    }
    await sleep(2000);
  }
}

const isSignedIn = (page: Page) =>
  page.evaluate(() => Object.keys(localStorage).some((k) => k.includes('session.token'))).catch(() => false);

async function signedInStsTab(context: BrowserContext) {
  for (const page of context.pages()) if (page.url().startsWith(STS_ORIGIN) && (await isSignedIn(page))) return page;
  return undefined;
}

async function save(context: BrowserContext, page: Page, name: string) {
  const file = SESSION_NAMES[name];
  const state = await context.storageState();
  // Over CDP storageState() leaves out the tab's localStorage (where STS keeps its token), so it is read from the tab.
  const localStorage = await page.evaluate(() => Object.keys(window.localStorage).map((name) => ({ name, value: window.localStorage.getItem(name) ?? '' })));
  const keep = {
    cookies: state.cookies.filter((c) => SIGN_IN_DOMAINS.test(c.domain)),
    origins: [...state.origins.filter((o) => SIGN_IN_DOMAINS.test(o.origin) && o.origin !== STS_ORIGIN), { origin: STS_ORIGIN, localStorage }],
  };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(keep, null, 2));
  console.log(`Saved ${name} to ${file} (${keep.cookies.length} cookies, ${keep.origins.length} origins).`);

  // Forget this account in that Chrome so the next one can sign in (no sign-out: that would end the saved session too).
  await context.clearCookies({ domain: SIGN_IN_DOMAINS });
  await page.evaluate(() => { window.localStorage.clear(); window.sessionStorage.clear(); });
  await page.goto('https://myapps.aboitizpower.com/myapps/#').catch(() => undefined);
  console.log('That Chrome window has forgotten this sign-in.');
}

async function saveNamed(name: string) {
  const context = (await connect(0)).contexts()[0];
  const page = context.pages().find((p) => p.url().startsWith(STS_ORIGIN));
  if (!page) {
    console.error(`No STS Dev tab (${STS_ORIGIN}) is open in that Chrome: open the app after signing in, then run this again.`);
    process.exit(1);
  }
  if (!(await isSignedIn(page))) {
    console.error('The STS Dev tab is not signed in yet: finish the sign-in until the STS menu shows.');
    process.exit(1);
  }
  const who = await identifyAccount(page);
  if (who && who.name !== name) console.warn(`Note: this looks like the ${who.name} account (${who.displayName}: ${who.roles.join(', ')}), saving it as ${name} as asked.`);
  await save(context, page, name);
}

async function saveAuto() {
  const pending = new Set(Object.keys(SESSION_NAMES));
  console.log('Waiting for Chrome on port 9222 ...');
  const context = (await connect(120_000)).contexts()[0];
  console.log(`Connected. Sign in the accounts one after another (any order): ${[...pending].join(', ')}.`);
  console.log('Each one is saved as soon as STS Dev shows its menu. Ctrl+C stops.');
  while (pending.size) {
    const page = await signedInStsTab(context);
    if (!page) { await sleep(2000); continue; }
    await sleep(3000); // let the app finish its first loads
    const who = await identifyAccount(page);
    if (!who) {
      console.warn('Could not tell which account is signed in (no API call seen). Trying again ...');
      continue;
    }
    console.log(`Signed in: ${who.displayName} (${who.roles.join(', ') || 'no roles'}) -> ${who.name}`);
    await save(context, page, who.name);
    pending.delete(who.name);
    console.log(pending.size ? `Still to sign in: ${[...pending].join(', ')}` : 'All accounts saved. You can close that Chrome window.');
  }
}

(async () => {
  const name = process.argv[2] ?? '';
  if (name === 'auto') await saveAuto();
  else if (SESSION_NAMES[name]) await saveNamed(name);
  else {
    console.error(`Usage: npx tsx tests/data-setup/save-dev-session.ts <auto | ${Object.keys(SESSION_NAMES).join(' | ')}>`);
    process.exit(2);
  }
  process.exit(0); // not browser.close(): that would close the tester's Chrome
})();
