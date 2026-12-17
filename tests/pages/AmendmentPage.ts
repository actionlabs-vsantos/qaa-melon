import { Browser, Locator, Page, Response, TestInfo, expect } from '@playwright/test';
import { TransactionPage, escapeRe } from './TransactionPage';
import { blocked } from '../helpers/blocked';
import { enableFlutterSemantics, gotoWithRetry, scrollIntoView, typeInto } from '../helpers/flutter';
import { openAsRole } from '../helpers/roles';
import { apiGet } from '../helpers/certificateRecords';
import { sampleFile } from '../helpers/sampleFiles';
import { dateStamp } from '../helpers/testData';
import type { Role } from '../helpers/testUsers';

// Transactions > Add a transaction > Companies > Amendment (Jira STS-34, TR-009 / TR-010 Company Amendment Recording).
// Seen in Dev 2026-11-09 (tests/data-setup/amendment-probe.ts):
// - The "Add a company transaction" dialog with the type chip "Amendment". Amendment information: Amendment No.
//   (read-only AMD-000001, GET /transactions/company-amendments/next-number, used up only when an amendment is added),
//   Amendment Date (date button "YYYY-MM-DD", today), Company Code (button "Search and Select": a menu of "<code> - <name>"
//   that does not filter on typing and draws ~19 entries, so it is scrolled with the wheel), Remarks (textbox "Enter remarks
//   or SEC approval references"), Amendment Type = three check boxes WITHOUT accessible names, in this order: Company name,
//   Company Address, Company Shares (several can be ticked).
// - Company information: Company Name / Address, each "(Current)" (read-only text) and "(Amended) *" (a textbox "Enter
//   amended company name" / "Enter amended address" that exists only while its type is ticked).
// - Company shares information: read-only Stock type, Authorized stock, Par value, Redeemed shares; with Company Shares
//   ticked: Stock type dropdown (the company's stock types), Current / New authorized stock, Current / New par value,
//   Redeemed shares, Issued shares, New auth. capital stock (= new authorized stock x new par value). The two New inputs
//   have no accessible name: they are the form's last two textboxes.
// - Documents to upload: 5 slots (one file each, Upload / Remove, "No file uploaded"), see DOCUMENTS. Dev 2026-11-09 asked
//   for all 5 (banner "Blocked: Submit unlocks once a company, amendment type, and all 5 SEC-approved supporting documents
//   are added."); the rule (tester 2026-11-26, Sprint 4 UAT STS-280) is AT LEAST ONE document, in any slot. Add stays
//   clickable and shows the errors (ERRORS).
// - History: DATE, AMENDMENT NO., TYPE, BEFORE, AFTER (GET /transactions/company-amendments/history/<code>: one row per
//   changed field with documentReferences, modifiedById, modifiedByName, modifiedAt).
// - Add: POST .../company-amendments/<AMD>/documents (x5) then POST /transactions/company-amendments -> PendingFirstApproval;
//   the dialog closes to Transactions. Transactions > Companies offers no Amendment chip; /transactions/<AMD> is the generic
//   transaction page (Approve / Reject / Return for the Team Leader). Team Leader Approve -> Posted (2026-11-09).

export const AMENDMENT_REFERENCE = /\bAMD-\d{6}\b/;
/** The company the amendment cases change (its name / address / authorized stock get amended): not the shared tx company. */
export const AMENDMENT_COMPANY = process.env.AMENDMENT_COMPANY?.trim() || 'TESTCO10151701';
export const AMENDMENT_TYPES = ['Company name', 'Company Address', 'Company Shares'] as const;
export type AmendmentType = (typeof AMENDMENT_TYPES)[number];

/** The 5 document slots in their on-screen order, with the sample file each case uploads (one of them is enough). */
export const DOCUMENTS = [
  { label: 'Original or certified true copy of the amended Articles of Incorporation', file: 'amended-articles.pdf' },
  { label: 'Original or certified true copy of the amended By-Laws', file: 'amended-by-laws.pdf' },
  { label: 'Duly endorsed stock certificate/s signed at the back', file: 'endorsed-certificates.pdf' },
  { label: 'Photocopies of two (2) valid government-issued IDs of the authorized representative', file: 'government-ids.pdf' },
  { label: 'SEC-approved amendment document', file: 'sec-approved-amendment.pdf' },
] as const;
/** @deprecated kept for older imports. */
export const SEC_DOCUMENT_FILE = 'sec-approved-amendment.pdf';

export const ERRORS = {
  company: 'Please select a company.',
  type: 'Please tick at least one amendment type to edit.',
  /** Dev 2026-11-09 wording (all 5); any message asking for a supporting document is accepted now (DOCUMENTS_ERROR). */
  documents: 'All 5 required SEC supporting documents must be uploaded.',
  name: 'New company name is required.',
};
/** The message shown when no supporting document is attached. */
export const DOCUMENTS_ERROR = /supporting documents?/i;
/** The "Blocked: Submit unlocks on(c)e ..." banner, any wording (Sprint 4 Dev: "Submit unlocks one company, ..."). */
export const BLOCKED_BANNER = /Submit unlocks on(c)?e/i;

export interface Amendment {
  transactionId: string; companyCode: string; transactionDate: string; status: string; remarks: string | null; amendmentTypes: string[];
  oldCompanyName: string | null; newCompanyName: string | null; oldAddress: string | null; newAddress: string | null;
  stockTypeId: number | null; oldAuthorizedCapital: number | null; newAuthorizedCapital: number | null; oldParValue: number | null; newParValue: number | null;
  documents: Array<{ fileName: string; purpose: string }>;
}
export interface HistoryEntry {
  transactionId: string; companyCode: string; fieldName: string; beforeValue: string; afterValue: string;
  documentReferences: string | null; modifiedById: number | null; modifiedByName: string | null; modifiedAt: string;
}
export interface Company { companyCode: string; name: string; principalAddress: string | null }
export interface ShareClass { id: string; stockType: string; parValue: number; authorizedShares: number; issuedShares: number; redeemedShares: number }

export interface AmendmentInput { types: AmendmentType[]; name?: string; address?: string; authorized?: number; parValue?: number; stockType?: string; remarks?: string; documents?: number }

/** "Bayside Trading Corp AMD11091459" -> "Bayside Trading Corp" (so repeated runs do not grow the name). */
const baseName = (name: string) => name.replace(/[\s-]+AMD\d+$/, '').replace(/\s+\d{8}$/, '');
export const amendedName = (current: string) => `${baseName(current)} AMD${dateStamp()}`;
export const amendedAddress = () => `Unit 12-B, AMD${dateStamp()} Tower, 123 Rizal St. corner Ortigas Ave., Brgy. San Antonio, Pasig City 1605`;

export class AmendmentPage extends TransactionPage {
  constructor(page: Page) { super(page); }

  // ------------------------------------------------------------ Form and fields

  get form() { return this.page.getByRole('dialog').filter({ has: this.page.getByRole('button', { name: 'Add', exact: true }) }).last(); }
  get typeChip() { return this.form.getByRole('button', { name: /^Amendment/ }).first(); }
  get addButton() { return this.form.getByRole('button', { name: 'Add', exact: true }); }
  override get resetButton() { return this.form.getByRole('button', { name: 'Reset', exact: true }); }
  override get cancelButton() { return this.form.getByRole('button', { name: 'Cancel', exact: true }); }
  /** Company code: since 2026-11-21 a search textbox (the form's first textbox) with a Search button. */
  get companyCodeField() { return this.form.getByRole('textbox').first(); }
  get companySearchButton() { return this.form.getByRole('button', { name: 'Search', exact: true }); }  get dateField() { return this.form.getByRole('button', { name: /^(\d{4}-\d{2}-\d{2}|\d{2}\/\d{2}\/\d{4})$/ }).first(); }
  /** SEC approval date * (added 2026-11-21): a date button "MM/DD/YYYY" until a date is picked. */
  get secApprovalDateField() { return this.form.getByRole('button', { name: /^(MM\/DD\/YYYY|\d{2}\/\d{2}\/\d{4})$/ }).nth(1); }
  override get remarks() { return this.form.getByRole('textbox', { name: 'Enter remarks or SEC approval references' }); }
  get amendedName() { return this.form.getByRole('textbox', { name: 'Enter amended company name' }); }
  get amendedAddress() { return this.form.getByRole('textbox', { name: 'Enter amended address' }); }
  typeBox(type: AmendmentType) { return this.form.getByRole('checkbox').nth(AMENDMENT_TYPES.indexOf(type)); }
  get uploadButtons() { return this.form.getByRole('button', { name: 'Upload', exact: true }); }
  get removeButtons() { return this.form.getByRole('button', { name: 'Remove', exact: true }); }
  get blockedBanner() { return this.form.getByText(BLOCKED_BANNER).first(); }
  /** The Company Shares stock type dropdown (only while Company Shares is ticked): the button named after one of the company's stock types. */
  async stockTypeDropdown(company = AMENDMENT_COMPANY) {
    const names = [...new Set((await this.shareClasses(company)).map((s) => s.stockType))];
    return this.form.getByRole('button', { name: new RegExp(`^(Select stock type|${names.map(escapeRe).join('|')})$`) }).first();
  }
  /** New authorized stock / New par value: the two textboxes before Remarks (the last one) while Company Shares is ticked. */
  get newAuthorized() { return this.form.getByRole('textbox').nth(-3); }
  get newParValue() { return this.form.getByRole('textbox').nth(-2); }

  /** Transactions > Add a transaction > Companies > Amendment. Blocks the case when Dev does not offer it. */
  async openForm() {
    await this.openCompanyTransaction();
    if (!(await this.typeOption('Amendment').isVisible().catch(() => false))) {
      blocked('The Amendment transaction type is not available in Dev (Add a company transaction offers no Amendment; STS-34)');
    }
    await this.typeOption('Amendment').click();
    await expect(this.form.getByText(/^Amendment information$/).first(), 'the Amendment form').toBeVisible({ timeout: 20_000 });
    await this.page.waitForTimeout(1000);
  }

  /** The form's text with one line per text. */
  async formText() { return (await this.form.innerText().catch(() => '')).replace(/\s+\n/g, '\n'); }
  async formLines() { return (await this.formText()).split('\n').map((l) => l.trim()).filter(Boolean); }
  async numberText() { return (await this.formText()).match(AMENDMENT_REFERENCE)?.[0] ?? ''; }
  async dateText() { return ((await this.dateField.getAttribute('aria-label')) || (await this.dateField.innerText())).trim(); }

  /** Takes the focus off a field (clicks the dialog header). */
  async blur() {
    await this.page.keyboard.press('Escape');
    const box = await this.form.boundingBox();
    if (box) await this.page.mouse.click(box.x + box.width / 2, box.y + 30);
    await this.page.waitForTimeout(600);
  }

  /**
   * Picks the company in the Company code search (Dev 2026-11-21): type the code, click Search, then click the suggestion
   * "<code> · <name>" drawn right below the field (it has no semantics node, so it is clicked by position).
   */
  async chooseCompanyCode(company = AMENDMENT_COMPANY) {
    const history = this.page.waitForResponse((r) => r.url().includes(`/company-amendments/history/${encodeURIComponent(company)}`), { timeout: 30_000 }).catch(() => null);
    await scrollIntoView(this.page, this.companyCodeField);
    const b = (await this.companyCodeField.boundingBox())!;
    await this.page.mouse.click(b.x + b.width / 3, b.y + b.height / 2);
    await this.page.waitForTimeout(600);
    await this.page.keyboard.press('Control+A');
    await this.page.keyboard.type(company, { delay: 30 });
    await this.page.waitForTimeout(1500);
    const lookup = this.page.waitForResponse((r) => /\/api\/companies\?.*q=/.test(r.url()), { timeout: 15_000 }).catch(() => null);
    await this.companySearchButton.click();
    await lookup;
    await this.page.waitForTimeout(1500);
    await this.page.mouse.click(b.x + b.width / 3, b.y + b.height + 25);
    expect(await history, `${company} chosen in the Company code search (its history loads)`).toBeTruthy();
    await this.page.waitForTimeout(1500);
  }

  /** Picks today's date in the SEC approval date picker. */
  async chooseSecApprovalDate() {
    await scrollIntoView(this.page, this.secApprovalDateField);
    await this.secApprovalDateField.click();
    await this.page.getByRole('button', { name: /, Today$/ }).click();
    await this.page.getByRole('button', { name: 'OK', exact: true }).click();
    await this.page.waitForTimeout(800);
  }

  async tick(type: AmendmentType) {
    await scrollIntoView(this.page, this.typeBox(type));
    await this.typeBox(type).click();
    await this.page.waitForTimeout(800);
  }
  async isTicked(type: AmendmentType) { return (await this.typeBox(type).getAttribute('aria-checked')) === 'true'; }

  async type(field: Locator, text: string | number) {
    await scrollIntoView(this.page, field);
    await typeInto(this.page, field, String(text));
    await this.blur();
  }

  /** Clears a text field (select all + delete). */
  async clear(field: Locator) {
    await scrollIntoView(this.page, field);
    const b = (await field.boundingBox())!;
    await this.page.mouse.click(b.x + b.width / 3, b.y + b.height / 2);
    await this.page.keyboard.press('Control+A');
    await this.page.keyboard.press('Delete');
    await this.blur();
  }

  async chooseSharesStockType(name: string, company = AMENDMENT_COMPANY) {
    await this.choose(await this.stockTypeDropdown(company), new RegExp(`^${escapeRe(name)}$`));
    await this.page.waitForTimeout(1200);
  }
  async stockTypeMenu(company = AMENDMENT_COMPANY) { return this.optionsOf(await this.stockTypeDropdown(company)); }

  documentFile(testInfo: TestInfo, i: number) { return sampleFile(this.page, testInfo, 'pdf', DOCUMENTS[i].file); }

  /** Uploads the first n of the 5 documents (each into the first slot still showing Upload). */
  async uploadDocuments(testInfo: TestInfo, n: number = DOCUMENTS.length, from = 0) {
    for (let i = from; i < from + n; i++) {
      const button = this.uploadButtons.first();
      await scrollIntoView(this.page, button);
      const chooser = this.page.waitForEvent('filechooser');
      await button.click();
      await (await chooser).setFiles(await this.documentFile(testInfo, i));
      await this.page.waitForTimeout(1500);
    }
  }

  /** Uploads one document into the given slot (0-4) of a form that has no document yet. */
  async uploadDocumentInSlot(testInfo: TestInfo, slot: number) {
    const button = this.uploadButtons.nth(slot);
    await scrollIntoView(this.page, button);
    const chooser = this.page.waitForEvent('filechooser');
    await button.click();
    await (await chooser).setFiles(await this.documentFile(testInfo, slot));
    await this.page.waitForTimeout(1500);
  }

  /** Opens the form and fills it (company, ticked types, values, remarks, documents). */
  async prepare(testInfo: TestInfo, input: AmendmentInput, company = AMENDMENT_COMPANY) {
    // The stock type dropdown is found through the company's share classes (API). The first API call of a page opens
    // Transactions to get the session, which would close the form: make it before the form is open.
    if (input.stockType) await this.shareClasses(company);
    await this.openForm();
    await this.chooseCompanyCode(company);
    if (await this.secApprovalDateField.isVisible().catch(() => false)) await this.chooseSecApprovalDate();
    for (const t of input.types) await this.tick(t);
    if (input.name !== undefined) await this.type(this.amendedName, input.name);
    if (input.address !== undefined) await this.type(this.amendedAddress, input.address);
    if (input.stockType) await this.chooseSharesStockType(input.stockType, company);
    if (input.authorized !== undefined) await this.type(this.newAuthorized, input.authorized);
    if (input.parValue !== undefined) await this.type(this.newParValue, input.parValue);
    if (input.remarks) await this.type(this.remarks, input.remarks);
    await this.uploadDocuments(testInfo, input.documents ?? DOCUMENTS.length);
  }

  /** Clicks Add; returns the save reply (null when nothing was saved) and the documents uploaded with it. */
  async clickAdd(timeout = 30_000): Promise<{ saved: Response | null; documents: Response[] }> {
    const documents: Response[] = [];
    const onDoc = (r: Response) => { if (r.request().method() === 'POST' && /\/company-amendments\/[^/]+\/documents$/.test(r.url())) documents.push(r); };
    this.page.on('response', onDoc);
    const saved = this.page.waitForResponse((r) => r.request().method() === 'POST' && /\/transactions\/company-amendments$/.test(r.url()), { timeout }).catch(() => null);
    await scrollIntoView(this.page, this.addButton);
    await this.addButton.click();
    const res = await saved;
    await this.page.waitForTimeout(2000);
    this.page.off('response', onDoc);
    return { saved: res, documents };
  }

  /** Clicks Add and checks the amendment was NOT saved and the form stays open; returns the form's text. */
  async expectNotAdded(why: string) {
    const { saved } = await this.clickAdd(6000);
    expect(saved === null || saved.status() >= 400, `${why}: the amendment must not be added`).toBe(true);
    await expect(this.form, `${why}: the form stays open`).toBeVisible();
    return this.formText();
  }

  /** Clicks Add and returns the added amendment. */
  async add(): Promise<Amendment> {
    const { saved } = await this.clickAdd();
    const body = saved ? await saved.text() : '';
    expect(saved?.status(), `adding the amendment: ${body.slice(0, 300)}`).toBeLessThan(300);
    return JSON.parse(body) as Amendment;
  }

  /** Fills and adds an amendment of the amendment company (Pending 1st-Level Review). */
  async create(testInfo: TestInfo, input: AmendmentInput, company = AMENDMENT_COMPANY) {
    await this.prepare(testInfo, input, company);
    return this.add();
  }

  /** Encodes and adds a company name amendment ("<name> AMD<MMDDHHmm>"); returns its reference no. and the new name. */
  async submitNameChange(testInfo: TestInfo, company = AMENDMENT_COMPANY) {
    const current = await this.company(company);
    const name = amendedName(current.name);
    const a = await this.create(testInfo, { types: ['Company name'], name, remarks: 'SEC approval of change of corporate name' }, company);
    return { ref: a.transactionId, name };
  }

  // ------------------------------------------------------------ History

  /** The History table rows on the form (after a company is chosen), each as one line of its cell texts. */
  async historyRows(): Promise<string[]> {
    const lines = await this.formLines();
    const start = lines.findIndex((l) => /^AFTER$/i.test(l));
    const end = lines.findIndex((l, i) => i > start && /^Submit routes to|^Cancel$/.test(l));
    const cells = lines.slice(start + 1, end < 0 ? undefined : end).filter((l) => !/^No amendment history/.test(l));
    const rows: string[] = [];
    for (let i = 0; i < cells.length; i++) {
      // A row starts at its date: YYYY-MM-DD until 2026-11-21, MM/DD/YYYY since.
      if (/^(\d{4}-\d{2}-\d{2}|\d{2}\/\d{2}\/\d{4})/.test(cells[i])) rows.push(cells[i]);
      else if (rows.length) rows[rows.length - 1] += ` | ${cells[i]}`;
    }
    return rows;
  }
  get historyHeader() { return this.form.getByText(/^History$/).first(); }

  // ------------------------------------------------------------ API reads

  history(company = AMENDMENT_COMPANY) { return apiGet<HistoryEntry[]>(this.page, `transactions/company-amendments/history/${encodeURIComponent(company)}`); }
  async company(code = AMENDMENT_COMPANY): Promise<Company> {
    const list = await apiGet<{ content: Company[] }>(this.page, `companies?status=ACTIVE&page=0&size=100&sort=name&direction=asc&q=${encodeURIComponent(code)}`);
    const c = list.content.find((x) => x.companyCode === code);
    if (!c) blocked(`The amendment company ${code} does not exist in Dev (set AMENDMENT_COMPANY to an active test company)`);
    return c!;
  }
  shareClasses(code = AMENDMENT_COMPANY) { return apiGet<ShareClass[]>(this.page, `companies/${encodeURIComponent(code)}/share-classes`); }
  transaction(ref: string) { return apiGet<{ id: string; status: string; approvals: Array<{ level: number; decision: string }> }>(this.page, `transactions/${ref}`); }
  async nextNumber() { return (await apiGet<{ nextNumber: string }>(this.page, 'transactions/company-amendments/next-number')).nextNumber; }

  // ------------------------------------------------------------ Transaction page, approvals

  async openTransaction(ref: string) {
    await gotoWithRetry(this.page, `/transactions/${ref}`);
    await enableFlutterSemantics(this.page);
    await expect(this.page.getByRole('button', { name: 'Back to transactions' }), `${ref} page`).toBeVisible({ timeout: 30_000 });
    await this.page.waitForTimeout(3000);
  }

  /** Approve / Return / Reject on the transaction page; returns the decision reply (status, approvals). */
  async decideOn(ref: string, action: 'Approve' | 'Return' | 'Reject', remarks = '') {
    await this.openTransaction(ref);
    const reply = await this.decide(ref, action, remarks);
    try { return JSON.parse(reply) as { status: string; approvals: Array<{ level: number; decision: string }> }; } catch { return { status: '', approvals: [] }; }
  }

  static async asRole<T>(browser: Browser, role: Role, body: (ap: AmendmentPage) => Promise<T>): Promise<T> {
    const { page, close } = await openAsRole(browser, role);
    try {
      return await body(new AmendmentPage(page));
    } finally {
      await close();
    }
  }
}
