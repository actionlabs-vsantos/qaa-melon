import { Locator, expect } from '@playwright/test';
import { AppShell } from './AppShell';
import { enableFlutterSemantics, gotoWithRetry, typeInto } from '../helpers/flutter';
import { capitalise, humanId } from '../helpers/testData';
import { anyDialog } from '../helpers/dialogs';

export type SystemRoleName = 'Admin' | 'User' | 'First Level Approver' | 'Second Level Approver' | 'Viewer';
/** A System role, or the name of a custom role (the dialog lists the active custom roles after the System roles). */
export type RoleName = SystemRoleName | (string & {});

export interface UserData {
  firstName: string;
  lastName: string;
  email: string;
  roles: RoleName[];
}

// Test users are named after what the test does plus the date and time, e.g. newuser10130103@aboitizpower.com
// (the app only accepts @aboitizpower.com for new users). They can't be deleted, so every one is remembered and deactivated afterwards.
const createdEmails = new Set<string>();
const escapeRe = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export const TEST_EMAIL_DOMAIN = '@aboitizpower.com';
const isTestDomain = (email: string) => email.endsWith(TEST_EMAIL_DOMAIN);

/** `purpose` is a short word for what the user is for (max 8 letters), e.g. 'newuser', 'editrole', 'dupemail'. */
export function newUserData(overrides: Partial<UserData> = {}, purpose = 'newuser'): UserData {
  const id = humanId(purpose);
  return {
    firstName: capitalise(purpose.slice(0, 8)),
    lastName: 'Tester',
    email: `${id}${TEST_EMAIL_DOMAIN}`,
    roles: ['User'],
    ...overrides,
  };
}

export class UsersPage extends AppShell {
  /** A confirmation alert (Deactivate / Activate this user?). */
  get dialog() { return anyDialog(this.page).first(); }
  /**
   * The Add / Edit user side panel. Dev 2026-11-27: it has no dialog role (it covers the page, so the page's tree shows only
   * the panel): the dialog when there is one, else the page.
   */
  get panel() { return this.page.getByRole('alertdialog').or(this.page.getByRole('dialog')).or(this.page.locator('body')).last(); }
  /** Present only while the Add / Edit user panel is open (its Admin role checkbox). */
  get editor() { return this.page.getByRole('checkbox', { name: /^Admin(\s|$)/ }); }
  get searchBox() { return this.page.getByRole('textbox', { name: 'Search' }); }

  async openUsers() {
    // The app opens on Transactions; Settings > Users & Roles has "Manage user list", which opens the full user list (/settings/users).
    await gotoWithRetry(this.page, '/settings');
    await enableFlutterSemantics(this.page);
    const tab = this.page.getByRole('button', { name: 'Users & Roles Users & Roles' });
    await expect(tab).toBeVisible({ timeout: 30_000 });
    await this.settingsTab('Users & Roles');
    await this.page.getByRole('button', { name: 'Manage user list' }).click();
    await expect(this.page).toHaveURL(/\/settings\/users/);
    await expect(this.page.getByRole('button', { name: 'Add a user' })).toBeVisible();
  }

  /** Filters the list by name or email (the list searches when Enter is pressed; there is no Search button). */
  async search(text: string) {
    await typeInto(this.page, this.searchBox, text);
    await this.page.keyboard.press('Enter');
    await this.page.waitForTimeout(1500);
  }

  row(emailOrName: string | RegExp): Locator {
    return this.page.getByRole('row', { name: emailOrName });
  }

  userRow(email: string): Locator {
    return this.row(new RegExp(escapeRe(email)));
  }

  roleCheckbox(role: RoleName) {
    // Accessible names are "<Role> <description>" (a custom role may have no description); anchor on the role name.
    return this.panel.getByRole('checkbox', { name: new RegExp(`^${escapeRe(role)}(\\s|$)`) });
  }

  /** Every role offered in the open Add/Edit panel: the System roles, then the active custom roles. */
  async roleNames(): Promise<string[]> {
    const labels = await this.panel.getByRole('checkbox').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') || ''));
    return labels.map((l) => l.split('\n')[0].trim()).filter(Boolean);
  }

  /**
   * Dev 2026-12-14: Add user is a side panel "Add user" with Email *, Name * and a Role * dropdown ("Select a role"),
   * saved with "Add user". Edit user still shows the role checkboxes. Both are handled.
   */
  get roleDropdown() { return this.page.getByRole('button', { name: 'Select a role' }); }
  get emailField() { return this.page.getByRole('textbox', { name: 'Email *' }); }
  get nameField() { return this.page.getByRole('textbox', { name: 'Name *' }); }
  /** True while the new Add user panel (Email / Name / Role dropdown) is open. */
  private async isNewAddPanel() { return this.emailField.isVisible().catch(() => false); }

  async openAddDialog() {
    // Roles load asynchronously and occasionally not at all; reopen the dialog if they don't show up.
    for (let attempt = 1; ; attempt++) {
      await this.page.getByRole('button', { name: 'Add a user' }).click();
      try {
        await expect(this.roleCheckbox('Admin').or(this.emailField).first()).toBeVisible({ timeout: 6000 });
        return;
      } catch (e) {
        if (attempt >= 3) throw e;
        await this.cancelDialog();
      }
    }
  }

  private field(i: 0 | 1 | 2) { return this.panel.getByRole('textbox').nth(i); }

  async fillDetails(u: Partial<UserData>) {
    if (u.email && isTestDomain(u.email)) createdEmails.add(u.email);
    if (await this.isNewAddPanel()) {
      if (u.email !== undefined) await typeInto(this.page, this.emailField, u.email);
      if (u.firstName !== undefined || u.lastName !== undefined) await typeInto(this.page, this.nameField, [u.firstName, u.lastName].filter(Boolean).join(' '));
      return;
    }
    if (u.firstName !== undefined) await typeInto(this.page, this.field(0), u.firstName);
    if (u.lastName !== undefined) await typeInto(this.page, this.field(1), u.lastName);
    if (u.email !== undefined) await typeInto(this.page, this.field(2), u.email);
  }

  /** New Add user panel: picks `roles` in the Role dropdown. Fails with what the dropdown offers when a role is missing. */
  private async pickRolesInDropdown(roles: RoleName[]) {
    if (!roles.length) return;
    await this.roleDropdown.click();
    await this.page.waitForTimeout(1500);
    for (const r of roles) {
      const re = new RegExp(`^${escapeRe(r)}(\\s|$)`);
      const option = this.page.getByRole('checkbox', { name: re }).or(this.page.getByRole('menuitem', { name: re })).or(this.page.getByRole('option', { name: re }))
        .or(this.page.getByRole('button', { name: re })).first();
      if (!(await option.isVisible().catch(() => false))) {
        const offered = await this.page.getByRole('button').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()));
        await this.page.keyboard.press('Escape');
        throw new Error(`The Add user Role dropdown does not offer "${r}" (it shows: ${offered.filter((t) => t && !/^(Close|Cancel|Add user|Select a role)$/.test(t)).join(', ') || 'no roles'})`);
      }
      await option.click();
      await this.page.waitForTimeout(400);
    }
    await this.page.keyboard.press('Escape');
    await this.page.waitForTimeout(500);
  }

  /** Ticks exactly `roles` (System or custom) and unticks every other role offered in the dialog. */
  async setRoles(roles: RoleName[]) {
    if (await this.isNewAddPanel()) return this.pickRolesInDropdown(roles);
    const offered = await this.roleNames();
    const missing = roles.filter((r) => !offered.includes(r));
    if (missing.length) throw new Error(`Role(s) not offered in the dialog: ${missing.join(', ')}`);
    for (const r of offered) {
      const box = this.roleCheckbox(r);
      const checked = (await box.getAttribute('aria-checked')) === 'true';
      if (roles.includes(r) !== checked) await box.click();
    }
  }

  /** Save of the Edit panel, or "Add user" of the new Add user panel. */
  async save() { await this.panel.getByRole('button', { name: /^(Save|Add user)$/ }).last().click(); }

  async cancelDialog() {
    await this.panel.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(this.editor.or(this.emailField)).toBeHidden();
  }

  /** Creates a user and waits for the panel to close. */
  async create(u: UserData) {
    await this.openAddDialog();
    await this.fillDetails(u);
    await this.setRoles(u.roles);
    await this.save();
    await expect(this.editor.or(this.emailField)).toBeHidden({ timeout: 15_000 });
  }

  async rowAction(email: string, action: 'View' | 'Edit' | 'Deactivate' | 'Activate') {
    await this.row(new RegExp(escapeRe(email))).getByRole('button', { name: action }).click();
  }

  /**
   * Opens the Edit dialog for a user and applies the given changes, then saves.
   * Roles can be changed on an active account (tester update 2026-10-23); the account status is not touched.
   */
  async edit(email: string, changes: Partial<UserData>) {
    await this.search(email); // the list is paged (15 per page), so the user is not necessarily on the first page
    // The list is sometimes stale after a save on the same page (a new user is not found) until it is reloaded.
    if (!(await this.userRow(email).first().waitFor({ timeout: 5000 }).then(() => true, () => false))) {
      await this.openUsers();
      await this.search(email);
    }
    await this.rowAction(email, 'Edit');
    await expect(this.roleCheckbox('Admin')).toBeVisible();
    await this.fillDetails({ firstName: changes.firstName, lastName: changes.lastName });
    if (changes.roles) await this.setRoles(changes.roles);
    await this.save();
    await expect(this.editor).toBeHidden({ timeout: 15_000 });
  }

  /**
   * Edits only the roles of a user as they are now and returns the app's message when the save is refused (dialog left
   * open), or '' when it was saved. Used to check the role combination rules.
   */
  async trySaveRoles(email: string, roles: RoleName[]): Promise<string> {
    await this.openUsers();
    await this.search(email);
    await this.rowAction(email, 'Edit');
    await expect(this.roleCheckbox('Admin')).toBeVisible();
    await this.page.waitForTimeout(2500); // the user's current roles are filled in after the panel opens
    // Only boxes clicked in the panel are sent, so untick everything and tick the wanted roles again: every wanted role is sent.
    await this.setRoles([]);
    await this.setRoles(roles);
    await this.save();
    await this.page.waitForTimeout(3000);
    if (!(await this.editor.isVisible())) return '';
    const text = await this.panel.getByText(/combination|conflict|↔|not allowed|cannot|can't|must|deactivat|already/i).first().innerText().catch(() => '');
    await this.cancelDialog();
    return text.slice(0, 300) || 'save refused';
  }

  async confirmDeactivate() {
    await this.dialog.getByRole('button', { name: 'Deactivate' }).click();
    await expect(this.dialog).toBeHidden();
  }

  /** 'Active' or 'Inactive' as listed (reloads first: the list is sometimes stale after a change on the same page). */
  async statusOf(email: string): Promise<'Active' | 'Inactive'> {
    await this.openUsers();
    await this.search(email);
    const row = this.userRow(email);
    await expect(row.first()).toBeVisible();
    return /Status: Inactive/.test((await row.first().getAttribute('aria-label')) ?? (await row.first().innerText())) ? 'Inactive' : 'Active';
  }

  /** Deactivates the user when Active. Returns true when it was Active (so the caller knows to activate it again). */
  async deactivateIfActive(email: string): Promise<boolean> {
    if ((await this.statusOf(email)) === 'Inactive') return false;
    await this.rowAction(email, 'Deactivate');
    await this.confirmDeactivate();
    await expect.poll(() => this.statusOf(email), { message: `${email} is deactivated`, timeout: 30_000 }).toBe('Inactive');
    return true;
  }

  /** Activates an inactive user (a confirmation, when the app asks for one, is accepted). */
  async activate(email: string) {
    if ((await this.statusOf(email)) === 'Active') return;
    await this.rowAction(email, 'Activate');
    const confirmed = await this.dialog.waitFor({ state: 'visible', timeout: 3000 }).then(() => true, () => false);
    if (confirmed) {
      await this.dialog.getByRole('button', { name: /^(Activate|Confirm|Yes)$/ }).click();
      await expect(this.dialog).toBeHidden();
    }
    await expect.poll(() => this.statusOf(email), { message: `${email} is activated`, timeout: 30_000 }).toBe('Active');
  }

  /** Deactivates every active user this run created (their emails are remembered by fillDetails). */
  async deactivateAll() {
    const emails = [...createdEmails];
    if (emails.length === 0) return;
    for (const email of emails) {
      // Reload for every user: after a create or deactivate the list does not always show the change on the same page.
      await this.openUsers();
      await this.search(email);
      for (let guard = 0; guard < 5; guard++) {
        const active = this.userRow(email).filter({ hasText: /Status: Active/ });
        if ((await active.count()) === 0) break;
        await active.first().getByRole('button', { name: 'Deactivate' }).click();
        await this.confirmDeactivate();
        await this.page.waitForTimeout(1000);
      }
      createdEmails.delete(email);
    }
  }

  /** Cleanup that never masks the real test result, but logs when it cannot clean up. */
  async cleanup() {
    try {
      await this.deactivateAll();
    } catch (e) {
      console.warn(`User cleanup failed: ${(e as Error).message.split(String.fromCharCode(10))[0]}`);
    }
  }
}
