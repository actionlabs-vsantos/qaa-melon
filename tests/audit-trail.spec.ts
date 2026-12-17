import type { Browser, Page } from '@playwright/test';
import { test, expect, runAsUser } from './fixtures';
import { AuditTrailPage, AuditEntry, COLUMNS, COL } from './pages/AuditTrailPage';
import { AppShell } from './pages/AppShell';
import { openAsRole, roleCredentials, missingRoleMessage, TEST_USERS, Role } from './helpers/roles';
import { enableFlutterSemantics, gotoWithRetry, typeInto } from './helpers/flutter';
import { USERNAME_FIELD, PINGONE_LOGIN_URL, hasSessionToken } from './helpers/auth';
import { humanId } from './helpers/testData';
import { blocked } from './helpers/blocked';
import { STORAGE_STATE } from '../playwright.config';
import { anyDialog } from './helpers/dialogs';

// STS-167 User Activity Audit Trail (Reports > Activity Audit Trail, /reports/audit-trail). Cases TC-729..756.
// Runs as the User role. What the screen shows is checked in the UI; what was logged (actions, before / after values,
// context columns) is read from the same backend the screen uses (GET /api/audit), with the signed-in session.
// Seen in Dev 2026-11-06: auth.login / auth.denied are logged with User "system" and the account in Entity (user/<id>);
// auth.logout is not logged; Client version is always empty (open BA question, see the story notes).

runAsUser();

const USER_EMAIL = TEST_USERS.user.stsEmail;
const T1_EMAIL = TEST_USERS.firstApprover.stsEmail;
const since = (iso: string) => (e: AuditEntry) => e.timestamp >= iso;
const nowIso = () => new Date(Date.now() - 2000).toISOString();

/** Signs in as a role in its own browser, or Blocks the case when the account is missing / refused by STS. */
async function asRole(browser: Browser, role: Role) {
  if (!roleCredentials(role)) blocked(missingRoleMessage(role));
  try {
    return await openAsRole(browser, role);
  } catch (e) {
    blocked(`The ${TEST_USERS[role].roleName} test account could not sign in to STS (${String(e).split('\n')[0].slice(0, 160)}); in Dev 2026-11-06 the Viewer account was inactive`);
  }
}

async function adminPage(browser: Browser) {
  const context = await browser.newContext({ storageState: STORAGE_STATE });
  return { page: await context.newPage(), close: () => context.close() };
}

test.describe('View', () => {
  test('TC-729 Verify the User role can open the Activity Audit Trail from the Reports menu', async ({ page }) => {
    const at = new AuditTrailPage(page);
    await at.openFromMenu();
    await expect(page.getByText('Review user activity across the system')).toBeVisible();
    expect(await at.total(), 'the list has entries').toBeGreaterThan(0);
    expect(await at.listLabel()).toMatch(/Showing 1 to 20 of [\d,]+ record/);
    // Newest first: the list sorts on the time (IDs written in the same moment can be slightly out of order).
    const times = (await at.rowCells()).map((c) => Date.parse(c[COL.occurredAt].replace(/ (AM|PM)$/, ' $1')));
    expect(times.length).toBeGreaterThan(1);
    for (const t of times) expect(t, 'Occurred at is a date and time').not.toBeNaN();
    expect(times, 'newest entry first').toEqual([...times].sort((a, b) => b - a));
  });

  test('TC-730 Verify the Admin can view the activity audit trail', async ({ browser }) => {
    const { page, close } = await adminPage(browser);
    try {
      const at = new AuditTrailPage(page);
      await at.openFromMenu();
      expect(await at.total()).toBeGreaterThan(0);
      await expect(at.rows.first()).toBeVisible();
    } finally {
      await close();
    }
  });

  test('TC-731 Verify the First and Second Level Approvers can view the activity audit trail', async ({ browser }) => {
    test.setTimeout(300_000);
    for (const role of ['firstApprover', 'secondApprover'] as Role[]) {
      const { page, close } = await asRole(browser, role);
      try {
        const at = new AuditTrailPage(page);
        await at.openFromMenu();
        expect(await at.total(), `${role} sees entries`).toBeGreaterThan(0);
        await expect(at.rows.first()).toBeVisible();
      } finally {
        await close();
      }
    }
  });

  test('TC-732 Verify the Viewer can view the activity audit trail', async ({ browser }) => {
    test.setTimeout(300_000);
    const { page, close } = await asRole(browser, 'viewer');
    try {
      const at = new AuditTrailPage(page);
      await at.openFromMenu();
      expect(await at.total()).toBeGreaterThan(0);
      await expect(at.rows.first()).toBeVisible();
    } finally {
      await close();
    }
  });

  test('TC-733 Verify the activity audit trail shows the activity of other users', async ({ page, browser }) => {
    test.setTimeout(300_000);
    const start = nowIso();
    const other = await asRole(browser, 'firstApprover');
    try {
      await new AppShell(other.page).open();
      await other.page.waitForTimeout(3000);
    } finally {
      await other.close();
    }
    const at = new AuditTrailPage(page);
    await at.open();
    await at.waitForEntries(T1_EMAIL, 'User', (e) => e.actorEmail === T1_EMAIL && e.timestamp >= start);
    await at.search(T1_EMAIL, 'User');
    const users = (await at.rowCells()).map((c) => c[COL.user]);
    expect(users.length, 'the other user\'s entries are listed').toBeGreaterThan(0);
    for (const u of users) expect(u).toBe(T1_EMAIL);
  });

  test('TC-734 Verify paging of the activity audit trail', async ({ page }) => {
    const at = new AuditTrailPage(page);
    await at.open();
    const prev = page.getByRole('button', { name: /Prev/ });
    await expect(prev).toBeDisabled();
    const first = (await at.rowCells())[0][COL.id];
    await page.getByRole('button', { name: /Next/ }).click();
    await expect.poll(() => at.listLabel()).toMatch(/Showing 21 to 40 of/);
    expect(await at.listLabel()).toMatch(/Page 2 of/);
    expect((await at.rowCells())[0][COL.id]).not.toBe(first);
    await prev.click();
    await expect.poll(() => at.listLabel()).toMatch(/Showing 1 to 20 of/);
  });
});

test.describe('Filter', () => {
  test('TC-735 Verify filtering the activity audit trail by user', async ({ page }) => {
    const at = new AuditTrailPage(page);
    await at.open();
    const all = await at.total();
    await at.search('virgelio.santos_actionlabs+admin', 'User');
    const users = (await at.rowCells()).map((c) => c[COL.user]);
    expect(users.length).toBeGreaterThan(0);
    for (const u of users) expect(u).toContain('virgelio.santos_actionlabs+admin');
    expect(await at.total(), 'fewer records than all activity').toBeLessThan(all);
  });

  test('TC-736 Verify filtering the activity audit trail by action', async ({ page }) => {
    const at = new AuditTrailPage(page);
    await at.open();
    await at.search('auth.login', 'Action');
    const actions = (await at.rowCells()).map((c) => c[COL.action]);
    expect(actions.length).toBeGreaterThan(0);
    for (const a of actions) expect(a).toBe('auth.login');
  });

  test('TC-737 Verify filtering the activity audit trail by entity', async ({ page }) => {
    const at = new AuditTrailPage(page);
    await at.open();
    await at.search('company', 'Entity');
    const entities = (await at.rowCells()).map((c) => c[COL.entity]);
    expect(entities.length).toBeGreaterThan(0);
    for (const e of entities) expect(e.toLowerCase()).toContain('company');
  });

  test('TC-738 Verify filtering the activity audit trail by date range', async ({ page }) => {
    const at = new AuditTrailPage(page);
    await at.open();
    const all = await at.total();
    await at.pickDate('From');
    await at.pickDate('To');
    const url = new URL(await at.submit());
    const today = new Date();
    const ymd = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    // The list shows local time, so the picked day must start at local midnight. Checking the period that is sent makes
    // the result the same at any hour: Dev sends the day as UTC (8 hours off), which only empties the list before 08:00.
    const midnight = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
    expect.soft(Date.parse(url.searchParams.get('from') ?? ''), `the period starts at local midnight of ${ymd} (sent: ${url.searchParams.get('from')})`).toBe(midnight);
    const dates = (await at.rowCells()).map((c) => c[COL.occurredAt]);
    expect(dates.length).toBeGreaterThan(0);
    for (const d of dates) expect(d.startsWith(ymd), `${d} is today (${ymd})`).toBe(true);
    expect(await at.total()).toBeLessThanOrEqual(all);
  });

  test('TC-739 Verify Clear resets the activity audit trail filters', async ({ page }) => {
    const at = new AuditTrailPage(page);
    await at.open();
    const all = await at.total();
    await at.search('auth.login', 'Action');
    expect(await at.total()).toBeLessThan(all);
    await at.clear();
    await expect.poll(() => at.total()).toBeGreaterThanOrEqual(all);
    expect(await at.listLabel()).toMatch(/All activity/);
  });

  test('TC-740 Verify a search with no match shows no records', async ({ page }) => {
    const at = new AuditTrailPage(page);
    await at.open();
    await at.search(humanId('nomatch'), 'Action');
    await expect(at.rows).toHaveCount(0);
    expect(await at.total()).toBe(0);
    await expect(page.getByText(/No activity matches your filters/)).toBeVisible();
    await expect(page.getByText(/error|failed/i)).toHaveCount(0);
  });

  test('TC-741 Verify a future date cannot be picked in the date range', async ({ page }) => {
    const today = new Date();
    const tomorrow = new Date(today.getTime() + 86_400_000);
    if (tomorrow.getMonth() !== today.getMonth()) blocked('Today is the last day of the month: tomorrow is not on the calendar page that opens; run on another day');
    const at = new AuditTrailPage(page);
    await at.open();
    await page.getByRole('button', { name: 'From', exact: true }).first().click();
    await expect(page.getByRole('button', { name: 'OK', exact: true })).toBeVisible();
    const day = at.dayButton(tomorrow.getDate());
    await expect(day, 'tomorrow is disabled').toBeDisabled();
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  });
});

test.describe('Read-only', () => {
  test('TC-742 Verify audit trail entries offer only the View action', async ({ page, browser }) => {
    const at = new AuditTrailPage(page);
    await at.open();
    expect(await at.rowActionNames(at.rows.first())).toEqual(['View']);
    await page.keyboard.press('Escape');
    const admin = await adminPage(browser);
    try {
      const aat = new AuditTrailPage(admin.page);
      await aat.open();
      expect(await aat.rowActionNames(aat.rows.first()), 'Admin').toEqual(['View']);
    } finally {
      await admin.close();
    }
  });

  test('TC-743 Verify the audit log details of an entry are read-only', async ({ page }) => {
    const at = new AuditTrailPage(page);
    await at.open();
    await at.view(at.rows.first());
    // Before / After are shown in boxes that are disabled; every box of the dialog must be.
    const dialog = page.getByRole('alertdialog').or(page.getByRole('dialog')).first();
    const boxes = dialog.getByRole('textbox');
    for (let i = 0; i < (await boxes.count()); i++) await expect(boxes.nth(i), `box ${i} is not editable`).toBeDisabled();
    const buttons = await dialog.getByRole('button').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()));
    expect(buttons, 'Close is the only button').toEqual(['Close']);
    for (const b of buttons) expect(b, 'no change action in the dialog').not.toMatch(/^(Edit|Delete|Save|Update|Remove)$/i);
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(page.getByText('Audit Log Details')).toBeHidden();
  });

  test('TC-744 Verify an audit trail entry cannot be changed or deleted through the API', async ({ page }) => {
    const at = new AuditTrailPage(page);
    await at.open();
    // The User role's own latest entry (its nav.view of this page), so nothing else is touched if the API accepts a change.
    const [own] = await at.waitForEntries(USER_EMAIL, 'User', (e) => e.actorEmail === USER_EMAIL);
    for (const method of ['PUT', 'PATCH', 'DELETE'] as const) {
      const status = await at.tryChange(method, own.id);
      expect(status, `${method} /api/audit/${own.id} is rejected`).toBeGreaterThanOrEqual(400);
      expect(status).toBeLessThan(500);
    }
    const res = await at.entry(own.id);
    expect(res.status(), 'the entry still exists').toBe(200);
    const after = await res.json();
    expect({ action: after.action, entityRef: after.entityRef, outcome: after.outcome }).toEqual({ action: own.action, entityRef: own.entityRef, outcome: own.outcome });
  });
});

test.describe('Logged details', () => {
  test('TC-745 Verify the activity audit trail list shows the logged columns', async ({ page }) => {
    const at = new AuditTrailPage(page);
    await at.open();
    expect(await at.headers()).toEqual([...COLUMNS]);
  });

  test('TC-746 Verify the audit log details match the entry in the list', async ({ page }) => {
    const at = new AuditTrailPage(page);
    await at.open();
    const cells = (await at.rowCells())[0];
    await at.view(at.rows.first());
    // Flutter keeps the labels in semantics text nodes (not innerText): read the dialog's accessibility snapshot.
    const details = await page.getByRole('alertdialog').or(page.getByRole('dialog')).first().ariaSnapshot();
    for (const i of [COL.id, COL.occurredAt, COL.user, COL.action, COL.entity, COL.requestId, COL.ip, COL.outcome]) {
      if (cells[i] && cells[i] !== '—') expect(details, `details show ${COLUMNS[i]}`).toContain(cells[i]);
    }
    await page.getByRole('button', { name: 'Close', exact: true }).click();
  });

  test('TC-747 Verify the context columns are filled for a new entry', async ({ page }) => {
    const start = nowIso();
    await new AppShell(page).open();
    await gotoWithRetry(page, '/maintenance');
    await enableFlutterSemantics(page);
    await page.waitForTimeout(3000);
    const at = new AuditTrailPage(page);
    await at.open();
    const [e] = await at.waitForEntries(USER_EMAIL, 'User', (x) => x.action === 'nav.view' && /^\/maintenance/.test(x.entityRef ?? '') && x.timestamp >= start);
    expect(e.requestId, 'Request ID').toBeTruthy();
    expect(e.ipAddress, 'IP address').toMatch(/\d+\.\d+\.\d+\.\d+|:/);
    expect(e.userAgent, 'User agent').toMatch(/Mozilla|Chrome/);
    expect(e.outcome).toBe('SUCCESS');
    expect.soft(e.clientVersion, 'Client version (the app version; open BA question whether it is required)').toBeTruthy();
  });
});

test.describe('Authentication events', () => {
  test('TC-748 Verify a successful sign-in is logged as auth.login', async ({ page, browser }) => {
    test.setTimeout(300_000);
    const start = nowIso();
    const { page: p, close } = await asRole(browser, 'user');
    let userId = '';
    try {
      const own = new AuditTrailPage(p);
      await own.open();
      const s = await own.session();
      userId = String((s as any).userId ?? (s as any).id ?? (s as any).user?.id ?? '');
    } finally {
      await close();
    }
    const at = new AuditTrailPage(page);
    await at.open();
    const logins = await at.waitForEntries('auth.login', 'Action', (e) => e.timestamp >= start && (!userId || e.entityRef === `user/${userId}`));
    const e = logins[logins.length - 1];
    expect(e.outcome).toBe('SUCCESS');
    expect(JSON.stringify(e.after), 'After holds the role codes').toMatch(/USER/);
    if (userId) expect(e.entityRef).toBe(`user/${userId}`);
    // Dev logs the login with User "system" (the account is in Entity); the Jira comment's sample shows the user here.
    test.info().annotations.push({ type: 'finding', description: `auth.login User column = "${e.actorEmail ?? e.actor}", Entity = ${e.entityRef}` });
  });

  test('TC-749 Verify a denied sign-in is logged as auth.denied with the reason', async ({ page, browser }) => {
    test.setTimeout(300_000);
    const creds = roleCredentials('viewer');
    if (!creds) blocked(missingRoleMessage('viewer'));
    const start = nowIso();
    const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    try {
      const p = await context.newPage();
      await gotoWithRetry(p, PINGONE_LOGIN_URL);
      const user = p.locator(USERNAME_FIELD).first();
      await expect(user).toBeVisible({ timeout: 40_000 });
      await user.fill(creds!.username);
      const password = p.locator('input[type="password"]').first();
      if (!(await password.isVisible())) await p.getByRole('button', { name: /next|continue|sign ?on|sign ?in|log ?in/i }).first().click();
      await password.fill(creds!.password);
      await p.getByRole('button', { name: /sign ?on|sign ?in|log ?in|submit|continue/i }).first().click();
      await p.waitForTimeout(15_000);
      if (await hasSessionToken(p)) blocked('Needs an inactive STS account: the Viewer test account (mrap_test4) is active again, so its sign-in is not denied');
      await enableFlutterSemantics(p).catch(() => {});
      await expect(p.getByRole('group', { name: /not authorized to access this system/i })).toBeVisible();
    } finally {
      await context.close();
    }
    const at = new AuditTrailPage(page);
    await at.open();
    const [e] = await at.waitForEntries('auth.denied', 'Action', since(start));
    expect(e.outcome).toBe('DENIED');
    expect(JSON.stringify(e.after), 'the reason is logged').toMatch(/reason/);
    expect(e.entityRef).toMatch(/^user\/\d+/);
  });

  test('TC-750 Verify signing out is logged as auth.logout', async ({ page, browser }) => {
    test.setTimeout(300_000);
    const { page: p, close } = await asRole(browser, 'user');
    const start = nowIso();
    try {
      await new AppShell(p).open();
      await p.getByRole('button', { name: 'Sign out' }).click();
      await anyDialog(p).getByRole('button', { name: 'Sign out' }).click(); // confirm
      await p.waitForTimeout(5000);
    } finally {
      await close();
    }
    const at = new AuditTrailPage(page);
    await at.open();
    let found: AuditEntry[] = [];
    await expect.poll(async () => {
      found = (await at.entries('auth.logout', 'Action', 50)).items.filter(since(start));
      return found.length;
    }, { timeout: 30_000, message: 'an auth.logout entry after the sign out (none seen in Dev on 2026-11-06)' }).toBeGreaterThan(0);
    expect(found[0].outcome).toBe('SUCCESS');
  });
});

test.describe('Data changes', () => {
  test('TC-751 Verify creating a company is logged with its values', async ({ page, ownedCompany }) => {
    const { data } = ownedCompany;
    const at = new AuditTrailPage(page);
    await at.open();
    const [e] = await at.waitForEntries(data.code, 'Entity', (x) => x.action === 'company.create');
    expect(e.actorEmail).toBe(USER_EMAIL);
    expect(e.entityRef).toBe(`company/${data.code}`);
    expect(e.before ?? null).toBeNull();
    expect(JSON.stringify(e.after)).toContain(data.name);
    await at.search(data.code, 'Entity');
    const actions = (await at.rowCells()).map((c) => c[COL.action]);
    expect(actions, 'listed on the screen').toContain('company.create');
  });

  test('TC-752 Verify updating a company is logged with the values before and after', async ({ page, ownedCompany }) => {
    const { co, data } = ownedCompany;
    const businessName = humanId('Audit ');
    await co.search(data.code);
    await co.rowAction(data.code, 'Edit');
    await expect(co.dialog).toBeVisible();
    await typeInto(page, co.dialog.getByRole('textbox').nth(2), businessName);
    await co.save();
    await expect(co.dialog).toBeHidden({ timeout: 15_000 });
    const at = new AuditTrailPage(page);
    await at.open();
    const [e] = await at.waitForEntries(data.code, 'Entity', (x) => x.action === 'company.update');
    expect(e.actorEmail).toBe(USER_EMAIL);
    expect(e.entityRef).toBe(`company/${data.code}`);
    expect((e.before as any)?.businessName, 'Before = old business name').toBe(data.businessName);
    expect((e.after as any)?.businessName, 'After = new business name').toBe(businessName);
  });

  test('TC-753 Verify deactivating a company is logged', async ({ page, ownedCompany }) => {
    const { co, data } = ownedCompany;
    const start = nowIso();
    await co.deactivateCreated();
    const at = new AuditTrailPage(page);
    await at.open();
    const [e] = await at.waitForEntries(data.code, 'Entity', since(start));
    expect(e.actorEmail).toBe(USER_EMAIL);
    expect(e.action).toMatch(/^company\./);
    expect((e.before as any)?.inactive, 'status before: active').toBe(false);
    expect((e.after as any)?.inactive, 'status after: inactive').toBe(true);
  });
});

test.describe('Navigation history', () => {
  async function visit(page: Page, path: string) {
    await gotoWithRetry(page, path);
    await enableFlutterSemantics(page);
    await page.waitForTimeout(3000);
  }

  test('TC-754 Verify opening a page is logged as nav.view with the previous screen', async ({ page }) => {
    const start = nowIso();
    const shell = new AppShell(page);
    await shell.open();
    await shell.goTo('Transactions', /\/transactions/);
    await page.waitForTimeout(2000);
    await shell.goTo('Maintenance', /\/maintenance/);
    await page.waitForTimeout(3000);
    const at = new AuditTrailPage(page);
    await at.open();
    // Maintenance also logs its default tab (from /maintenance), about a millisecond apart and not always in order, so
    // the page change is looked for among all its entries.
    const found = await at.waitForEntries(USER_EMAIL, 'User', (x) => x.action === 'nav.view' && /^\/maintenance/.test(x.entityRef ?? '') && x.timestamp >= start);
    const froms = found.map((x) => JSON.stringify(x.after));
    expect(froms.some((f) => /"from":"\/transactions/.test(f)), `After holds the previous screen: ${froms.join(', ')}`).toBe(true);
  });

  test('TC-755 Verify page changes in every module are logged', async ({ page }) => {
    const start = nowIso();
    const routes = ['/transactions', '/maintenance', '/reports/audit-trail', '/settings'];
    for (const r of routes) await visit(page, r);
    const at = new AuditTrailPage(page);
    await at.ensureApi();
    let navs: AuditEntry[] = [];
    await expect.poll(async () => {
      navs = (await at.entries(USER_EMAIL, 'User', 100)).items.filter((x) => x.action === 'nav.view' && x.timestamp >= start).reverse();
      return routes.every((r) => navs.some((n) => (n.entityRef ?? '').startsWith(r)));
    }, { timeout: 30_000, message: `nav.view for ${routes.join(', ')}` }).toBe(true);
    const order = routes.map((r) => navs.findIndex((n) => (n.entityRef ?? '').startsWith(r)));
    expect(order, 'in the order opened').toEqual([...order].sort((a, b) => a - b));
  });

  test('TC-756 Verify dialogs, filters and paging are not logged as navigation', async ({ page }) => {
    const at = new AuditTrailPage(page);
    await at.open();
    await page.waitForTimeout(3000);
    const [latest] = await at.waitForEntries(USER_EMAIL, 'User', (x) => x.action === 'nav.view');
    await at.view(at.rows.first());
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    await at.search('auth.login', 'Action');
    await at.clear();
    await page.getByRole('button', { name: /Next/ }).click();
    await page.waitForTimeout(3000);
    // Other sessions may use the same account in parallel: only entries of this page (its route, or coming from it) count.
    const ofThisPage = (x: AuditEntry) => /audit-trail/.test(`${x.entityRef} ${JSON.stringify(x.after)}`);
    const newer = (await at.entries(USER_EMAIL, 'User', 50)).items.filter((x) => x.action === 'nav.view' && Number(x.id) > Number(latest.id) && ofThisPage(x));
    expect(newer.map((n) => n.entityRef), 'no nav.view for dialog / filter / paging').toEqual([]);
  });
});
