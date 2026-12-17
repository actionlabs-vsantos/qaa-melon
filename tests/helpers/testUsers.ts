// The four STS test users. Each one has two identities:
//   login    = the PingOne account used to sign in
//   stsEmail = the email the user is registered under in STS (User Management), which is what the app shows.
// Since 2026-12-09 Dev uses the company PingOne (myapps) and the tester's own accounts, so login = stsEmail:
// virgelio.santos_actionlabs (all roles: Admin and User), +1 First Level Approver, +2 Second (Final) Level Approver,
// +3 Viewer. They sign in with saved sessions (tests/helpers/devSessions.ts); a password is used only when the Test data
// tab / `.env` gives one (<PREFIX>_PASSWORD, TEST_USER_PASSWORD). The old mrap_testN accounts keep their shared password.
// Admin is separate: STS_USERNAME / STS_PASSWORD in .env.
// The dashboard's Test data tab (Accounts) comes first: playwright.config.ts puts its logins, saved passwords and
// "Shown in STS as" emails into <PREFIX>_USERNAME / _PASSWORD / _STS_EMAIL (tests/helpers/testDataTab.ts). The values
// below are the fallback when the tab has nothing for an account.
//
// If a test has to change one of these users' roles, give the original roles back afterwards (even when the test fails).

export type Role = 'user' | 'firstApprover' | 'secondApprover' | 'viewer';

export interface TestUser {
  role: Role;
  /** Role name as shown in User Management. */
  roleName: 'User' | 'First Level Approver' | 'Second Level Approver' | 'Viewer';
  /** `.env` prefix for a per-account override. */
  envPrefix: string;
  login: string;
  stsEmail: string;
}

export const DEFAULT_TEST_PASSWORD = '@Bcd1234';

export const TEST_USERS: Record<Role, TestUser> = {
  user: {
    role: 'user',
    roleName: 'User',
    envPrefix: 'USER',
    login: 'virgelio.santos_actionlabs@aboitizpower.com',
    stsEmail: process.env.USER_STS_EMAIL || 'virgelio.santos_actionlabs@aboitizpower.com',
  },
  firstApprover: {
    role: 'firstApprover',
    roleName: 'First Level Approver',
    envPrefix: 'FIRST_APPROVER',
    login: 'virgelio.santos_actionlabs+1@aboitizpower.com',
    stsEmail: process.env.FIRST_APPROVER_STS_EMAIL || 'virgelio.santos_actionlabs+1@aboitizpower.com',
  },
  secondApprover: {
    role: 'secondApprover',
    roleName: 'Second Level Approver',
    envPrefix: 'SECOND_APPROVER',
    login: 'virgelio.santos_actionlabs+2@aboitizpower.com',
    stsEmail: process.env.SECOND_APPROVER_STS_EMAIL || 'virgelio.santos_actionlabs+2@aboitizpower.com',
  },
  viewer: {
    role: 'viewer',
    roleName: 'Viewer',
    envPrefix: 'VIEWER',
    login: 'virgelio.santos_actionlabs+3@aboitizpower.com',
    stsEmail: process.env.VIEWER_STS_EMAIL || 'virgelio.santos_actionlabs+3@aboitizpower.com',
  },
};

export const ALL_ROLES = Object.keys(TEST_USERS) as Role[];

/** PingOne sign-in for a role: the Test data tab / `.env` first (via process.env), then the values above. */
export function loginFor(role: Role) {
  const u = TEST_USERS[role];
  const username = process.env[`${u.envPrefix}_USERNAME`] || u.login;
  return {
    username,
    password: process.env[`${u.envPrefix}_PASSWORD`] || process.env.TEST_USER_PASSWORD || (/^mrap_test/i.test(username) ? DEFAULT_TEST_PASSWORD : ''),
  };
}
