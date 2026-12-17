import { test, expect } from '../fixtures';
import { Page } from '@playwright/test';
import { UsersPage, newUserData } from '../pages/UsersPage';
import { StockTypesPage } from '../pages/MaintenancePage';
import { TransactionPage, STATUS } from '../pages/TransactionPage';
import { ReportsPage } from '../pages/ReportsPage';
import { TransactionHistoryPage } from '../pages/TransactionHistoryPage';
import { AppShell } from '../pages/AppShell';
import { RoleModule } from '../helpers/rolePermissions';
import {
  MODULE_SIGHT, addStockType, asProbe, blocked, canAddTransaction, canPost, canPrint, expectModulesOpen, expectNoManagement, firstApprovalActions,
  managementAccess, menus, note, notPermittedMessage, shot,
} from './framework';

// UAM-090..111 (🔐 Access tab): what each system role can and cannot do (STS-178 AC2..AC6, System Role Access table).
// Each case gives the probe account ONLY the role under test ("cannot" = the role does not grant it), signs in as it
// and puts the probe's own roles back. Nothing is saved except UAM-091 (one test user, deactivated at the end).

test.setTimeout(10 * 60_000);

/** Maintenance offers no Add / Edit on Companies, Stockholders and Company Shares (or Maintenance is not offered at all). */
async function expectMaintenanceReadOnly(p: Page, who: string) {
  if (!(await new AppShell(p).menu('Maintenance').isVisible().catch(() => false))) return note(`${who}: Maintenance is not in the menu`);
  for (const m of ['Companies', 'Stockholders', 'Share Classes'] as RoleModule[]) {
    const s = await MODULE_SIGHT[m](p);
    expect.soft(s.Add, `${who} ${m}: no Add a record`).toBeFalsy();
    expect.soft(s.Edit, `${who} ${m}: no Edit`).toBeFalsy();
  }
  await shot(p, `${who}-maintenance`);
}

const approvalsShown = async (p: Page) => (await menus(p)).includes('Approvals');

/** Status texts of the rows of the Approvals queue (empty when there is no queue). */
async function approvalRows(p: Page): Promise<string[]> {
  const menu = p.getByRole('button', { name: 'Approvals', exact: true });
  if (!(await menu.isVisible().catch(() => false))) return [];
  await menu.click();
  await p.waitForTimeout(3000);
  return p.getByRole('row').filter({ has: p.getByRole('cell') }).evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').replace(/\s+/g, ' ')));
}

// ---------------------------------------------------------------- Admin (AC2)

test('UAM-090 Admin only - opens User Management, Role Management and Settings', async ({ page, browser }) => {
  await asProbe(page, browser, ['Admin'], async (p) => {
    const m = await managementAccess(p);
    expect.soft(m.users, 'Users table').toBe(true);
    expect.soft(m.roles, 'Roles table').toBe(true);
    expect.soft(m.addUser || m.byUrl['/settings/users'].addShown, 'Add user').toBe(true);
    expect.soft(m.addRole, 'Add role').toBe(true);
    const app = new AppShell(p);
    for (const tab of ['Stock Types', 'Approval Workflow', 'Certificate Numbering'] as const) {
      await p.goto('/settings');
      await p.waitForTimeout(3000);
      await app.settingsTab(tab).catch(() => undefined);
      expect.soft(await notPermittedMessage(p), `Settings > ${tab} opens without an access message`).toBe('');
    }
    await shot(p, 'admin-settings');
  });
});

test('UAM-091 Admin only - can add, edit and deactivate a user', async ({ page, browser, userCleanup }) => {
  await asProbe(page, browser, ['Admin'], async (p) => {
    const up = new UsersPage(p);
    const data = newUserData({ roles: ['Viewer'] }, 'uamadm');
    await up.openUsers();
    await up.create(data);
    await up.openUsers();
    await up.edit(data.email, { lastName: 'Edited' });
    expect.soft(await up.statusOf(data.email), 'the new user is Active').toBe('Active');
    await up.deactivateIfActive(data.email);
    expect(await up.statusOf(data.email), 'deactivated').toBe('Inactive');
  });
});

test('UAM-092 Admin only - can manage master data (Settings)', async ({ page, browser }) => {
  await asProbe(page, browser, ['Admin'], async (p) => {
    const st = new StockTypesPage(p);
    await st.openSettingsTab();
    await p.waitForTimeout(2500);
    await expect.soft(addStockType(p), 'Stock Types: Add stock type').toBeVisible();
    const sight = await MODULE_SIGHT['Stock Types'](p);
    expect.soft(sight.Edit, 'Stock Types: Edit on a listed stock type').toBe(true);
    await shot(p, 'admin-stock-types');
  });
});

test('UAM-093 Admin only - cannot change records on the Maintenance page', async ({ page, browser }) => {
  await asProbe(page, browser, ['Admin'], (p) => expectMaintenanceReadOnly(p, 'Admin'));
});

test('UAM-094 Admin only - cannot submit, approve or post transactions', async ({ page, browser }) => {
  await asProbe(page, browser, ['Admin'], async (p) => {
    expect.soft(await canAddTransaction(p), 'no Add a transaction').toBe(false);
    const actions = await firstApprovalActions(p);
    expect.soft(actions ?? [], 'no Approve / Reject / Return').toEqual([]);
    if ((await menus(p)).includes('Transactions')) expect.soft(await canPost(p), 'no posting checkboxes').toBe(false);
  });
});

// ---------------------------------------------------------------- User (AC3)

test('UAM-095 User only - every module opens', async ({ page, browser }) => {
  await asProbe(page, browser, ['User'], (p) => expectModulesOpen(p, 'User'));
});

test('UAM-096 User only - can start every transaction type and print', async ({ page, browser }) => {
  await asProbe(page, browser, ['User'], async (p) => {
    expect(await canAddTransaction(p), 'Add a transaction').toBe(true);
    const tx = new TransactionPage(p);
    await tx.addTransactionFor('Companies');
    const types = await tx.typeOptions();
    for (const t of ['Subscription', 'Direct issue', 'Transfer', 'Redemption']) expect.soft(types, `company transaction type ${t}`).toContain(t);
    await shot(p, 'user-company-types');
    await p.keyboard.press('Escape');
    await tx.openTransactions();
    await tx.addTransactionFor('Certificates');
    const certTypes = (await p.getByRole('button').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()))).join(' | ');
    expect.soft(certTypes, 'certificate transaction types (Replacement / Voiding)').toMatch(/Replacement|Voiding/);
    await p.keyboard.press('Escape');
    const print = await canPrint(p);
    if (print === null) note('The Direct issue list is empty: Print not checked');
    else expect.soft(print, 'Print in the Direct issue Actions').toBe(true);
  });
});

test('UAM-097 User only - can run inquiry and reports', async ({ page, browser }) => {
  await asProbe(page, browser, ['User'], async (p) => {
    await new ReportsPage(p).open('certificate-listing');
    expect.soft(await notPermittedMessage(p), 'Certificate Listing: no access message').toBe('');
    await new TransactionHistoryPage(p).open();
    expect.soft(await notPermittedMessage(p), 'Transaction History: no access message').toBe('');
    await shot(p, 'user-inquiry');
  });
});

test('UAM-098 User only - cannot approve or post transactions', async ({ page, browser }) => {
  await asProbe(page, browser, ['User'], async (p) => {
    expect.soft(await approvalsShown(p), 'no Approvals menu').toBe(false);
    expect.soft(await canPost(p), 'no posting checkboxes on the Transfer list').toBe(false);
  });
});

test('UAM-099 User only - cannot manage users or roles', async ({ page, browser }) => {
  await asProbe(page, browser, ['User'], (p) => expectNoManagement(p, 'User'));
});

// ---------------------------------------------------------------- First Level Approver (AC4)

test('UAM-100 First Level Approver only - every module opens and Approvals is offered', async ({ page, browser }) => {
  await asProbe(page, browser, ['First Level Approver'], async (p) => {
    await expectModulesOpen(p, 'T1');
    expect.soft(await approvalsShown(p), 'Approvals menu').toBe(true);
  });
});

test('UAM-101 First Level Approver only - can approve, reject and return a pending transaction', async ({ page, browser }) => {
  await asProbe(page, browser, ['First Level Approver'], async (p) => {
    const actions = await firstApprovalActions(p);
    if (actions === null) blocked('The Approvals queue of a First Level Approver is empty in Dev: no pending transaction to look at');
    await shot(p, 't1-review');
    expect.soft(actions.some((a) => /Approve|Endorse/.test(a)), `Approve / Endorse offered (got ${actions.join(', ')})`).toBe(true);
    expect.soft(actions, 'Reject').toContain('Reject');
    expect.soft(actions, 'Return').toContain('Return');
  });
});

test('UAM-102 First Level Approver only - can post approved transactions', async ({ page, browser }) => {
  await asProbe(page, browser, ['First Level Approver'], async (p) => {
    expect(await canPost(p), 'posting checkboxes on the Transfer list').toBe(true);
  });
});

test('UAM-103 First Level Approver only - cannot submit transactions or print', async ({ page, browser }) => {
  await asProbe(page, browser, ['First Level Approver'], async (p) => {
    expect.soft(await canAddTransaction(p), 'no Add a transaction').toBe(false);
    const print = await canPrint(p);
    if (print === null) note('The Direct issue list is empty: Print not checked');
    else expect.soft(print, 'no Print').toBe(false);
  });
});

test('UAM-104 First Level Approver only - cannot give second-level approval', async ({ page, browser }) => {
  await asProbe(page, browser, ['First Level Approver'], async (p) => {
    const rows = await approvalRows(p);
    if (!rows.length) blocked('The Approvals queue of a First Level Approver is empty in Dev');
    const t2 = rows.filter((r) => /final|2nd level|second level|level 2/i.test(r));
    expect.soft(t2, 'no transaction waiting for final (T2) approval in the T1 queue').toEqual([]);
  });
});

test('UAM-105 First Level Approver only - cannot manage users or roles', async ({ page, browser }) => {
  await asProbe(page, browser, ['First Level Approver'], (p) => expectNoManagement(p, 'T1'));
});

// ---------------------------------------------------------------- Second Level Approver (AC5)

test('UAM-106 Second Level Approver only - approves only after first-level approval', async ({ page, browser }) => {
  await asProbe(page, browser, ['Second Level Approver'], async (p) => {
    const rows = await approvalRows(p);
    if (!rows.length) blocked('The Approvals queue of a Second Level Approver is empty in Dev');
    const t1Pending = rows.filter((r) => /1st level|first level|level 1/i.test(r) && STATUS.pending.test(r));
    expect.soft(t1Pending, 'no transaction still waiting for first-level approval in the T2 queue').toEqual([]);
    const actions = await firstApprovalActions(p);
    expect.soft((actions ?? []).some((a) => /Approve|Endorse/.test(a)), 'Approve offered on a T1-approved transaction').toBe(true);
  });
});

test('UAM-107 Second Level Approver only - cannot submit, print or post', async ({ page, browser }) => {
  await asProbe(page, browser, ['Second Level Approver'], async (p) => {
    expect.soft(await canAddTransaction(p), 'no Add a transaction').toBe(false);
    const print = await canPrint(p);
    if (print === null) note('The Direct issue list is empty: Print not checked');
    else expect.soft(print, 'no Print').toBe(false);
    expect.soft(await canPost(p), 'no posting checkboxes').toBe(false);
  });
});

test('UAM-108 Second Level Approver only - cannot manage users or roles', async ({ page, browser }) => {
  await asProbe(page, browser, ['Second Level Approver'], (p) => expectNoManagement(p, 'T2'));
});

// ---------------------------------------------------------------- Viewer (AC6)

test('UAM-109 Viewer only - views every module and runs reports', async ({ page, browser }) => {
  await asProbe(page, browser, ['Viewer'], async (p) => {
    await expectModulesOpen(p, 'Viewer');
    await new ReportsPage(p).open('certificate-listing');
    expect.soft(await notPermittedMessage(p), 'Certificate Listing opens').toBe('');
    await new TransactionHistoryPage(p).open();
    expect.soft(await notPermittedMessage(p), 'Transaction History opens').toBe('');
  });
});

test('UAM-110 Viewer only - no changes in Maintenance or Settings', async ({ page, browser }) => {
  await asProbe(page, browser, ['Viewer'], async (p) => {
    await expectMaintenanceReadOnly(p, 'Viewer');
    const st = await MODULE_SIGHT['Stock Types'](p);
    expect.soft(st.Add, 'Stock Types: no Add').toBeFalsy();
    expect.soft(st.Edit, 'Stock Types: no Edit').toBeFalsy();
  });
});

test('UAM-111 Viewer only - cannot submit or approve, or change users, roles or settings', async ({ page, browser }) => {
  await asProbe(page, browser, ['Viewer'], async (p) => {
    expect.soft(await canAddTransaction(p), 'no Add a transaction').toBe(false);
    expect.soft(await approvalsShown(p), 'no Approvals').toBe(false);
    await expectNoManagement(p, 'Viewer');
  });
});
