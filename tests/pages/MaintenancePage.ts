import { Locator, Page, expect, test } from '@playwright/test';
import { AppShell } from './AppShell';
import { enableFlutterSemantics, gotoWithRetry, pickMenuItem, scrollIntoView, typeInto } from '../helpers/flutter';
import { humanId } from '../helpers/testData';
import { anyDialog, filterBox, labelledText } from '../helpers/dialogs';
import { ApproveOption, browserOf, endorseCreation } from '../helpers/maintenanceApproval';

export type MaintenanceTab = 'Companies' | 'Stockholders' | 'Company Shares' | 'Family groups' | 'Stock Types';

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Shared behaviour of the Maintenance tabs other than Companies. */
export class MaintenanceTabPage extends AppShell {
  constructor(page: Page, protected readonly tab: MaintenanceTab, protected readonly listLabel: RegExp) {
    super(page);
  }

  get dialog() { return anyDialog(this.page).first(); }
  /** The results list ("All stockholders · N results …"): role group before 2026-11-24, button after, so found by label. */
  resultsList() { return this.page.getByLabel(this.listLabel).first(); }
  get searchBox() { return this.page.getByRole('textbox', { name: 'Search' }); }
  get addButton() { return this.page.getByRole('button', { name: /^Add (a record|a group)$/ }); }

  /** Opens Maintenance > tab and waits for the list. */
  async openTab() {
    await this.open();
    await this.goTo('Maintenance', /\/maintenance/);
    await this.page.getByRole('button', { name: this.tab, exact: true }).click();
    await this.waitForList();
  }

  /** Some lists fail on the first load; "Try again" is what a user would click. */
  async waitForList() {
    for (let attempt = 0; ; attempt++) {
      try {
        await expect(this.resultsList()).toBeVisible({ timeout: 10_000 });
        return;
      } catch (e) {
        const retry = this.page.getByRole('button', { name: 'Try again' });
        if (attempt >= 3 || !(await retry.isVisible())) throw e;
        await retry.click();
      }
    }
  }

  async search(text: string) {
    await typeInto(this.page, this.searchBox, text);
    await this.page.getByRole('button', { name: 'Search', exact: true }).click();
    await this.page.waitForTimeout(1500);
  }

  row(text: string | RegExp): Locator {
    return this.page.getByRole('row', { name: typeof text === 'string' ? new RegExp(escapeRe(text)) : text });
  }

  async cancelDialog() {
    await this.dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(this.dialog).toBeHidden();
  }

  async save() { await this.dialog.getByRole('button', { name: 'Save' }).click(); }

  textbox(name: string) { return this.dialog.getByRole('textbox', { name }); }
}

// ---------------------------------------------------------------- Stockholders

export type StockholderType = 'Individual' | 'Corporate'; // the app labels the second type "Corporate" (the test case said Organization)

export interface StockholderData {
  code: string;
  name: string;
  address: string;
  nationality: string; // as listed in the Nationality dropdown, e.g. Filipino
  type?: StockholderType; // the form starts on Individual
  residentAlien?: boolean;
  tin?: string;
  mobile?: string;
  landline?: string;
  fax?: string;
  email?: string;
  id1Number?: string;
  id2Number?: string;
  remarks?: string;
}

export type StockholderAction = 'View' | 'Export PDF' | 'Edit' | 'Deactivate' | 'Activate';

// The form's labels are not attached to its text fields, so the fields are found by their order in the dialog.
// Order of the redesigned form (Dev 2026-11-24): code, name, TIN, nationality, address, email, mobile, landline, fax,
// ID 1 / ID 2 number, remarks.
const FIELD_INDEX = {
  code: 0, name: 1, tin: 2, address: 4, email: 5, mobile: 6, landline: 7, fax: 8, id1Number: 9, id2Number: 10, remarks: 11,
} as const;
/** Textbox 3 is Nationality ("Select nationality"), a pick list (see StockholdersPage.chooseNationality). */
const NATIONALITY_INDEX = 3;
export type StockholderTextField = keyof typeof FIELD_INDEX;

/** Inline messages of the mandatory fields, shown when Save is clicked with the field blank. */
export const REQUIRED_MESSAGES = {
  code: 'Stockholder code is required',
  name: 'Stockholder name is required',
  address: 'Address is required',
  nationality: 'Nationality is required',
} as const;
export type MandatoryField = keyof typeof REQUIRED_MESSAGES;

// Stockholders can't be deleted, so each test stockholder code is remembered when it is entered and deactivated afterwards.
const createdStockholders = new Set<string>();

/** Keeps a stockholder this run created out of the cleanup (reusable test data, tests/helpers/reusableTxData.ts). */
export function keepStockholder(code: string) {
  createdStockholders.delete(code);
  createdStockholders.delete(code.replace(/\D/g, ''));
}

// Test stockholders look like ordinary "Last, First, Middle" names; the middle part is the date and time, e.g. 10130103.
// The Stockholder Code is typed in by the user (no sequence): <date and time><seconds>, e.g. 1013010342. It is free text,
// but the form currently drops every non-digit (bug being fixed by the devs, see TC-228), so the generated codes are digits only.
export function newStockholderData(overrides: Partial<StockholderData> = {}): StockholderData {
  const id = humanId('holder');
  const stamp = id.slice(-8);
  const n = () => Math.floor(100 + Math.random() * 899);
  // Seconds are added to the code: the stamp can run a minute ahead, so two runs close together could reuse it.
  const seconds = String(new Date().getSeconds()).padStart(2, '0');
  return {
    code: `${stamp}${seconds}`,
    name: `Dela Rosa, Marco, ${stamp}`,
    address: '1 Mabini Street, Cebu City',
    nationality: 'Filipino',
    tin: `${n()}${n()}${n()}000`, // 12 digits: the field takes digits only since 2026-11-24 ("12-digit number")
    email: `${id}@aboitiz.com`,
    ...overrides,
  };
}

export class StockholdersPage extends MaintenanceTabPage {
  constructor(page: Page) { super(page, 'Stockholders', /^All stockholders/); }

  /** "Add a record" opens a menu ("ADD A RECORD FOR"); its Stockholders entry follows the tab of the same name in the page. */
  get addButton() { return this.page.getByRole('button', { name: 'Add a record' }); }
  get searchBox() { return this.page.getByRole('textbox', { name: /^(Search|Type stockholder code or name)/ }).or(filterBox(this.page)).first(); }
  get addStockholderEntry() { return this.page.getByRole('button', { name: 'Stockholders', exact: true }).last(); }

  async waitForList() {
    await this.settle();
    await expect(this.resultsList()).toBeVisible({ timeout: 30_000 });
  }

  /** Waits for the list to finish loading; the app sometimes shows "Could not load stockholders", so press "Try again". */
  private async settle() {
    for (let attempt = 0; attempt < 5; attempt++) {
      await expect(this.page.getByText(/Loading stockholders/)).toBeHidden({ timeout: 90_000 });
      const retry = this.page.getByRole('button', { name: 'Try again' });
      if (!(await retry.isVisible())) return;
      await retry.click();
      await this.page.waitForTimeout(1500);
    }
  }

  /** Searches the list (code, name...). The search runs on Enter; there is no Search button. */
  async search(text: string) {
    await typeInto(this.page, this.searchBox, text);
    // Dev 2026-11-20: Enter no longer searches; the filter bar's Search button does.
    await this.page.getByRole('button', { name: 'Search', exact: true }).click();
    await this.page.waitForTimeout(1500);
    await this.settle();
  }

  /** The list's results label, e.g. "All stockholders · 5 results Page 1 of 1". */
  get resultsGroup() { return this.resultsList(); }
  get dataRows() { return this.page.getByRole('row').filter({ has: this.page.getByRole('button', { name: 'Actions' }) }); }

  // ---------- list filters
  get statusFilter() { return this.page.getByRole('button', { name: /^(Active|Inactive|All)$/ }); }
  get typeFilter() { return this.page.getByRole('button', { name: /^(All types|Individual|Corporate)$/ }).first(); }
  /** "Reset filters" before the redesign, "Clear" in the filter bar since 2026-11-24. */
  get resetFilters() { return this.page.getByRole('button', { name: /^(Reset filters|Clear)$/ }).first(); }

  /** The filter bar applies its filters when Search is clicked (Dev 2026-11-24). */
  private async applyFilters() {
    const search = this.page.getByRole('button', { name: 'Search', exact: true });
    if (await search.isVisible().catch(() => false)) await search.click();
    await this.page.waitForTimeout(1500);
    await this.settle();
  }

  async filterStatus(status: 'Active' | 'Inactive' | 'All') {
    await this.statusFilter.click();
    await this.page.getByRole('menuitem', { name: status, exact: true }).click();
    await this.applyFilters();
  }

  async filterType(type: 'All types' | StockholderType) {
    await this.typeFilter.click();
    await this.page.getByRole('menuitem', { name: type, exact: true }).click();
    await this.applyFilters();
  }

  // ---------- Add / Edit dialog
  async openAddDialog() {
    // The menu's Stockholders entry has the same name as the tab: wait for it to appear before clicking the last one.
    // Right after a save the first try sometimes opens nothing (Dev 2026-11-24): retry.
    const entries = this.page.getByRole('button', { name: 'Stockholders', exact: true });
    for (let attempt = 0; attempt < 3; attempt++) {
      const before = await entries.count();
      await this.addButton.click();
      await expect.poll(() => entries.count(), { timeout: 10_000 }).toBeGreaterThan(before);
      await this.page.waitForTimeout(500);
      await this.addStockholderEntry.click();
      if (await this.dialog.waitFor({ timeout: 5000 }).then(() => true, () => false)) break;
      await this.page.keyboard.press('Escape');
      await this.page.waitForTimeout(1500);
    }
    await expect(this.dialog).toBeVisible();
    await expect(this.field('code')).toBeVisible();
  }

  /**
   * True when the signed-in account can add a stockholder: "Add a record" is offered and its menu has a Stockholders entry
   * (or, with only one kind of record allowed, it opens the Add stockholder form directly). Nothing is saved.
   */
  async canAddStockholder(): Promise<boolean> {
    const add = this.addButton.first();
    if (!(await add.isVisible()) || !(await add.isEnabled())) return false;
    const entries = this.page.getByRole('button', { name: 'Stockholders', exact: true });
    const before = await entries.count(); // the Stockholders tab has the same name
    await add.click();
    const menu = await this.page.getByText(/^ADD A RECORD FOR$/i).waitFor({ timeout: 3000 }).then(() => true, () => false);
    let can: boolean;
    if (menu) {
      can = (await entries.count()) > before;
      await this.page.keyboard.press('Escape');
    } else {
      const form = await this.dialog.waitFor({ timeout: 3000 }).then(() => true, () => false);
      can = form && /add stockholder/i.test(await this.dialog.ariaSnapshot());
      if (form) await this.page.keyboard.press('Escape');
    }
    await this.page.waitForTimeout(800);
    return can;
  }

  field(name: StockholderTextField) { return this.dialog.getByRole('textbox').nth(FIELD_INDEX[name]); }

  // Stockholder type is a pair of buttons, Individual / Corporate (Dev 2026-11-24; a dropdown before).
  typeOption(type: StockholderType) { return this.dialog.getByRole('button', { name: type, exact: true }); }
  get nationalityField() { return this.dialog.getByRole('textbox').nth(NATIONALITY_INDEX); }
  /** "Resident Alien" is a labelled group around an unnamed checkbox since 2026-11-24. */
  get residentAlien() {
    return this.dialog.getByRole('checkbox', { name: /^Resident alien$/i })
      .or(this.dialog.getByRole('group', { name: /^Resident alien$/i }).getByRole('checkbox')).first();
  }

  /** Clicks a control of the form after scrolling it clear of the dialog's header and footer (the form scrolls virtually). */
  async tap(control: Locator) {
    await scrollIntoView(this.page, control, 160);
    await control.click();
  }

  async chooseType(type: StockholderType) {
    await this.tap(this.typeOption(type));
  }

  /**
   * Nationality (Dev 2026-11-20): a "Search nationality" field whose list (an overlay of buttons, A-Z) opens after a click
   * on the field and a click off it. Typed text reaches the input but does not filter the list, so the list is scrolled
   * with the wheel until the entry shows.
   */
  async chooseNationality(name: string) {
    const option = this.page.getByRole('button', { name, exact: true });
    // The click off the field goes to the form's title strip: the old title group, or (redesigned form of 2026-11-24, no
    // labelled title) the header text just above the form body, in the middle so it never hits the Close button.
    const oldTitle = this.dialog.getByRole('group', { name: /^(Add|Edit) stockholder/i });
    for (let attempt = 0; attempt < 3 && !(await option.count()); attempt++) {
      await scrollIntoView(this.page, this.nationalityField, 160);
      const b = (await this.nationalityField.boundingBox())!;
      await this.page.mouse.click(b.x + b.width / 3, b.y + b.height / 2);
      await this.page.waitForTimeout(1000);
      const t = (await oldTitle.count()) ? await oldTitle.boundingBox() : null;
      if (t) await this.page.mouse.click(t.x + t.width / 2, t.y + 15);
      else {
        const body = (await this.dialog.getByRole('group').first().boundingBox())!;
        await this.page.mouse.click(body.x + body.width / 2, body.y - 25);
      }
      await this.page.waitForTimeout(1000);
      // The list opens under the field: scroll it from there.
      const list = { x: b.x + b.width / 2, y: b.y + b.height + 30 };
      for (let i = 0; i < 60 && !(await option.count()); i++) {
        await this.page.mouse.move(list.x, list.y);
        await this.page.mouse.wheel(0, 200);
        await this.page.waitForTimeout(150);
      }
    }
    await option.click();
    await this.page.waitForTimeout(800);
  }

  /** Fills the given fields; an empty string clears a text field. Dropdowns are only changed when a value is given. */
  async fillForm(d: Partial<StockholderData>) {
    if (d.code) {
      createdStockholders.add(d.code);
      // The form drops non-digits from the code (TC-228 bug), so a code with letters is saved as its digits.
      if (/\D/.test(d.code) && /\d/.test(d.code)) createdStockholders.add(d.code.replace(/\D/g, ''));
    }
    if (d.type) await this.chooseType(d.type);
    for (const name of Object.keys(FIELD_INDEX) as StockholderTextField[]) {
      const v = d[name];
      if (v !== undefined) await typeInto(this.page, this.field(name), v);
    }
    if (d.nationality) await this.chooseNationality(d.nationality);
    if (d.residentAlien !== undefined && (await this.residentAlien.isChecked()) !== d.residentAlien) await this.tap(this.residentAlien);
  }

  // ---------- ID uploads (slot 1 = ID 1, slot 2 = ID 2)
  /** ID types chosen in the open form: the redesigned button takes the chosen name ("Passport"), not "ID type ...". */
  private chosenIdTypes: string[] = [];
  idTypeButton(slot: 1 | 2) {
    const names = ['(Select )?ID type.*', ...this.chosenIdTypes.map(escapeRe)].join('|');
    return this.dialog.getByRole('button', { name: new RegExp(`^(${names})$`, 'i') }).nth(slot - 1);
  }
  /** A slot shows "Upload" until a file is chosen; then the button is replaced by the file line and the remove button. */
  uploadButton(slot: 1 | 2) {
    const buttons = this.dialog.getByRole('button', { name: /^(Upload|Replace)$/ });
    return slot === 1 ? buttons.first() : buttons.last();
  }
  /** The button that removes a chosen file (labelled "Delete" in the app today, "Remove" in the requirement). */
  get removeButtons() { return this.dialog.getByRole('button', { name: /^(Remove|Delete)$/ }); }
  /** The line shown for a chosen file, e.g. "477 B · sample_id.jpg". */
  idFile(name: string) { return this.dialog.getByText(new RegExp(escapeRe(name))); }

  async chooseIdType(slot: 1 | 2, name: string) {
    await this.tap(this.idTypeButton(slot));
    await pickMenuItem(this.page, name);
    if (!this.chosenIdTypes.includes(name)) this.chosenIdTypes.push(name);
  }

  /** Picks a file for an ID slot through the file chooser (the app checks the type itself). */
  async chooseIdFile(slot: 1 | 2, file: string) {
    const chooser = this.page.waitForEvent('filechooser');
    await this.tap(this.uploadButton(slot));
    await (await chooser).setFiles(file);
    await this.page.waitForTimeout(1000);
  }

  /** Clicks Save and returns the API response of the create (POST) or update (PUT) call, or null when the form blocked the save. */
  async saveAndCapture(timeout = 8000) {
    const saved = this.page
      .waitForResponse((r) => /\/api\/stockholders(\/\d+)?$/.test(r.url()) && ['POST', 'PUT'].includes(r.request().method()), { timeout })
      .catch(() => null);
    await this.save();
    return saved;
  }

  /** Cancel; a form with unsaved changes asks "Discard your changes?" first. */
  async cancelDialog() {
    await this.dialog.getByRole('button', { name: 'Cancel' }).click();
    const discard = this.page.getByRole('button', { name: 'Discard' });
    if (await discard.waitFor({ timeout: 2500 }).then(() => true, () => false)) await discard.click();
    await expect(this.dialog).toBeHidden();
  }

  /**
   * Creates a stockholder and waits for the dialog to close; returns the API response body. The First Level Approver then
   * endorses its creation request (STS-264); { approve: false } leaves it pending.
   */
  async create(d: StockholderData, { approve = true }: ApproveOption = {}): Promise<{ id: number; stockholderCode: string }> {
    await this.openAddDialog();
    await this.fillForm(d);
    const res = await this.saveAndCapture();
    expect(res?.status(), 'creating a stockholder').toBeLessThan(300);
    await expect(this.dialog).toBeHidden({ timeout: 15_000 });
    const saved = (await res!.json()) as { id: number; stockholderCode: string };
    if (approve) await endorseCreation(browserOf(this.page), 'Stockholder creation', saved.stockholderCode);
    return saved;
  }

  // ---------- row actions
  async rowAction(nameOrCode: string, action: StockholderAction) {
    await this.row(nameOrCode).first().getByRole('button', { name: 'Actions' }).click();
    await this.page.getByRole('menuitem', { name: action, exact: true }).click();
    // Edit fills its fields a moment after it opens: text typed before that is overwritten (Dev 2026-11-24).
    if (action === 'Edit') await this.page.waitForTimeout(3000);
  }

  /** Names of the items of the open popup menu (Flutter puts them in aria-label, not in the text). */
  async menuItemNames(): Promise<string[]> {
    const items = this.page.getByRole('menuitem');
    await expect(items.first()).toBeVisible();
    // The menu fills in as it opens: read until two reads in a row agree.
    const read = async () => items.evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()));
    let names = await read();
    for (let i = 0; i < 10; i++) {
      await this.page.waitForTimeout(300);
      const again = await read();
      if (again.join('|') === names.join('|') && !names.includes('')) break;
      names = again;
    }
    return names;
  }

  /** Names of the actions offered for a row. */
  async rowActions(nameOrCode: string): Promise<string[]> {
    await this.row(nameOrCode).first().getByRole('button', { name: 'Actions' }).click();
    const names = await this.menuItemNames();
    await this.page.keyboard.press('Escape');
    await expect(this.page.getByRole('menuitem')).toHaveCount(0);
    return names;
  }

  /** Opens View for a row and returns the dialog text. */
  async viewText(nameOrCode: string): Promise<string> {
    await this.rowAction(nameOrCode, 'View');
    await expect(this.dialog.getByRole('button', { name: 'Close' }).last()).toBeVisible();
    await expect(this.dialog).toContainText(/Last modified on/i); // Title Case since 2026-11-24
    // Old layout: "Label value" in the accessibility tree; redesigned layout: labels row, then values row (labelledText pairs them).
    return `${(await this.dialog.ariaSnapshot()).replace(/\s+/g, ' ')} | ${await labelledText(this.dialog)}`;
  }

  async closeView() {
    await this.dialog.getByRole('button', { name: 'Close' }).last().click();
    await expect(this.dialog).toBeHidden();
  }

  async confirmDeactivate() {
    await expect(this.dialog).toContainText('Deactivate this stockholder?');
    await this.dialog.getByRole('button', { name: 'Deactivate' }).click();
    await expect(this.dialog).toBeHidden();
    await this.page.waitForTimeout(1000);
  }

  /** Deactivates every active stockholder this run created. */
  async deactivateAll() {
    const codes = [...createdStockholders];
    if (codes.length === 0) return;
    await this.openTab();
    await this.filterStatus('All');
    for (const code of codes) {
      await this.search(code);
      for (let guard = 0; guard < 3; guard++) {
        const active = this.row(new RegExp(`^${escapeRe(code)} .*Status: Active`));
        if ((await active.count()) === 0) break;
        await active.first().getByRole('button', { name: 'Actions' }).click();
        await this.page.getByRole('menuitem', { name: 'Deactivate', exact: true }).click();
        await this.confirmDeactivate();
      }
      createdStockholders.delete(code);
    }
  }

  /** Cleanup that never masks the real test result, but logs when it cannot clean up. */
  async cleanup() {
    try {
      await this.deactivateAll();
    } catch (e) {
      console.warn(`Stockholder cleanup failed: ${(e as Error).message.split(String.fromCharCode(10))[0]}`);
    }
  }
}

// ---------------------------------------------------------------- Stock types

// Stock types can't be deleted either, so tests keep reusing one record. In the test cases the name is the Stock Code.
export const TEST_STOCK_TYPE_NAME = 'Test Common';

/** Message the Stock Types list shows to a role without the stock_type permissions. */
export const STOCK_TYPE_ACCESS_DENIED = /Access denied for stock_type:list/;

/**
 * Settings > Stock Types (moved from Maintenance). Needs the Admin role or a role with the stock_type permissions: other
 * roles see the tab, but the list answers 403 ("Access denied for stock_type:list") and there is no Add.
 */
export class StockTypesPage extends MaintenanceTabPage {
  constructor(page: Page) { super(page, 'Stock Types', /^All stock types/); }

  /** The Settings page's tab; its accessible name repeats the label ("Stock Types Stock Types"). */
  get tabButton() { return this.page.getByRole('button', { name: 'Stock Types Stock Types' }); }
  /** The sidebar's Settings > Stock Types item. */
  get menuItem() { return this.page.getByRole('button', { name: 'Stock Types', exact: true }); }
  get accessDenied() { return this.page.getByRole('group', { name: STOCK_TYPE_ACCESS_DENIED }); }

  /** Opens Settings > Stock Types from the sidebar, without waiting for the list (a role without access gets an error instead). */
  async openSettingsTab() {
    await this.open();
    // The sidebar's Settings entry is an unnamed button inside the "Settings" group; it expands Settings' sub-items.
    if (!(await this.menuItem.isVisible())) await this.page.getByRole('group', { name: 'Settings', exact: true }).getByRole('button').first().click();
    await this.menuItem.click();
    await expect(this.page).toHaveURL(/\/settings/);
    // The tab's subtitle (only used to tell the tab is open): reworded in Dev by 2026-11-23.
    const heading = this.page.getByText(/^(Reference list of stock types used when defining company shares|The list of stock types used across Master Data and Transactions)\.$/).first();
    if (!(await heading.waitFor({ timeout: 5000 }).then(() => true, () => false))) {
      // Seen 2026-10-17 for Viewer: the sidebar still lists Users & Roles but the page has no such tab, so the sidebar's
      // Stock Types opens the next tab (Approval Workflow). Recorded on the result, then the page's own tab is used.
      test.info().annotations.push({ type: 'issue', description: 'Sidebar Settings > Stock Types did not open the Stock Types tab (opened another Settings tab); used the page tab instead.' });
      await this.tabButton.click();
    }
    await expect(heading).toBeVisible();
  }

  /** Opens Settings > Stock Types and waits for the list. */
  async openTab() {
    await this.openSettingsTab();
    await this.waitForList();
  }

  async openAddDialog() {
    await this.addButton.click();
    await expect(this.dialog).toBeVisible();
    await expect(this.textbox('Name *')).toBeVisible();
  }

  async setName(name: string) { await typeInto(this.page, this.textbox('Name *'), name); }

  /** Creates a stock type and waits for the dialog to close. Stock types cannot be deleted, so tests reuse one test record. */
  async create(name: string) {
    await this.openAddDialog();
    await this.setName(name);
    const saved = this.page.waitForResponse((r) => /\/api\/stocktypes$/.test(r.url()) && r.request().method() === 'POST');
    await this.save();
    const res = await saved;
    expect(res.status(), `creating a stock type returned ${res.status()}`).toBeLessThan(300);
    await expect(this.dialog).toBeHidden({ timeout: 15_000 });
  }

  /** Opens Add, enters the name and clicks Save, leaving the dialog open; returns the API response of the create call (null when no request was sent). */
  async trySave(name: string) {
    await this.openAddDialog();
    await this.setName(name);
    const saved = this.page.waitForResponse((r) => /\/api\/stocktypes$/.test(r.url()) && r.request().method() === 'POST', { timeout: 8000 }).catch(() => null);
    await this.save();
    return saved;
  }

  /** Returns the existing test stock type's row, creating the record first when it does not exist yet. */
  async ensureTestType(): Promise<Locator> {
    await this.search(TEST_STOCK_TYPE_NAME);
    const row = this.row(TEST_STOCK_TYPE_NAME);
    if ((await row.count()) === 0) {
      await this.create(TEST_STOCK_TYPE_NAME);
      await this.search(TEST_STOCK_TYPE_NAME);
    }
    return row.first(); // earlier runs may have left more than one test stock type
  }
}

// ---------------------------------------------------------------- Company shares (share classes)

export interface ShareClassData {
  stockType?: string;
  par?: string;
  authorized?: string;
  subscribed?: string;
  issued?: string;
  redeemed?: string;
  treasury?: string;
}

/** One company share as the app's /api/company-shares list returns it. */
export interface ShareRecord {
  id: string;
  companyCode: string;
  companyName: string;
  stockType: string;
  parValue: number;
  authorizedShares: number;
  totalAmount: number;
  subscribedShares: number;
  issuedShares: number;
  redeemedShares: number;
  treasuryShares: number;
  totalSubscribedShares: number;
  totalIssuedShares: number;
  totalRedeemedShares: number;
  totalTreasuryShares: number;
  /** Issued less redeemed (the list API sends it; issued shares stay as they were after a redemption). */
  outstandingShares?: number;
  /** The AVAILABLE AUTHORIZED SHARES column of Maintenance > Company Shares (STS-374: also deducts saved / pending transactions). */
  availableAuthorizedShares?: number;
  nextCertificateNumber: string;
  nextSubscriptionNumber: string;
  nextTreasNumber: string;
}

type Point = { x: number; y: number };
// Where the controls of the lookup flow are, per viewport (measured once with semantics on).
const lookupPoints = new Map<string, Record<'maintenance' | 'tab' | 'add' | 'companyCode', Point> & { entry: Point | null }>();

const isSharesList = (url: string) => /\/api\/company-shares(\?|$)/.test(url);
const isShareSave = (url: string) => /\/api\/[^?]*share/i.test(url);

/**
 * Maintenance > Company Shares: one list of every company share, filtered by company and stock type; Add a record opens
 * "Add company share", the row's only action is View (read-only "Company share details").
 *
 * Company lookup: the Company code field searches companies as you type and shows the matches in a list under it. With
 * Flutter's accessibility tree on (which every other step needs) the field loses focus as soon as the first search answers,
 * so the list never appears. A user without a screen reader is not affected. So the lookup reloads the page (accessibility
 * off), opens the dialog and types the code by position, then turns accessibility on and clicks the match by its name.
 *
 * Disabled fields (Company name, Auth. capital stock, Next numbers, totals) are drawn without a readable value: the saved
 * values are read from the list the screen loads (records()), and live changes in the dialog from the field's pixels.
 */
export class ShareClassesPage extends MaintenanceTabPage {
  private lastList: ShareRecord[] = [];

  constructor(page: Page) {
    super(page, 'Company Shares', /^All company shares/);
    page.on('response', async (r) => {
      if (r.request().method() !== 'GET' || !isSharesList(r.url()) || !r.ok()) return;
      try { this.lastList = (await r.json()) as ShareRecord[]; } catch { /* page closed */ }
    });
  }

  get addButton() { return this.page.getByRole('button', { name: 'Add a record' }).first(); }
  get companyCode() { return this.dialog.getByRole('textbox', { name: /^Company code/ }); }
  get companyName() { return this.dialog.getByRole('textbox', { name: 'Company name' }); }
  get totalAmount() { return this.dialog.getByRole('textbox', { name: /^Auth\. capital stock/ }); }
  get stockTypeButton() { return this.dialog.getByRole('button', { name: /^Stock type/ }); }
  field(name: string) {
    // Dev 2026-10-31 renamed "Authorized shares" to "Authorized No. of Shares"; Dev 2026-11-24 renamed the share balances
    // (Subscribed shares -> Subscribed Capital Stock, Issued shares -> Paid-Up Capital, and their totals).
    const ALIASES: Record<string, string> = {
      'Authorized shares': 'Authorized (shares|No\\. of Shares)',
      'Subscribed shares': 'Subscribed (shares|Capital Stock)',
      'Total subscribed shares': 'Total subscribed (shares|Capital Stock)',
      'Issued shares': '(Issued shares|Paid-Up Capital)',
      'Total issued shares': '(Total issued shares|Total Paid-Up Capital)',
    };
    const label = ALIASES[name] ?? escapeRe(name);
    return this.dialog.getByRole('textbox', { name: new RegExp(`^${label}( \\*)?$`, 'i') });
  }

  /** Opens the tab and waits for the list the app loads. */
  async openList() {
    const loaded = this.page.waitForResponse((r) => isSharesList(r.url()) && r.request().method() === 'GET', { timeout: 30_000 });
    await this.openTab();
    await loaded.catch(() => null);
  }

  /** Fresh copy of every company share (reopens the tab so the app reloads the list). */
  async records(): Promise<ShareRecord[]> {
    await this.page.getByRole('button', { name: 'Companies', exact: true }).click();
    const loaded = this.page.waitForResponse((r) => isSharesList(r.url()) && r.request().method() === 'GET', { timeout: 30_000 });
    await this.page.getByRole('button', { name: 'Company Shares', exact: true }).click();
    await loaded;
    await this.page.waitForTimeout(500);
    return this.lastList;
  }

  async record(companyCode: string, stockType: string): Promise<ShareRecord | undefined> {
    return (await this.records()).find((r) => r.companyCode === companyCode && r.stockType === stockType);
  }

  /** Filters the list by company (code or name). */
  async filterByCompany(text: string) {
    // Dev 2026-11-04 labels the filter by its placeholder ("Type company code or name") instead of "Company".
    // A box that already holds text is not reliably found (Dev 2026-11-24): Clear empties the filter bar first.
    const clear = this.page.getByRole('button', { name: 'Clear', exact: true });
    if (await clear.isVisible().catch(() => false)) {
      await clear.click();
      await this.page.waitForTimeout(1200);
    }
    // visible: Flutter leaves its hidden editing <input> (same placeholder) behind after typing.
    await typeInto(this.page, this.page.getByRole('textbox', { name: /^(Company|Type company code or name)$/ }).or(filterBox(this.page)).filter({ visible: true }).first(), text);
    await this.page.getByRole('button', { name: 'Search', exact: true }).click();
    await this.page.waitForTimeout(1500);
  }

  shareRow(companyCode: string, stockType: string) {
    return this.page.getByRole('row').filter({ has: this.page.getByRole('cell', { name: companyCode, exact: true }) })
      .filter({ has: this.page.getByRole('cell', { name: stockType, exact: true }) });
  }

  /** The "ADD A RECORD FOR" menu entry (Add a record opens that menu, seen 2026-10-26); null when the dialog opens directly. */
  private async addMenuEntry() {
    const shown = await this.page.getByText(/^ADD A RECORD FOR$/i).waitFor({ timeout: 2500 }).then(() => true, () => false);
    return shown ? this.page.getByRole('button', { name: 'Company Shares', exact: true }).last() : null;
  }

  /** Opens Add company share without choosing a company. */
  async openAddDialog() {
    await expect(this.addButton).toBeEnabled();
    await this.addButton.click();
    await (await this.addMenuEntry())?.click();
    await expect(this.dialog).toBeVisible();
    await expect(this.field('Par value (₱)')).toBeVisible();
  }

  private async measureLookup() {
    const key = JSON.stringify(this.page.viewportSize());
    const known = lookupPoints.get(key);
    if (known) return known;
    const center = async (l: Locator) => { const b = await l.boundingBox(); if (!b) throw new Error('control not on screen'); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
    await this.openList();
    const points = {
      maintenance: await center(this.menu('Maintenance')),
      tab: await center(this.page.getByRole('button', { name: 'Company Shares', exact: true })),
      add: await center(this.addButton),
      entry: null as Point | null,
      companyCode: { x: 0, y: 0 },
    };
    await this.addButton.click();
    const entry = await this.addMenuEntry();
    if (entry) {
      points.entry = await center(entry);
      await entry.click();
    }
    await expect(this.dialog).toBeVisible();
    await expect(this.field('Par value (₱)')).toBeVisible();
    points.companyCode = await center(this.companyCode);
    await this.cancelDialog();
    lookupPoints.set(key, points);
    return points;
  }

  /**
   * Opens Add company share and types a company code into the Company code search (see the class comment for why
   * this reloads the page). Leaves the dialog open with the accessibility tree on; returns the match for that code.
   */
  async searchCompany(code: string) {
    const p = await this.measureLookup();
    await gotoWithRetry(this.page, '/');
    await this.page.locator('flt-semantics-placeholder').waitFor({ state: 'attached', timeout: 30_000 });
    await this.page.waitForTimeout(2000);
    await this.page.mouse.click(p.maintenance.x, p.maintenance.y);
    await expect(this.page).toHaveURL(/\/maintenance/);
    const listed = this.page.waitForResponse((r) => isSharesList(r.url()), { timeout: 30_000 }).catch(() => null);
    await this.page.mouse.click(p.tab.x, p.tab.y);
    await listed;
    await this.page.waitForTimeout(1000);
    await this.page.mouse.click(p.add.x, p.add.y);
    await this.page.waitForTimeout(1200);
    if (p.entry) {
      await this.page.mouse.click(p.entry.x, p.entry.y);
      await this.page.waitForTimeout(1200);
    }
    for (let attempt = 0; ; attempt++) {
      await this.page.mouse.click(p.companyCode.x, p.companyCode.y);
      await this.page.waitForTimeout(400);
      if (await this.page.evaluate(() => document.activeElement?.tagName === 'INPUT')) break;
      if (attempt >= 4) throw new Error('Company code field did not receive focus; refusing to type');
    }
    const searched = this.page.waitForResponse((r) => r.url().includes('/api/companies') && r.url().includes(`q=${encodeURIComponent(code)}`), { timeout: 15_000 }).catch(() => null);
    await this.page.keyboard.type(code, { delay: 60 });
    await searched;
    await this.page.waitForTimeout(1500);
    await enableFlutterSemantics(this.page);
    await expect(this.dialog, 'the Add company share dialog').toBeVisible();
    return this.page.getByRole('button', { name: new RegExp(`^${escapeRe(code)} ·`) });
  }

  /** Opens Add company share with the company chosen through the Company code search. */
  async openAddDialogFor(code: string) {
    const match = await this.searchCompany(code);
    await expect(match, `the Company code search must offer ${code}`).toBeVisible();
    await match.click();
    await expect(match).toBeHidden();
  }

  /** Opens the Stock type dropdown; the first click sometimes lands before the dialog is ready, so it is retried. */
  private async openStockTypeMenu() {
    const items = this.page.getByRole('menuitem');
    for (let attempt = 0; ; attempt++) {
      await this.stockTypeButton.click();
      if (await items.first().waitFor({ timeout: 5000 }).then(() => true, () => false)) return items;
      if (attempt >= 2) throw new Error('the Stock type dropdown did not open');
    }
  }

  async chooseStockType(name: string) {
    await this.openStockTypeMenu();
    await pickMenuItem(this.page, name);
  }

  /**
   * Names offered by the Stock type dropdown of the open Add dialog. The menu only builds the items that are on screen,
   * so it is scrolled to the end and the names are collected on the way.
   */
  async stockTypeOptions(): Promise<string[]> {
    const items = await this.openStockTypeMenu();
    const menu = this.page.getByRole('menu').last();
    const read = async () => (await items.evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()))).filter(Boolean);
    const names: string[] = [];
    for (let unchanged = 0, i = 0; unchanged < 4 && i < 120; i++) {
      await this.page.waitForTimeout(250);
      const before = names.length;
      for (const n of await read()) if (!names.includes(n)) names.push(n);
      unchanged = names.length === before ? unchanged + 1 : 0;
      const box = await menu.boundingBox();
      if (box) await this.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await this.page.mouse.wheel(0, 300);
    }
    await this.page.keyboard.press('Escape');
    return names;
  }

  async fillForm(d: ShareClassData) {
    if (d.stockType) await this.chooseStockType(d.stockType);
    const fields: Array<[keyof ShareClassData, string]> = [['authorized', 'Authorized shares'], ['par', 'Par value (₱)'],
      ['subscribed', 'Subscribed shares'], ['issued', 'Issued shares'], ['redeemed', 'Redeemed shares'], ['treasury', 'Treasury shares']];
    for (const [key, label] of fields) if (d[key] !== undefined) await typeInto(this.page, this.field(label), d[key]!);
  }

  /** Clicks Save and returns the response of the create call (or null when the form blocked the save). */
  async saveAndCapture() {
    const saved = this.page.waitForResponse((r) => isShareSave(r.url()) && r.request().method() === 'POST', { timeout: 8000 }).catch(() => null);
    await this.save();
    return saved;
  }

  /**
   * Adds a company share for a company (chosen through the search) and waits for the dialog to close. The First Level
   * Approver then endorses the company's open share creation requests (STS-266); { approve: false } leaves it pending.
   */
  async create(code: string, d: ShareClassData, { approve = true }: ApproveOption = {}) {
    await this.openAddDialogFor(code);
    await this.fillForm(d);
    const res = await this.saveAndCapture();
    const reply = res && !res.ok() ? `: ${(await res.text().catch(() => '')).slice(0, 300)}` : '';
    expect(res?.status(), `creating a company share${reply}`).toBeLessThan(300);
    await expect(this.dialog).toBeHidden({ timeout: 15_000 });
    if (approve) await endorseCreation(browserOf(this.page), 'Company share creation', code);
  }

  /**
   * How much text is drawn in a field's value area (dark pixels in the lower part of the box, below the floating label).
   * Disabled fields have no readable value, so this is how a computed field is seen to change while the dialog is open:
   * "0" and "150" differ clearly, while a small scroll between two looks does not.
   */
  async look(field: Locator) {
    await scrollIntoView(this.page, field);
    await this.page.waitForTimeout(300);
    const b = await field.boundingBox();
    if (!b) throw new Error('field not on screen');
    const png = await this.page.screenshot({ clip: { x: b.x + 4, y: b.y + b.height * 0.4, width: b.width - 8, height: b.height * 0.55 } });
    return this.page.evaluate(async (src) => {
      const img = new Image();
      img.src = src;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = img.width; c.height = img.height;
      const ctx = c.getContext('2d')!;
      ctx.drawImage(img, 0, 0);
      const d = ctx.getImageData(0, 0, c.width, c.height).data;
      let ink = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] < 3 * 200) ink++;
      return ink;
    }, `data:image/png;base64,${png.toString('base64')}`);
  }

  /** Exact picture of a field (for a value that changes digits but not length, e.g. 1,500,000.00 to 2,000,000.00). */
  async picture(field: Locator) {
    await scrollIntoView(this.page, field);
    await this.page.waitForTimeout(300);
    return (await field.screenshot()).toString('base64');
  }

  /** True when a field's drawn value clearly differs from an earlier look(). */
  async changedSince(field: Locator, before: number) {
    const now = await this.look(field);
    return Math.abs(now - before) > Math.max(15, before * 0.3);
  }

  async rowActions(companyCode: string, stockType: string) {
    await this.shareRow(companyCode, stockType).getByRole('button', { name: 'Actions' }).click();
    const items = this.page.getByRole('menuitem');
    await expect(items.first()).toBeVisible();
    const names = await items.evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()));
    return names;
  }

  /** Opens the read-only "Company share details" of a listed record. */
  async view(companyCode: string, stockType: string) {
    await this.rowActions(companyCode, stockType);
    await this.page.getByRole('menuitem', { name: 'View' }).click();
    await expect(this.dialog).toBeVisible();
    await expect(this.dialog.getByRole('group', { name: /^Company share details/ })).toBeVisible();
  }

  async closeDialog() {
    await this.dialog.getByRole('button', { name: 'Close' }).last().click();
    await expect(this.dialog).toBeHidden();
  }
}
