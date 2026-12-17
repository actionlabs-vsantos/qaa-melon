import { test } from '@playwright/test';
import { UsersPage } from '../../../tests/pages/UsersPage';
import { RolesPage } from '../../../tests/pages/RolesPage';
import { StockTypesPage } from '../../../tests/pages/MaintenancePage';
import { CertificateNumberingPage } from '../../../tests/pages/CertificateNumberingPage';
import { typeInto } from '../../../tests/helpers/flutter';
import { rec, signedIn, open, demo } from './manual';

// Settings: users, roles, stock types, certificate numbering. Nothing is saved: the forms are filled in, the Save button
// is outlined and the form is cancelled.

test('06 Settings', async ({ browser }) => {
  test.setTimeout(45 * 60_000);
  const { page, close } = await signedIn(browser, 'admin');
  try {
    // ---------------------------------------------------------------- users
    rec.begin('23-user-add', 'Add a user', { role: 'Admin' });
    const up = new UsersPage(page);
    await open(page, '/settings', 3000);
    await rec.show('Settings > Users & Roles shows the first users and the roles. Click **Manage user list** for the full list.', page);
    await page.getByRole('button', { name: 'Manage user list' }).click();
    await page.waitForTimeout(3000);
    // Add user panel (Dev 2026-12-14): Email *, Name *, Role * dropdown, Cancel / Add user.
    await page.getByRole('button', { name: 'Add a user' }).click();
    await page.waitForTimeout(2000);
    await typeInto(page, page.getByRole('textbox', { name: /^Email/ }).first(), 'ana.lopez@aboitiz.com').catch(() => undefined);
    await typeInto(page, page.getByRole('textbox', { name: /^Name/ }).first(), 'Ana Lopez').catch(() => undefined);
    const roleDropdown = page.getByRole('button', { name: /^(Select a role|Role)/ }).first();
    await roleDropdown.click().catch(() => undefined);
    await page.waitForTimeout(1200);
    await rec.say('In **Role**, pick the role(s) the person needs (see Part VII). The system refuses combinations that break the separation of duties (e.g. User with an Approver role).', page);
    await rec.quiet(() => page.keyboard.press('Escape'));
    await page.waitForTimeout(600);
    await rec.say('Click **Add user**. The person gets an email with a sign-in link and signs in with their company account.', page, page.getByRole('button', { name: 'Add user', exact: true }));
    await rec.quiet(async () => {
      await page.getByRole('button', { name: 'Cancel', exact: true }).last().click().catch(() => page.keyboard.press('Escape'));
      const discard = page.getByRole('button', { name: 'Discard' });
      if (await discard.isVisible({ timeout: 2000 }).catch(() => false)) await discard.click();
    });
    await rec.endAsync();

    rec.begin('23-user-edit', 'Change a user\'s roles', { role: 'Admin' });
    await page.setViewportSize({ width: 1800, height: 900 });
    await rec.quiet(() => up.openUsers());
    // Rows have three icon buttons under ACTIONS (Dev 2026-12-14): View (eye), Edit (pencil), Deactivate / Activate.
    const rowIcons = () => page.getByRole('row').filter({ hasText: '@' }).first().getByRole('button');
    await rowIcons().first().waitFor({ timeout: 30_000 });
    const n = await rowIcons().count();
    await rec.say('Find the user (type a name or email in **Search**, or filter by **Role** / **Status**). Each row has three icons under ACTIONS: view, edit (pencil) and deactivate / activate.', page,
      [rowIcons().nth(Math.max(0, n - 3)), rowIcons().nth(n - 1)]);
    rec.nextLabel = 'the edit (pencil) icon';
    await rowIcons().nth(Math.max(0, n - 2)).click();
    await page.waitForTimeout(2500);
    await rec.say('Change the role(s) and save. Every change is recorded in the audit trail.', page, page.getByRole('button', { name: /^(Save|Save changes|Update user)$/ }).last());
    await rec.quiet(async () => {
      await page.getByRole('button', { name: 'Cancel', exact: true }).last().click().catch(() => page.keyboard.press('Escape'));
      const discard = page.getByRole('button', { name: 'Discard' });
      if (await discard.isVisible({ timeout: 2000 }).catch(() => false)) await discard.click();
    });
    await rec.endAsync();

    rec.begin('23-user-deactivate', 'Deactivate or activate a user', { role: 'Admin' });
    await page.setViewportSize({ width: 1800, height: 900 });
    await rec.quiet(() => up.openUsers());
    await rowIcons().first().waitFor({ timeout: 30_000 });
    await rec.say('Click the deactivate icon (circle with a line) on the user\'s row and confirm. A deactivated user can no longer sign in and shows **Inactive**; the activate icon (play) gives the access back.', page,
      rowIcons().nth((await rowIcons().count()) - 1));
    await page.setViewportSize({ width: 1440, height: 900 });
    await rec.endAsync();

    // ---------------------------------------------------------------- roles
    await page.setViewportSize({ width: 1440, height: 900 });
    const rp = new RolesPage(page);
    rec.begin('24-role-view', 'View what a role can do', { role: 'Admin' });
    await rec.quiet(() => rp.openRoles());
    await rec.show('The Roles table lists the built-in (System) roles and the custom roles, with the number of users holding each.', page, rp.section);
    await rp.view('User');
    await rec.show('View shows the role\'s permissions per module (List, View, Add, Edit, Approve, Post ...). System roles are read-only.', page);
    await rec.quiet(() => rp.closeDialog());
    await rec.endAsync();

    rec.begin('24-role-add', 'Add a custom role', { role: 'Admin' });
    await rec.quiet(() => rp.openRoles());
    await rp.fillNew({ name: 'Report Reader', description: 'Looks up companies and runs reports' });
    await rec.say('Tick the permissions the role gives, module by module (use the search box to find a module).', page, rp.permissionSearch);
    await rec.say('Click **Save**. The role can then be given to users in their Edit panel.', page, rp.panel.getByRole('button', { name: 'Save', exact: true }));
    await rec.quiet(() => rp.closeDialog());
    await rec.endAsync();

    // ---------------------------------------------------------------- stock types
    rec.begin('25-stock-type', 'Add a stock type', { role: 'Admin' });
    const st = new StockTypesPage(page);
    await st.openSettingsTab();
    await page.waitForTimeout(3000);
    await rec.show('The list shows every stock type (Common, Preferred, Redeemable Preferred ...) that company share records can use.', page);
    await page.getByRole('button', { name: 'Add stock type' }).click();
    await page.waitForTimeout(1500);
    // Side panel (Dev 2026-12-14): ID (auto), Stock type *, Stock code *, Cancel / Add stock type.
    await typeInto(page, page.getByRole('textbox', { name: /Convertible Preferred|^Stock type/ }).first(), 'Convertible Preferred').catch((e) => console.log(String(e).slice(0, 150)));
    await typeInto(page, page.getByRole('textbox', { name: /^Stock code/ }).first(), 'CP').catch((e) => console.log(String(e).slice(0, 150)));
    await rec.say('Click **Add stock type**. Stock types cannot be deleted, so check the name and code first.', page, page.getByRole('button', { name: 'Add stock type' }).last());
    await rec.quiet(async () => {
      await page.getByRole('button', { name: 'Cancel', exact: true }).last().click().catch(() => page.keyboard.press('Escape'));
      const discard = page.getByRole('button', { name: 'Discard' });
      if (await discard.isVisible({ timeout: 2000 }).catch(() => false)) await discard.click();
    });
    await rec.endAsync();

    // ---------------------------------------------------------------- certificate numbering
    rec.begin('26-numbering', 'View the certificate numbering', { role: 'All users' });
    const cn = new CertificateNumberingPage(page);
    await rec.quiet(() => cn.openNumbering());
    await rec.show('Settings > Certificate Numbering shows, per company and share class, the numbering sequence, the last certificate number issued and the next one.', page);
    const code = demo().company?.code;
    if (code) {
      await cn.filterByCompany(code).catch(() => undefined);
      await rec.show('Pick a company in the **Company** filter to see only its share classes.', page, cn.companyFilter);
    }
    await rec.endAsync();
  } finally {
    rec.end();
    await close();
  }
});
