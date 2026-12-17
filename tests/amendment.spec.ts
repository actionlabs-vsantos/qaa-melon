import { test, expect, runAsUser } from './fixtures';
import type { Browser, Page, TestInfo } from '@playwright/test';
import { AMENDMENT_COMPANY, AMENDMENT_REFERENCE, AMENDMENT_TYPES, Amendment, AmendmentInput, AmendmentPage, BLOCKED_BANNER, DOCUMENTS, DOCUMENTS_ERROR, ERRORS, HistoryEntry, amendedAddress, amendedName } from './pages/AmendmentPage';
import { approverAccount, requireApproverRoles } from './helpers/approverRoles';
import { certificatesOf } from './helpers/certificateRecords';
import { blocked } from './helpers/blocked';

// Test titles must start with the test case ID from the dashboard so it can map results.
// Company amendment (user story STS-34 "[TR-009, TR-010] Company Amendment Recording", cases TC-813..TC-834 and TC-853):
// the STL's Amendment form (Transactions > Add a transaction > Companies > Amendment), its field rules per Amendment Type,
// the supporting documents (at least one, any slot: tester 2026-11-26), Add / Reset / Cancel, the approval that posts the amendment without printing, and
// the History of the company's amendments. Form facts seen in Dev on 2026-11-09 are in pages/AmendmentPage.ts.
// Data: every case amends AMENDMENT_COMPANY (default TESTCO10151701), never the shared transaction company, because posted
// amendments really change the company's name, address and authorized stock. Names are "<base name> AMD<MMDDHHmm>".
// The STL is the User role (mrap_test1); approvers sign in as the accounts holding the approver roles (approverRoles.ts).
// The tester confirmed (2026-11-09) that amendments need both approval levels; Dev posts after the first (defect candidate).

runAsUser();
test.describe.configure({ timeout: 900_000 });

const REMARKS = 'SEC approval of the amendment (automation)';

/** The amendment company as the app knows it now. */
async function ready(page: Page) {
  const ap = new AmendmentPage(page);
  await ap.openTransactions();
  const company = await ap.company();
  return { ap, company };
}

/** Is a decision reply / status the posted state? */
const isPosted = (status: string) => /^Posted$/i.test(status);

/**
 * The approvals an amendment needs: the Team Leader, then the Attorney / Head when it still waits for them. Returns the
 * status after the Team Leader's approval and the final status.
 */
async function approve(browser: Browser, ref: string) {
  await requireApproverRoles(browser, ['firstApprover']);
  const t1 = await AmendmentPage.asRole(browser, await approverAccount(browser, 'firstApprover'), (ap) => ap.decideOn(ref, 'Approve', 'Endorsed for testing'));
  let final = t1.status;
  if (!isPosted(final)) {
    const t2 = await AmendmentPage.asRole(browser, await approverAccount(browser, 'secondApprover'), (ap) => ap.decideOn(ref, 'Approve', 'Approved for testing'));
    final = t2.status;
  }
  return { afterFirst: t1.status, final };
}

/** Posted amendments made in this run, by kind (reused by the History cases). */
const posted: Partial<Record<'name' | 'address' | 'shares', { a: Amendment; history: HistoryEntry[] }>> = {};

async function postedAmendment(page: Page, browser: Browser, testInfo: TestInfo, kind: 'name' | 'address' | 'shares') {
  if (posted[kind]) return posted[kind]!;
  const { ap, company } = await ready(page);
  let input: AmendmentInput;
  if (kind === 'name') input = { types: ['Company name'], name: amendedName(company.name), remarks: REMARKS };
  else if (kind === 'address') input = { types: ['Company Address'], address: amendedAddress(), remarks: REMARKS };
  else {
    const [sc] = await ap.shareClasses();
    if (!sc) blocked(`${AMENDMENT_COMPANY} has no company share record to amend (TC-826, TC-832 need one)`);
    input = { types: ['Company Shares'], stockType: sc.stockType, authorized: sc.authorizedShares + 1_000_000, remarks: REMARKS };
  }
  const a = await ap.create(testInfo, input);
  const { final } = await approve(browser, a.transactionId);
  expect(final, `${a.transactionId} is posted after the approvals`).toMatch(/Posted/);
  const history = await ap.history();
  posted[kind] = { a, history };
  return posted[kind]!;
}

test.describe('Amendment form', () => {
  test('TC-813 Verify the Amendments transaction type opens the amendment form', async ({ page }) => {
    const ap = new AmendmentPage(page);
    await ap.openForm();
    await expect.soft(ap.typeChip, 'Amendment is the transaction type').toBeVisible();
    const text = await ap.formText();
    // The check boxes' own labels (Company name / Company Address / Company Shares) are not exposed as text: counted below.
    for (const label of ['Amendment information', 'Amendment No.', 'Amendment Date', 'Company Code', 'Remarks', 'Amendment Type',
      'Company information', 'Company Name (Current)', 'Company Name (Amended)', 'Address (Current)', 'Address (Amended)',
      'Company shares information', 'Stock type', 'Authorized stock', 'Par value', 'Redeemed shares', 'Documents to upload', ...DOCUMENTS.map((d) => d.label), 'History']) {
      expect.soft(text, `${label} on the form`).toContain(label);
    }
    await expect.soft(ap.form.getByRole('checkbox'), 'three Amendment Type check boxes').toHaveCount(3);
    await expect.soft(ap.uploadButtons, 'an Upload button per required document').toHaveCount(DOCUMENTS.length);
    for (const b of [ap.cancelButton, ap.resetButton, ap.addButton]) await expect.soft(b).toBeVisible();
  });

  test('TC-814 Verify the Amendment No. is auto-generated and the Amendment Date defaults to today', async ({ page }) => {
    const ap = new AmendmentPage(page);
    await ap.openForm();
    const no = await ap.numberText();
    expect(no, 'the Amendment No. is filled in').toMatch(AMENDMENT_REFERENCE);
    // Since 2026-11-21 the Company code is a search textbox too: Company code search + Remarks.
    await expect.soft(ap.form.getByRole('textbox'), 'the Amendment No. cannot be typed over (Company code search and Remarks are the only text fields)').toHaveCount(2);
    const today = new Date();
    const iso = (x: Date) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
    expect(await ap.dateText(), 'the Amendment Date is today').toBe(iso(today));
    expect.soft(await ap.opensDatePicker(ap.dateField), 'the Amendment Date opens a date selector').toBe(true);
    await page.keyboard.press('Escape');
    await ap.cancelButton.click();
    await page.waitForTimeout(1500);
    await ap.openForm();
    expect(await ap.numberText(), 'cancelling does not use up the number').toBe(no);
  });

  test('TC-815 Verify selecting a Company Code fills in the company and company share details as read-only', async ({ page }) => {
    const { ap, company } = await ready(page);
    const [sc] = await ap.shareClasses();
    await ap.openForm();
    await ap.chooseCompanyCode();
    const text = await ap.formText();
    expect(text, 'Company Name (Current) shows the company name').toContain(company.name);
    if (company.principalAddress) expect.soft(text, 'Address (Current) shows the address').toContain(company.principalAddress);
    if (sc) expect.soft(text, 'the company share details are shown').toContain(sc.stockType);
    expect.soft(text, 'Company Name (Amended) is disabled').toContain('Enabled when Company name is ticked');
    expect.soft(text, 'Address (Amended) is disabled').toContain('Enabled when Company Address is ticked');
    await expect(ap.form.getByRole('textbox'), 'no company field can be typed in (Company code search and Remarks are the only text fields)').toHaveCount(2);
  });

  test('TC-816 Verify an amendment cannot be added without the mandatory fields', async ({ page }, testInfo) => {
    const ap = new AmendmentPage(page);
    await ap.openForm();
    expect(await ap.expectNotAdded('no company, no type'), 'the Company Code is flagged').toContain(ERRORS.company);
    await ap.chooseCompanyCode();
    await ap.uploadDocuments(testInfo);
    expect(await ap.expectNotAdded('no Amendment Type'), 'the Amendment Type is flagged').toContain(ERRORS.type);
  });
});

test.describe('Field rules', () => {
  test('TC-817 Verify Amendment type Company name enables only the Company Name', async ({ page }) => {
    const ap = new AmendmentPage(page);
    await ap.openForm();
    await ap.chooseCompanyCode();
    await ap.tick('Company name');
    await expect(ap.amendedName, 'Company Name (Amended) can be edited').toBeEditable();
    await expect.soft(ap.amendedAddress, 'Address (Amended) stays disabled').toHaveCount(0);
    await expect.soft(ap.form.getByRole('textbox'), 'no other field can be typed in (Company code search + Remarks + Company Name (Amended))').toHaveCount(3);
    expect.soft(await ap.formText(), 'the Company shares fields stay read-only').not.toMatch(/New authorized stock/);
  });

  test('TC-818 Verify Amendment type Company Shares enables the stock type and then its authorized stock and par value', async ({ page }) => {
    const { ap } = await ready(page);
    const classes = await ap.shareClasses();
    if (!classes.length) blocked(`${AMENDMENT_COMPANY} has no company share record (TC-818 needs one)`);
    await ap.openForm();
    await ap.chooseCompanyCode();
    await ap.tick('Company Shares');
    await expect.soft(ap.amendedName, 'Company Name (Amended) stays disabled').toHaveCount(0);
    await expect.soft(ap.amendedAddress, 'Address (Amended) stays disabled').toHaveCount(0);
    const text = await ap.formText();
    for (const label of ['Stock type', 'Current authorized stock', 'New authorized stock', 'Redeemed shares', 'Current par value', 'New par value', 'Issued shares', 'New auth. capital stock']) {
      expect.soft(text, `${label} is shown`).toContain(label);
    }
    const menu = await ap.stockTypeMenu();
    expect(menu.sort(), 'the Stock type lists the company\'s stock types').toEqual([...new Set(classes.map((c) => c.stockType))].sort());
    const sc = classes[0];
    await ap.chooseSharesStockType(sc.stockType);
    await expect(ap.newAuthorized, 'New authorized stock can be edited').toBeEditable();
    await expect(ap.newParValue, 'New par value can be edited').toBeEditable();
    await expect.soft(ap.form.getByRole('textbox'), 'Redeemed shares and Issued shares cannot be typed in (Company code search + Remarks + the two New fields)').toHaveCount(4);
    const authorized = sc.authorizedShares + 1_000_000;
    await ap.type(ap.newAuthorized, authorized);
    const capital = (authorized * sc.parValue).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    expect(await ap.formText(), `New auth. capital stock = ${authorized} x ${sc.parValue}`).toContain(capital);
  });

  test('TC-828 Verify Amendment type Company Address shows the address as a free text field', async ({ page }) => {
    const { ap, company } = await ready(page);
    await ap.openForm();
    await ap.chooseCompanyCode();
    await ap.tick('Company Address');
    const address = amendedAddress();
    await ap.type(ap.amendedAddress, address);
    expect(await ap.valueOf(ap.amendedAddress), 'the full address is taken as typed').toBe(address);
    if (company.principalAddress) expect.soft(await ap.formText(), 'Address (Current) keeps the current address').toContain(company.principalAddress);
    await expect.soft(ap.amendedName, 'Company Name (Amended) stays disabled').toHaveCount(0);
    expect.soft(await ap.formText(), 'the Company shares fields stay read-only').not.toMatch(/New authorized stock/);
  });

  test('TC-829 Verify an address amendment cannot be added with an empty address', async ({ page }, testInfo) => {
    const ap = new AmendmentPage(page);
    await ap.openForm();
    await ap.chooseCompanyCode();
    await ap.tick('Company Address');
    await ap.uploadDocuments(testInfo);
    expect(await ap.expectNotAdded('empty Address (Amended)'), 'Address (Amended) is flagged as required').toMatch(/address is required|Required field/i);
  });
});

test.describe('Supporting documents', () => {
  test('TC-819 Verify an amendment cannot be added without at least one supporting document', async ({ page }, testInfo) => {
    const { ap, company } = await ready(page);
    await ap.openForm();
    await ap.chooseCompanyCode();
    await ap.tick('Company name');
    await ap.type(ap.amendedName, amendedName(company.name));
    expect(await ap.expectNotAdded('no documents'), 'a message asks for a supporting document').toMatch(DOCUMENTS_ERROR);
    expect((await ap.company()).name, 'the company record is unchanged').toBe(company.name);
    // Tester 2026-11-26: one document in any slot is enough (not all 5, no specific one): use the By-Laws slot.
    await ap.uploadDocumentInSlot(testInfo, 1);
    await expect.soft(ap.form.getByText(BLOCKED_BANNER), 'the Blocked banner is gone with one document').toHaveCount(0);
    await expect(ap.addButton, 'Add with one document').toBeEnabled();
  });

  test('TC-820 Verify the supporting documents can be uploaded and removed and are kept with the amendment', async ({ page }, testInfo) => {
    const { ap, company } = await ready(page);
    await ap.openForm();
    await ap.chooseCompanyCode();
    await ap.tick('Company name');
    await ap.type(ap.amendedName, amendedName(company.name));
    await expect.soft(ap.blockedBanner, 'the Blocked banner before the uploads').toBeVisible();
    await ap.uploadDocuments(testInfo, 1);
    await expect.soft(ap.form.getByText(BLOCKED_BANNER), 'the Blocked banner is gone once one document is uploaded').toHaveCount(0);
    await ap.uploadDocuments(testInfo, DOCUMENTS.length - 1, 1);
    const text = await ap.formText();
    for (const d of DOCUMENTS) expect.soft(text, `${d.file} is listed`).toContain(d.file);
    expect.soft(text, 'each file shows its size').toMatch(/\(\d+(\.\d+)?\s*(B|KB|MB)\)/);
    await expect(ap.removeButtons, 'a Remove option per document').toHaveCount(DOCUMENTS.length);
    await ap.removeButtons.last().click();
    await page.waitForTimeout(1000);
    await expect(ap.uploadButtons, 'the removed slot can be uploaded again').toHaveCount(1);
    await ap.uploadDocuments(testInfo, 1, DOCUMENTS.length - 1);
    const a = await ap.add();
    expect(a.documents.map((d) => d.fileName).sort(), 'the amendment keeps every uploaded document').toEqual(DOCUMENTS.map((d) => d.file).sort());
    await ap.openTransaction(a.transactionId);
    const page2 = await page.locator('body').innerText();
    for (const d of DOCUMENTS) expect.soft(page2, `the amendment page shows ${d.file}`).toContain(d.file);
  });
});

test.describe('Add, Reset, Cancel', () => {
  test('TC-821 Verify Add submits a company name amendment for first level approval', async ({ page }, testInfo) => {
    const { ap, company } = await ready(page);
    const name = amendedName(company.name);
    await ap.prepare(testInfo, { types: ['Company name'], name, remarks: 'SEC approval of change of corporate name' });
    const shown = await ap.numberText();
    const a = await ap.add();
    expect(a.transactionId, 'the amendment keeps the Amendment No. the form showed').toBe(shown);
    expect(a.status, 'pending first level approval').toBe('PendingFirstApproval');
    expect.soft(a.newCompanyName, 'the new name').toBe(name);
    expect.soft(a.remarks, 'the remarks').toBe('SEC approval of change of corporate name');
    expect.soft(a.documents, 'the 5 documents').toHaveLength(DOCUMENTS.length);
    expect((await ap.company()).name, 'the company record still shows the old name').toBe(company.name);
    await ap.openTransaction(a.transactionId);
    expect.soft(await page.locator('body').innerText(), 'the amendment page shows Pending 1st-Level Review').toMatch(/Pending 1st-Level Review/);
    await ap.openTransactions();
    await page.getByRole('button', { name: 'Companies', exact: true }).first().click();
    await page.waitForTimeout(1500);
    await expect(page.getByRole('button', { name: /^Amendment/ }).first(), 'Transactions > Companies lists amendments').toBeVisible({ timeout: 5000 });
  });

  test('TC-822 Verify Reset clears all selections and inputs on the Amendment form', async ({ page }, testInfo) => {
    const { ap, company } = await ready(page);
    await ap.prepare(testInfo, { types: ['Company name'], name: amendedName(company.name), remarks: 'reset check' });
    await ap.resetButton.click();
    await page.waitForTimeout(2000);
    const text = await ap.formText();
    for (const t of AMENDMENT_TYPES) expect.soft(await ap.isTicked(t), `${t} is unticked`).toBe(false);
    await expect.soft(ap.amendedName, 'the new company name is cleared').toHaveCount(0);
    expect.soft(await ap.valueOf(ap.remarks), 'the remarks are cleared').toBe('');
    await expect.soft(ap.uploadButtons, 'the uploaded documents are cleared').toHaveCount(DOCUMENTS.length);
    // Since 2026-11-21 the Company code is a search textbox (no "Search and Select" button any more).
    expect(await ap.valueOf(ap.companyCodeField), 'the Company Code is cleared').toBe('');
    expect.soft(text, 'the company fields are empty again').not.toContain(company.name);
  });

  test('TC-823 Verify Cancel returns to the Transactions page without saving the amendment', async ({ page }) => {
    const { ap, company } = await ready(page);
    const next = await ap.nextNumber();
    await ap.openForm();
    await ap.chooseCompanyCode();
    await ap.tick('Company name');
    await ap.type(ap.amendedName, amendedName(company.name));
    await ap.cancelButton.click();
    await page.waitForTimeout(2000);
    await expect(ap.form, 'the form is closed').toBeHidden();
    await expect(page, 'back on the Transactions page').toHaveURL(/\/transactions\/?(\?|$)/);
    expect(await ap.nextNumber(), 'no amendment was created').toBe(next);
    expect((await ap.company()).name, 'the company record is unchanged').toBe(company.name);
  });
});

test.describe('Approval and posting', () => {
  test('TC-824 Verify an approved company name amendment posts without the certificate printing step', async ({ page, browser }, testInfo) => {
    const { ap, company } = await ready(page);
    const a = await ap.create(testInfo, { types: ['Company name'], name: amendedName(company.name), remarks: REMARKS });
    const { afterFirst, final } = await approve(browser, a.transactionId);
    expect.soft(afterFirst, 'after the first level approval the amendment waits for the second level approval').not.toMatch(/Posted/);
    expect(final, 'posted after the final approval').toMatch(/Posted/);
    await ap.openTransaction(a.transactionId);
    const buttons = (await page.getByRole('button').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()))).join(' | ');
    expect.soft(buttons, 'no Print certificate action').not.toMatch(/Print/);
    expect(await certificatesOf(page, a.transactionId), 'no certificate is created').toHaveLength(0);
    posted.name = { a, history: await ap.history() };
  });

  test('TC-826 Verify an approved Company Shares amendment updates the authorized stock and par value', async ({ page, browser }, testInfo) => {
    const { ap } = await ready(page);
    const before = await ap.shareClasses();
    const { a } = await postedAmendment(page, browser, testInfo, 'shares');
    const after = await ap.shareClasses();
    const sc = after.find((s) => before.find((b) => b.id === s.id && b.stockType === s.stockType && b.authorizedShares !== s.authorizedShares));
    expect(sc, `${a.transactionId}: one stock type shows the new authorized stock`).toBeTruthy();
    const old = before.find((b) => b.id === sc!.id)!;
    expect(sc!.authorizedShares, 'authorized stock increased by 1,000,000').toBe(old.authorizedShares + 1_000_000);
    expect.soft(sc!.parValue, 'par value unchanged').toBe(old.parValue);
    expect.soft(sc!.redeemedShares, 'redeemed shares unchanged').toBe(old.redeemedShares);
    for (const o of before.filter((b) => b.id !== sc!.id)) expect.soft(after.find((s) => s.id === o.id)?.authorizedShares, `${o.stockType} unchanged`).toBe(o.authorizedShares);
  });

  test('TC-827 Verify a rejected amendment does not change the company record', async ({ page, browser }, testInfo) => {
    const { ap, company } = await ready(page);
    const a = await ap.create(testInfo, { types: ['Company name'], name: amendedName(company.name), remarks: REMARKS });
    await requireApproverRoles(browser, ['firstApprover']);
    const r = await AmendmentPage.asRole(browser, await approverAccount(browser, 'firstApprover'), (x) => x.decideOn(a.transactionId, 'Reject', 'SEC document does not match'));
    expect(r.status, 'the amendment is Rejected').toMatch(/Rejected/);
    expect((await ap.company()).name, 'the company record still shows the old name').toBe(company.name);
  });

  test('TC-830 Verify an approved address amendment updates the company address', async ({ page, browser }, testInfo) => {
    const { ap } = await ready(page);
    const { a } = await postedAmendment(page, browser, testInfo, 'address');
    expect((await ap.company()).principalAddress, 'the company address shows the new address exactly as typed').toBe(a.newAddress);
  });

  test('TC-853 Verify one amendment can change the company name and address together', async ({ page, browser }, testInfo) => {
    const { ap, company } = await ready(page);
    const name = amendedName(company.name);
    const address = amendedAddress();
    await ap.prepare(testInfo, { types: ['Company name', 'Company Address'], name, address, remarks: REMARKS });
    await expect(ap.amendedName, 'Company Name (Amended) can be edited').toBeEditable();
    await expect(ap.amendedAddress, 'Address (Amended) can be edited').toBeEditable();
    const a = await ap.add();
    // The save reply names the types "CompanyName" (until 2026-11-21) or "Company name" (since): compared without spaces / case.
    const types = a.amendmentTypes.map((t) => t.replace(/\s+/g, '').toLowerCase()).sort();
    expect(types, 'both changes in one amendment').toEqual(['companyaddress', 'companyname']);
    const { final } = await approve(browser, a.transactionId);
    expect(final, 'posted after the final approval').toMatch(/Posted/);
    const c = await ap.company();
    expect.soft(c.name, 'the new name').toBe(name);
    expect.soft(c.principalAddress, 'the new address').toBe(address);
    await ap.openForm();
    await ap.chooseCompanyCode();
    const rows = (await ap.historyRows()).filter((r) => r.includes(a.transactionId));
    expect(rows.map((r) => r.split(' | ')[2]).sort(), `one History entry per changed field under ${a.transactionId}`).toEqual(['Company address', 'Company name']);
  });
});

test.describe('History', () => {
  test('TC-831 Verify the History records a company name amendment with its details', async ({ page, browser }, testInfo) => {
    const { a } = await postedAmendment(page, browser, testInfo, 'name');
    const ap = new AmendmentPage(page);
    await ap.openForm();
    await ap.chooseCompanyCode();
    const row = (await ap.historyRows()).find((r) => r.includes(a.transactionId) && /Company name/.test(r)) ?? '';
    expect(row, `${a.transactionId} in the History`).toBeTruthy();
    expect.soft(row, 'the before value (old name)').toContain(a.oldCompanyName!);
    expect.soft(row, 'the after value (new name)').toContain(a.newCompanyName!);
    expect.soft(row, 'the date').toMatch(/^(\d{4}-\d{2}-\d{2}|\d{2}\/\d{2}\/\d{4})/);
    expect.soft(await ap.formText(), 'the History shows a time column').toMatch(/^TIME$|DATE AND TIME|\d{1,2}:\d{2}/m);
    expect.soft(await ap.formText(), 'the History shows the user').toMatch(/^(USER|MODIFIED BY|BY)$/m);
    expect(row, 'the History references the uploaded documents').toContain('sec-approved-amendment.pdf');
  });

  test('TC-832 Verify the History shows before and after values of a Company Shares amendment', async ({ page, browser }, testInfo) => {
    const { a } = await postedAmendment(page, browser, testInfo, 'shares');
    const ap = new AmendmentPage(page);
    const entries = (await ap.history()).filter((h) => h.transactionId === a.transactionId);
    expect(entries.length, `${a.transactionId} has History entries`).toBeGreaterThan(0);
    const fields = entries.map((h) => h.fieldName).join(', ');
    expect(fields, 'the authorized stock change is listed').toMatch(/authori[sz]ed/i);
    expect.soft(fields, 'unchanged fields (par value) are not listed as changed').not.toMatch(/par/i);
    const auth = entries.find((h) => /authori[sz]ed/i.test(h.fieldName))!;
    expect.soft(Number(auth.afterValue) - Number(auth.beforeValue), 'before and after authorized stock').toBe(1_000_000);
    expect.soft(auth.modifiedByName, 'the user who made it').toBeTruthy();
    expect.soft(auth.documentReferences, 'the document reference').toContain('sec-approved-amendment.pdf');
    await ap.openForm();
    await ap.chooseCompanyCode();
    expect((await ap.historyRows()).some((r) => r.includes(a.transactionId)), `${a.transactionId} in the History on the form`).toBe(true);
  });

  test('TC-833 Verify the History keeps every amendment of the company', async ({ page, browser }, testInfo) => {
    const first = await postedAmendment(page, browser, testInfo, 'name');
    const ap = new AmendmentPage(page);
    const firstEntries = (await ap.history()).filter((h) => h.transactionId === first.a.transactionId);
    const second = await postedAmendment(page, browser, testInfo, 'address');
    const all = await ap.history();
    expect(all.some((h) => h.transactionId === second.a.transactionId), `${second.a.transactionId} is listed`).toBe(true);
    expect(all.filter((h) => h.transactionId === first.a.transactionId), `${first.a.transactionId} is unchanged by the second amendment`).toEqual(firstEntries);
    await ap.openForm();
    await ap.chooseCompanyCode();
    const rows = await ap.historyRows();
    for (const ref of [first.a.transactionId, second.a.transactionId]) expect.soft(rows.some((r) => r.includes(ref)), `${ref} in the History on the form`).toBe(true);
  });

  test('TC-834 Verify History entries cannot be edited or deleted', async ({ page, browser }, testInfo) => {
    await postedAmendment(page, browser, testInfo, 'name');
    const check = async (ap: AmendmentPage, who: string) => {
      await ap.openForm();
      await ap.chooseCompanyCode();
      expect((await ap.historyRows()).length, `${who}: History entries are shown`).toBeGreaterThan(0);
      const names = (await ap.form.getByRole('button').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()))).join(' | ');
      expect(names, `${who}: no edit or delete option on the History`).not.toMatch(/\b(Edit|Delete)\b/i);
    };
    await check(new AmendmentPage(page), 'User');
    const context = await browser.newContext({ storageState: '.auth/user.json' });
    try {
      await check(new AmendmentPage(await context.newPage()), 'Admin');
    } finally {
      await context.close();
    }
  });
});

