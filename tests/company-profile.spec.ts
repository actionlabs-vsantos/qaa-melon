import { test, expect, runAsUser } from './fixtures';
import { CompanyPage, newCompanyData } from './pages/CompanyPage';
import { missingRoleMessage, openAsRole, roleCredentials } from './helpers/roles';
import { typeInto } from './helpers/flutter';

// Test titles must start with the test case ID from the dashboard so it can map results.
// Tests that create companies use codes like TESTCO1013010342 (date, time and seconds) and deactivate them afterwards (companies can't be deleted).
//
// Blocked (see tests/blocked-cases.spec.ts), because the app has no such feature or the case needs data we can't create:
//  TC-206 removed from the test cases (Company Code is free text); TC-207 no company code sequence
//  TC-218..223 no SEC-amendment or code-override feature
//  TC-123 (Admin) is in admin-master-data.spec.ts
//  TC-225 needs a transaction flow (the Transaction module is not implemented yet)
// Duplicate guard exists on Company Code only; Company Name, TIN and SEC Reg No. are not checked (TC-210).
// TIN and SEC Reg No. are free text with no format rule (TC-209). The list row shows code, name, business address, status
// and date created; the other details are checked on View.
// Companies can't be deleted, only deactivated (TC-226).

runAsUser(); // these cases run as the User role (TDR-USR-002), not Admin

// Read-only reference company that exists in the dev data.
const SEEDED = { code: 'ARI', name: 'ABOITIZ RENEWABLES, INC.', secRegNo: 'CS095-000041', tin: '004-269-958' };

// Edit-form field order (0-based): 1 name, 2 business name, 11 assistant secretary, 12 principal office address, last
// remarks (the business address field is hidden while "Business address same as Principal office address" is ticked).
const F = { name: 1, businessName: 2, assistantSecretary: 11, principalAddress: 12 };
// STS-179: the SEC regulated fields are disabled on Edit and say "<Field> is read-only. To change this field, use the Amendment module."
const SEC_FIELDS = [F.name, F.principalAddress];
const amendmentHint = (field: string) => new RegExp(`${field} is read-only.*(Amendment module|amendment transaction)`, 'i');

test.describe('Create company', () => {
  test('TC-205 Verify creating a company profile with all required details', async ({ page, companyCleanup }) => {
    const co = new CompanyPage(page);
    const d = newCompanyData();
    await co.openCompanies();
    await co.create(d);
    await co.search(d.code);
    const row = co.row(new RegExp(d.code));
    await expect(row).toHaveCount(1);
    for (const text of [d.name, d.businessAddress, 'Status: Active']) await expect(row).toContainText(text);
    const view = await co.viewText(d.code);
    for (const text of [d.code, d.name, d.secRegNo, d.tin, '2016-01-15']) expect(view).toContain(text);
  });

  test('TC-211 Verify officers and addresses are saved with the company', async ({ page, companyCleanup }) => {
    const co = new CompanyPage(page);
    const d = newCompanyData({
      president: 'Maria Santos', corporateSecretary: 'Jose Reyes', assistantSecretary: 'Ana Cruz',
      businessAddress: '12 Mabini Street, Cebu City', principalAddress: '45 Colon Street, Cebu City',
    });
    await co.openCompanies();
    await co.create(d);
    await co.search(d.code);
    const text = await co.viewText(d.code);
    for (const v of [d.president, d.corporateSecretary, d.assistantSecretary!, d.businessAddress, d.principalAddress!]) {
      expect(text).toContain(v);
    }
  });

  test('TC-208 Verify mandatory fields on company creation', async ({ page }) => {
    const co = new CompanyPage(page);
    await co.openCompanies();
    await co.openAddDialog();
    await co.save();
    // Messages of the redesigned form (Dev 2026-11-24): Board seats became required; Business Address has no message
    // (it has a "Same as Principal Office Address" tick box) and the address / meeting date messages were renamed.
    for (const msg of [
      'Company Code is required', 'Company Name is required', 'Incorporation Date is required', 'Board seats is required',
      /Annual Stockholders.? Meeting Date is required/, 'SEC Registration No. is required', 'TIN is required',
      'President is required', 'Corporate Secretary is required', 'Principal Office Address is required',
    ]) {
      await expect(co.dialog.getByText(msg).first()).toBeVisible();
    }
    await expect(co.dialog).toBeVisible();
    await co.cancelDialog();
  });

  test('TC-209 Verify TIN accepts digits only, SEC Reg No. accepts free text; incorporation date validation', async ({ page, companyCleanup }) => {
    const co = new CompanyPage(page);
    await co.openCompanies();
    // TIN takes digits only (12-digit number, confirmed by the tester 2026-11-24); SEC Reg No. is free text.
    const free = newCompanyData({ secRegNo: '!!!' });
    await co.create(free);
    await co.search(free.code);
    const view = await co.viewText(free.code);
    for (const text of [free.tin, '!!!']) expect(view, `value "${text}" is kept as entered`).toContain(text);

    // Letters in TIN are dropped: the form then says TIN is required and does not save.
    const letters = newCompanyData({ tin: 'NOT-A-TIN' });
    await co.openAddDialog();
    await co.fillForm(letters);
    await co.save();
    await expect(co.dialog.getByText('TIN is required').first(), 'letters are not accepted as a TIN').toBeVisible();
    await expect(co.dialog, 'the record is not saved').toBeVisible();
    await co.cancelDialog();

    // A future incorporation date is refused by the date picker itself ("Out of range."), so it never reaches the form.
    const next = new Date();
    next.setFullYear(next.getFullYear() + 1);
    const future = `${String(next.getMonth() + 1).padStart(2, '0')}/${String(next.getDate()).padStart(2, '0')}/${next.getFullYear()}`;
    await co.openAddDialog();
    await co.enterDate(future);
    await expect(co.datePicker.getByText('Out of range.').first(), `a future incorporation date (${future}) is rejected`).toBeVisible();
    await expect(co.datePicker, 'the picker does not accept the date').toBeVisible();
    await co.datePicker.getByRole('button', { name: 'Cancel' }).click();
    await expect(co.datePicker).toBeHidden();
    await expect(co.dialog.getByRole('button', { name: 'Select a date' }), 'no incorporation date was set').toBeVisible();
    await co.cancelDialog();
  });

  test('TC-210 Verify duplicate Company Code is rejected', async ({ ownedCompany, page }) => {
    const { co, data } = ownedCompany;
    // Same Company Code as the company just created, everything else (name, SEC Reg No., TIN) different.
    const dup = { ...newCompanyData(), code: data.code };
    await co.openAddDialog();
    await co.fillForm(dup);
    await co.save();
    await page.waitForTimeout(3000); // let a (wrongly) successful save close the dialog
    await expect(co.dialog, 'a duplicate Company Code must not be saved').toBeVisible();
    await expect(co.dialog.getByText(/already|duplicate|exists/i).first()).toBeVisible();
    await co.cancelDialog();
    await co.search(data.code);
    await expect(co.row(new RegExp(data.code))).toHaveCount(1);

    // No duplicate rule on SEC Reg No. or TIN: a new Company Code with the same values is saved.
    const sameIds = newCompanyData({ secRegNo: data.secRegNo, tin: data.tin });
    await co.create(sameIds);
    await co.search(sameIds.code);
    await expect(co.row(new RegExp(sameIds.code)), 'saved with the existing SEC Reg No. and TIN').toHaveCount(1);
  });
});

test.describe('View company', () => {
  test('TC-213 Verify searching company profiles', async ({ page }) => {
    const co = new CompanyPage(page);
    await co.openCompanies();

    await co.search(SEEDED.code); // by Company Code
    await expect(co.row(new RegExp(SEEDED.name))).toHaveCount(1);

    await co.search('RENEWABLES'); // partial name
    await expect(co.row(new RegExp(SEEDED.name))).toHaveCount(1);

    await co.search('ZZZ-NO-SUCH-COMPANY-999'); // non-existing value
    await expect.poll(() => co.resultsText()).toMatch(/0 results[\s\S]*No companies match/i);
    await expect(co.row(/ZZZ/)).toHaveCount(0);
  });

  test('TC-214 Verify viewing a company profile', async ({ page }) => {
    const co = new CompanyPage(page);
    await co.openCompanies();
    await co.search(SEEDED.code);
    const text = await co.viewText(SEEDED.name); // the list row has no SEC Reg No.; the code ARI also matches other names
    for (const expected of [
      'Company Code', SEEDED.code, 'Company Name', SEEDED.name, 'Incorporation Date', '1995-01-19',
      'SEC Registration No.', SEEDED.secRegNo, 'TIN', SEEDED.tin, 'President', 'Secretary', 'Business address',
    ]) {
      expect(text.toLowerCase()).toContain(expected.toLowerCase()); // labels are Title Case since 2026-11-24
    }
  });
});

test.describe('Update company', () => {
  test('TC-215 Verify updating a company profile', async ({ ownedCompany }) => {
    const { co, data } = ownedCompany;
    await co.search(data.code);
    await co.edit(data.code, { [F.assistantSecretary]: 'Ana Updated' });
    await expect(co.dialog).toBeHidden({ timeout: 15_000 });
    expect(await co.viewText(data.code)).toContain('Ana Updated');
  });

});

// STS-179: Company Name and Company (principal office) Address are SEC regulated and can only change through an amendment.
// Submitting the amendment is not covered: the Amendment module is not implemented yet.
test.describe('SEC regulated fields (STS-179)', () => {
  test('TC-673 Verify Company Name and Company Address are disabled when editing a company profile', async ({ ownedCompany }) => {
    const { co, data } = ownedCompany;
    await co.search(data.code);
    await co.rowAction(data.code, 'Edit');
    await expect(co.dialog).toBeVisible();
    const fields = co.dialog.getByRole('textbox');
    await expect(fields.nth(F.name), 'Company Name is disabled').toBeDisabled();
    await expect(fields.nth(F.principalAddress), 'Principal office address is disabled').toBeDisabled();
    const count = await fields.count();
    expect(count, 'Edit form fields').toBeGreaterThan(F.principalAddress);
    for (let i = 0; i < count; i++) {
      if (!SEC_FIELDS.includes(i)) await expect(fields.nth(i), `field ${i} (not SEC regulated) stays editable`).toBeEditable();
    }
    await co.cancelDialog();
  });

  test('TC-674 Verify the amendment subtext is shown for Company Name and Company Address', async ({ ownedCompany }) => {
    const { co, data } = ownedCompany;
    await co.search(data.code);
    await co.rowAction(data.code, 'Edit');
    await expect(co.dialog).toBeVisible();
    await expect(co.dialog.getByText(amendmentHint('Company name')).first(), 'subtext under Company Name').toBeVisible();
    await expect(co.dialog.getByText(amendmentHint('Principal office address')).first(), 'subtext under the company address').toBeVisible();
    await co.cancelDialog();
  });

  test('TC-675 Verify non-SEC regulated company fields can still be edited and saved', async ({ ownedCompany, page }) => {
    const { co, data } = ownedCompany;
    const businessName = `Bayside Updated ${data.code.slice(-8)}`;
    const remarks = `Edited for STS-179 ${data.code.slice(-8)}`;
    await co.search(data.code);
    await co.rowAction(data.code, 'Edit');
    await expect(co.dialog).toBeVisible();
    const fields = co.dialog.getByRole('textbox');
    await typeInto(page, fields.nth(F.businessName), businessName);
    await typeInto(page, fields.last(), remarks);
    await co.save();
    await expect(co.dialog, 'the change is saved').toBeHidden({ timeout: 15_000 });
    const view = await co.viewText(data.code);
    for (const text of [businessName, remarks]) expect(view, `saved value "${text}"`).toContain(text);
    expect(view, 'Company Name is unchanged').toContain(data.name);
    expect(view, 'company address is unchanged').toContain(data.principalAddress!);
  });
});

test.describe('Deactivate company', () => {
  test('TC-224 Verify deactivating a company profile', async ({ ownedCompany }) => {
    const { co, data } = ownedCompany;
    await co.search(data.code);
    await co.rowAction(data.code, 'Deactivate');
    await co.dialog.getByRole('button', { name: 'Deactivate' }).click();
    await expect(co.dialog).toBeHidden();

    await co.search(data.code); // Active filter: gone
    await expect(co.row(new RegExp(data.code))).toHaveCount(0);

    await co.setStatusFilter('Inactive');
    await co.search(data.code);
    await expect(co.row(new RegExp(data.code))).toContainText('Status: Inactive');
    expect(await co.viewText(data.code), 'inactive profile stays viewable').toContain(data.name);
  });

  test('TC-226 Verify a company profile cannot be deleted, only deactivated', async ({ ownedCompany, page }) => {
    const { co, data } = ownedCompany;
    await co.search(data.code);
    await co.row(new RegExp(data.code)).getByRole('button', { name: 'Actions' }).click();
    await expect(page.getByRole('menuitem', { name: /delete/i })).toHaveCount(0);
    await expect(page.getByRole('menuitem', { name: 'Deactivate' })).toBeVisible();
    await page.keyboard.press('Escape');

    await co.rowAction(data.code, 'Deactivate');
    await co.dialog.getByRole('button', { name: 'Deactivate' }).click();
    await expect(co.dialog).toBeHidden();
    await co.setStatusFilter('Inactive');
    await co.search(data.code);
    await expect(co.row(new RegExp(data.code))).toContainText('Status: Inactive');

    await co.row(new RegExp(data.code)).getByRole('button', { name: 'Actions' }).click();
    await expect(page.getByRole('menuitem', { name: /delete/i })).toHaveCount(0);
    await expect(page.getByRole('menuitem', { name: 'View' })).toBeVisible();
    await page.keyboard.press('Escape');
    // The User role gets no Activate action on an inactive company (only View), so activation is not covered here.
  });
});

test.describe('Role restrictions (need a Viewer account in .env)', () => {
  test('TC-212 Verify unauthorized roles cannot create or edit company profiles', async ({ browser }) => {
    test.skip(!roleCredentials('viewer'), missingRoleMessage('viewer'));
    const session = await openAsRole(browser, 'viewer');
    try {
      const co = new CompanyPage(session.page);
      await co.openMaintenance();
      expect(await co.canAddCompany(), 'no adding a company').toBe(false);
      await co.row(/Status: Active/).first().getByRole('button', { name: 'Actions' }).click();
      await expect(session.page.getByRole('menuitem', { name: 'Edit' })).toBeHidden();
      await expect(session.page.getByRole('menuitem', { name: 'Deactivate' })).toBeHidden();
    } finally {
      await session.close();
    }
  });
});
