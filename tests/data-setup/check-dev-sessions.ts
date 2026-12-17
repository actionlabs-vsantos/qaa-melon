import { chromium, expect } from '@playwright/test';
import { Account, DEV_SESSIONS, hasDevSession, saveSession, signInHelp } from '../helpers/devSessions';
import { identifyAccount } from '../helpers/devAccount';
import { PINGONE_LOGIN_URL, USERNAME_FIELD, hasSessionToken } from '../helpers/auth';
import { routeGstatic } from '../helpers/gstatic';

// Checks the saved Dev sessions (.auth/dev) headless: opens the PingOne login link with each one, which signs straight
// back in while the PingOne session lives, shows who the backend sees and writes the refreshed session back. Never
// types a password. PingOne ends a session after ~2 h without use, so with --every <minutes> it keeps them warm until
// stopped (Ctrl+C):
//   npx tsx tests/data-setup/check-dev-sessions.ts
//   npx tsx tests/data-setup/check-dev-sessions.ts --every 30

const ACCOUNTS: [Account, string][] = [['admin', 'main'], ['firstApprover', 'firstApprover'], ['secondApprover', 'finalApprover'], ['viewer', 'viewer']];

async function checkAll() {
  const browser = await chromium.launch({ headless: true, args: ['--disable-features=AsyncDns'] });
  let ok = 0;
  for (const [who, name] of ACCOUNTS) {
    const label = name.padEnd(14);
    if (!hasDevSession(who)) {
      console.log(`  ${label} MISSING   ${signInHelp(who)}`);
      continue;
    }
    const context = await browser.newContext({ storageState: DEV_SESSIONS[who] });
    await routeGstatic(context);
    const page = await context.newPage();
    try {
      await page.goto(PINGONE_LOGIN_URL);
      const form = page.locator(`input[type="password"], ${USERNAME_FIELD}`).first();
      await expect.poll(async () => (await hasSessionToken(page)) || (await form.isVisible().catch(() => false)), { timeout: 45_000 }).toBeTruthy();
      if (!(await hasSessionToken(page))) {
        console.log(`  ${label} EXPIRED   ${signInHelp(who)}`);
        continue;
      }
      const info = await identifyAccount(page).catch(() => undefined);
      await saveSession(context, DEV_SESSIONS[who]);
      ok++;
      const mismatch = info && info.name !== name ? `  (looks like the ${info.name} account!)` : '';
      console.log(`  ${label} OK        ${info ? `${info.displayName}: ${info.roles.join(', ')}` : 'signed in'}${mismatch}`);
    } catch (e) {
      console.log(`  ${label} ERROR     ${(e as Error).message.split('\n')[0]}`);
    } finally {
      await context.close();
    }
  }
  await browser.close();
  return ok;
}

(async () => {
  const i = process.argv.indexOf('--every');
  const every = i > 0 ? Number(process.argv[i + 1]) : 0;
  for (;;) {
    console.log(`${new Date().toLocaleTimeString()}  Dev sessions:`);
    const ok = await checkAll();
    if (!every) process.exit(ok === ACCOUNTS.length ? 0 : 1);
    console.log(`Next check in ${every} min (Ctrl+C stops).`);
    await new Promise((r) => setTimeout(r, every * 60_000));
  }
})();
