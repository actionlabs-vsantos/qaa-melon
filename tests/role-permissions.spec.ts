import { test, expect } from './fixtures';
import { Page } from '@playwright/test';
import { AppShell } from './pages/AppShell';
import { CompanyPage, newCompanyData } from './pages/CompanyPage';
import { ShareClassesPage, StockholdersPage, StockTypesPage, newStockholderData } from './pages/MaintenancePage';
import { enableFlutterSemantics } from './helpers/flutter';
import { blocked } from './helpers/blocked';
import {
  appLoaded, asAdminOnly, asRoleOnly, expectEveryModuleOpens, expectMaintenanceViewOnly, expectNoSubmit, notPermittedMessage,
  shot,
} from './helpers/roleAccess';

// SL-005 Role-based access, system role access (AC2..AC6, STS-53 final), checked in the app as the role: each case signs
// in with an account that holds only the role under test (rights of several roles are merged, and "cannot" means the role
// does not grant the right). Test titles start with the test case ID. The Admin session is the default `page`; the other
// roles are given to the shared test accounts and put back afterwards (helpers/roleAccess.ts).

test.setTimeout(600_000);

test('TC-271 Verify Admin can open User Management, Role Management and Settings', async ({ page }) => {
  const app = new AppShell(page);
  await app.open();
  const screens = await app.managementScreens();
  expect.soft(screens.users && screens.addUser, 'User Management (Users table) opens with Add user').toBe(true);
  expect.soft(screens.roles && screens.addRole, 'Role Management (Roles table) opens with Add role').toBe(true);

  // Settings master data.
  const types = new StockTypesPage(page);
  await types.openTab();
  await expect.soft(types.addButton, 'Settings > Stock Types opens with Add').toBeVisible();
  for (const tab of ['Approval Workflow', 'Certificate Numbering'] as const) {
    const button = page.getByRole('button', { name: `${tab} ${tab}` });
    await expect.soft(button, `Settings > ${tab} is offered`).toBeVisible();
    if (!(await button.isVisible())) continue;
    await app.settingsTab(tab);
    await page.waitForTimeout(1500);
    expect.soft(await notPermittedMessage(page), `Settings > ${tab} opens without a "not permitted" message`).toBe('');
  }
  await shot(page, 'admin-settings');
});

/** Maintenance is not in the menu and its URL is refused with a "not permitted" message. */
async function expectNoMaintenance(p: Page) {
  const app = await appLoaded(p);
  await expect.soft(app.menu('Maintenance'), 'Maintenance is not in the menu').toBeHidden();
  await p.goto('/maintenance');
  await enableFlutterSemantics(p);
  await p.waitForTimeout(4000);
  await shot(p, 'admin-maintenance-url');
  expect.soft(await new CompanyPage(p).canAddCompany(), '/maintenance: no adding a company').toBe(false);
  await expect.soft(p.getByRole('group', { name: /Companies · |^All stockholders|^All company shares/i }), '/maintenance: no maintenance list').toHaveCount(0);
  // A redirect elsewhere (e.g. Settings, which lists users and roles) is fine; on the Maintenance page itself no records may show.
  if (/\/maintenance/.test(p.url())) await expect.soft(p.getByRole('row').filter({ has: p.getByRole('button', { name: 'Actions' }) }), '/maintenance: no records').toHaveCount(0);
  expect.soft(await notPermittedMessage(p), `/maintenance: a message that access is not permitted is shown (landed on ${p.url()} without one)`).not.toBe('');
}

test('TC-272 Verify Admin cannot access the Maintenance page', async ({ page, browser }) => {
  // Needs an Admin-only account: T2 Approver or Viewer next to Admin would add view and list on Maintenance.
  await asAdminOnly(page, browser, expectNoMaintenance);
});

test('TC-273 Verify User can open all modules and add, edit and deactivate maintenance records', async ({ page, browser }) => {
  await asRoleOnly(page, browser, 'User', async (p) => {
    await expectEveryModuleOpens(p, 'User');

    const co = new CompanyPage(p);
    const sp = new StockholdersPage(p);
    try {
      // Company: add and edit.
      const company = newCompanyData();
      await co.openCompanies();
      await co.create(company);
      await co.search(company.code);
      await expect(co.row(new RegExp(company.code)), 'Company: the new company is listed').toHaveCount(1);
      const renamed = `${company.name} Edited`;
      await co.edit(company.code, { 1: renamed });
      await expect(co.dialog, 'Company: the edit is saved').toBeHidden({ timeout: 15_000 });
      await co.search(company.code);
      await expect.soft(co.row(new RegExp(company.code)), 'Company: the new name is listed').toContainText(renamed);

      // Company Share: add (company shares are not edited on the Maintenance page, TC-266).
      const shares = new ShareClassesPage(p);
      await shares.openList();
      await shares.create(company.code, { stockType: 'Common', authorized: '1000', par: '1' });
      await shares.filterByCompany(company.code);
      await expect.soft(shares.shareRow(company.code, 'Common'), 'Company Share: the new record is listed').toHaveCount(1);

      // Company: deactivate.
      await co.openMaintenance();
      await co.search(company.code);
      await co.rowAction(company.code, 'Deactivate');
      await co.dialog.getByRole('button', { name: 'Deactivate' }).click();
      await expect(co.dialog).toBeHidden();
      await co.setStatusFilter('Inactive');
      await co.search(company.code);
      await expect.soft(co.row(new RegExp(company.code)), 'Company: the company is listed as inactive').toHaveCount(1);

      // Stockholder: add, edit and deactivate.
      const holder = newStockholderData();
      await sp.openTab();
      await sp.create(holder);
      await sp.search(holder.name);
      await expect(sp.row(holder.name), 'Stockholder: the new stockholder is listed').toHaveCount(1);
      await sp.rowAction(holder.name, 'Edit');
      await sp.fillForm({ address: '2 Rizal Street, Cebu City' });
      expect((await sp.saveAndCapture())?.status(), 'Stockholder: the edit is saved').toBeLessThan(300);
      await expect(sp.dialog).toBeHidden({ timeout: 15_000 });
      await sp.rowAction(holder.name, 'Deactivate');
      await sp.confirmDeactivate();
      await sp.filterStatus('Inactive');
      await sp.search(holder.name);
      await expect.soft(sp.row(holder.name), 'Stockholder: the stockholder is listed as inactive').toHaveCount(1);
      await shot(p, 'user-stockholders');
    } finally {
      await co.cleanup();
      await sp.cleanup();
    }
  });
});

test('TC-278 Verify T1 and T2 Approvers can open all modules with view and list only on Maintenance', async ({ page, browser }) => {
  for (const [role, who] of [['First Level Approver', 'T1 Approver'], ['Second Level Approver', 'T2 Approver']] as const) {
    await asRoleOnly(page, browser, role, async (p) => {
      await expectEveryModuleOpens(p, who);
      await expectMaintenanceViewOnly(p, who);
    });
  }
});

test('TC-547 Verify Admin, approvers and Viewer cannot submit transactions, and approvers cannot print', async ({ page, browser }) => {
  await asAdminOnly(page, browser, (p) => expectNoSubmit(p, 'Admin'));
  for (const [role, who] of [['First Level Approver', 'T1 Approver'], ['Second Level Approver', 'T2 Approver'], ['Viewer', 'Viewer']] as const) {
    await asRoleOnly(page, browser, role, (p) => expectNoSubmit(p, who));
  }
  if (test.info().errors.length === 0) {
    blocked('No Add transaction / Submit for Admin, T1 Approver, T2 Approver or Viewer. Print for the approver roles can only be checked once the transaction modules and reports exist in dev (SL-005 notes).');
  }
});
