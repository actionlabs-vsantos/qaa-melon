import { Browser } from '@playwright/test';
import { listedRoles, listedRow } from './rotateRoles';
import { Role, TEST_USERS } from './testUsers';
import { blocked } from './blocked';

// The approval cases need a test account holding each approver role. Approval is by role (Settings > Approval Workflow
// is not configurable yet, 2026-10-28). A test account signs in to PingOne as mrap_testN but its STS roles belong to
// the STS email it is mapped to (virgelio.santos_actionlabs+...; testUsers.ts), and those roles were wrong until the
// tester fixed them on 2026-10-28. So the approver is the level's own account when it holds the role, otherwise any
// other test account (not the encoder) that holds it now, read from Settings > Users & Roles as Admin.

export type ApproverLevel = 'firstApprover' | 'secondApprover';

const ADMIN_STATE = '.auth/user.json';
const ACCOUNTS: Role[] = ['user', 'firstApprover', 'secondApprover', 'viewer'];
let listed: Promise<Record<Role, string[]>> | undefined;

/** The roles each test account holds now (read once per worker, as Admin). */
function heldRoles(browser: Browser) {
  listed ??= (async () => {
    const context = await browser.newContext({ storageState: ADMIN_STATE });
    try {
      const page = await context.newPage();
      const held = {} as Record<Role, string[]>;
      for (const who of ACCOUNTS) held[who] = listedRoles(await listedRow(page, who), TEST_USERS[who].stsEmail);
      return held;
    } finally {
      await context.close();
    }
  })();
  return listed;
}

/** "mrap_test2 (virgelio.santos_actionlabs+user@...)": the PingOne login and the STS email whose roles it gets. */
const label = (who: Role) => `${TEST_USERS[who].login.split('@')[0]} (${TEST_USERS[who].stsEmail})`;

/** The test account (other than the encoder) that holds the approver role of a level; blocks the case when none does. */
export async function approverAccount(browser: Browser, level: ApproverLevel): Promise<Role> {
  const held = await heldRoles(browser);
  const roleName = TEST_USERS[level].roleName;
  const who = [level, ...ACCOUNTS.filter((a) => a !== level && a !== 'user')].find((a) => held[a].includes(roleName));
  if (!who) {
    const now = ACCOUNTS.map((a) => `${label(a)}: ${held[a].join(', ') || 'no roles'}`).join('; ');
    blocked(`No test account other than the encoder holds the ${roleName} role in Dev (${now}); give ${TEST_USERS[level].stsEmail} that role in Settings > Users & Roles`);
  }
  return who;
}

/** The accounts acting as First / Second Level Approver; blocks the case when a level it needs has no account. */
export async function requireApproverRoles(browser: Browser, levels: ApproverLevel[] = ['firstApprover']) {
  const found = {} as Record<ApproverLevel, Role>;
  for (const level of levels) found[level] = await approverAccount(browser, level);
  return found;
}
