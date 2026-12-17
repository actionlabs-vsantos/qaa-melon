import { Page, expect } from '@playwright/test';
import { enableFlutterSemantics, gotoWithRetry } from '../helpers/flutter';

export type MenuItem = 'Transactions' | 'Maintenance' | 'Inquiry' | 'Reports' | 'Settings';

export class AppShell {
  constructor(readonly page: Page) {}

  async open() {
    await gotoWithRetry(this.page, '/');
    await enableFlutterSemantics(this.page);
  }

  menu(item: MenuItem) {
    // Plain items are a named button; expandable items (Reports, Settings...) are a named group around an unnamed button.
    return this.page
      .getByRole('button', { name: item, exact: true })
      .or(this.page.getByRole('group', { name: item, exact: true }).getByRole('button'))
      .first();
  }

  /** The role code shown as text next to the user name in the header (e.g. "ADMIN", "T1_APPROVER"). */
  roleLabel(code: RegExp) {
    return this.page.getByText(code).first();
  }

  /**
   * The signed-in user as shown in the header between Notifications and Sign out: initials, name and the role codes
   * (e.g. "VS", "Virgelio Santos (Tester)", "VIEWER"; several roles are listed as "ADMIN, T1_APPROVER, ...").
   */
  async signedInUser(): Promise<{ name: string; roles: string[] }> {
    await expect(this.page.getByRole('button', { name: 'Sign out' })).toBeVisible({ timeout: 30_000 });
    // Every text of the page in document order (Flutter keeps the labels in text nodes, not in aria-label).
    const texts = await this.page.evaluate(() => {
      const out: string[] = [];
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const t = (n.textContent || '').trim();
        if (t && n.parentElement?.closest('flt-semantics')) out.push(t);
      }
      return out;
    });
    const from = texts.indexOf('Notifications');
    const to = texts.indexOf('Sign out', from + 1);
    const header = from >= 0 && to > from ? texts.slice(from + 1, to) : [];
    const isRoles = (t: string) => /^[A-Z0-9_]+(,\s*[A-Z0-9_]+)*$/.test(t);
    // The first entry is the initials (also capitals), so roles are looked for after it.
    const roles = header.slice(1).filter(isRoles).flatMap((t) => t.split(',')).map((r) => r.trim()).filter(Boolean);
    const name = header.slice(1).find((t) => !isRoles(t)) ?? '';
    return { name, roles };
  }

  /** Opens a tab of the Settings page (Users & Roles, Stock Types, Approval Workflow, Certificate Numbering). */
  async settingsTab(name: 'Users & Roles' | 'Stock Types' | 'Approval Workflow' | 'Certificate Numbering') {
    // The tab's accessible name repeats its label ("Stock Types Stock Types").
    await this.page.getByRole('button', { name: `${name} ${name}` }).click();
    await this.page.waitForTimeout(1500);
  }

  /**
   * User Management and Role Management have no side-menu items any more: they are the Users and Roles tables on
   * Settings > Users & Roles. Opens Settings and reports which of the two tables (and their Add actions) are shown.
   */
  async managementScreens() {
    await gotoWithRetry(this.page, '/settings');
    await enableFlutterSemantics(this.page);
    await this.page.waitForTimeout(4000);
    const tab = this.page.getByRole('button', { name: 'Users & Roles Users & Roles' });
    if (await tab.isVisible()) await this.settingsTab('Users & Roles');
    const users = this.page.getByRole('group', { name: /^Users People who can access/ });
    const roles = this.page.getByRole('group', { name: /^Roles What each role can do/ });
    return {
      users: await users.isVisible(),
      roles: await roles.isVisible(),
      addUser: await this.page.getByRole('button', { name: 'Add user', exact: true }).isVisible(),
      addRole: await this.page.getByRole('button', { name: 'Add role', exact: true }).isVisible(),
    };
  }

  async goTo(item: MenuItem, path: RegExp) {
    // Clicking the menu item of the page already open (the app opens on /transactions since 2026-11-05) shows Dev's
    // "Page Not Found (no routes for location: /?r=)": click only when another page is open.
    const { pathname } = new URL(this.page.url());
    if (path.test(this.page.url()) && pathname.split('/').filter(Boolean).length <= 1) return;
    await this.menu(item).click();
    await expect(this.page).toHaveURL(path);
  }
}
