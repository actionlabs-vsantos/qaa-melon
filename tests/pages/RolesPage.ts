import { Locator, expect } from '@playwright/test';
import { AppShell } from './AppShell';
import { enableFlutterSemantics, gotoWithRetry, typeInto } from '../helpers/flutter';
import { humanId } from '../helpers/testData';
import { PermissionMatrix, RoleAction, RoleModule, actionBox, openModule, readPermissionGrid, rolePanel } from '../helpers/rolePermissions';

// Role Management (the Roles table on Settings > Users & Roles, STS-22 §4): the role list and the Add / Edit / View role
// dialog, where each module opens to one checkbox per action (helpers/rolePermissions.ts).
// Custom roles can't be deleted, so every role a run creates is remembered and deactivated afterwards.

const createdRoles = new Set<string>();
const escapeRe = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Name of a test role, e.g. "rbac1015123042" (purpose + MMDDHHmm + seconds). Roles are never deleted and names must be
 * unique, so the seconds keep two runs within the same minute apart.
 */
export const newRoleName = (purpose = 'rbac') => `${humanId(purpose)}${String(new Date().getSeconds()).padStart(2, '0')}`;

export interface RoleData {
  name: string;
  description?: string;
  /** module -> actions to tick, e.g. { Companies: ['List', 'View'] } */
  permissions: PermissionMatrix;
}

export class RolesPage extends AppShell {
  /** A confirmation alert (e.g. Deactivate this role?) or an older role dialog. */
  get dialog() { return this.page.getByRole('alertdialog').or(this.page.getByRole('dialog')).last(); }
  /** The Add / Edit / View role side panel: no dialog role since 2026-11-27, so the page when there is no dialog. */
  get panel() { return rolePanel(this.page); }
  /** Shown only while the role panel is open (Add, Edit and View). */
  get permissionSearch() { return this.page.getByRole('textbox', { name: 'Search permissions or modules...' }); }
  /** The Roles table on Settings > Users & Roles (below the Users table). */
  get section() { return this.page.getByRole('group', { name: /^Roles What each role can do/ }); }
  get addButton() { return this.page.getByRole('button', { name: 'Add role', exact: true }); }
  get nameField() { return this.page.getByRole('textbox', { name: 'Name *' }); }
  get descriptionField() { return this.page.getByRole('textbox', { name: 'Description' }); }

  /** Role Management is the Roles table on Settings > Users & Roles (the side menu has no Role Management item any more). */
  async openRoles() {
    await gotoWithRetry(this.page, '/settings');
    await enableFlutterSemantics(this.page);
    await expect(this.page.getByRole('button', { name: 'Users & Roles Users & Roles' })).toBeVisible({ timeout: 30_000 });
    await this.settingsTab('Users & Roles');
    await this.waitForList();
  }

  async waitForList() {
    await expect(this.section).toBeVisible({ timeout: 15_000 });
    await this.page.waitForTimeout(1500);
  }

  /** Column headers of the Roles table. */
  async headers(): Promise<string[]> {
    return this.section.getByRole('columnheader').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()));
  }

  /** The row of a role in the Roles table (columns #, Role, Access, Users, Actions). */
  row(name: string): Locator {
    return this.section.getByRole('row').filter({ has: this.page.getByRole('cell', { name, exact: true }) });
  }

  /** The table is paged (15 roles per page, inactive roles included): moves to the page that lists the role and returns its row. */
  async showRow(name: string): Promise<Locator> {
    const row = this.row(name);
    const next = this.section.getByRole('button', { name: 'Next', exact: true });
    const prev = this.section.getByRole('button', { name: 'Prev', exact: true });
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < 20 && !(await row.count()); i++) {
        if (!(await next.isVisible()) || !(await next.isEnabled())) break;
        await next.click();
        await this.page.waitForTimeout(1500);
      }
      if (await row.count()) return row.first();
      // Started past the role's page: the pager only has Prev / Next, so step back to page 1 and look again.
      for (let i = 0; pass === 0 && i < 20 && (await prev.isVisible()) && (await prev.isEnabled()); i++) {
        await prev.click();
        await this.page.waitForTimeout(1500);
        if (await row.count()) return row.first();
      }
    }
    throw new Error(`Role ${name} is not listed`);
  }

  /** Items of a role's Actions menu (System roles: View; custom roles: View, Edit, Deactivate or Activate). */
  async actions(name: string): Promise<string[]> {
    await (await this.showRow(name)).getByRole('button', { name: 'Actions' }).click();
    const items = this.page.getByRole('menuitem');
    await expect(items.first()).toBeVisible();
    await this.page.waitForTimeout(500);
    const names = await items.evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()));
    await this.page.keyboard.press('Escape');
    await this.page.waitForTimeout(500);
    return names;
  }

  /**
   * Type, number of users and status of a listed role. The table only shows the number of users; type and status are
   * derived from the Actions menu (a System role offers only View, an inactive role offers Activate).
   */
  async rowInfo(name: string) {
    const row = await this.showRow(name);
    const users = Number(((await row.getByRole('cell').nth(3).innerText()) || '').trim());
    const items = await this.actions(name);
    return { type: items.includes('Edit') ? 'Custom' : 'System', users, status: items.includes('Activate') ? 'Inactive' : 'Active' };
  }

  /** Clicks the boxes of the given permissions in the open role dialog (each click toggles the box). */
  async toggle(permissions: PermissionMatrix) {
    for (const [module, actions] of Object.entries(permissions) as [RoleModule, RoleAction[]][]) {
      await openModule(this.page, module);
      for (const action of actions) {
        const box = actionBox(this.page, action);
        await expect(box, `${module}: ${action} has a box`).toHaveCount(1);
        await box.click();
        await this.page.waitForTimeout(150);
      }
    }
  }

  async save() {
    await this.panel.getByRole('button', { name: 'Save', exact: true }).click();
  }

  /** Closes the role panel without saving. */
  async closeDialog() {
    const cancel = this.panel.getByRole('button', { name: 'Cancel', exact: true });
    await (await cancel.isVisible() ? cancel : this.panel.getByRole('button', { name: 'Close', exact: true })).click();
    await expect(this.permissionSearch).toBeHidden();
  }

  /** Fills the Add role dialog without saving. */
  async fillNew(r: Partial<RoleData>) {
    await this.addButton.click();
    await expect(this.nameField).toBeVisible();
    await this.page.waitForTimeout(1000);
    if (r.name) {
      createdRoles.add(r.name);
      await typeInto(this.page, this.nameField, r.name);
    }
    if (r.description) await typeInto(this.page, this.descriptionField, r.description);
    if (r.permissions) await this.toggle(r.permissions);
  }

  /** Creates a custom role and waits until it is listed. */
  async create(r: RoleData) {
    await this.fillNew(r);
    await this.save();
    await expect(this.permissionSearch).toBeHidden({ timeout: 15_000 });
    await this.waitForList();
    await expect(await this.showRow(r.name)).toBeVisible();
  }

  async rowAction(name: string, action: 'View' | 'Edit' | 'Deactivate' | 'Activate') {
    await (await this.showRow(name)).getByRole('button', { name: 'Actions' }).click();
    await this.page.getByRole('menuitem', { name: action, exact: true }).click();
  }

  /** Opens a role's View dialog from the list (a custom role opens on its Edit dialog). */
  async view(name: string) {
    await this.rowAction(name, 'View');
    await expect(this.permissionSearch).toBeVisible();
    await this.page.waitForTimeout(2000); // the role's permissions are filled in after the dialog opens
  }

  /** Opens a role from the list and reads which boxes are ticked (only modules with a ticked box), then closes it. */
  async granted(name: string): Promise<PermissionMatrix> {
    await this.view(name);
    const { granted } = await readPermissionGrid(this.page);
    await this.closeDialog();
    await this.waitForList();
    return Object.fromEntries(Object.entries(granted).filter(([, actions]) => actions.length)) as PermissionMatrix;
  }

  /** Opens the Edit dialog of a custom role, clicks the given boxes and saves. */
  async editPermissions(name: string, toggle: PermissionMatrix) {
    await this.rowAction(name, 'Edit');
    await expect(this.nameField).toBeVisible();
    await this.page.waitForTimeout(2000);
    await this.toggle(toggle);
    await this.save();
    await expect(this.permissionSearch).toBeHidden({ timeout: 15_000 });
    await this.waitForList();
  }

  /** Texts on screen that are not buttons (messages, notices), e.g. the "Role X deactivated" notice. */
  async messages(): Promise<string[]> {
    return this.page.locator('flt-semantics:not([role="button"])').evaluateAll((els) =>
      els.filter((e) => e.childElementCount === 0 || e.getAttribute('aria-label')).map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()).filter(Boolean));
  }

  /**
   * Deactivates a role through its confirmation dialog. Returns '' when the role is Inactive afterwards, otherwise the
   * app's message (or a short description of what happened).
   */
  async deactivate(name: string): Promise<string> {
    await this.rowAction(name, 'Deactivate');
    await expect(this.dialog).toBeVisible();
    await this.dialog.getByRole('button', { name: 'Deactivate' }).click();
    await this.page.waitForTimeout(2500);
    const shown = (await this.messages()).filter((t) => /blocked|cannot|can't|not allowed|assigned|held by|users|conflict|error/i.test(t));
    // A refusal comes as its own alert ("Action blocked ..."): keep its text, then close whatever dialog is still up.
    if (await this.dialog.isVisible()) {
      const alert = (await this.dialog.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
      if (alert && !/^Deactivate this role\?/.test(alert)) shown.push(alert);
    }
    for (let i = 0; i < 3 && (await this.dialog.isVisible()); i++) {
      const close = this.dialog.getByRole('button', { name: /^(OK|Close|Cancel|Dismiss|Got it)$/i }).first();
      if (await close.isVisible()) await close.click();
      else await this.page.keyboard.press('Escape');
      await this.page.waitForTimeout(800);
    }
    await this.waitForList();
    if ((await this.rowInfo(name)).status === 'Inactive') return '';
    return shown.join(' | ') || 'role is still Active after confirming Deactivate';
  }

  /** Deactivates every role this run created that is still active. */
  async cleanup() {
    if (createdRoles.size === 0) return;
    try {
      await this.openRoles();
      for (const name of [...createdRoles]) {
        const listed = await this.showRow(name).then(() => true, () => false);
        if (listed && (await this.rowInfo(name)).status === 'Active') {
          const refused = await this.deactivate(name);
          if (refused) console.warn(`Role ${name} not deactivated: ${refused}`);
        }
        createdRoles.delete(name);
      }
    } catch (e) {
      console.warn(`Role cleanup failed: ${(e as Error).message.split(String.fromCharCode(10))[0]}`);
    }
  }
}
