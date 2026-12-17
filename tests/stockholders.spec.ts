import { test, expect, runAsUser } from './fixtures';
import { CompanyPage } from './pages/CompanyPage';
import { StockholdersPage, newStockholderData, REQUIRED_MESSAGES, MandatoryField } from './pages/MaintenancePage';
import { fieldValue } from './helpers/flutter';
import { sampleFile } from './helpers/sampleFiles';
import { anyDialog, labelledText } from './helpers/dialogs';

// Test titles must start with the test case ID from the dashboard so it can map results.
// Tests that create stockholders use codes like "1013010342" and names like "Dela Rosa, Marco, 10130103" (date and time)
// and deactivate them afterwards (they can't be deleted).
//
// Rules of the current form (Maintenance > Stockholders): the Stockholder Code is typed in by the user and must be unique
// (no sequence, no approval step); mandatory fields are Code, Type (starts on Individual), Name, Address and Nationality;
// Save stays enabled and shows "<Field> is required" under each blank mandatory field instead of saving. Address is one
// free-text field (no separate State/Province, Location or ZIP), TIN is optional free text, and the Country field was
// removed (TC-235 is in the dashboard's Trash).
//
// Blocked (see tests/blocked-cases.spec.ts): TC-229 (no code sequence), TC-242 (no override approval), TC-250 (PDF export
// is descoped), TC-251 (no delete action).
// Integration with transactions is out of scope: the Transaction module is not implemented yet.

runAsUser(); // these cases run as the User role (TDR-USR-002), not Admin

const MANDATORY = Object.keys(REQUIRED_MESSAGES) as MandatoryField[];
const UPLOAD_REJECTED = 'Only PDF, JPG or JPEG files are allowed.';
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

test.describe('Create stockholder', () => {
  test('TC-227 Verify creating a stockholder with all mandatory fields', async ({ page, stockholderCleanup }) => {
    const sp = new StockholdersPage(page);
    const d = newStockholderData({ tin: undefined, email: undefined });
    await sp.openTab();
    const saved = await sp.create(d);
    expect(saved.stockholderCode).toBe(d.code);
    await sp.search(d.code);
    const row = sp.row(d.code);
    await expect(row).toHaveCount(1);
    for (const text of [d.name, 'Individual', d.nationality, 'Status: Active']) await expect(row).toContainText(text);
  });

  test('TC-228 Verify Stockholder Code is entered manually and saved as entered', async ({ page, stockholderCleanup }) => {
    const sp = new StockholdersPage(page);
    await sp.openTab();
    await sp.openAddDialog();
    expect(await fieldValue(page, sp.field('code')), 'the code is not pre-filled').toBe('');
    await expect(sp.field('code'), 'the code is typed in by the user').toBeEditable();
    await sp.cancelDialog();

    // Free text: letters and symbols are kept as typed. Fails while the form drops non-digits (bug being fixed by the devs).
    const base = newStockholderData();
    const first = { ...base, code: `SH-${base.code}` };
    const second = newStockholderData({ code: `QA-${base.code}B` });
    for (const d of [first, second]) {
      expect((await sp.create(d)).stockholderCode, 'saved with exactly the code entered').toBe(d.code);
      await sp.search(d.code);
      await expect(sp.row(d.code)).toContainText(d.name);
    }
  });

  test('TC-230 Verify required-field messages when Save is clicked with mandatory fields blank', async ({ page, stockholderCleanup }) => {
    const sp = new StockholdersPage(page);
    const d = newStockholderData();
    await sp.openTab();
    await sp.openAddDialog();
    expect(await sp.saveAndCapture(3000), 'nothing is sent for an empty form').toBeNull();
    for (const field of MANDATORY) await expect(sp.dialog.getByText(REQUIRED_MESSAGES[field])).toBeVisible();

    for (const [i, field] of MANDATORY.entries()) {
      await sp.fillForm({ [field]: d[field] });
      if (i === MANDATORY.length - 1) break;
      expect(await sp.saveAndCapture(3000), `nothing is sent while fields after "${field}" are blank`).toBeNull();
      await expect(sp.dialog.getByText(REQUIRED_MESSAGES[field]), `"${field}" no longer reported once filled`).toHaveCount(0);
      for (const rest of MANDATORY.slice(i + 1)) await expect(sp.dialog.getByText(REQUIRED_MESSAGES[rest])).toBeVisible();
    }
    const res = await sp.saveAndCapture();
    expect(res?.status(), 'saves once every mandatory field is filled').toBe(201);
    await expect(sp.dialog).toBeHidden({ timeout: 15_000 });
  });

  test('TC-231 Verify Save is blocked when any single mandatory field is blank', async ({ page }) => {
    const sp = new StockholdersPage(page);
    await sp.openTab();
    for (const field of MANDATORY) {
      const d = newStockholderData();
      await sp.openAddDialog();
      // Text fields are filled and then cleared; the Nationality dropdown is left unselected.
      await sp.fillForm({ ...d, ...(field === 'nationality' ? { nationality: undefined } : {}) });
      if (field !== 'nationality') await sp.fillForm({ [field]: '' });
      expect(await sp.saveAndCapture(3000), `nothing is sent when "${field}" is blank`).toBeNull();
      await expect(sp.dialog.getByText(REQUIRED_MESSAGES[field]), `"${field}" is reported`).toBeVisible();
      for (const other of MANDATORY.filter((f) => f !== field)) await expect(sp.dialog.getByText(REQUIRED_MESSAGES[other])).toHaveCount(0);
      await sp.cancelDialog();
    }
  });

  test('TC-232 Verify TIN requirement on stockholder creation', async ({ page, stockholderCleanup }) => {
    const sp = new StockholdersPage(page);
    const d = newStockholderData({ tin: undefined });
    await sp.openTab();
    const saved = await sp.create(d);
    expect(saved, 'TIN is optional: saved with TIN blank').toMatchObject({ tin: null });

    // TIN takes digits only (12-digit number), confirmed by the tester 2026-11-24.
    const tin = '123456789000';
    await sp.search(d.code);
    await sp.rowAction(d.code, 'Edit');
    await sp.fillForm({ tin });
    expect((await sp.saveAndCapture())?.status()).toBeLessThan(300);
    await expect(sp.dialog).toBeHidden({ timeout: 15_000 });
    await sp.search(d.code);
    expect(await sp.viewText(d.code), 'the 12-digit TIN is kept (the list does not show TIN)').toContain(`TIN ${tin}`);
    await sp.closeView();

    // Letters are not accepted by the TIN field.
    await sp.rowAction(d.code, 'Edit');
    await sp.fillForm({ tin: 'TIN pending' });
    expect(await fieldValue(page, sp.field('tin')), 'letters typed into TIN are dropped').toBe('');
    await sp.cancelDialog();
  });

  test('TC-233 Verify duplicate stockholder (same TIN) handling', async ({ ownedStockholder }) => {
    const { sp, data } = ownedStockholder;
    await sp.openAddDialog();
    await sp.fillForm(newStockholderData({ tin: data.tin }));
    const res = await sp.saveAndCapture();
    expect(res?.status() ?? 400, 'a second stockholder with the same TIN must be rejected or at least warned about').toBeGreaterThanOrEqual(400);
    await expect(sp.dialog.getByText(/already|duplicate|exists/i).first()).toBeVisible();
    await sp.cancelDialog();
  });

  test('TC-234 Verify Stockholder Type selection', async ({ page }) => {
    const sp = new StockholdersPage(page);
    await sp.openTab();
    await sp.openAddDialog();
    // Dev 2026-11-24: the type is a pair of buttons (Individual / Corporate) instead of a dropdown. The test case said
    // Organization; the app labels the second type Corporate.
    await expect(sp.typeOption('Individual'), 'Individual is offered').toBeVisible();
    await expect(sp.typeOption('Corporate'), 'Corporate is offered').toBeVisible();
    await sp.chooseType('Corporate');
    await expect(sp.dialog.getByRole('textbox', { name: /type/i }), 'the type is picked, not typed').toHaveCount(0);
    await sp.cancelDialog();
  });

  test('TC-236 Verify Nationality dropdown and Resident Alien tick box', async ({ page, stockholderCleanup }) => {
    const sp = new StockholdersPage(page);
    const d = newStockholderData({ nationality: 'Japanese', residentAlien: true });
    await sp.openTab();
    const saved = await sp.create(d);
    expect(saved).toMatchObject({ nationality: 'Japanese', isAlien: true });
    await sp.search(d.code);
    await expect(sp.row(d.code)).toContainText('Japanese');
    const view = await sp.viewText(d.code);
    expect(view).toContain('Nationality Japanese');
    expect(view).toContain('Resident alien Yes');
    await sp.closeView();
    await sp.rowAction(d.code, 'Edit');
    // The redesigned Nationality picker draws the choice on the canvas (not in the input's value or the page text, Dev
    // 2026-11-24), so the reopened form cannot be read; the saved value is proven by the API reply and the View above.
    await expect(sp.residentAlien, 'the tick is kept when the record is reopened').toBeChecked();
    await sp.cancelDialog();
  });

  test('TC-237 Verify ID upload accepts JPEG and PDF files', async ({ page, stockholderCleanup }, testInfo) => {
    const sp = new StockholdersPage(page);
    const d = newStockholderData({ id1Number: 'P1234567A', id2Number: '0028-1234567-8' });
    const uploads: number[] = [];
    page.on('response', (r) => { if (/\/id-documents$/.test(r.url()) && r.request().method() === 'POST') uploads.push(r.status()); });
    await sp.openTab();
    await sp.openAddDialog();
    await sp.fillForm(d);
    await sp.chooseIdType(1, 'Passport');
    await sp.chooseIdFile(1, await sampleFile(page, testInfo, 'jpg'));
    await sp.chooseIdType(2, 'UMID');
    await sp.chooseIdFile(2, await sampleFile(page, testInfo, 'pdf'));
    await expect(sp.idFile('sample_id.jpg')).toBeVisible();
    await expect(sp.idFile('sample_id.pdf')).toBeVisible();
    expect((await sp.saveAndCapture())?.status()).toBe(201);
    await expect(sp.dialog).toBeHidden({ timeout: 15_000 });
    await expect.poll(() => uploads.length, { timeout: 15_000 }).toBe(2);
    expect(uploads.every((s) => s < 300), `both ID files are stored (POST /id-documents answered ${uploads.join(', ')})`).toBe(true);
    await expect(page.getByText(/ID upload failed/), 'no upload error after saving').toHaveCount(0);

    await sp.search(d.code);
    let view = await sp.viewText(d.code);
    // The record lists the stored names with a hyphen (sample-id.jpg), not the underscore of the file picked.
    // The documents load a moment after the rest of the record, so reopen the view until they show.
    for (let i = 0; i < 4 && !/sample[-_]id\.pdf/.test(view); i++) {
      await sp.closeView();
      view = await sp.viewText(d.code);
    }
    for (const text of [/sample[-_]id\.jpg/, /sample[-_]id\.pdf/]) expect(view, 'the file is attached to the record').toMatch(text);
    for (const action of ['View', 'Download']) expect(view, `the file can be opened (${action})`).toContain(`button "${action}"`);
    await sp.closeView();

    // a .jpeg file replaces the first file
    await sp.rowAction(d.code, 'Edit');
    await sp.tap(sp.removeButtons.first()); // a saved file is replaced by removing it first (the app asks to confirm)
    await expect(page.getByText('Delete this document?')).toBeVisible();
    await anyDialog(page).last().getByRole('button', { name: 'Delete' }).click();
    await expect(page.getByText('Delete this document?')).toBeHidden();
    await sp.chooseIdFile(1, await sampleFile(page, testInfo, 'jpeg'));
    expect((await sp.saveAndCapture())?.status()).toBeLessThan(300);
    await expect(sp.dialog).toBeHidden({ timeout: 15_000 });
    await expect.poll(() => uploads.length, { timeout: 15_000 }).toBe(3);
    expect(uploads[2], 'the .jpeg file is stored').toBeLessThan(300);
  });

  test('TC-238 Verify ID upload rejects file formats other than JPEG and PDF', async ({ page }, testInfo) => {
    const sp = new StockholdersPage(page);
    await sp.openTab();
    await sp.openAddDialog();
    await sp.chooseIdType(1, 'Passport');
    const chooser = page.waitForEvent('filechooser');
    await sp.tap(sp.uploadButton(1));
    expect(await (await chooser).element().getAttribute('accept'), 'the file picker offers PDF and JPEG only').toMatch(/\.pdf.*\.jpg.*\.jpeg/);
    await page.keyboard.press('Escape');
    // The maximum file size is not defined yet (to confirm with the BA), so no oversized file is tried.
    for (const kind of ['png', 'docx', 'exe'] as const) {
      await sp.chooseIdFile(1, await sampleFile(page, testInfo, kind));
      await expect(sp.dialog.getByText(UPLOAD_REJECTED), `.${kind} is rejected with a clear message`).toBeVisible();
      await expect(sp.removeButtons, `.${kind} is not attached`).toHaveCount(0);
    }
    await sp.cancelDialog();
  });

  test('TC-239 Verify optional fields can be left blank', async ({ page, stockholderCleanup }) => {
    const sp = new StockholdersPage(page);
    const d = newStockholderData({ tin: undefined, email: undefined }); // mandatory fields only
    await sp.openTab();
    const saved = await sp.create(d);
    expect(saved).toMatchObject({ tin: null, mobile: null, telephone: null, fax: null, email: null, id1: null, id2: null, remarks: null });
    await sp.search(d.code);
    await expect(sp.row(d.code)).toContainText('Status: Active');
    const view = await sp.viewText(d.code);
    for (const label of ['TIN', 'Mobile no.', 'Landline', 'Fax no.', 'Email', 'Remarks']) expect(view, `${label} is shown as blank`).toContain(`${label} —`);
    await sp.closeView();
  });

  test('TC-240 Verify Email Address field input', async ({ page, stockholderCleanup }) => {
    const sp = new StockholdersPage(page);
    await sp.openTab();

    const valid = newStockholderData();
    expect(await sp.create(valid)).toMatchObject({ email: valid.email });

    // An invalid format is handled per business rule: either rejected with a message, or accepted as free text.
    const invalid = newStockholderData({ email: 'not-an-email' });
    await sp.openAddDialog();
    await sp.fillForm(invalid);
    const res = await sp.saveAndCapture(4000);
    console.log(`TC-240: an invalid email format was ${!res || res.status() >= 400 ? 'rejected' : 'accepted as free text'}`);
    if (!res || res.status() >= 400) {
      await expect(sp.dialog.getByText(/email/i).filter({ hasNotText: /^Email$/ }).first(), 'the invalid email is explained').toBeVisible();
      await sp.cancelDialog();
    } else {
      await expect(sp.dialog).toBeHidden({ timeout: 15_000 });
      await sp.search(invalid.code);
      await expect(sp.row(invalid.code)).toHaveCount(1);
    }
  });
});

test.describe('Stockholder code', () => {
  test('TC-241 Verify the Stockholder Code can be changed when editing a stockholder', async ({ ownedStockholder }) => {
    const { sp, data } = ownedStockholder;
    const newCode = `${data.code}9`;
    await sp.rowAction(data.code, 'Edit');
    expect(await fieldValue(sp.page, sp.field('code'))).toBe(data.code);
    await sp.fillForm({ code: newCode });
    const res = await sp.saveAndCapture();
    expect(res?.status(), 'saved directly, without an approval step').toBe(200);
    expect(res!.request().postDataJSON(), 'the form sends the new code').toMatchObject({ stockholderCode: newCode });
    expect(await res!.json(), 'the server keeps the new code').toMatchObject({ stockholderCode: newCode });
    await expect(sp.dialog).toBeHidden({ timeout: 15_000 });
    await sp.openTab(); // fresh page: the list and View are read from the server again
    await sp.search(data.name);
    await expect(sp.row(data.name), 'the new code is stored').toContainText(newCode);
    expect(await sp.viewText(data.name)).toContain(`Stockholder code ${newCode}`);
    await sp.closeView();
  });

  test('TC-243 Verify a duplicate Stockholder Code is rejected', async ({ ownedStockholder }) => {
    const { sp, data } = ownedStockholder;
    const other = newStockholderData({ code: data.code });
    await sp.openAddDialog();
    await sp.fillForm(other);
    const res = await sp.saveAndCapture();
    expect(res?.status(), 'the duplicate code is refused').toBe(409);
    await expect(sp.dialog.getByText('Stockholder Code already exists')).toBeVisible();
    await sp.cancelDialog();
    await sp.search(other.name);
    await expect(sp.row(other.name), 'no second record was saved').toHaveCount(0);
  });
});

test.describe('Company vs stockholder records', () => {
  test('TC-244 Verify a company can be created as a separate stockholder record', async ({ page, ownedCompany, stockholderCleanup }) => {
    const { data: company } = ownedCompany;
    const sp = new StockholdersPage(page);
    await sp.openTab();
    const stockholder = newStockholderData({ type: 'Corporate', name: company.name, tin: company.tin });
    const saved = await sp.create(stockholder);
    expect(saved.stockholderCode, 'the stockholder has its own code').toBe(stockholder.code);
    expect(saved.stockholderCode).not.toBe(company.code);

    const co = new CompanyPage(page);
    await co.openCompanies();
    await co.search(company.code);
    const text = await co.viewText(company.code);
    for (const expected of [company.code, company.name, company.tin, company.secRegNo]) expect(text).toContain(expected);
  });

  test('TC-245 Verify updating the stockholder record does not change the company record', async ({ page, ownedCompany, stockholderCleanup }) => {
    const { data: company } = ownedCompany;
    const sp = new StockholdersPage(page);
    await sp.openTab();
    const stockholder = newStockholderData({ type: 'Corporate', name: company.name, tin: company.tin });
    await sp.create(stockholder);
    await sp.search(stockholder.code);
    await sp.rowAction(stockholder.code, 'Edit');
    await sp.fillForm({ mobile: '09179990000', address: '77 Changed Avenue' });
    expect((await sp.saveAndCapture())?.status()).toBeLessThan(300);
    await expect(sp.dialog).toBeHidden({ timeout: 15_000 });

    const co = new CompanyPage(page);
    await co.openCompanies();
    await co.search(company.code);
    const text = await co.viewText(company.code);
    expect(text).toContain(company.businessAddress);
    expect(text).not.toContain('77 Changed Avenue');
    expect(text).not.toContain('09179990000');
  });
});

test.describe('Maintain stockholder', () => {
  test('TC-246 Verify searching and viewing a stockholder', async ({ ownedStockholder }) => {
    const { sp, data, code } = ownedStockholder;
    await sp.search(code);
    await expect(sp.dataRows).toHaveCount(1);
    await expect(sp.row(code)).toContainText(data.name);
    await sp.search(data.name.split(',')[2].trim()); // partial name: the unique date-and-time part
    await expect(sp.dataRows).toHaveCount(1);
    await expect(sp.row(data.name)).toContainText(code);
    const view = await sp.viewText(code);
    for (const expected of [`Stockholder code ${code}`, `Stockholder name ${data.name}`, `Address ${data.address}`,
      `Nationality ${data.nationality}`, `TIN ${data.tin}`, `Email ${data.email}`]) expect(view).toContain(expected);
    await sp.closeView();
  });

  test('TC-247 Verify updating a stockholder record', async ({ ownedStockholder }) => {
    const { sp, data } = ownedStockholder;
    const changes = { mobile: '09175550123', landline: '(032) 255 0123', address: '5 Updated Street, Cebu City', remarks: 'Updated by automation' };
    await sp.rowAction(data.code, 'Edit');
    await expect(sp.field('code'), 'the Edit form is open').toBeVisible(); // no "Edit stockholder" title group since 2026-11-24
    await sp.fillForm(changes);
    expect((await sp.saveAndCapture())?.status()).toBe(200);
    await expect(sp.dialog).toBeHidden({ timeout: 15_000 });
    await sp.search(data.code);
    const view = await sp.viewText(data.code);
    expect(view).toContain(`Mobile no. ${changes.mobile}`);
    expect(view).toContain(`Landline ${changes.landline}`);
    expect(view).toContain(`Address ${changes.address}`);
    expect(view).toContain(`Remarks ${changes.remarks}`);
    await sp.closeView();
  });

  test('TC-248 Verify tagging a stockholder as Inactive', async ({ ownedStockholder }) => {
    const { sp, data } = ownedStockholder;
    await sp.rowAction(data.code, 'Deactivate');
    await expect(sp.dialog).toContainText(`${data.code} — ${data.name}`);
    await sp.confirmDeactivate();
    await sp.search(data.code);
    await expect(sp.row(data.code), 'an inactive record is not listed under Active').toHaveCount(0);
    await sp.filterStatus('Inactive');
    await sp.search(data.code); // search again under the new status (one Search with both changed found nothing, 2026-11-24)
    await expect(sp.row(data.code), 'the record stays available, tagged Inactive').toContainText('Status: Inactive');
    const view = await sp.viewText(data.code);
    expect(view).toContain('Status: Inactive');
    expect(view).toContain(`Stockholder name ${data.name}`);
    await sp.closeView();
  });

  test('TC-292 Verify the Remove button for the uploaded ID is shown only when a file is chosen', async ({ page }, testInfo) => {
    const sp = new StockholdersPage(page);
    await sp.openTab();
    await sp.openAddDialog();
    await expect(sp.removeButtons, 'no Remove button without a file').toHaveCount(0);
    await sp.chooseIdType(1, 'Passport');
    await sp.chooseIdFile(1, await sampleFile(page, testInfo, 'jpg'));
    await expect(sp.idFile('sample_id.jpg')).toBeVisible();
    await expect(sp.removeButtons).toHaveCount(1);
    await expect(sp.dialog.getByRole('button', { name: 'Upload' }), 'only ID 2 still offers Upload').toHaveCount(1);
    await sp.tap(sp.removeButtons);
    await expect(sp.idFile('sample_id.jpg'), 'the file is removed').toHaveCount(0);
    await expect(sp.removeButtons).toHaveCount(0);
    await expect(sp.dialog.getByRole('button', { name: 'Upload' }), 'Upload is offered again for ID 1').toHaveCount(2);
    await sp.cancelDialog();
  });
});

test.describe('Stockholder list', () => {
  test('TC-249 Verify filtering the stockholder list by Active, Inactive, or All', async ({ ownedStockholder, page }) => {
    const { sp, data: active } = ownedStockholder;
    const inactive = newStockholderData();
    await sp.create(inactive);
    await sp.search(inactive.code);
    await sp.rowAction(inactive.code, 'Deactivate');
    await sp.confirmDeactivate();

    await expect(sp.statusFilter, 'the list starts on Active').toHaveAccessibleName('Active');
    await sp.statusFilter.click();
    expect(await sp.menuItemNames()).toEqual(['Active', 'Inactive', 'All']);
    await page.keyboard.press('Escape');

    const visible = async (code: string) => { await sp.search(code); return sp.row(code).count(); };
    expect(await visible(active.code), 'Active shows the active record').toBe(1);
    expect(await visible(inactive.code), 'Active hides the inactive record').toBe(0);
    await sp.filterStatus('Inactive');
    expect(await visible(inactive.code)).toBe(1);
    expect(await visible(active.code)).toBe(0);
    await sp.filterStatus('All');
    expect(await visible(active.code), 'All shows both').toBe(1);
    expect(await visible(inactive.code)).toBe(1);
  });

  // No test case yet: TC-294..TC-300 are Role-based access (SL-005) cases, so the extra stockholder tests below carry no
  // ID until their own cases exist in the dashboard (results would otherwise be recorded on the role cases).
  test('Verify filtering the stockholder list by type and resetting the filters', async ({ page, stockholderCleanup }) => {
    const sp = new StockholdersPage(page);
    const person = newStockholderData();
    const corp = newStockholderData({ type: 'Corporate', name: `Bayside Holdings Inc ${person.code}` });
    await sp.openTab();
    await sp.create(person);
    await sp.create(corp);
    const stamp = person.code; // in both the code and the corporate name
    await sp.search(stamp);
    await expect(sp.dataRows).toHaveCount(2);

    await sp.filterType('Individual');
    await expect(sp.dataRows).toHaveCount(1);
    await expect(sp.row(person.code)).toContainText('Individual');
    await sp.filterType('Corporate');
    await expect(sp.dataRows).toHaveCount(1);
    await expect(sp.row(corp.code)).toContainText('Corporate');

    await sp.filterStatus('All');
    await sp.resetFilters.click();
    await page.waitForTimeout(1500);
    await expect(sp.statusFilter).toHaveAccessibleName('Active');
    await expect(sp.typeFilter).toHaveAccessibleName('All types');
    expect(await fieldValue(page, sp.searchBox), 'the search is cleared').toBe('');
  });

  test('Verify reactivating an inactive stockholder', async ({ ownedStockholder }) => {
    const { sp, data } = ownedStockholder;
    await sp.rowAction(data.code, 'Deactivate');
    await sp.confirmDeactivate();
    await sp.filterStatus('Inactive');
    await sp.search(data.code);
    // Redesign of 2026-11-24: the row menu of an inactive record has View only; Activate is a button of the View dialog.
    expect(await sp.rowActions(data.code), 'an inactive record offers no Edit / Deactivate').toEqual(['View']);
    await sp.rowAction(data.code, 'View');
    await sp.dialog.getByRole('button', { name: 'Activate', exact: true }).click();
    const confirm = sp.dialog.getByRole('button', { name: 'Activate' });
    if (await confirm.waitFor({ timeout: 2500 }).then(() => true, () => false)) await confirm.click();
    await expect(sp.dialog).toBeHidden();
    await sp.filterStatus('Active');
    await sp.search(data.code);
    await expect(sp.row(data.code), 'the record is active again').toContainText('Status: Active');
    expect(await sp.rowActions(data.code)).toEqual(['View', 'Edit', 'Deactivate']);
  });
});

test.describe('Form safeguards', () => {
  // No test case yet (TC-296..TC-300 belong to SL-005): see the note in 'Stockholder list'.
  test('Verify cancelling a form with unsaved changes asks to discard them', async ({ page }) => {
    const sp = new StockholdersPage(page);
    const d = newStockholderData();
    await sp.openTab();
    await sp.openAddDialog();
    await sp.dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(sp.dialog, 'an untouched form closes without asking').toBeHidden();

    await sp.openAddDialog();
    await sp.fillForm({ code: d.code, name: d.name });
    await sp.dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.getByText('Discard your changes?')).toBeVisible();
    await page.getByRole('button', { name: 'Keep editing' }).click();
    await expect(page.getByText('Discard your changes?')).toBeHidden();
    expect(await fieldValue(page, sp.field('name')), 'Keep editing keeps the typed values').toBe(d.name);
    await sp.dialog.getByRole('button', { name: 'Cancel' }).click();
    await page.getByRole('button', { name: 'Discard' }).click();
    await expect(sp.dialog).toBeHidden();
    await sp.filterStatus('All');
    await sp.search(d.code);
    await expect(sp.row(d.code), 'nothing was saved').toHaveCount(0);
  });

  test('Verify cancelling the Deactivate confirmation keeps the stockholder active', async ({ ownedStockholder }) => {
    const { sp, data } = ownedStockholder;
    await sp.rowAction(data.code, 'Deactivate');
    await expect(sp.dialog).toContainText('Deactivate this stockholder?');
    await sp.dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(sp.dialog).toBeHidden();
    await sp.search(data.code);
    await expect(sp.row(data.code)).toContainText('Status: Active');
  });

  test('Verify an ID file can only be uploaded after choosing its ID type', async ({ page }, testInfo) => {
    const sp = new StockholdersPage(page);
    await sp.openTab();
    await sp.openAddDialog();
    await sp.chooseIdFile(1, await sampleFile(page, testInfo, 'jpg'));
    await expect(sp.dialog.getByText('Choose an ID type for this document.')).toBeVisible();
    await expect(sp.idFile('sample_id.jpg'), 'the file is not attached without a type').toHaveCount(0);
    await sp.chooseIdType(1, 'Passport');
    await sp.chooseIdFile(1, await sampleFile(page, testInfo, 'jpg'));
    await expect(sp.idFile('sample_id.jpg')).toBeVisible();
    await expect(sp.dialog.getByText('Choose an ID type for this document.')).toHaveCount(0);
    await sp.cancelDialog();
  });

  test('Verify the Remarks field is limited to 1,000 characters', async ({ page }) => {
    const sp = new StockholdersPage(page);
    await sp.openTab();
    await sp.openAddDialog();
    await expect(sp.dialog.getByText('1,000 characters remaining')).toBeVisible();
    await sp.fillForm({ remarks: 'Long-time holder.' }); // 17 characters
    await expect(sp.dialog.getByText('983 characters remaining')).toBeVisible();
    await sp.tap(sp.field('remarks'));
    await page.keyboard.press('Control+A');
    await page.keyboard.insertText('x'.repeat(1005));
    // The counter then shows 1000/1000 (drawn on the canvas, not readable); the field's own text proves the limit.
    expect((await fieldValue(page, sp.field('remarks'))).length, 'input stops at 1,000 characters').toBe(1000);
    await sp.cancelDialog();
  });

  test('Verify viewing a stockholder shows every saved field and the audit details', async ({ page, stockholderCleanup }) => {
    const sp = new StockholdersPage(page);
    const d = newStockholderData({
      type: 'Corporate', residentAlien: true, nationality: 'American', mobile: '09171234567', landline: '(02) 8123 4567',
      fax: '(02) 8123 4568', id1Number: 'P1234567A', id2Number: '0028-1234567-8', remarks: 'Full profile for the view check',
    });
    await sp.openTab();
    const saved = (await sp.create(d)) as unknown as { createdBy: { name: string } };
    await sp.search(d.code);
    const view = await sp.viewText(d.code);
    for (const expected of [
      `Stockholder code ${d.code}`, `Stockholder name ${d.name}`, 'Status: Active', 'Stockholder type Corporate', `Address ${d.address}`,
      `Nationality ${d.nationality}`, 'Resident alien Yes', `TIN ${d.tin}`, `Mobile no. ${d.mobile}`, `Landline ${d.landline}`,
      `Fax no. ${d.fax}`, `Email ${d.email}`, `ID number ${d.id1Number}`, `ID number ${d.id2Number}`, `Remarks ${d.remarks}`,
      `Created by ${saved.createdBy.name}`, `Created on ${today()}`, `Last modified by ${saved.createdBy.name}`, `Last modified on ${today()}`,
    ]) expect(view).toContain(expected);
    await sp.closeView();
  });
});

// STS-179 locks the SEC regulated fields (Company Name, Company Address, Authorized Capital Stock); none of them is on the
// stockholder form, so its fields stay editable. Opens Edit on an existing active stockholder and cancels: nothing is saved.
test.describe('SEC regulated fields (STS-179)', () => {
  test('TC-676 Verify stockholder fields stay editable when editing a stockholder', async ({ page }) => {
    const sp = new StockholdersPage(page);
    await sp.openTab();
    await sp.waitForList();
    await sp.filterStatus('Active');
    await sp.dataRows.first().getByRole('button', { name: 'Actions' }).click();
    await page.getByRole('menuitem', { name: 'Edit', exact: true }).click();
    await expect(sp.field('code'), 'the Edit form is open').toBeVisible(); // no "Edit stockholder" title group since 2026-11-24
    const fields = sp.dialog.getByRole('textbox');
    await expect(fields.first()).toBeVisible();
    await expect.poll(() => fields.count(), 'the form loads the record into its fields').toBeGreaterThan(5);
    await page.waitForTimeout(1000); // the ID sections fill in last
    const count = await fields.count();
    for (let i = 0; i < count; i++) await expect(fields.nth(i), `stockholder field ${i} is editable`).toBeEditable();
    await expect(sp.dialog.getByText(/read-only|Amendment/i), 'no amendment subtext on the stockholder form').toHaveCount(0);
    await sp.cancelDialog();
  });
});
