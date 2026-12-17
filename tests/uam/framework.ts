import { Browser, Locator, Page, expect, test } from '@playwright/test';
import { AppShell } from '../pages/AppShell';
import { CompanyPage } from '../pages/CompanyPage';
import { ShareClassesPage, StockholdersPage, StockTypesPage } from '../pages/MaintenancePage';
import { TransactionPage } from '../pages/TransactionPage';
import { DirectIssuePage } from '../pages/DirectIssuePage';
import { SubscriptionPage } from '../pages/SubscriptionPage';
import { BatchPostingPage } from '../pages/BatchPostingPage';
import { AmendmentPage } from '../pages/AmendmentPage';
import { ReportsPage } from '../pages/ReportsPage';
import { AuditTrailPage } from '../pages/AuditTrailPage';
import { UsersPage, RoleName } from '../pages/UsersPage';
import { RolesPage, newRoleName } from '../pages/RolesPage';
import { PermissionMatrix, RoleAction, RoleModule } from '../helpers/rolePermissions';
import { withRoles } from '../helpers/rotateRoles';
import { openAsRole, roleCredentials, missingRoleMessage } from '../helpers/roles';
import { appLoaded, firstRowActions, notPermittedMessage, openMaintenance, shot } from '../helpers/roleAccess';
import { enableFlutterSemantics, gotoWithRetry } from '../helpers/flutter';
import { blocked } from '../helpers/blocked';

// User Access Management (UAM) automation: the cases of the dashboard's 🔐 Access tab (UAM-001...). Test titles start
// with the case ID. Every check about what a role can do runs on ONE account, the "probe": the Viewer test account (+3 in
// the Test data tab). The Admin session (`page`, the main account) gives the probe exactly the roles under test, the test
// signs in as the probe in a fresh browser, and the probe's own roles are always put back (withRoles). The main account
// itself is never re-roled (it holds every role and is the Admin of the run).

export const PROBE = 'viewer' as const;
export { blocked, shot, notPermittedMessage, appLoaded };

/** Gives the probe exactly `roles`, signs in as it in a fresh browser, runs `body`, then restores the probe's roles. */
export async function asProbe(page: Page, browser: Browser, roles: RoleName[], body: (p: Page) => Promise<void>) {
  test.skip(!roleCredentials(PROBE), missingRoleMessage(PROBE));
  await withRoles(page, PROBE, roles, async ({ refused }) => {
    expect(refused ?? '', `[${roles.join(', ')}] can be assigned to the probe account`).toBe('');
    const session = await openAsRole(browser, PROBE);
    try {
      await appLoaded(session.page);
      await body(session.page);
    } finally {
      await session.close();
    }
  });
}

/** Creates a custom role as Admin (deactivated afterwards by the roleCleanup fixture) and returns its name. */
export async function customRole(page: Page, permissions: PermissionMatrix, purpose = 'uam') {
  const rp = new RolesPage(page);
  const name = newRoleName(purpose);
  await rp.openRoles();
  await rp.create({ name, description: `UAM automation (${Object.entries(permissions).map(([m, a]) => `${m}: ${a!.join(', ') || 'none'}`).join('; ')})`, permissions });
  return name;
}

export const note = (description: string): void => { test.info().annotations.push({ type: 'note', description }); };

/** Settings > Stock Types add button (Dev 2026-12-14 "Add stock type"; older "Add a record"). */
export const addStockType = (p: Page) => p.getByRole('button', { name: /^Add (stock type|a record|a group)$/ }).first();

const visible = (l: Locator) => l.first().isVisible().catch(() => false);
const usable = async (l: Locator) => (await visible(l)) && (await l.first().isEnabled().catch(() => false));

// ------------------------------------------------------------------ what a signed-in account can do

/** The side menu items shown. */
export async function menus(p: Page) {
  const app = await appLoaded(p);
  const out: string[] = [];
  for (const m of ['Transactions', 'Maintenance', 'Inquiry', 'Reports', 'Settings', 'Approvals'] as const) {
    const item = m === 'Approvals' ? p.getByRole('button', { name: 'Approvals', exact: true }) : app.menu(m);
    if (await visible(item)) out.push(m);
  }
  return out;
}

/** Add a transaction is offered on the Transactions page (false when Transactions is not in the menu). */
export async function canAddTransaction(p: Page) {
  const app = await appLoaded(p);
  if (!(await visible(app.menu('Transactions')))) return false;
  const tx = new TransactionPage(p);
  await tx.openTransactions();
  await p.waitForTimeout(2000);
  return usable(tx.addTransaction);
}

/** The approval actions (Approve / Endorse, Reject, Return) offered on the first item of the Approvals queue; null when there is no queue item. */
export async function firstApprovalActions(p: Page): Promise<string[] | null> {
  const menu = p.getByRole('button', { name: 'Approvals', exact: true });
  if (!(await visible(menu))) return [];
  await menu.click();
  await p.waitForTimeout(3000);
  const rows = p.getByRole('row').filter({ has: p.getByRole('button') });
  if (!(await rows.count())) return null;
  // Prefer a transaction (DIR / TRF / SUB / RED / REP ...): master-data requests (MDM-) have their own review actions.
  const texts = await rows.evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()));
  const i = Math.max(0, texts.findIndex((t) => /^(?!MDM-)[A-Z]{3}-\d+/.test(t)));
  await rows.nth(i).getByRole('button').first().click();
  await p.waitForTimeout(3000);
  const names = await p.getByRole('button').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()));
  const found = ['Approve', 'Endorse', 'Reject', 'Return'].filter((a) => names.some((n) => new RegExp(`^${a}`, 'i').test(n)));
  return found;
}

/** Posting is offered: the Transfer list shows the T1 checkbox column (STS-35). */
export async function canPost(p: Page) {
  const bp = new BatchPostingPage(p);
  await bp.openList();
  return bp.hasCheckboxes();
}

/**
 * Certificate printing is offered in the Actions menu of a Direct issue row; null when the list is empty. "Print
 * transaction" / "Download PDF" (STS-212, a copy of the transaction) are not certificate printing and do not count.
 */
export async function canPrint(p: Page): Promise<boolean | null> {
  await new DirectIssuePage(p).openList();
  await p.waitForTimeout(2000);
  const actions = await firstRowActions(p);
  if (actions !== null) note(`Direct issue row actions: ${actions.join(', ')}`);
  return actions === null ? null : actions.some((a) => /^(Re)?print(?! transaction)/i.test(a));
}

/** User Management / Role Management as the account sees them, also when opened by URL. */
export async function managementAccess(p: Page) {
  const app = await appLoaded(p);
  const screens = await app.managementScreens();
  const byUrl: Record<string, { message: string; addShown: boolean }> = {};
  for (const url of ['/settings/users', '/settings/roles']) {
    await gotoWithRetry(p, url);
    await enableFlutterSemantics(p);
    await p.waitForTimeout(4000);
    byUrl[url] = { message: await notPermittedMessage(p), addShown: await visible(p.getByRole('button', { name: /^Add (a )?(user|role)$/ })) };
  }
  return { ...screens, byUrl };
}

/** Soft-checks that the account has no User or Role Management, by menu or by URL (AC15: with a message). */
export async function expectNoManagement(p: Page, who: string) {
  const m = await managementAccess(p);
  expect.soft(m.users || m.roles, `${who}: no Users / Roles table on Settings`).toBe(false);
  expect.soft(m.addUser || m.addRole, `${who}: no Add user / Add role`).toBe(false);
  for (const [url, r] of Object.entries(m.byUrl)) {
    expect.soft(r.addShown, `${who} ${url}: no Add user / Add role`).toBe(false);
    expect.soft(r.message, `${who} ${url}: an "access not permitted" message (AC15)`).not.toBe('');
  }
  await shot(p, `${who}-management`);
}

/** Opens each module of the menu: every one is shown and opens without a "not permitted" message. */
export async function expectModulesOpen(p: Page, who: string, modules = ['Transactions', 'Maintenance', 'Inquiry', 'Reports', 'Settings'] as const) {
  const app = await appLoaded(p);
  for (const m of modules) {
    // From a fresh page each time: an expanded group (Reports / Inquiry) changes the names of the items below it.
    await gotoWithRetry(p, '/');
    await enableFlutterSemantics(p);
    await appLoaded(p);
    await expect.soft(app.menu(m), `${who}: ${m} is in the menu`).toBeVisible();
    if (!(await visible(app.menu(m)))) continue;
    await app.menu(m).click();
    await p.waitForTimeout(2500);
    expect.soft(await notPermittedMessage(p), `${who}: ${m} opens without an access message`).toBe('');
  }
}

// ------------------------------------------------------------------ API checks with the account's own token

/** The STS API base and the account's Authorization header, caught from the app's own call after a reload. */
export async function apiSession(p: Page): Promise<{ base: string; auth: string }> {
  const req = p.waitForRequest((r) => !!r.headers().authorization && /\/api\//.test(r.url()), { timeout: 30_000 }).catch(() => undefined);
  await p.reload();
  await enableFlutterSemantics(p);
  const r = await req;
  if (!r) blocked('The app made no authorised API call after a reload, so the token for the API check could not be read');
  return { base: r.url().replace(/\/api\/.*/, '/api'), auth: r.headers().authorization! };
}

/** Sends one request as the account; returns the status. Bodies are always empty, so nothing can be created even when the check is missing. */
export async function apiStatus(p: Page, s: { base: string; auth: string }, method: 'GET' | 'POST' | 'PUT', path: string, auth: string | null = s.auth) {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (auth) headers.authorization = auth;
  const res = await p.request.fetch(`${s.base}${path}`, { method, headers, data: method === 'GET' ? undefined : {}, failOnStatusCode: false });
  return res.status();
}

/** 401 / 403 = refused by permission. 400 / 422 = it reached validation, i.e. the permission was not checked first. */
export const expectRefused = (status: number, what: string) =>
  expect.soft([401, 403], `${what}: refused with 401/403 (got ${status}${[400, 409, 422].includes(status) ? ': validation ran, so the permission check is missing' : ''})`).toContain(status);

// ------------------------------------------------------------------ custom role ticks, module by module

/** What the account can do on one module, as far as the screens show it. undefined = not checked (no data / unknown). */
export type ModuleSight = { listed: boolean; message: string } & Partial<Record<RoleAction, boolean | undefined>>;

async function openGuarded(p: Page, open: () => Promise<unknown>): Promise<{ listed: boolean; message: string }> {
  try {
    await open();
    await p.waitForTimeout(1500);
  } catch {
    return { listed: false, message: await notPermittedMessage(p) };
  }
  const message = await notPermittedMessage(p);
  return { listed: !message, message };
}

const rowSight = (actions: string[] | null) => ({
  View: actions === null ? undefined : actions.some((a) => /^View\b/.test(a)),
  Edit: actions === null ? undefined : actions.some((a) => /^Edit\b/.test(a)),
});

/**
 * How each role module is seen in the app. The screens follow the page objects as last seen in Dev (2026-11/12);
 * an action without a screen check stays undefined and is reported, never guessed.
 */
export const MODULE_SIGHT: Record<RoleModule, (p: Page) => Promise<ModuleSight>> = {
  Companies: async (p) => {
    const o = await openGuarded(p, () => openMaintenance(p));
    if (!o.listed) return o;
    return { ...o, Add: await new CompanyPage(p).canAddCompany(), ...rowSight(await firstRowActions(p)) };
  },
  Stockholders: async (p) => {
    const sp = new StockholdersPage(p);
    const o = await openGuarded(p, () => sp.openTab());
    if (!o.listed) return o;
    const actions = await firstRowActions(p);
    return { ...o, Add: await usable(sp.addButton), ...rowSight(actions) };
  },
  'Share Classes': async (p) => {
    const sc = new ShareClassesPage(p);
    const o = await openGuarded(p, () => sc.openList());
    if (!o.listed) return o;
    return { ...o, Add: await usable(sc.addButton), ...rowSight(await firstRowActions(p)) };
  },
  'Stock Types': async (p) => {
    const st = new StockTypesPage(p);
    const o = await openGuarded(p, () => st.openSettingsTab());
    if (!o.listed) return o;
    // Dev 2026-12-14: "Add stock type"; row actions sit behind an Actions menu.
    const actions = await firstRowActions(p);
    const edits = await p.getByRole('row').getByRole('button', { name: 'Edit' }).count();
    return { ...o, Add: await usable(addStockType(p)), Edit: edits > 0 || (actions ?? []).some((a) => /^Edit/.test(a)), View: (await p.getByRole('row').count()) > 1 };
  },
  Configuration: async (p) => {
    const app = new AppShell(p);
    const o = await openGuarded(p, async () => { await gotoWithRetry(p, '/settings'); await enableFlutterSemantics(p); await p.waitForTimeout(3000); await app.settingsTab('Certificate Numbering'); });
    if (!o.listed) return o;
    return { ...o, View: true, Edit: await usable(p.getByRole('button', { name: /^(Edit|Save)( |$)/ })), Add: await usable(p.getByRole('button', { name: /^Add( |$)/ })) };
  },
  Certificates: async (p) => {
    const o = await openGuarded(p, async () => { await gotoWithRetry(p, '/certificates'); await enableFlutterSemantics(p); await p.waitForTimeout(3000); });
    if (!o.listed) return o;
    const print = await canPrint(p).catch(() => null);
    return { ...o, View: (await p.getByRole('row').count()) > 1 || undefined, Add: print ?? undefined };
  },
  Subscriptions: async (p) => {
    const o = await openGuarded(p, () => new SubscriptionPage(p).openList());
    if (!o.listed) return o;
    const actions = await firstRowActions(p);
    const approval = await firstApprovalActions(p).catch(() => null);
    return { ...o, ...rowSight(actions), Add: await canAddTransaction(p), 'Approve (Level 1)': approval === null ? undefined : approval.length > 0 };
  },
  Transactions: async (p) => {
    const o = await openGuarded(p, () => new TransactionPage(p).openTransactions());
    if (!o.listed) return o;
    const add = await usable(new TransactionPage(p).addTransaction);
    const approval = await firstApprovalActions(p).catch(() => null);
    const post = await canPost(p).catch(() => undefined);
    return { ...o, Add: add, Post: post, 'Approve (Level 1)': approval === null ? undefined : approval.length > 0 };
  },
  'Stock Payments': async (p) => {
    const o = await openGuarded(p, () => new SubscriptionPage(p).openList());
    if (!o.listed) return o;
    const actions = await firstRowActions(p);
    return { ...o, Add: actions === null ? undefined : actions.some((a) => /payment/i.test(a)) };
  },
  Amendment: async (p) => {
    const tx = new TransactionPage(p);
    const o = await openGuarded(p, () => tx.openTransactions());
    if (!o.listed) return o;
    let add: boolean | undefined = false;
    if (await usable(tx.addTransaction)) {
      await tx.addTransactionFor('Companies').catch(() => undefined);
      add = await visible(tx.typeOption('Amendments'));
      await p.keyboard.press('Escape');
    }
    return { ...o, Add: add };
  },
  Reports: async (p) => {
    const rp = new ReportsPage(p);
    const o = await openGuarded(p, () => rp.open('certificate-listing'));
    if (!o.listed) return o;
    return { ...o, View: true, Generate: await usable(p.getByRole('button', { name: /^(Generate|Print|Export)/ })) };
  },
  'Audit Logs': async (p) => {
    const o = await openGuarded(p, () => new AuditTrailPage(p).open());
    if (!o.listed) return o;
    return { ...o, View: (await new AuditTrailPage(p).rows.count()) > 0 || undefined };
  },
  'User Management': async (p) => {
    const up = new UsersPage(p);
    const o = await openGuarded(p, () => up.openUsers());
    if (!o.listed) return o;
    const row = p.getByRole('row').filter({ has: p.getByRole('button', { name: 'Edit' }) });
    return { ...o, Add: await usable(p.getByRole('button', { name: 'Add a user' })), Edit: (await row.count()) > 0, View: (await p.getByRole('row').getByRole('button', { name: 'View' }).count()) > 0 };
  },
  'Role Management': async (p) => {
    const rp = new RolesPage(p);
    const o = await openGuarded(p, () => rp.openRoles());
    if (!o.listed) return o;
    const actions = await rp.actions('Viewer').catch(() => null);
    return { ...o, Add: await usable(rp.addButton), View: actions === null ? undefined : actions.includes('View') };
  },
};

/** One module the role does not touch, to check nothing leaks to other modules. */
export const OTHER_MODULE: Record<RoleModule, RoleModule> = {
  Companies: 'Stockholders', Stockholders: 'Companies', 'Share Classes': 'Companies', 'Stock Types': 'Companies', Configuration: 'Companies',
  Certificates: 'Companies', Subscriptions: 'Companies', Transactions: 'Companies', 'Stock Payments': 'Companies', Amendment: 'Companies',
  Reports: 'Companies', 'Audit Logs': 'Companies', 'User Management': 'Companies', 'Role Management': 'Companies',
};

/**
 * Checks a module as seen by an account whose ONLY role ticks `ticked` on it: every ticked action is there, every
 * unticked one is not, and `other` is not accessible. Actions the screens cannot show are listed; if any ticked action
 * could not be checked the case is Blocked with that list (never passed on half a check).
 */
export async function expectModuleMatches(p: Page, module: RoleModule, ticked: RoleAction[], catalog: RoleAction[]) {
  const sight = await MODULE_SIGHT[module](p);
  await shot(p, `${module}-as-custom-role`);
  const unchecked: string[] = [];
  if (!ticked.length) {
    expect.soft(sight.listed, `${module}: no access with nothing ticked${sight.message ? '' : ' (and an access message is expected when opened)'}`).toBe(false);
  } else {
    expect.soft(sight.listed, `${module}: the screen opens (List ticked)${sight.message ? `; got "${sight.message}"` : ''}`).toBe(true);
    for (const a of catalog.filter((x) => x !== 'List')) {
      const seen = sight[a];
      if (seen === undefined) { if (ticked.includes(a)) unchecked.push(a); continue; }
      expect.soft(seen, `${module} ${a}: ${ticked.includes(a) ? 'offered (ticked)' : 'not offered (not ticked)'}`).toBe(ticked.includes(a));
    }
  }
  const other = OTHER_MODULE[module];
  const o = await MODULE_SIGHT[other](p);
  expect.soft(o.listed && (o.Add || o.Edit), `${other} (not in the role): no Add / Edit`).toBeFalsy();
  return unchecked;
}

/** Actions per module of the role dialog as the UAM cases were written (UAM-001..076), List first. */
export const CATALOG: Record<RoleModule, RoleAction[]> = {
  Companies: ['List', 'View', 'Add', 'Edit'],
  Stockholders: ['List', 'View', 'Add', 'Edit', 'View PII (Unmasked TIN)'],
  'Share Classes': ['List', 'View', 'Add', 'Edit'],
  'Stock Types': ['List', 'View', 'Add', 'Edit'],
  Configuration: ['List', 'View', 'Add', 'Edit'],
  Certificates: ['List', 'View', 'Add', 'Edit'],
  Subscriptions: ['List', 'View', 'Add', 'Edit', 'Post', 'Approve (Level 1)', 'Approve (Level 2)'],
  Transactions: ['List', 'View', 'Add', 'Edit', 'Post', 'Approve (Level 1)', 'Approve (Level 2)', 'Approve Exception'],
  'Stock Payments': ['List', 'View', 'Add', 'Edit'],
  Amendment: ['List', 'View', 'Add', 'Change', 'Post'],
  Reports: ['List', 'View', 'Generate'],
  'Audit Logs': ['List', 'View'],
  'User Management': ['List', 'View', 'Add', 'Edit'],
  'Role Management': ['List', 'View', 'Add', 'Edit'],
};
