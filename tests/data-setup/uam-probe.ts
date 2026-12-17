import { Page } from '@playwright/test';
import { test } from '../fixtures';
import { openAsRole } from '../helpers/roles';
import { gotoWithRetry, enableFlutterSemantics } from '../helpers/flutter';
import { DirectIssuePage } from '../pages/DirectIssuePage';
import { UsersPage } from '../pages/UsersPage';
import { StockTypesPage } from '../pages/MaintenancePage';
import { RolesPage } from '../pages/RolesPage';
import { firstRowActions } from '../helpers/roleAccess';

// TEMPORARY discovery (2026-12-15) for the first UAM run: what the real First Level Approver (+1) sees (Direct issue
// Actions, Approvals review buttons, /settings/users by URL, menu) and the Admin's Add user / Add stock type panels.
// Reads only: every panel is cancelled.

const log = (...a: unknown[]) => console.log('[uam-probe]', ...a);
const names = (page: Page, role: 'button' | 'checkbox' | 'textbox' | 'combobox' | 'menuitem') =>
  page.getByRole(role).evaluateAll((els) => els.map((e) => `${(e.getAttribute('aria-label') || e.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 80)}${e.getAttribute('aria-disabled') === 'true' ? ' [disabled]' : ''}`).filter(Boolean));
const shot = (page: Page, n: string) => page.screenshot({ path: `test-results/uam-probe/${n}.png` });

test('probe add user role dropdown', async ({ page }) => {
  const up = new UsersPage(page);
  await up.openUsers();
  const rolesCall = page.waitForResponse((r) => /\/api\/roles/.test(r.url()), { timeout: 20_000 }).catch(() => null);
  await page.getByRole('button', { name: 'Add a user' }).click();
  const rr = await rolesCall;
  log('roles call:', rr?.url(), rr?.status(), rr ? (await rr.text().catch(() => '')).slice(0, 300) : '');
  await page.waitForTimeout(10000);
  await page.getByRole('button', { name: 'Select a role' }).click();
  await page.waitForTimeout(3000);
  log('dropdown texts', (await new RolesPage(page).messages()).filter((t) => /role|Admin|Viewer|User|Approver/i.test(t)));
  await page.keyboard.type('Vie');
  await page.waitForTimeout(2000);
  log('after typing: texts', (await new RolesPage(page).messages()).filter((t) => /role|Admin|Viewer|User|Approver/i.test(t)), 'textboxes', await names(page, 'textbox'));
  await shot(page, 'add-user-typed');
  // the Role filter of the list (same roles) for comparison
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click().catch(() => undefined);
  await page.waitForTimeout(1500);
  log('dropdown checkboxes', await names(page, 'checkbox'), 'menuitems', await names(page, 'menuitem'), 'buttons', await names(page, 'button'));
  await shot(page, 'add-user-roles');
  const viewer = page.getByRole('checkbox', { name: /^Viewer/ }).or(page.getByRole('menuitem', { name: /^Viewer/ })).first();
  if (await viewer.isVisible().catch(() => false)) {
    await viewer.click();
    await page.waitForTimeout(1000);
    log('after ticking Viewer: checkboxes', await names(page, 'checkbox'), 'buttons', await names(page, 'button'));
    await page.keyboard.press('Escape');
    await page.waitForTimeout(1000);
    log('after Escape: buttons', await names(page, 'button'));
    await shot(page, 'add-user-after');
  }
  // Edit panel of the probe (cancel)
  await up.openUsers();
  await up.search('virgelio.santos_actionlabs+3@aboitizpower.com');
  await up.rowAction('virgelio.santos_actionlabs+3@aboitizpower.com', 'Edit');
  await page.waitForTimeout(3000);
  log('Edit panel checkboxes', await names(page, 'checkbox'), 'buttons', await names(page, 'button'));
  await shot(page, 'edit-user');
});

test.skip('probe T1 and admin panels', async ({ page, browser }) => {
  const s = await openAsRole(browser, 'firstApprover');
  const p = s.page;
  try {
    await p.waitForTimeout(4000);
    log('T1 menu buttons:', (await names(p, 'button')).slice(0, 40));
    await new DirectIssuePage(p).openList();
    await p.waitForTimeout(3000);
    log('T1 Direct issue first row actions:', await firstRowActions(p));
    await shot(p, 't1-direct-issue');

    await p.getByRole('button', { name: 'Approvals', exact: true }).click();
    await p.waitForTimeout(4000);
    const rows = p.getByRole('row').filter({ has: p.getByRole('cell') });
    log('T1 approvals rows:', (await rows.evaluateAll((els) => els.slice(0, 5).map((e) => (e.getAttribute('aria-label') || e.textContent || '').replace(/\s+/g, ' ').slice(0, 200)))));
    if (await rows.count()) {
      log('row 1 buttons:', await rows.first().getByRole('button').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') || e.textContent)));
      await rows.first().getByRole('button').first().click();
      await p.waitForTimeout(4000);
      log('after opening row 1, url', p.url(), 'buttons:', await names(p, 'button'));
      await shot(p, 't1-review');
    }

    for (const url of ['/settings/users', '/settings/roles', '/settings']) {
      await gotoWithRetry(p, url);
      await enableFlutterSemantics(p);
      await p.waitForTimeout(4000);
      log(`T1 ${url} -> ${p.url()}; texts:`, (await new RolesPage(p).messages()).slice(0, 25));
      await shot(p, `t1${url.replace(/\//g, '-')}`);
    }
  } finally {
    await s.close();
  }

  // Admin panels
  const up = new UsersPage(page);
  await up.openUsers();
  await page.getByRole('button', { name: 'Add a user' }).click();
  await page.waitForTimeout(3000);
  log('Add user panel buttons:', await names(page, 'button'));
  log('Add user checkboxes:', await names(page, 'checkbox'));
  log('Add user textboxes:', await names(page, 'textbox'));
  await shot(page, 'add-user');
  const roleDd = page.getByRole('button', { name: /^Role/ }).or(page.getByText(/^Select role/)).first();
  if (await roleDd.isVisible().catch(() => false)) {
    await roleDd.click();
    await page.waitForTimeout(1500);
    log('Role dropdown open: checkboxes', await names(page, 'checkbox'), 'menuitems', await names(page, 'menuitem'));
    await shot(page, 'add-user-roles');
    await page.keyboard.press('Escape');
  }
  await page.keyboard.press('Escape');

  const st = new StockTypesPage(page);
  await st.openSettingsTab();
  await page.waitForTimeout(3000);
  log('Stock Types buttons:', await names(page, 'button'));
  await shot(page, 'stock-types');
});
