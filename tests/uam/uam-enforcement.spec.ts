import { test, expect } from '../fixtures';
import { Page } from '@playwright/test';
import { UsersPage } from '../pages/UsersPage';
import { RolesPage } from '../pages/RolesPage';
import { StockholdersPage } from '../pages/MaintenancePage';
import { AuditTrailPage, AuditEntry } from '../pages/AuditTrailPage';
import { AppShell } from '../pages/AppShell';
import { SYSTEM_ROLES, rolesTall } from '../helpers/rolePermissions';
import { withRoles, setUserRoles } from '../helpers/rotateRoles';
import { TEST_USERS } from '../helpers/testUsers';
import { enableFlutterSemantics, gotoWithRetry } from '../helpers/flutter';
import { routeGstatic } from '../helpers/gstatic';
import { firstRowActions } from '../helpers/roleAccess';
import { PROBE, apiSession, apiStatus, asProbe, blocked, customRole, expectRefused, note, notPermittedMessage, shot } from './framework';

// UAM-138..152 (🔐 Access tab): enforcement beyond the menus. Direct URLs and the backend itself (the probe's own token,
// always with an EMPTY body so nothing can be created even when a check is missing: 401/403 = refused, 400/422 = it
// reached validation, so the permission was not checked), segregation of duties on the main account's own work, TIN
// masking, the audit trail of access changes and Role Management rules (STS-178 AC10, AC11, AC17).

test.use({ viewport: rolesTall });
test.setTimeout(10 * 60_000);

const PROBE_EMAIL = TEST_USERS[PROBE].stsEmail;

// ---------------------------------------------------------------- Direct URL and API (AC15)

test('UAM-138 Viewer cannot open a transaction form by its URL', async ({ page, browser }) => {
  await asProbe(page, browser, ['Viewer'], async (p) => {
    for (const url of ['/transactions/new', '/transactions/transfers/new', '/maintenance/companies/new']) {
      await gotoWithRetry(p, url);
      await enableFlutterSemantics(p);
      await p.waitForTimeout(4000);
      await shot(p, `viewer${url.replace(/\//g, '-')}`);
      const save = p.getByRole('button', { name: /^(Save|Submit|Save draft|Print)( |$)/ });
      const usable = (await save.first().isVisible().catch(() => false)) && (await save.first().isEnabled().catch(() => false));
      expect.soft(usable, `${url}: no usable Save / Submit for a Viewer (landed on ${p.url()})`).toBe(false);
    }
    note('Dev transaction forms are dialogs without their own URL: the backend side is UAM-139..141');
  });
});

test('UAM-139 The backend refuses a Viewer creating a company', async ({ page, browser }) => {
  await asProbe(page, browser, ['Viewer'], async (p) => {
    const s = await apiSession(p);
    expectRefused(await apiStatus(p, s, 'POST', '/companies'), 'Viewer POST /api/companies');
  });
});

test('UAM-140 The backend refuses a User changing a user account', async ({ page, browser }) => {
  await asProbe(page, browser, ['User'], async (p) => {
    const s = await apiSession(p);
    const list = await apiStatus(p, s, 'GET', '/users');
    if (list === 404) blocked('GET /api/users answers 404 in Dev: the user list endpoint has another path; check in DevTools as Admin');
    expectRefused(list, 'User GET /api/users');
    const put = await apiStatus(p, s, 'PUT', '/users/1');
    if (put === 404) note('PUT /api/users/1 answered 404 (id unknown): only the GET was judged');
    else expectRefused(put, 'User PUT /api/users/1');
  });
});

test('UAM-141 The backend refuses an approver submitting a transaction', async ({ page, browser }) => {
  await asProbe(page, browser, ['First Level Approver'], async (p) => {
    const s = await apiSession(p);
    expectRefused(await apiStatus(p, s, 'POST', '/transactions/transfers'), 'T1 POST /api/transactions/transfers');
  });
});

test('UAM-142 A signed-out browser cannot open any page', async ({ browser }) => {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  await routeGstatic(context);
  try {
    const p = await context.newPage();
    for (const url of ['/transactions', '/maintenance', '/settings/users', '/reports']) {
      await p.goto(url).catch(() => undefined);
      await p.waitForTimeout(6000);
      await enableFlutterSemantics(p).catch(() => undefined);
      await expect.soft(p.getByRole('button', { name: 'Sign out' }), `${url}: not signed in (landed on ${p.url()})`).toHaveCount(0);
      await expect.soft(p.getByRole('row').filter({ has: p.getByRole('cell') }), `${url}: no data rows shown`).toHaveCount(0);
    }
    await shot(p, 'signed-out');
  } finally {
    await context.close();
  }
});

test('UAM-143 The backend refuses calls without a valid token', async ({ page }) => {
  await new AppShell(page).open();
  const s = await apiSession(page);
  expectRefused(await apiStatus(page, s, 'GET', '/companies', null), 'GET /api/companies without a token');
  expectRefused(await apiStatus(page, s, 'GET', '/companies', 'Bearer invalid.token.value'), 'GET /api/companies with an invalid token');
});

// ---------------------------------------------------------------- Segregation of duties (main account: User + T1 + T2)

/** Approvals rows of the main account that mention `who`, with their text. */
async function approvalRowsMentioning(p: Page, who: string, extra?: RegExp) {
  const menu = p.getByRole('button', { name: 'Approvals', exact: true });
  if (!(await menu.isVisible().catch(() => false))) return [];
  await menu.click();
  await p.waitForTimeout(3000);
  const rows = p.getByRole('row').filter({ has: p.getByRole('cell') });
  const texts = await rows.evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').replace(/\s+/g, ' ')));
  return texts.map((t, i) => ({ i, t })).filter(({ t }) => t.includes(who) && (!extra || extra.test(t)));
}

/** Opens the i-th Approvals row and tells whether Approve can be clicked, with any SoD reason shown. */
async function approveState(p: Page, i: number) {
  await p.getByRole('row').filter({ has: p.getByRole('cell') }).nth(i).getByRole('button').first().click();
  await p.waitForTimeout(3000);
  const approve = p.getByRole('button', { name: /^(Approve|Endorse)/i }).first();
  const enabled = (await approve.isVisible().catch(() => false)) && (await approve.isEnabled().catch(() => false)) && (await approve.getAttribute('aria-disabled')) !== 'true';
  const reason = (await notPermittedMessage(p)) || (await p.getByText(/own transaction|you (submitted|approved|encoded)|segregation|same user/i).first().innerText().catch(() => ''));
  return { enabled, reason };
}

test('UAM-144 A maker cannot approve their own transaction', async ({ page }) => {
  const app = new AppShell(page);
  await app.open();
  const me = (await app.signedInUser()).name.replace(/\s*\(.*\)$/, '');
  const own = await approvalRowsMentioning(page, me);
  if (!own.length) blocked(`No transaction submitted by ${me} is in the main account's Approvals queue (or the queue does not show the encoder)`);
  const { enabled, reason } = await approveState(page, own[0].i);
  await shot(page, 'sod-own');
  note(`Row: ${own[0].t.slice(0, 200)}; reason shown: ${reason || 'none'}`);
  expect(enabled, 'Approve is disabled on the own transaction').toBe(false);
});

test('UAM-145 The first-level approver of a transaction cannot also give its final approval', async ({ page }) => {
  const app = new AppShell(page);
  await app.open();
  const me = (await app.signedInUser()).name.replace(/\s*\(.*\)$/, '');
  const rows = await approvalRowsMentioning(page, me, /final|2nd level|second level|level 2/i);
  if (!rows.length) blocked(`No transaction approved at T1 by ${me} and waiting for final approval is listed in the main account's queue`);
  const { enabled, reason } = await approveState(page, rows[0].i);
  await shot(page, 'sod-both-levels');
  note(`Row: ${rows[0].t.slice(0, 200)}; reason shown: ${reason || 'none'}`);
  expect(enabled, 'final approval is disabled for the T1 approver of the same transaction').toBe(false);
});

// ---------------------------------------------------------------- PII

test('UAM-146 TIN is masked for a role without View PII', async ({ page, browser }) => {
  await asProbe(page, browser, ['Viewer'], async (p) => {
    const sp = new StockholdersPage(p);
    await sp.openTab();
    await p.waitForTimeout(2500);
    const listText = (await p.getByRole('row').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') || e.textContent || '').join('\n')));
    const actions = await firstRowActions(p);
    if (actions === null) blocked('No stockholder is listed for the Viewer');
    if (actions.includes('View')) {
      await p.getByRole('row').filter({ has: p.getByRole('button', { name: 'Actions' }) }).first().getByRole('button', { name: 'Actions' }).click();
      await p.getByRole('menuitem', { name: 'View', exact: true }).click();
      await p.waitForTimeout(2500);
    }
    await shot(p, 'viewer-stockholder');
    const text = `${listText}\n${(await new RolesPage(p).messages()).join('\n')}`;
    const unmasked = text.match(/TIN[^\n\d*•xX]{0,30}(\d{3}-?\d{3}-?\d{3}(?:-?\d{3,5})?)\b/);
    expect(unmasked?.[1] ?? '', 'no full TIN is shown to a Viewer').toBe('');
  });
});

// ---------------------------------------------------------------- Audit (STS-167)

/** Trail entries written since `since` whose text mentions `what`. */
async function trailMentions(page: Page, since: string, what: string) {
  const at = new AuditTrailPage(page);
  await at.open();
  let found: AuditEntry[] = [];
  await expect.poll(async () => {
    found = (await at.entries('', 'User', 100)).items.filter((e) => e.timestamp >= since && JSON.stringify(e).includes(what));
    return found.length;
  }, { timeout: 45_000, message: `audit entries mentioning ${what}` }).toBeGreaterThan(0);
  await test.info().attach('audit-entries.json', { body: JSON.stringify(found, null, 2), contentType: 'application/json' });
  return found;
}

test('UAM-147 A role change of a user is recorded in the Activity Audit Trail', async ({ page }) => {
  const since = new Date(Date.now() - 60_000).toISOString();
  await withRoles(page, PROBE, ['Viewer'], async () => {
    await setUserRoles(page, PROBE, ['User', 'Viewer']);
  });
  const found = await trailMentions(page, since, PROBE_EMAIL.split('@')[0]);
  const text = JSON.stringify(found);
  expect.soft(text, 'the entry shows the roles').toMatch(/VIEWER|Viewer|USER|roles?/);
  expect.soft(found.some((e) => !!e.before && !!e.after), 'old and new values are recorded').toBe(true);
});

test('UAM-148 Creating and editing a custom role is recorded in the Activity Audit Trail', async ({ page, roleCleanup }) => {
  const since = new Date(Date.now() - 60_000).toISOString();
  const role = await customRole(page, { Companies: ['List'] });
  await new RolesPage(page).editPermissions(role, { Companies: ['View'] });
  const found = await trailMentions(page, since, role);
  expect.soft(found.length, 'a creation and a change entry').toBeGreaterThanOrEqual(2);
});

// ---------------------------------------------------------------- Role Management (AC10, AC11, AC17)

test('UAM-149 Roles table lists every role with type, users and status', async ({ page }) => {
  const rp = new RolesPage(page);
  await rp.openRoles();
  const headers = (await rp.headers()).map((h) => h.toUpperCase());
  await shot(page, 'roles-table');
  for (const h of ['TYPE', 'USERS', 'STATUS']) expect.soft(headers.some((x) => x.includes(h)), `a ${h} column (got ${headers.join(', ')})`).toBe(true);
  for (const r of SYSTEM_ROLES) await expect.soft(await rp.showRow(r), `${r} is listed`).toBeVisible();
});

test('UAM-150 System roles cannot be edited or deactivated', async ({ page }) => {
  const rp = new RolesPage(page);
  await rp.openRoles();
  for (const r of SYSTEM_ROLES) {
    const actions = await rp.actions(r);
    expect.soft(actions.filter((a) => /Edit|Deactivate/.test(a)), `${r}: no Edit / Deactivate`).toEqual([]);
  }
  await rp.view('Admin');
  await expect.soft(rp.panel.getByRole('button', { name: 'Save', exact: true }), 'View of a system role has no Save').toHaveCount(0);
  await rp.closeDialog();
});

test('UAM-151 A custom role held by an active user cannot be deactivated', async ({ page, roleCleanup }) => {
  const rp = new RolesPage(page);
  const role = await customRole(page, { Companies: ['List', 'View'] });
  await withRoles(page, PROBE, ['Viewer', role], async ({ refused }) => {
    expect(refused ?? '', 'the custom role is assigned').toBe('');
    await rp.openRoles();
    const msg = await rp.deactivate(role);
    note(`Answer: ${msg || 'deactivated'}`);
    expect(msg, 'blocked while an active user holds it').toMatch(/held by 1 active user|active user|can.?t be deactivated|cannot/i);
  });
  await rp.openRoles();
  expect(await rp.deactivate(role), 'deactivated once no active user holds it').toBe('');
});

test('UAM-152 A deactivated custom role cannot be assigned', async ({ page, roleCleanup }) => {
  const rp = new RolesPage(page);
  const role = await customRole(page, { Companies: ['List'] });
  await rp.openRoles();
  expect(await rp.deactivate(role), 'the new role is deactivated').toBe('');
  const up = new UsersPage(page);
  await up.openUsers();
  await up.search(PROBE_EMAIL);
  await up.rowAction(PROBE_EMAIL, 'Edit');
  await expect(up.editor).toBeVisible();
  await page.waitForTimeout(2500);
  const offered = await up.roleNames();
  await shot(page, 'roles-offered');
  await up.cancelDialog();
  expect(offered, 'the deactivated role is not offered').not.toContain(role);
});
