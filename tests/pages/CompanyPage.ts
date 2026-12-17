import { Page, Locator, expect } from '@playwright/test';
import { AppShell } from './AppShell';
import { typeInto } from '../helpers/flutter';
import { humanId } from '../helpers/testData';
import { anyDialog, datePickerDialog, filterBox } from '../helpers/dialogs';
import { ApproveOption, browserOf, endorseCreation } from '../helpers/maintenanceApproval';

export interface CompanyData {
  code: string;
  name: string;
  businessName?: string;
  businessNature?: string;
  incorporationDate?: string; // MM/DD/YYYY
  boardSeats?: string;
  fiscalYearEnd?: string;
  annualMeeting?: string;
  secRegNo: string;
  tin: string;
  president: string;
  corporateSecretary: string;
  assistantSecretary?: string;
  businessAddress: string;
  principalAddress?: string;
  remarks?: string;
}

// Companies can't be deleted, so each test company is remembered when it is created and deactivated afterwards.
const createdCodes = new Set<string>();

/** Keeps a company this run created out of the cleanup (reusable test data, tests/helpers/reusableTxData.ts). */
export function keepCompany(code: string) { createdCodes.delete(code); }

// Test companies look like real small businesses with the date and time in the code, e.g. TESTCO1013010342.
// Seconds are added to the code: tests that create several companies within one minute would otherwise reuse it.
export function newCompanyData(overrides: Partial<CompanyData> = {}): CompanyData {
  const seconds = String(new Date().getSeconds()).padStart(2, '0');
  const code = `${humanId('testco').toUpperCase()}${seconds}`;
  const s = code.slice(-8);
  return {
    code,
    name: `Bayside Trading Corp ${s}`,
    businessName: `Bayside Trading ${s}`,
    businessNature: 'Wholesale trading',
    incorporationDate: '01/15/2016',
    boardSeats: '5',
    fiscalYearEnd: 'December 31',
    annualMeeting: '4th Monday of April',
    secRegNo: `CS-SEC-${s}`,
    tin: `${s.replace(/\D/g, '').padEnd(8, '0')}0000`, // 12 digits ("12-digit number" since 2026-11-24)
    president: 'Maria Santos',
    corporateSecretary: 'Jose Reyes',
    assistantSecretary: 'Ana Cruz',
    businessAddress: '12 Mabini Street, Cebu City',
    principalAddress: '12 Mabini Street, Cebu City',
    remarks: 'Test company for the Sprint 1 run',
    ...overrides,
  };
}

export class CompanyPage extends AppShell {
  get dialog() { return anyDialog(this.page).first(); }
  get searchBox() { return this.page.getByRole('textbox', { name: /^(Search|Type company code or name)/ }).or(filterBox(this.page)).first(); }

  /** Opens Maintenance (Companies tab) without assuming the user may add companies. */
  async openMaintenance() {
    await this.open();
    await this.goTo('Maintenance', /\/maintenance/);
    await this.showCompaniesTab();
  }

  /** Maintenance may open on another tab (Company Shares first, seen 2026-10-21): clicks Companies when its list is not shown. */
  async showCompaniesTab() {
    const list = this.resultsList();
    if (!(await list.waitFor({ timeout: 5000 }).then(() => true, () => false))) {
      await this.page.getByRole('button', { name: 'Companies', exact: true }).click();
    }
    await expect(list).toBeVisible({ timeout: 30_000 });
  }

  /** "Add a record" opens a menu ("ADD A RECORD FOR": Company Shares, Stockholders, Companies), seen 2026-10-26. */
  get addButton() { return this.page.getByRole('button', { name: 'Add a record' }).first(); }
  get addCompanyEntry() { return this.page.getByRole('button', { name: 'Companies', exact: true }).last(); }

  /**
   * True when the signed-in account can add a company on the Maintenance page: "Add a record" is offered and its menu has
   * a Companies entry (or, with only one kind of record allowed, it opens the Add company form directly). Nothing is saved.
   */
  async canAddCompany(): Promise<boolean> {
    if (!(await this.addButton.isVisible()) || !(await this.addButton.isEnabled())) return false;
    const companies = this.page.getByRole('button', { name: 'Companies', exact: true });
    const before = await companies.count(); // the Companies tab has the same name
    await this.addButton.click();
    const menu = await this.page.getByText(/^ADD A RECORD FOR$/i).waitFor({ timeout: 3000 }).then(() => true, () => false);
    let can: boolean;
    if (menu) {
      can = (await companies.count()) > before;
      await this.page.keyboard.press('Escape');
    } else {
      const form = await this.dialog.waitFor({ timeout: 3000 }).then(() => true, () => false);
      can = form && /add (a )?company(?! share)/i.test(await this.dialog.ariaSnapshot());
      if (form) await this.page.keyboard.press('Escape');
    }
    await this.page.waitForTimeout(800);
    return can;
  }

  async openCompanies() {
    await this.openMaintenance();
    await expect(this.addButton).toBeVisible();
  }

  async search(text: string) {
    await typeInto(this.page, this.searchBox, text);
    // The filter bar got a Search button (seen 2026-10-31): typing alone no longer filters the list.
    const button = this.page.getByRole('button', { name: 'Search', exact: true });
    if (await button.isVisible()) await button.click();
    await this.page.waitForTimeout(1200); // debounce + reload
  }

  async clearSearch() {
    await this.search('');
  }

  async setStatusFilter(status: 'Active' | 'Inactive' | 'All') {
    await this.page.getByRole('button', { name: /^(Active|Inactive|All)$/ }).click();
    await this.page.getByRole('menuitem', { name: status, exact: true }).click();
    await this.page.waitForTimeout(1000);
  }

  row(codeOrName: string | RegExp): Locator {
    return this.page.getByRole('row', { name: codeOrName });
  }

  /** "All companies · 3 results …"; with no match (Dev 2026-11-24) it is plain text: "All companies · 0 results No companies match your filters." */
  async resultsText() {
    if (await this.resultsList().count()) return this.resultsList().getAttribute('aria-label');
    return this.page.getByText(/companies\s*·\s*\d+ results?/i).first().textContent();
  }

  /** The results list, labelled "All companies · 178 results …". Its role was group until 2026-11-24, then button
   *  (label "All companies\n· 178 results"): found by label so either works. */
  resultsList(): Locator {
    return this.page.getByLabel(/Companies\s*· \d/i).first();
  }

  async openAddDialog() {
    // The menu's Companies entry has the same name as the tab: wait for it before clicking the last one, and retry when
    // the click lands before the menu is ready (Dev 2026-11-24, seen right after a save).
    const entries = this.page.getByRole('button', { name: 'Companies', exact: true });
    for (let attempt = 0; attempt < 3; attempt++) {
      const before = await entries.count();
      await this.addButton.click();
      await expect.poll(() => entries.count(), { timeout: 10_000 }).toBeGreaterThan(before);
      await this.page.waitForTimeout(500);
      await this.addCompanyEntry.click();
      if (await this.dialog.waitFor({ timeout: 5000 }).then(() => true, () => false)) break;
      await this.page.keyboard.press('Escape');
      await this.page.waitForTimeout(1500);
    }
    await expect(this.dialog).toBeVisible();
    await expect(this.dialog.getByRole('textbox').first()).toBeVisible();
  }

  /** The incorporation date picker (a dialog on top of the Add / Edit form). */
  get datePicker() { return datePickerDialog(this.page); }

  /** Types a date into the incorporation date picker and presses OK; the picker stays open when it refuses the date. */
  async enterDate(mmddyyyy: string) {
    await this.dialog.getByRole('button', { name: /Select a date|\d{4}-\d{2}-\d{2}/ }).click();
    await this.page.getByRole('button', { name: 'Switch to input' }).click();
    const input = this.datePicker.getByRole('textbox');
    await expect(input).toBeVisible();
    await input.click(); // give the Flutter date field focus before typing
    await typeInto(this.page, input, mmddyyyy);
    await this.page.getByRole('button', { name: 'OK' }).click();
  }

  private async pickDate(mmddyyyy: string) {
    await this.enterDate(mmddyyyy);
    await expect(this.datePicker).toBeHidden();
  }

  private field(i: number) { return this.dialog.getByRole('textbox').nth(i); }

  /** Fills the Add/Edit form. Field order: code, name, business name, nature, [date], seats, fiscal year, annual meeting, SEC, TIN, president, secretary, asst secretary, business address, principal address, remarks. */
  async fillForm(d: CompanyData) {
    createdCodes.add(d.code);
    const fill = async (i: number, v?: string) => { if (v !== undefined) await typeInto(this.page, this.field(i), v); };
    await fill(0, d.code);
    await fill(1, d.name);
    await fill(2, d.businessName);
    await fill(3, d.businessNature);
    if (d.incorporationDate) await this.pickDate(d.incorporationDate);
    await fill(4, d.boardSeats);
    await fill(5, d.fiscalYearEnd);
    await fill(6, d.annualMeeting);
    await fill(7, d.secRegNo);
    await fill(8, d.tin);
    await fill(9, d.president);
    await fill(10, d.corporateSecretary);
    await fill(11, d.assistantSecretary);
    await fill(12, d.businessAddress);
    await fill(13, d.principalAddress);
    await fill(14, d.remarks);
  }

  async save() {
    await this.dialog.getByRole('button', { name: 'Save' }).click();
  }

  /** Cancel; a form with unsaved changes asks "Discard your changes?" first. */
  async cancelDialog() {
    await this.dialog.getByRole('button', { name: 'Cancel' }).click();
    const discard = this.page.getByRole('button', { name: 'Discard' });
    if (await discard.waitFor({ timeout: 2500 }).then(() => true, () => false)) await discard.click();
    await expect(this.dialog).toBeHidden();
  }

  /**
   * Creates a company and waits until the dialog closes; then the First Level Approver endorses its creation request
   * (STS-263), without which the company stays PENDING and the searches skip it. { approve: false } leaves it pending.
   */
  async create(d: CompanyData, { approve = true }: ApproveOption = {}) {
    await this.openAddDialog();
    await this.fillForm(d);
    await this.save();
    await expect(this.dialog).toBeHidden({ timeout: 15_000 });
    if (approve) await endorseCreation(browserOf(this.page), 'Company creation', d.code);
  }

  async rowAction(code: string, action: 'View' | 'Edit' | 'Deactivate') {
    await this.row(new RegExp(code)).getByRole('button', { name: 'Actions' }).click();
    await this.page.getByRole('menuitem', { name: action }).click();
    // Edit fills its fields a moment after it opens: text typed before that is overwritten (Dev 2026-11-24).
    if (action === 'Edit') await this.page.waitForTimeout(3000);
  }

  /** Opens the Edit dialog for a company, sets the given fields (by form index) and saves. */
  async edit(code: string, changes: Record<number, string>) {
    await this.rowAction(code, 'Edit');
    await expect(this.dialog).toBeVisible();
    for (const [i, v] of Object.entries(changes)) await typeInto(this.page, this.field(Number(i)), v);
    await this.save();
  }

  /** Text content of the read-only company view for a company already shown in the list. */
  async viewText(code: string) {
    await this.rowAction(code, 'View');
    await expect(this.dialog).toContainText(/Company details/i); // "Company Details" since 2026-11-24
    const text = (await this.dialog.textContent()) ?? '';
    await this.dialog.getByRole('button', { name: 'Close' }).last().click(); // the header X and the footer Close
    await expect(this.dialog).toBeHidden();
    return text;
  }

  /** Deactivates every active test company whose code matches (cleanup). Throws if it cannot. */
  async deactivateAll(codePrefix: string) {
    await this.openMaintenance();
    await this.setStatusFilter('Active');
    await this.search(codePrefix);
    for (let guard = 0; guard < 20 && (await this.row(new RegExp(codePrefix)).count()) > 0; guard++) {
      await this.row(new RegExp(codePrefix)).first().getByRole('button', { name: 'Actions' }).click();
      await this.page.getByRole('menuitem', { name: 'Deactivate' }).click();
      await this.dialog.getByRole('button', { name: 'Deactivate' }).click();
      await expect(this.dialog).toBeHidden();
      await this.page.waitForTimeout(1000);
    }
  }

  /** Deactivates every company this run created. */
  async deactivateCreated() {
    for (const code of [...createdCodes]) {
      await this.deactivateAll(code);
      createdCodes.delete(code);
    }
  }

  /** Cleanup that never masks the real test result, but logs when it cannot clean up. */
  async cleanup() {
    try {
      await this.deactivateCreated();
    } catch (e) {
      console.warn(`Company cleanup failed: ${(e as Error).message.split(String.fromCharCode(10))[0]}`);
    }
  }
}
