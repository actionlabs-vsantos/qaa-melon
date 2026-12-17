import { Page, expect } from '@playwright/test';
import { RoleName, UsersPage } from '../pages/UsersPage';
import { Role, TEST_USERS } from './testUsers';

// Temporarily gives one of the four shared test users another set of roles (through User Management, as Admin), runs
// `body`, and ALWAYS puts the original roles back afterwards, even when `body` fails (see testUsers.ts).
//
// Rules: roles can be changed on an active account (tester update 2026-10-23, no deactivation needed) and a role change
// does not change the account status; a system role combination outside the allowed list is refused (STS-53 final).
// The shared account always ends Active.
//
// Quirks of the Edit dialog this has to live with:
//  - saving a dialog whose boxes were not touched blanks the user's roles (the pre-ticked roles are not sent), so a
//    blanked user is simply set again (setUserRoles checks the table and retries);
//  - a refused combination leaves the dialog open with the reason.

/** A shared test user (testUsers.ts) or any registered user by STS email. */
type Who = Role | { email: string };
const emailOf = (who: Who) => (typeof who === 'string' ? TEST_USERS[who].stsEmail : who.email);

async function openEdit(up: UsersPage, email: string) {
  await up.openUsers();
  await up.search(email);
  await up.rowAction(email, 'Edit');
  await expect(up.roleCheckbox('Admin')).toBeVisible(); // the Edit panel is open (no dialog role since 2026-11-27)
  await up.page.waitForTimeout(2500); // the user's current roles are filled in after the dialog opens
}

async function currentRoles(up: UsersPage): Promise<RoleName[]> {
  const roles: RoleName[] = [];
  for (const r of await up.roleNames()) if ((await up.roleCheckbox(r).getAttribute('aria-checked')) === 'true') roles.push(r);
  return roles;
}

/** The row of a user in the User Management table (name, email, roles, status). */
export async function listedRow(page: Page, who: Who): Promise<string> {
  const up = new UsersPage(page);
  const email = emailOf(who);
  await up.openUsers();
  await up.search(email);
  const rows = await page.getByRole('row').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') || e.textContent || ''));
  return rows.find((r) => r.includes(email)) ?? '';
}

/** The roles shown in a table row: the text between the email and "Status". */
const rolesInRow = (row: string, email: string) => row.slice(row.indexOf(email) + email.length).split('Status')[0];

/** The roles listed in a row, e.g. "Admin, User" -> ['Admin', 'User']. */
export const listedRoles = (row: string, email: string) => rolesInRow(row, email).split(',').map((r) => r.trim()).filter(Boolean);

const sameRoles = (listed: string, wanted: RoleName[]) => {
  const have = listed.split(',').map((r) => r.trim()).filter(Boolean);
  return have.length === wanted.length && wanted.every((r) => have.includes(r));
};

/**
 * Sets the roles of a test user (its status is left as it is) and checks the result in the table.
 * Returns the roles the user had before, or `refused` with the app's message when the save was refused (nothing changed then).
 */
export async function setUserRoles(page: Page, who: Who, roles: RoleName[], opts: { allowNone?: boolean } = {}): Promise<{ before: RoleName[]; refused?: string }> {
  const up = new UsersPage(page);
  const email = emailOf(who);
  let before: RoleName[] | undefined;
  for (let attempt = 1; attempt <= 3; attempt++) {
    await openEdit(up, email);
    const shown = await currentRoles(up);
    if (!before) {
      before = shown;
      if (before.length === 0 && !opts.allowNone) {
        await up.cancelDialog();
        throw new Error(`${email} shows no roles in the Edit dialog (not loaded, or already blank); not touching it`);
      }
    }
    // Only the boxes clicked in this dialog are saved, so start from a blank user: a save with nothing clicked blanks
    // the roles (or changes nothing once the app is fixed; either way the next dialog shows the real state to tick from).
    if (shown.length > 0) {
      await up.save();
      await page.waitForTimeout(3000);
      if (await up.editor.isVisible()) await up.cancelDialog();
      await openEdit(up, email);
    }
    await up.setRoles(roles);
    await up.save();
    await page.waitForTimeout(3000);
    if (await up.editor.isVisible()) {
      const text = await up.panel.getByText(/combination|conflict|↔|not allowed|cannot be|must|already/i).first().innerText().catch(() => '');
      const refused = text.slice(0, 300) || 'save refused';
      await up.cancelDialog();
      return { before, refused };
    }
    if (sameRoles(rolesInRow(await listedRow(page, who), email), roles)) return { before };
  }
  throw new Error(`${email} could not be set to [${roles.join(', ')}] after 3 tries`);
}

/** The roles currently ticked in the Edit dialog of a test user (nothing is changed). */
async function readRoles(page: Page, who: Who): Promise<RoleName[]> {
  const up = new UsersPage(page);
  await openEdit(up, emailOf(who));
  const roles = await currentRoles(up);
  await up.cancelDialog();
  return roles;
}

/**
 * Gives the test user `roles`, runs `body`, then always puts the original roles back (also when the combination is
 * refused, because setting it blanks the roles first) and makes sure the account is Active again.
 * `refused` is the app's message when the combination was refused. A `body` that deactivates the account does not need
 * to activate it again: this does.
 */
export async function withRoles(page: Page, who: Who, roles: RoleName[], body: (changed: { refused?: string }) => Promise<void>) {
  const email = emailOf(who);
  const before = await readRoles(page, who);
  if (before.length === 0) throw new Error(`${email} has no roles to begin with; not touching it`);
  try {
    const { refused } = await setUserRoles(page, who, roles);
    await body({ refused });
  } finally {
    let problem = '';
    try {
      const back = await setUserRoles(page, who, before, { allowNone: true });
      if (back.refused) problem = back.refused;
    } catch (e) {
      problem = (e as Error).message;
    }
    try {
      await new UsersPage(page).activate(email); // the shared accounts are always left Active
    } catch (e) {
      problem = [problem, `not activated again: ${(e as Error).message.split('\n')[0]}`].filter(Boolean).join('; ');
    }
    const listed = rolesInRow(await listedRow(page, who), email);
    if (problem || !sameRoles(listed, before)) {
      throw new Error(`!! ${email} was NOT restored to [${before.join(', ')}] (now: ${listed || 'no roles'}${problem ? '; ' + problem : ''}); fix it by hand in User Management (roles, and Activate)`);
    }
    console.log(`restored ${email} to [${before.join(', ')}], Active`);
  }
}
