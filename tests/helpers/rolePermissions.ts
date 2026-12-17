import { Locator, Page } from '@playwright/test';

// The role dialog (Add / Edit / View role, seen 2026-10-30) lists every module as a collapsed section with an "Access
// preset" (Full Access / View Only / No Access / "Custom (n/m)"). Clicking a module opens its actions, one checkbox each,
// labelled "<Action> <description>" (e.g. "List List companies"); the checkbox reports its ticked state (aria-checked).
// Only one module is open at a time in practice: clicking an open module closes it again.

export type SystemRole = 'Admin' | 'User' | 'First Level Approver' | 'Second Level Approver' | 'Viewer';
export const SYSTEM_ROLES: SystemRole[] = ['Admin', 'User', 'First Level Approver', 'Second Level Approver', 'Viewer'];

/** The modules of the role dialog, as named there. */
export const ROLE_MODULES = [
  'Amendment', 'Audit Logs', 'Certificates', 'Companies', 'Configuration', 'Reports', 'Role Management', 'Share Classes', 'Stockholders',
  'Stock Payments', 'Stock Types', 'Subscriptions', 'Transactions', 'User Management',
] as const;
export type RoleModule = (typeof ROLE_MODULES)[number];

/**
 * The action names of the dialog (the first words of a checkbox label). Longer names first, so "View PII (Unmasked TIN)"
 * is not read as "View". Certificate printing is the Certificates "Add" action ("Print/issue certificates").
 */
export const ROLE_ACTIONS = [
  'View PII (Unmasked TIN)', 'Approve (Level 1)', 'Approve (Level 2)', 'Approve Exception', 'Generate', 'Change', 'Post', 'Add', 'Edit',
  'List', 'View',
] as const;
export type RoleAction = (typeof ROLE_ACTIONS)[number];

/** module -> actions that are ticked, e.g. { Companies: ['List', 'View'] } */
export type PermissionMatrix = Partial<Record<RoleModule, RoleAction[]>>;

export const rolesTall = { width: 1600, height: 1500 }; // tall enough that the whole role dialog is on screen

/** The action of a checkbox label, e.g. "List List companies" -> "List". */
export const actionOf = (label: string): RoleAction | undefined => ROLE_ACTIONS.find((a) => label === a || label.startsWith(a + ' '));

// Since ~2026-11-23 Add / Edit role opens as a side panel ("Add role ... Choose what this role can do in each module.").
// Dev 2026-11-27: the panel has no dialog role at all (it covers the page, so the page's tree shows only the panel):
// take the dialog when there is one (the last one is on top), else the whole page.
export const rolePanel = (page: Page) => page.getByRole('alertdialog').or(page.getByRole('dialog')).or(page.locator('body')).last();
const dialogOf = rolePanel;

/** The header of a module: a group on the Add / Edit dialog, a button "<Module> <level>" on a System role's View dialog. */
function moduleHeader(page: Page, module: RoleModule): Locator {
  const dlg = dialogOf(page);
  // The button is named "<Module> <state>": a preset ("No access", "Full Access", "Custom (n/m)") or, since 2026-11-27,
  // the ticked actions ("Certificates Add, List, View"). No module name is another's prefix followed by a space.
  return dlg.getByRole('group', { name: module, exact: true }).or(dlg.getByRole('button', { name: new RegExp(`^${module} `) })).first();
}

/**
 * The action checkboxes on screen, with their label and ticked state, read from the dialog's accessibility snapshot
 * (a `group "<label>"` line followed by its `checkbox` / `checkbox [checked]` line).
 */
async function openActions(page: Page) {
  const lines = (await dialogOf(page).ariaSnapshot()).split('\n');
  const out: { label: string; checked: boolean }[] = [];
  lines.forEach((line, i) => {
    const box = line.match(/^\s*- checkbox(.*)$/);
    if (!box) return;
    const group = (lines[i - 1] ?? '').match(/^\s*- '?group "(.*)"'?:?\s*$/);
    out.push({ label: (group?.[1] ?? '').trim(), checked: /\[checked\]/.test(box[1]) });
  });
  return out;
}

/** Opens a module of the role dialog (its action checkboxes show). */
export async function openModule(page: Page, module: RoleModule) {
  if ((await openActions(page)).length) await closeModules(page);
  await moduleHeader(page, module).click();
  await page.waitForTimeout(800);
}

/** Closes the open module, if any, by clicking it again. */
async function closeModules(page: Page) {
  for (const m of ROLE_MODULES) {
    if (!(await openActions(page)).length) return;
    // "Select what users with this role can do in <m>:" (2026-10-30); "Select the actions this role can perform in <m>." (2026-11-27)
    const after = dialogOf(page).getByText(new RegExp(`^Select (what users with this role can do|the actions this role can perform) in ${m}[:.]`));
    if (await after.isVisible()) {
      await moduleHeader(page, m).click();
      await page.waitForTimeout(600);
    }
  }
}

/** The checkbox of `action` in the open module. */
export function actionBox(page: Page, action: RoleAction): Locator {
  const label = action.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // "View" must not match "View PII (Unmasked TIN) ...".
  const name = action === 'View' ? /^View (?!PII)/ : new RegExp(`^${label}( |$)`);
  return dialogOf(page).getByRole('group', { name }).getByRole('checkbox');
}

/** The access preset shown for a module ("No Access", "View only", "Full Access", "Custom (1/4)"). */
export async function presetOf(page: Page, module: RoleModule): Promise<string> {
  const label = (await moduleHeader(page, module).evaluate((e) => e.getAttribute('aria-label') || e.querySelector('[role=button]')?.getAttribute('aria-label') || e.textContent || '')).trim();
  return label.replace(/^Access preset /, '').replace(new RegExp(`^${module} `), '').replace(/ Access preset$/, '').trim();
}

/** Reads every module of the open role dialog: the whole catalog and which actions are ticked. */
export async function readPermissionGrid(page: Page): Promise<{ catalog: PermissionMatrix; granted: PermissionMatrix }> {
  const catalog: PermissionMatrix = {};
  const granted: PermissionMatrix = {};
  for (const module of ROLE_MODULES) {
    await openModule(page, module);
    const actions = await openActions(page);
    catalog[module] = [];
    granted[module] = [];
    for (const a of actions) {
      const action = actionOf(a.label);
      if (!action) continue;
      catalog[module]!.push(action);
      if (a.checked) granted[module]!.push(action);
    }
    await closeModules(page);
  }
  return { catalog, granted };
}

/** True when the role grants `action` on `module`. */
export const can = (m: PermissionMatrix, module: RoleModule, action: RoleAction) => (m[module] ?? []).includes(action);
