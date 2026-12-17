import { Browser, Locator, Page, TestInfo, expect } from '@playwright/test';
import { SubscriptionPage } from './SubscriptionPage';
import { ReviewAction, TransactionPage, escapeRe, textOf, toNumber } from './TransactionPage';
import { sampleFile } from '../helpers/sampleFiles';
import { pickMenuItem, scrollIntoView, typeInto } from '../helpers/flutter';
import { chosenCompany, pickCompany } from '../helpers/companyTypeAhead';
import { openAsRole, Role } from '../helpers/roles';
import { TxData } from '../helpers/transactionData';
import { blocked } from '../helpers/blocked';
import { anyDialog } from '../helpers/dialogs';

// Transactions > Add a transaction > Companies > Direct issue (user story TR-002, Jira STS-27), as built in Dev (2026-10-27).
// The form is drawn like the Subscription form (same dialog, same Flutter quirks), so this page reuses SubscriptionPage's
// helpers: unnamed text fields found by their order, values read under their label, type-ahead lists that only appear
// once the field loses the focus.
// How Dev works:
// - Save validates the form (messages under the fields, nothing is sent) or saves the direct issue with status
//   "Submitted" and returns to the Direct issue list. Since 2026-10-29 the certificate is printed BEFORE the approval:
//   the STO's list Actions > Print certificate(s) prints it (POST /api/certificates/print gives the certificate no.)
//   and that sends the direct issue to the approver (Pending 1st-Level Review); there is no Submit for approval any
//   more. The First Level Approver approves (Approved), then posts it (Actions > Post transaction -> Posted). A posted
//   direct issue offers Reprint certificate(s) (same dialog).
// - The reference no. is given on save: DIR-[6-digit sequence], e.g. DIR-000002 (confirmed by the tester 2026-10-27).
// - Out of scope for now (tester 2026-10-27): Reset, Stock Source, available treasury shares.
// - Supporting documents (one file, or Google Drive links) are optional on Save but Submit for approval needs at least one
//   (400 "Attach at least one supporting document or Google Drive link before submitting.", seen 2026-10-28). The rule
//   (tester 2026-11-26) is that documents are optional on every transaction, so that 400 is out of date; the cases still
//   attach one to reach approval. The issuance dates are optional.
// - Fully Paid Subscription needs a Source subscription (an approved, fully paid subscription of the company) before
//   issuance lines can be added (not seen working yet: the tester's company has none).

export type IssuanceKind = 'New' | 'Fully Paid Subscription';
export const ISSUANCE_KINDS: IssuanceKind[] = ['New', 'Fully Paid Subscription'];
export const ISSUANCE_DATES = ['DST payment date', 'Certificate issuance date', 'Meeting date'];
/** The reference no. of a direct issue (DIR-000002). */
export const DI_REFERENCE = /DIR-\d+/;
export const SUPPORTING_FILE = 'direct-issue-supporting.pdf';
export const DOCUMENTS = /^Documents to upload$/i;

export const DI_MESSAGES = {
  company: 'Choose a company',
  stockholder: 'Choose a stockholder',
  stockType: 'Choose a stock type',
  sharesPositive: 'Enter paid shares greater than zero',
  exceedsAvailable: 'Paid shares exceed the shares available for this stock type',
  created: 'The direct issue was created successfully.',
  submitted: 'The direct issue was submitted successfully.',
};

/** Status of a direct issue sent for approval, as the list shows it (Dev: "Pending 1st-Level Review"). */
export const PENDING = /Pending (for approval|1st-Level Review|first level)/i;

/** 27-Oct-2026, the date format of the direct issue details. */
export const detailsDate = (d = new Date()) => `${String(d.getDate()).padStart(2, '0')}-${d.toLocaleString('en-US', { month: 'short' })}-${d.getFullYear()}`;
/** Print / preview may open the PDF in a new tab: close it so the app keeps the focus. */
const closePopup = (p: Page) => { p.close().catch(() => undefined); };
const isoDate = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export interface IssuanceLine {
  stockholder: string;
  stockType: string;
  shares: number | string;
}

export class DirectIssuePage extends TransactionPage {
  /** The Subscription form's helpers for this Flutter dialog (fields by position, texts under labels, type-ahead, dates). */
  private readonly sub: SubscriptionPage;
  constructor(page: Page) {
    super(page);
    this.sub = new SubscriptionPage(page);
  }

  async openForm() {
    await this.openTypeForm('Direct issue', /^Issuance kind$/i, 'TR-002 / STS-27');
  }

  /** Transactions > Companies > Direct issue: the list of direct issues. */
  async openList() {
    await this.sub.openList();
    await this.page.getByRole('button', { name: /^Direct issue/ }).first().click();
    await this.page.waitForTimeout(2500);
  }

  // ------------------------------------------------------------ Shared Dev-form helpers (SubscriptionPage)

  get form() { return this.sub.form; }
  override screenText() { return this.sub.screenText(); }
  override type(field: Locator, text: string | number, leave = true) { return this.sub.type(field, text, leave); }
  override optionsOf(field: Locator) { return this.sub.optionsOf(field); }
  valueUnder(label: RegExp) { return this.sub.valueUnder(label); }
  controlUnder(label: RegExp, role: 'button' | 'textbox' = 'button') { return this.sub.controlUnder(label, role); }
  blur() { return this.sub.blur(); }
  pickDate(button: Locator, date = new Date()) { return this.sub.pickDate(button, date); }
  /** "Name (Code)" of the chosen company (see helpers/companyTypeAhead.chosenCompany). */
  companyText() { return chosenCompany(this.page, this.companyField); }
  expectMessage(text: string | RegExp, why: string) { return this.sub.expectMessage(text, why); }

  // ------------------------------------------------------------ Fields

  override get companyField() { return this.sub.companyField; }
  override get submitButton() { return this.form.getByRole('button', { name: 'Save', exact: true }); }
  get saveButton() { return this.submitButton; }
  override get remarks() { return this.form.getByRole('textbox').nth(1); }
  override get transactionDate() { return this.form.getByRole('button', { name: /^\d{4}-\d{2}-\d{2}$/ }).first(); }

  issuanceKind(kind: IssuanceKind) {
    const name = new RegExp(`^${escapeRe(kind)}`, 'i');
    return this.form.getByRole('group', { name }).getByRole('radio').or(this.form.getByRole('radio', { name })).first();
  }

  /** Picks the issuance kind; returns the fully paid subscriptions offered as its source (Fully Paid Subscription only). */
  async chooseKind(kind: IssuanceKind): Promise<unknown[]> {
    const sources = kind === 'New' ? null
      : this.page.waitForResponse((r) => /\/direct-issues\/fully-paid-subscriptions\?/.test(r.url()), { timeout: 10_000 }).then((r) => r.json(), () => []);
    await scrollIntoView(this.page, this.issuanceKind(kind));
    await this.issuanceKind(kind).click();
    await this.page.waitForTimeout(600);
    return (await sources) ?? [];
  }

  /**
   * Fully Paid Subscription: picks a Source subscription (one of the company's fully paid subscriptions; the issuance
   * lines can only be added after it). Blocks the case when the company has none.
   */
  async chooseSourceSubscription(company: string, sources: unknown[], subscriptionNo?: string) {
    if (!sources.length) blocked(`Needs a company with an approved, fully paid subscription to use as the Source subscription of a Fully Paid Subscription direct issue (${company} has none)`);
    await this.openSourceOptions();
    const option = subscriptionNo ? this.sourceOptions.filter({ hasText: new RegExp(`^${escapeRe(subscriptionNo)} `) }) : this.sourceOptions;
    await option.or(this.page.getByRole('menuitem')).first().click();
    await this.page.waitForTimeout(1500);
  }

  /** Source subscription (Fully Paid Subscription): a type-ahead text box since 2026-11-07 (a dropdown button before). */
  get sourceField() {
    return this.form.getByRole('textbox', { name: 'Select a fully paid subscription' })
      .or(this.form.getByRole('button', { name: /^Select a fully paid subscription/ })).first();
  }

  /** The Source subscription options: "00131 · Dela Rosa, Marco, 10191656 · 1,000" (subscription no. · stockholder · shares). */
  get sourceOptions() { return this.page.getByRole('button', { name: /^\d{3,}\s*·/ }); }

  /**
   * While the company has no fully paid subscription, Dev draws the Source subscription as a disabled (dashed, grey) box
   * with the placeholder as plain text: no text box or button to open (seen 2026-11-25, run #111).
   */
  get sourceFieldDisabled() { return this.form.getByText('Select a fully paid subscription', { exact: true }); }

  /**
   * Focuses the Source subscription field (typing `text` in it, default nothing) and returns the options it lists. Dev
   * does not filter the list by the typed text (seen 2026-11-07): it always shows every fully paid subscription.
   * Returns no options when the field is disabled because the company has none.
   */
  async openSourceOptions(text = ''): Promise<string[]> {
    await this.sourceField.or(this.sourceFieldDisabled).first().waitFor({ timeout: 15_000 });
    if (!(await this.sourceField.count()) && await this.sourceFieldDisabled.isVisible()) return [];
    for (let i = 0; i < 3; i++) {
      if ((i || !text) && await this.sourceOptions.first().isVisible().catch(() => false)) break;
      await this.type(this.sourceField, text, false); // a plain click does not always give the Flutter field the focus
      await this.sourceOptions.first().waitFor({ timeout: 4000 }).catch(() => undefined);
    }
    return this.sourceOptions.evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()));
  }

  // Issuance line i: Stockholder and Paid shares are the text fields after Company and Remarks, two per line.
  stockholder(i: number) { return this.form.getByRole('textbox').nth(2 + 2 * i); }
  paidShares(i: number) { return this.form.getByRole('textbox').nth(3 + 2 * i); }
  get addIssuanceButton() { return this.form.getByRole('button', { name: 'Add another issuance' }); }
  /** "2 issuances" under the lines. */
  get issuanceCount() { return this.form.getByText(/^\d+ issuances?$/).first(); }
  async lineCount() { return toNumber((await this.issuanceCount.textContent()) ?? '0'); }

  /** Control i of a column of the Issuances table (same left edge as the column header, below it). */
  async inColumn(header: RegExp, role: 'button' | 'textbox', i = 0): Promise<Locator> {
    const head = this.form.getByText(header).first();
    await scrollIntoView(this.page, head);
    const hb = (await head.boundingBox())!;
    const all = this.form.getByRole(role);
    const boxes = await all.evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return [r.x, r.y]; }));
    const hits = boxes.map(([x, y], n) => ({ x, y, n })).filter(({ x, y }) => y > hb.y && Math.abs(x - hb.x) < 40).sort((a, b) => a.y - b.y);
    if (!hits[i]) throw new Error(`No ${role} ${i + 1} under the "${header.source}" column`);
    return all.nth(hits[i].n);
  }

  lineStockType(i: number) { return this.inColumn(/^STOCK TYPE$/, 'button', i); }

  /**
   * Types in a type-ahead field and picks the suggestion that contains match (the last one: earlier lines can keep their
   * old suggestion list).
   */
  private async typeAhead(field: Locator, text: string, match = text) {
    const option = this.page.getByRole('button', { name: new RegExp(escapeRe(match), 'i') }).last();
    await this.type(field, text, false); // Tab would close the suggestions
    for (let i = 0; i < 4 && !(await option.isVisible().catch(() => false)); i++) {
      await this.page.waitForTimeout(1200);
      if (i >= 1) await this.blur(); // the list appears once the field loses the focus
    }
    await option.click();
    await this.page.waitForTimeout(1500);
    await this.blur();
  }

  async addIssuance() {
    await scrollIntoView(this.page, this.addIssuanceButton);
    await this.addIssuanceButton.click();
    await this.page.waitForTimeout(800);
  }

  async chooseLineStockType(i: number, name: string) {
    // A line added later can ignore the first click on its dropdown while the stockholder pick settles: click again.
    for (let n = 0; n < 3; n++) {
      const field = await this.lineStockType(i);
      await scrollIntoView(this.page, field);
      await field.click();
      if (await this.page.getByRole('menu').last().waitFor({ timeout: 4000 }).then(() => true, () => false)) break;
      await this.blur();
      await this.page.waitForTimeout(2000);
    }
    await pickMenuItem(this.page, new RegExp(`^${escapeRe(name)}$`, 'i'));
    await this.page.waitForTimeout(1500);
  }

  async lineStockTypeOptions(i = 0) {
    for (let n = 0; ; n++) {
      const names = await this.optionsOf(await this.lineStockType(i));
      if (names.length || n >= 2) return names;
      await this.page.waitForTimeout(2000);
    }
  }

  /**
   * Company: types `typed` (default: the whole code or name) and picks the company that matches `company`. Typed with
   * Flutter semantics off since Dev 2026-11-23 (see helpers/companyTypeAhead): call it right after openForm().
   */
  override async chooseCompany(company: string, typed = company) {
    await pickCompany({ page: this.page, addTransaction: this.addTransaction, chip: this.typeOption('Direct issue'), companyField: this.companyField, blur: () => this.blur() }, 'Direct issue', company, typed);
  }

  /** Stockholder of line i: types `typed` (default: the whole code or name) and picks the one that matches `stockholder`. */
  async pickStockholder(i: number, stockholder: string, typed = stockholder) { await this.typeAhead(this.stockholder(i), typed, stockholder); }

  /** Fills issuance line i (adds the line first when needed): stockholder first, then stock type and paid shares. */
  async fillLine(i: number, line: IssuanceLine) {
    if ((await this.lineCount()) <= i) await this.addIssuance();
    await this.pickStockholder(i, line.stockholder);
    await this.chooseLineStockType(i, line.stockType);
    await this.type(this.paidShares(i), line.shares);
  }

  /** The par value line 0 shows (filled in a moment after the stock type is chosen). */
  async parValueText() {
    let v = '';
    for (let i = 0; i < 6 && !/\d/.test(v); i++) {
      v = await this.valueUnder(/^PAR VALUE$/);
      if (!/\d/.test(v)) {
        await this.blur(); // the value is drawn once the stock type dropdown has lost the focus
        await this.page.waitForTimeout(800);
      }
    }
    return /\d/.test(v) ? v : '';
  }

  /** The AVAILABLE SHARES block: "Common 942,360" per stock type (available authorized shares; NaN when not shown). */
  async available(stockType: string): Promise<{ authorized: number; text: string }> {
    // The figures load after the company is chosen and can change once more (run 130: 994,500 read, then 993,500 shown):
    // read until two readings 2.5 s apart agree.
    let last = await this.availableNow(stockType);
    for (let i = 0; i < 6; i++) {
      await this.page.waitForTimeout(2500);
      const now = await this.availableNow(stockType);
      if (!Number.isNaN(now.authorized) && now.authorized === last.authorized) return now;
      last = now;
    }
    return last;
  }

  private async availableNow(stockType: string): Promise<{ authorized: number; text: string }> {
    const lines = (await this.screenText()).split('\n');
    const from = lines.findIndex((l) => /^AVAILABLE SHARES$/i.test(l));
    const to = lines.findIndex((l, n) => n > from && /^Issuance dates$/i.test(l));
    const block = lines.slice(from, to > from ? to : from + 8).join('\n');
    const m = block.match(new RegExp(`^${escapeRe(stockType)}\\s+([\\d,]+)$`, 'im'));
    return { authorized: m ? toNumber(m[1]) : NaN, text: block };
  }

  // ------------------------------------------------------------ Dates, documents

  async issuanceDate(name: string) { return this.controlUnder(new RegExp(`^${escapeRe(name)}$`, 'i')); }

  async fillIssuanceDates(date = new Date()) {
    for (const name of ISSUANCE_DATES) await this.pickDate(await this.issuanceDate(name), date);
  }

  /** Picks the transaction date; returns it as the form shows it (YYYY-MM-DD). */
  override async setTransactionDate(date = new Date()) {
    await this.pickDate(this.transactionDate, date);
    return isoDate(date);
  }

  /** True when clicking the field opens the date picker (the form is a dialog itself, so look for the picker's own controls). */
  override async opensDatePicker(field: Locator) {
    await scrollIntoView(this.page, field);
    await field.click();
    const picker = this.page.getByRole('button', { name: 'Switch to input' });
    const shown = await picker.isVisible({ timeout: 3000 }).catch(() => false);
    if (shown) await this.page.getByRole('dialog').last().getByRole('button', { name: 'Cancel' }).click();
    await this.page.waitForTimeout(400);
    return shown;
  }

  get attachButton() { return this.form.getByRole('button', { name: 'Attach file' }); }
  get driveLinkButton() { return this.form.getByRole('button', { name: 'Add Google Drive link' }); }

  supportingFile(page: Page, testInfo: TestInfo) { return sampleFile(page, testInfo, 'pdf', SUPPORTING_FILE); }

  async attachDocument(testInfo: TestInfo) {
    await scrollIntoView(this.page, this.attachButton);
    const chooser = this.page.waitForEvent('filechooser');
    await this.attachButton.click();
    await (await chooser).setFiles(await this.supportingFile(this.page, testInfo));
    await this.page.waitForTimeout(1500);
  }

  /** Removes the last document of Documents to upload. */
  override async removeAttachment() {
    const removes = this.form.getByRole('button', { name: 'Remove' });
    await scrollIntoView(this.page, removes.last());
    await removes.last().click();
    await this.page.waitForTimeout(1000);
  }

  async addDriveLink(url: string) {
    await scrollIntoView(this.page, this.driveLinkButton);
    await this.driveLinkButton.click();
    await this.page.waitForTimeout(800);
    await this.type(this.form.getByRole('textbox', { name: 'https://' }), url, false);
    await this.driveLinkButton.last().click();
    await this.page.waitForTimeout(1000);
  }

  // ------------------------------------------------------------ Whole flows

  /** Opens the form and fills a complete one-line direct issue (not saved). */
  async prepare(testInfo: TestInfo, d: TxData, opts: { kind?: IssuanceKind; shares?: number; stockholder?: string; remarks?: string; stockType?: string; document?: boolean; source?: string } = {}) {
    await this.openForm();
    await this.chooseCompany(d.company);
    if (opts.remarks) await this.type(this.remarks, opts.remarks);
    const sources = await this.chooseKind(opts.kind ?? 'New');
    if (opts.kind === 'Fully Paid Subscription') {
      // Since 2026-11-07 the source fills the issuance line itself (its stockholder, stock type and all its shares).
      await this.chooseSourceSubscription(d.company, sources, opts.source);
      if ((await this.lineCount()) < 1) await this.fillLine(0, { stockholder: opts.stockholder ?? d.stockholders[0], stockType: opts.stockType ?? d.stockType, shares: opts.shares ?? 100 });
    } else await this.fillLine(0, { stockholder: opts.stockholder ?? d.stockholders[0], stockType: opts.stockType ?? d.stockType, shares: opts.shares ?? 100 });
    await this.fillIssuanceDates();
    if (opts.document !== false) await this.attachDocument(testInfo);
  }

  /** Saves the form (status Submitted); returns the reference no., the success message and the save reply. */
  async save() {
    const saved = this.page.waitForResponse((r) => r.request().method() === 'POST' && /\/api\/transactions\/direct-issues$/.test(r.url()), { timeout: 15_000 }).catch(() => null);
    // The toast only shows for a few seconds: watch for it from the click on.
    const toast = this.page.getByRole('button', { name: /direct issue was created successfully/i }).first();
    const shown = toast.waitFor({ timeout: 20_000 }).then(() => textOf(toast), () => '');
    const { ref, message } = await this.submit(DI_REFERENCE);
    const body = (await (await saved)?.json().catch(() => null)) ?? {};
    return { ref, message: (await shown) || message, body };
  }

  /**
   * Sends a saved direct issue to the First Level Approver: since 2026-10-29 that is printing its certificate (there is no
   * Submit for approval any more). Returns the certificate no. and the status the list shows afterwards.
   */
  async submitForApproval(ref: string) {
    const certificate = await this.printCertificate(ref);
    const status = await this.rowText(ref);
    expect(status, `${ref} goes to the approver once printed`).toMatch(PENDING);
    return { certificate, status };
  }

  /** Saves a one-line direct issue and prints it, which submits it for approval (unless draft); returns its reference no. etc. */
  async create(testInfo: TestInfo, d: TxData, opts: Parameters<DirectIssuePage['prepare']>[2] & { draft?: boolean } = {}) {
    await this.prepare(testInfo, d, opts);
    const { ref, message, body } = await this.save();
    const { certificate } = opts.draft ? { certificate: '' } : await this.submitForApproval(ref);
    return { ref, message, body, certificate };
  }

  override async rowText(ref: string) {
    await this.openList();
    return super.rowText(ref);
  }

  override async detailsText(ref: string) {
    await this.openList();
    await this.openDetails(ref);
    return textOf(this.detailsView);
  }

  async cancel() {
    await this.cancelButton.click();
    const discard = anyDialog(this.page).getByRole('button', { name: 'Discard' });
    if (await discard.isVisible({ timeout: 2000 }).catch(() => false)) await discard.click();
    await this.page.waitForTimeout(1000);
  }

  /**
   * Whether Issuance kind Fully paid subscription offers the subscription (SUB- reference) as a Source subscription, read
   * from the list the form loads; the form is cancelled. Only approved, fully paid subscriptions are offered (Dev 2026-11-26).
   */
  async offersSource(company: string, ref: string) {
    await this.openForm();
    await this.chooseCompany(company);
    const sources = (await this.chooseKind('Fully Paid Subscription')) as Array<{ refNumber?: string }>;
    await this.cancel().catch(() => undefined);
    return sources.some((s) => s.refNumber === ref);
  }

  /** A direct issue printed (so submitted) and approved by the First Level Approver (Approved, ready for posting). */
  static async approved(page: Page, browser: Browser, testInfo: TestInfo, d: TxData, opts: Parameters<DirectIssuePage['prepare']>[2] = {}, approver: Role = 'firstApprover') {
    const dp = new DirectIssuePage(page);
    const { ref, certificate } = await dp.create(testInfo, d, opts);
    await DirectIssuePage.reviewAs(browser, approver, ref, 'Approve', 'Approved for testing');
    expect(await dp.rowText(ref), `${ref} is Approved after the first level approval`).toMatch(/Approved/i);
    return { dp, ref, certificate };
  }

  // ------------------------------------------------------------ Printing and posting (Dev 2026-10-29: print, approve, post)

  /** Opens the list page that shows ref (newest first, 20 per page: pages with Next). */
  async findInList(ref: string) {
    await this.openList();
    for (let p = 0; p < 20 && !(await this.listRow(ref).count()); p++) {
      await this.page.getByRole('button', { name: 'Next', exact: true }).click();
      await this.page.waitForTimeout(2000);
    }
    await expect(this.listRow(ref), `${ref} in the Direct issue list`).toBeVisible({ timeout: 20_000 });
  }

  /** Opens the row's Actions menu and returns the item, or null when the menu does not offer it (the menu is slow: waits for View). */
  async rowAction(ref: string, name: string | RegExp) {
    const item = this.page.getByRole('menuitem', { name });
    for (let attempt = 0; attempt < 2 && !(await item.isVisible().catch(() => false)); attempt++) {
      if (attempt) await this.page.keyboard.press('Escape');
      await this.listRow(ref).getByRole('button', { name: 'Actions' }).click();
      await this.page.getByRole('menuitem', { name: 'View' }).waitFor({ timeout: 5000 }).catch(() => undefined);
      await this.page.waitForTimeout(800);
    }
    if (await item.isVisible().catch(() => false)) return item;
    await this.page.keyboard.press('Escape');
    return null;
  }

  /**
   * The Print certificate dialog (seen 2026-10-29): Certificate information (Company name, Certificate no. "—" until
   * printed, Stockholder name, No. of issued shares; all read-only), Print option (Pre-printed form | System template,
   * the default), Signatories (President and Corporate Secretary filled in from the company's officers, up to 4 with Add
   * signatory), Cancel / Preview / Print.
   */
  get printDialog() { return anyDialog(this.page).last(); }
  printOption(option: 'Pre-printed form' | 'System template') {
    return this.printDialog.getByRole('group', { name: new RegExp(`^${escapeRe(option)}`) }).getByRole('radio');
  }

  /** Opens Print certificate(s) (Submitted) or Reprint certificate(s) (Posted) of a direct issue; fails when it is not offered. */
  async openPrint(ref: string, reprint = false) {
    await this.findInList(ref);
    const item = await this.rowAction(ref, reprint ? /^Reprint certificate/ : /^Print certificate/);
    expect(item, `${ref}: Actions > ${reprint ? 'Reprint' : 'Print'} certificate(s)`).toBeTruthy();
    await item!.click();
    await expect(this.printOption('System template'), 'the Print certificate dialog').toBeVisible({ timeout: 15_000 });
  }

  /**
   * Prints the certificate of a saved (Submitted) direct issue as the User, which also sends it for approval: Actions >
   * Print certificate(s), print option (System template by default), the officers the dialog fills in, Print. Returns
   * the certificate no. of the print reply. The dialog stays open after printing (Print disabled): it is closed here.
   */
  async printCertificate(ref: string, opts: { option?: 'Pre-printed form' | 'System template'; reprint?: boolean } = {}) {
    return (await this.printCertificates(ref, opts))[0];
  }

  /** printCertificate for a direct issue with several issuance lines: every certificate no. of the print reply. */
  async printCertificates(ref: string, opts: { option?: 'Pre-printed form' | 'System template'; reprint?: boolean } = {}) {
    await this.openPrint(ref, opts.reprint);
    if (opts.option) await this.printOption(opts.option).click();
    const printed = this.page.waitForResponse((r) => r.request().method() === 'POST' && /\/api\/certificates\/print$/.test(r.url()), { timeout: 45_000 });
    this.page.on('popup', closePopup);
    // Dev 2026-11-20: the dialog offers only Cancel / Preview; Preview opens "Certificate preview" with Print Certificate.
    const printButton = this.page.getByRole('button', { name: /^Print( certificates?)?$/i }).last();
    if (!(await printButton.isVisible().catch(() => false))) {
      await this.printDialog.getByRole('button', { name: 'Preview', exact: true }).click();
      await expect(printButton, `${ref}: Print after Preview`).toBeEnabled({ timeout: 30_000 });
      await this.page.waitForTimeout(1000);
    }
    await printButton.click();
    const res = await printed.finally(() => this.page.off('popup', closePopup));
    expect(res.status(), `printing ${ref}: ${(await res.text().catch(() => '')).slice(0, 300)}`).toBeLessThan(300);
    const body = (await res.json()) as Array<{ number: string }>;
    expect(body[0]?.number, `${ref}: certificate number in the print reply`).toBeTruthy();
    for (let i = 0; i < 3 && (await anyDialog(this.page).count()); i++) {
      await this.printDialog.getByRole('button', { name: 'Close', exact: true }).click({ timeout: 3000 }).catch(() => this.page.keyboard.press('Escape'));
      await this.page.waitForTimeout(800);
    }
    await this.page.waitForTimeout(1000);
    return body.map((c) => String(c.number));
  }

  /**
   * Corrects a Returned direct issue (seen 2026-11-05): Actions > Edit opens the form (company and issuance kind
   * read-only), the remarks are replaced and Save sends PUT /transactions/direct-issues/<ref>; the status stays Returned
   * until the encoder clicks Submit for approval on the transaction page. Returns the save reply.
   */
  async correct(ref: string, remarks: string) {
    await this.findInList(ref);
    const item = await this.rowAction(ref, 'Edit');
    expect(item, `${ref}: Actions > Edit`).toBeTruthy();
    await item!.click();
    await expect(this.saveButton, `${ref}: the edit form`).toBeVisible({ timeout: 15_000 });
    // In the edit form the company is plain text, so Remarks is the first text field.
    await this.type(this.form.getByRole('textbox').first(), remarks);
    const saved = this.page.waitForResponse((r) => r.request().method() === 'PUT' && r.url().endsWith(`/direct-issues/${ref}`), { timeout: 20_000 });
    await this.saveButton.click();
    const res = await saved;
    expect(res.status(), `saving the correction of ${ref}: ${(await res.text().catch(() => '')).slice(0, 300)}`).toBeLessThan(300);
    await this.page.waitForTimeout(1500);
    return (await res.json().catch(() => ({}))) as { status?: string; remarks?: string };
  }

  /** Posts a printed direct issue (Actions > Post transaction; the 1st Level Approver's action). */
  async postTransaction(ref: string) {
    await this.findInList(ref);
    if (/Posted/.test(await textOf(this.listRow(ref)))) return;
    const item = await this.rowAction(ref, 'Post transaction');
    expect(item, `${ref}: Actions > Post transaction`).toBeTruthy();
    const posted = this.page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith(`/transactions/${ref}/mark-printed`), { timeout: 20_000 });
    await item!.click();
    const confirm = anyDialog(this.page).getByRole('button', { name: /^(Post|Confirm|Yes)/i }).last();
    if (await confirm.isVisible({ timeout: 2000 }).catch(() => false)) await confirm.click();
    const res = await posted;
    expect(res.status(), `posting ${ref}: ${(await res.text().catch(() => '')).slice(0, 300)}`).toBeLessThan(300);
  }

  /**
   * A posted certificate: direct issue printed (User), approved and posted (1st Level Approver).
   * Returns the direct issue ref and the certificate no.
   */
  static async posted(page: Page, browser: Browser, testInfo: TestInfo, d: TxData, opts: Parameters<DirectIssuePage['prepare']>[2] = {}) {
    const { dp, ref, certificate } = await DirectIssuePage.approved(page, browser, testInfo, d, opts);
    await DirectIssuePage.asRole(browser, 'firstApprover', (approver) => approver.postTransaction(ref));
    return { dp, ref, certificate };
  }

  /** Signs in as a role, opens the Direct issue list and runs body. */
  static async asRole<T>(browser: Browser, role: Role, body: (dp: DirectIssuePage) => Promise<T>): Promise<T> {
    const { page, close } = await openAsRole(browser, role);
    try {
      const dp = new DirectIssuePage(page);
      await dp.openList();
      return await body(dp);
    } finally {
      await close();
    }
  }

  static reviewAs(browser: Browser, role: Role, ref: string, action: ReviewAction, remarks = '') {
    return DirectIssuePage.asRole(browser, role, (dp) => dp.review(ref, action, remarks));
  }

  // ------------------------------------------------------------ Direct issue list search

  async filterList(company: string, stockType: string) {
    const box = this.page.getByRole('textbox', { name: 'Type company code or name' });
    await typeInto(this.page, box, company);
    await this.page.waitForTimeout(1500);
    const option = this.page.getByRole('button', { name: new RegExp(`\\(${escapeRe(company)}\\)|^${escapeRe(company)}`, 'i') }).last();
    if (await option.isVisible().catch(() => false)) await option.click();
    await this.page.getByRole('button', { name: 'All types' }).click();
    await pickMenuItem(this.page, new RegExp(`^${escapeRe(stockType)}$`, 'i'));
    await this.page.getByRole('button', { name: 'Search', exact: true }).click();
    await this.page.waitForTimeout(2500);
  }

  async listRowsText() {
    return this.page.getByRole('row').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()).filter(Boolean));
  }

  async columnHeaders() {
    return this.page.getByRole('columnheader').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()));
  }
}
