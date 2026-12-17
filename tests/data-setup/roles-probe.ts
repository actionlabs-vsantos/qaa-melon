import fs from 'node:fs';
import { test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { enableFlutterSemantics, gotoWithRetry, typeInto } from '../helpers/flutter';
import { openAsRole } from '../helpers/roles';
import { ALL_ROLES, loginFor } from '../helpers/testUsers';
import { AppShell } from '../pages/AppShell';
import { RolesPage, newRoleName } from '../pages/RolesPage';
import { openModule } from '../helpers/rolePermissions';

// TEMPORARY discovery probe: maps Settings > Users & Roles (user list, Roles table, role View page) as the admin account.
// Run: npx playwright test -c playwright.roles-probe.config.ts

const OUT = 'C:/Users/v.santos/AppData/Local/Temp/roles-probe';
fs.mkdirSync(OUT, { recursive: true });

function shooter(page: Page) {
  let n = 0;
  return async (name: string) => {
    const file = `${OUT}/${String(++n).padStart(2, '0')}-${name.replace(/\W+/g, '-')}.png`;
    await page.screenshot({ path: file, fullPage: true });
    console.log(`----- ${n} ${name} ${page.url()} (${file})\n${(await page.locator('body').ariaSnapshot().catch(() => '')).slice(0, 9000)}`);
  };
}

test('identities', async ({ page, browser }) => {
  test.setTimeout(600_000);
  await gotoWithRetry(page, '/settings/users');
  await enableFlutterSemantics(page);
  await page.waitForTimeout(4000);
  for (const q of ['virgelio.santos', 'Tester', 'mrap_test']) {
    await gotoWithRetry(page, '/settings/users');
    await enableFlutterSemantics(page);
    await page.waitForTimeout(3000);
    await typeInto(page, page.getByRole('textbox', { name: 'Search' }), q);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(3000);
    const rows = await page.getByRole('row').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') || e.textContent || ''));
    console.log(`SEARCH ${q}:\n  ${rows.join('\n  ')}`);
  }
  for (const role of process.env.PROBE_LOGINS ? ALL_ROLES : []) {
    const s = await openAsRole(browser, role);
    await s.page.waitForTimeout(6000);
    await enableFlutterSemantics(s.page).catch(() => undefined);
    const header = await s.page.locator('body').ariaSnapshot().catch(() => '');
    console.log(`AS ${role} (${loginFor(role).username}): ${header.split('\n').filter((l) => /text:|checkbox/.test(l)).slice(0, 4).join(' | ')}`);
    await s.close();
  }
});

test('role dialog', async ({ page }) => {
  test.setTimeout(300_000);
  const shot = shooter(page);
  const dump = async (name: string, loc = page.getByRole('alertdialog')) => {
    const file = `${OUT}/dlg-${name.replace(/\W+/g, '-')}.png`;
    await page.screenshot({ path: file, fullPage: true });
    console.log(`----- ${name} (${file})\n${(await loc.ariaSnapshot().catch((e) => 'ERR ' + e.message)).slice(0, 12000)}`);
  };
  // Header DOM of the signed-in user.
  await gotoWithRetry(page, '/settings');
  await enableFlutterSemantics(page);
  await page.waitForTimeout(4000);
  const hdr = await page.locator('flt-semantics').evaluateAll((els) => els.filter((e) => /ADMIN|VIEWER/.test(e.getAttribute('aria-label') || e.textContent || '')).map((e) => `${e.getAttribute('role')}|${e.getAttribute('aria-label')}|${(e.textContent || '').slice(0, 120)}|kids=${e.childElementCount}`));
  console.log(`HEADER NODES:\n  ${hdr.join('\n  ')}`);
  await page.getByRole('button', { name: 'Users & Roles Users & Roles' }).click();
  await page.waitForTimeout(4000);
  // Admin (System) role: Actions menu and View.
  const roles = page.getByRole('group', { name: /^Roles What each role can do/ });
  const adminRow = roles.getByRole('row').filter({ has: page.getByRole('cell', { name: 'Admin', exact: true }) });
  await adminRow.getByRole('button', { name: 'Actions' }).click();
  await page.waitForTimeout(1000);
  await dump('admin-actions', page.getByRole('menu'));
  await page.getByRole('menuitem', { name: 'View', exact: true }).click();
  await page.waitForTimeout(4000);
  await dump('admin-view');
  await shot('admin-view-page');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(1500);
  if (await page.getByRole('alertdialog').isVisible()) await page.getByRole('alertdialog').getByRole('button', { name: /Close|Cancel/ }).first().click();
  await page.waitForTimeout(1500);
  // Add role: the empty form, a module group expanded, its preset menu.
  await page.getByRole('button', { name: 'Add role', exact: true }).click();
  await page.waitForTimeout(3000);
  await dump('add-role');
  const dlg = page.getByRole('alertdialog');
  await dlg.getByRole('group', { name: 'Companies' }).click().catch((e) => console.log('group click', e.message));
  await page.waitForTimeout(1500);
  await dump('add-role-companies-clicked');
  await dlg.getByRole('group', { name: 'Companies' }).getByRole('button', { name: /Access preset/ }).click().catch((e) => console.log('preset click', e.message));
  await page.waitForTimeout(1500);
  await dump('preset-menu', page.locator('body'));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(1000);
  await dump('after-escape');
});

test('catalog', async ({ page }) => {
  test.setTimeout(400_000);
  await gotoWithRetry(page, '/settings');
  await enableFlutterSemantics(page);
  await page.getByRole('button', { name: 'Users & Roles Users & Roles' }).click();
  await page.waitForTimeout(4000);
  await page.getByRole('button', { name: 'Add role', exact: true }).click();
  await page.waitForTimeout(3000);
  const dlg = page.getByRole('alertdialog');
  const modules = ['Audit Logs', 'Certificates', 'Companies', 'Configuration', 'Reports', 'Role Management', 'Share Classes', 'Stockholders', 'Stock Payments', 'Stock Types', 'Subscriptions', 'Transactions', 'User Management'];
  console.log('MODULES', JSON.stringify(modules));
  for (const m of modules) {
    const g = dlg.getByRole('group', { name: m, exact: true });
    await g.click();
    await page.waitForTimeout(1200);
    const snap = await dlg.ariaSnapshot();
    const block = snap.split('\n').filter((l) => /group "|checkbox|text: "?Select/.test(l));
    console.log(`MODULE ${m}:\n  ${block.join('\n  ')}`);
    await g.click(); // collapse again
    await page.waitForTimeout(800);
  }
  // Tick Companies > List and see what the box and the preset report.
  await dlg.getByRole('group', { name: 'Companies', exact: true }).click();
  await page.waitForTimeout(1200);
  const box = dlg.getByRole('group', { name: /^List List companies/ }).getByRole('checkbox');
  console.log('BEFORE', await box.getAttribute('aria-checked'), await box.evaluate((e) => e.outerHTML.slice(0, 300)));
  await box.click();
  await page.waitForTimeout(800);
  console.log('AFTER', await box.getAttribute('aria-checked'));
  console.log(await dlg.ariaSnapshot());
  // Preset View Only on Stockholders.
  await dlg.getByRole('group', { name: 'Stockholders', exact: true }).getByRole('button', { name: /Access preset/ }).click();
  await page.getByRole('menuitem', { name: 'View Only' }).click();
  await page.waitForTimeout(1200);
  console.log('AFTER PRESET', await dlg.ariaSnapshot());
  await dlg.getByRole('button', { name: 'Cancel' }).click();
});

test('user dialog', async ({ page }) => {
  test.setTimeout(300_000);
  await gotoWithRetry(page, '/settings/users');
  await enableFlutterSemantics(page);
  await page.waitForTimeout(4000);
  await page.getByRole('button', { name: 'Add a user' }).click();
  const dlg = page.getByRole('alertdialog');
  await dlg.getByRole('checkbox').first().waitFor();
  await page.waitForTimeout(2000);
  const state = async (tag: string) => {
    const s = await dlg.getByRole('checkbox').evaluateAll((els) => els.map((e) => `${(e.getAttribute('aria-label') || '').split('\n')[0]}=${e.getAttribute('aria-checked') === 'true' ? 'X' : '-'}${e.getAttribute('aria-disabled') === 'true' ? '(dis)' : ''}`));
    console.log(`STATE ${tag}: ${s.filter((x) => /^(Admin|Viewer|User|First|Second)/.test(x) || /X/.test(x.split('=')[1])).join('  ')} (of ${s.length})`);
  };
  const box = (r: string) => dlg.getByRole('checkbox', { name: new RegExp(`^${r}(\\s|$)`) });
  await state('initial');
  for (const steps of [['Admin'], ['Admin', 'Second Level Approver'], ['User'], ['First Level Approver'], ['Second Level Approver'], ['Viewer']]) {
    for (const r of steps) { await box(r).click({ timeout: 3000 }).catch((e) => console.log(`  cannot click ${r}: ${e.message.split('\n')[0]}`)); await page.waitForTimeout(600); }
    await state(`after ${steps.join('+')}`);
    // untick everything that is ticked and enabled, twice
    for (let i = 0; i < 2; i++) for (const r of ['Admin', 'User', 'First Level Approver', 'Second Level Approver', 'Viewer']) {
      const b = box(r);
      if ((await b.getAttribute('aria-checked')) === 'true' && (await b.getAttribute('aria-disabled')) !== 'true') { await b.click(); await page.waitForTimeout(500); }
    }
    await state('cleared');
  }
  await dlg.getByRole('button', { name: 'Cancel' }).click();
  // Edit dialog of the Viewer test account.
  await typeInto(page, page.getByRole('textbox', { name: 'Search' }), 'virgelio.santos_actionlabs+tester');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(3000);
  await page.getByRole('row', { name: /\+tester/ }).getByRole('button', { name: 'Edit' }).click();
  await page.waitForTimeout(3500);
  await state('edit +tester');
  await dlg.getByRole('button', { name: 'Cancel' }).click();
});

test('debug header and saved role', async ({ page, browser }) => {
  test.setTimeout(400_000);
  const s = await openAsRole(browser, 'viewer');
  await s.page.waitForTimeout(6000);
  await enableFlutterSemantics(s.page).catch(() => undefined);
  await s.page.waitForTimeout(2000);
  const nodes = await s.page.locator('flt-semantics').evaluateAll((els) => els.slice(0, 40).map((e) => `${e.getAttribute('role')}|${e.getAttribute('aria-label')}|own=${[...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('')}|kids=${e.childElementCount}`));
  console.log(`VIEWER NODES:\n  ${nodes.join('\n  ')}`);
  console.log('SIGNED IN', JSON.stringify(await new AppShell(s.page).signedInUser()));
  await s.close();

  const rp = new RolesPage(page);
  await rp.openRoles();
  const name = newRoleName('rbacdbg');
  await rp.fillNew({ name, permissions: { Companies: ['List', 'View', 'Add'] } });
  console.log('BEFORE SAVE', await page.getByRole('alertdialog').ariaSnapshot());
  await rp.save();
  await page.waitForTimeout(3000);
  await rp.waitForList();
  await rp.view(name);
  console.log('VIEW OPEN', await page.getByRole('alertdialog').ariaSnapshot());
  await openModule(page, 'Companies');
  console.log('VIEW COMPANIES', await page.getByRole('alertdialog').ariaSnapshot());
  await rp.closeDialog();
  await rp.deactivate(name);
});

test('map Users & Roles', async ({ page }) => {
  test.setTimeout(300_000);
  const shot = shooter(page);
  await gotoWithRetry(page, '/settings');
  await enableFlutterSemantics(page);
  await page.waitForTimeout(4000);
  await shot('settings');
  const tab = page.getByRole('button', { name: /Users & Roles/ }).first();
  await tab.click().catch((e) => console.log('no Users & Roles tab', e.message));
  await page.waitForTimeout(4000);
  await shot('users-roles');
  for (const path of ['/settings/users', '/settings/roles']) {
    await gotoWithRetry(page, path);
    await enableFlutterSemantics(page);
    await page.waitForTimeout(4000);
    await shot(path);
  }
  // A System role's View page (the permission grid).
  await gotoWithRetry(page, '/settings');
  await enableFlutterSemantics(page);
  await page.waitForTimeout(3000);
  await page.getByRole('button', { name: /Users & Roles/ }).first().click().catch(() => undefined);
  await page.waitForTimeout(4000);
  const actions = page.getByRole('button', { name: 'Actions' });
  console.log(`Actions buttons: ${await actions.count()}`);
  if (await actions.count()) {
    await actions.last().click();
    await page.waitForTimeout(1000);
    await shot('role-actions-menu');
    await page.getByRole('menuitem', { name: 'View', exact: true }).click().catch((e) => console.log('no View', e.message));
    await page.waitForTimeout(4000);
    await shot('role-view');
  }
});
