import { Browser, Locator, Page, TestInfo, expect } from '@playwright/test';
import { SubscriptionPage } from './SubscriptionPage';
import { TransactionPage, escapeRe, textOf, toNumber } from './TransactionPage';
import { sampleFile } from '../helpers/sampleFiles';
import { enableFlutterSemantics, gotoWithRetry, scrollIntoView } from '../helpers/flutter';
import { openAsRole, Role } from '../helpers/roles';
import { chosenCompany, pickCompany } from '../helpers/companyTypeAhead';
import { anyDialog } from '../helpers/dialogs';

// Transactions > Add a transaction > Companies > Transfer (user story TR-003, Jira STS-28), as built in Dev (seen
// 2026-10-29). The form is drawn like the Subscription / Direct issue forms (same dialog and Flutter quirks), so this
// page reuses SubscriptionPage's helpers: unnamed text fields found by their order, values read under their label,
// type-ahead lists that only appear once the field loses the focus.
// How Dev works:
// - Common details: Company (type-ahead), Transaction date (yyyy-mm-dd button), Request reference (SRF no.), Stock type
//   (dropdown of the company's share records), Par value (read-only text), Remarks. Transfer kind: four cards (Sale is
//   chosen by default); the chosen card is only drawn differently (Flutter exposes no checked state).
// - Source certificates: a Certificate number is looked up when the field loses the focus (exact number, posted
//   certificates of the company + stock type only); the row then shows the transferor "Name (code)" and Shares on cert.
//   Shares to transfer only takes input when clicked at its position. Balance: "900 → balance cert" or "—".
// - Transferees: type-ahead stockholder and Shares received per line; the balance is listed under them as "Balance
//   reissued to transferor" and saved as an extra transferee line of the transferor. With more than one source certificate
//   only one transferee is allowed and Shares received is calculated.
// - Save validates (messages under the fields, nothing is sent) or saves the transfer: TRF-[6 digits], status Submitted,
//   back on Transactions > Companies > Transfer. Actions > Print certificate(s) (needs a supporting document) prints the new
//   certificates and sends the transfer for approval (Pending 1st-Level Review). 1st Level Approver: Endorse; 2nd Level
//   Approver: Approve (status Approved); 1st Level Approver: "Mark printed → post" on the transaction page (Posted).
//   "Submit for approval" on the transaction page skips printing, and such a transfer can never be posted (409
//   transfer:certificate_not_printed).

export type TransferKind = 'Sale' | 'Assignment' | 'Donation' | 'Change of nominee';
/** The description under each Transfer kind card in Dev. */
export const TRANSFER_KIND_DESCRIPTION: Record<TransferKind, string> = {
  Sale: 'Deed of sale',
  Assignment: 'Deed of assignment',
  Donation: 'Deed of donation',
  'Change of nominee': 'Director qualifying shares',
};
/** The deed each kind needs per TR-003 AC9 (Change of nominee: not defined yet, TR-003 open point). */
export const DEED: Record<TransferKind, RegExp> = {
  Sale: /Deed of sale/i,
  Assignment: /Deed of assignment/i,
  Donation: /Deed of donation/i,
  'Change of nominee': /Deed|Secretary'?s certificate|Board resolution|nominee/i,
};
/** Transaction type chips of "Add a company transaction" in Dev. */
export const DEV_TRANSACTION_TYPES = ['Subscription', 'Direct issue', 'Transfer', 'Replacement', 'Redemption', 'Amendment'];
export const TRANSFER_SECTIONS = ['Common details', 'Transfer kind', 'Source certificates', 'Transferees', 'Documents to upload'];
export const TRANSFER_MESSAGES = {
  company: 'Choose a company',
  noSource: 'Add at least one source certificate',
  noTransferee: 'Add at least one transferee',
  exceedsCert: "Shares to transfer can't exceed shares on the certificate.",
  sharesPositive: 'Enter a share count of at least 1',
  notPosted: 'No posted certificates match that number.',
  /** "Total shares received (60) must equal shares to transfer (100)." */
  allocation: /Total shares received \(([\d,-]+)\) must equal shares to transfer \(([\d,]+)\)\./,
  transferorAsTransferee: 'A transferor cannot be selected as a transferee.',
  multipleCertificates: 'Multiple certificates go to one stockholder. Shares received are calculated automatically.',
  balanceLine: 'Balance reissued to transferor',
};
export const TRANSFER_REFERENCE = /TRF-\d+/;
export const DEED_FILE = 'deed-of-transfer.pdf';
/** Statuses as the Transfer list shows them. */
export const TRANSFER_STATUS = {
  saved: /Submitted/,
  pending: /Pending 1st-Level Review/,
  pendingSecond: /Pending Final Approval/,
  approved: /Approved/,
  posted: /Posted/,
};
/** Source certificate table columns. */
const SOURCE_COLUMNS = { 'Certificate No.': 0, Stockholder: 1, 'Shares on cert': 2, 'Shares to transfer': 3, Balance: 4 } as const;

export class TransferPage extends TransactionPage {
  /** The Subscription form's helpers for this Flutter dialog (fields by position, texts under labels, type-ahead, dates). */
  private readonly sub: SubscriptionPage;
  constructor(page: Page) {
    super(page);
    this.sub = new SubscriptionPage(page);
  }

  async openForm() {
    await this.openTypeForm('Transfer', /^Transfer kind$/i, 'TR-003 / STS-28');
  }

  /** Transactions > Companies > Transfer: the list of transfers. */
  async openList() {
    await this.sub.openList();
    await this.page.getByRole('button', { name: /^Transfer/ }).first().click();
    await this.page.waitForTimeout(2500);
  }

  // ------------------------------------------------------------ Shared Dev-form helpers (SubscriptionPage)

  get form() { return this.sub.form; }
  override screenText() { return this.sub.screenText(); }
  override type(field: Locator, text: string | number, leave = true) { return this.sub.type(field, text, leave); }
  override optionsOf(field: Locator) { return this.sub.optionsOf(field); }
  valueUnder(label: RegExp) { return this.sub.valueUnder(label); }
  blur() { return this.sub.blur(); }

  /** Clicks a field (or the table cell holding it) at its position, replaces its text and leaves it with Tab. */
  async typeAt(field: Locator, text: string | number) {
    await scrollIntoView(this.page, field);
    const b = (await field.boundingBox())!;
    await this.page.mouse.click(b.x + b.width / 2, b.y + Math.min(20, b.height / 2));
    await this.page.waitForTimeout(400);
    await this.page.keyboard.press('Control+A');
    await this.page.keyboard.type(String(text), { delay: 40 });
    await this.page.keyboard.press('Tab');
    await this.page.waitForTimeout(1000);
  }

  /** Types in a type-ahead field and picks the suggestion that matches (the list appears once the field loses the focus). */
  private async typeAhead(field: Locator, text: string, match = text) {
    const option = this.page.getByRole('button', { name: new RegExp(escapeRe(match), 'i') }).last();
    await this.type(field, text, false);
    for (let i = 0; i < 4 && !(await option.isVisible().catch(() => false)); i++) {
      await this.page.waitForTimeout(1200);
      if (i >= 1) await this.blur();
    }
    await option.click();
    await this.page.waitForTimeout(1500);
    await this.blur();
  }

  // ------------------------------------------------------------ Common details

  override get companyField() { return this.form.getByRole('textbox').nth(0); }
  override get srfNo() { return this.form.getByRole('textbox').nth(1); }
  override get remarks() { return this.form.getByRole('textbox').nth(2); }
  override get transactionDate() { return this.form.getByRole('button', { name: /^\d{4}-\d{2}-\d{2}$/ }).first(); }
  override get submitButton() { return this.form.getByRole('button', { name: 'Save', exact: true }); }
  get saveButton() { return this.submitButton; }

  /** Typed with Flutter semantics off since Dev 2026-11-23 (see helpers/companyTypeAhead): call it right after openForm(). */
  override async chooseCompany(company: string) {
    await pickCompany({ page: this.page, addTransaction: this.addTransaction, chip: this.typeOption('Transfer'), companyField: this.companyField, blur: () => this.blur() }, 'Transfer', company);
  }
  companyText() { return chosenCompany(this.page, this.companyField); }
  override async chooseStockType(name: string) {
    await this.choose(await this.sub.stockTypeButton(), new RegExp(`^${escapeRe(name)}$`, 'i'));
    await this.page.waitForTimeout(1500);
  }
  override stockTypeOptions() { return this.sub.stockTypeOptions(); }
  /** The read-only Par value ("1.00"; "—" before a stock type is chosen). */
  parValueText() { return this.valueUnder(/^Par value$/i); }
  override setTransactionDate(date = new Date()) { return this.sub.pickDate(this.transactionDate, date).then(() => ''); }
  override async transactionDateText() { return textOf(this.transactionDate); }

  // ------------------------------------------------------------ Transfer kind

  transferKind(kind: TransferKind) { return this.form.getByRole('button', { name: new RegExp(`^${escapeRe(kind)}\\b`) }).first(); }

  async chooseKind(kind: TransferKind) {
    await scrollIntoView(this.page, this.transferKind(kind));
    await this.transferKind(kind).click();
    await this.page.waitForTimeout(600);
  }

  /** Images of the four kind cards (the chosen card is only drawn differently). */
  async kindImages() {
    const shots = {} as Record<TransferKind, Buffer>;
    for (const kind of Object.keys(TRANSFER_KIND_DESCRIPTION) as TransferKind[]) {
      await scrollIntoView(this.page, this.transferKind(kind));
      shots[kind] = await this.transferKind(kind).screenshot();
    }
    return shots;
  }

  // ------------------------------------------------------------ Source certificates

  /** Dev 2026-11-24: the certificate no. box has no name any more; the rows are the ones with Remove in the SHARES ON CERT table. */
  get sourceTable() { return this.form.getByRole('table').filter({ hasText: /SHARES ON CERT/i }); }
  get sourceRows() { return this.sourceTable.getByRole('row').filter({ has: this.page.getByRole('button', { name: 'Remove' }) }); }
  sourceRow(i: number) { return this.sourceRows.nth(i); }
  certificateInput(i: number) { return this.sourceRow(i).getByRole('cell').nth(SOURCE_COLUMNS['Certificate No.']).getByRole('textbox'); }
  /** The Shares to transfer cell of source row i (its field only takes input when clicked at its position). */
  sharesToTransfer(i: number) { return this.sourceRow(i).getByRole('cell').nth(SOURCE_COLUMNS['Shares to transfer']); }
  get addSourceButton() { return this.form.getByRole('button', { name: 'Add source certificate' }); }

  async addSource() {
    await scrollIntoView(this.page, this.addSourceButton);
    await this.addSourceButton.click();
    await this.page.waitForTimeout(800);
  }

  /**
   * Enters the certificate no. in source row i (adds the row first when needed) and picks it. Dev (2026-11-07): typing
   * searches (q=<no>) and the suggestions "<no> · <holder>" only show once a click elsewhere takes the focus; the row is
   * only filled by picking one. A certificate that is not offered leaves the row empty.
   */
  async enterCertificate(i: number, certificateNo: string) {
    if ((await this.sourceRows.count()) <= i) await this.addSource();
    const q = encodeURIComponent(certificateNo);
    const looked = this.page.waitForResponse((r) => new RegExp(`/transfers/certificates\\?.*q=${q}(&|$)`).test(r.url()), { timeout: 15_000 }).catch(() => null);
    const input = this.certificateInput(i);
    await scrollIntoView(this.page, input);
    const b = (await input.boundingBox())!;
    await this.page.mouse.click(b.x + b.width / 3, b.y + b.height / 2);
    await this.page.waitForTimeout(400);
    await this.page.keyboard.press('Control+A');
    await this.page.keyboard.type(certificateNo, { delay: 40 });
    await looked;
    await this.page.waitForTimeout(800);
    // "1 · <holder>" before; "Cert #1 (1000 sh) <code> · <holder>" shown at once since Dev 2026-11-24.
    const option = this.page.getByRole('button', { name: new RegExp(`^(Cert #)?${escapeRe(certificateNo)}\\b.* · `) }).first();
    const dialog = (await this.form.boundingBox())!;
    for (let attempt = 0; attempt < 3 && !(await option.isVisible().catch(() => false)); attempt++) {
      await this.page.mouse.click(dialog.x + dialog.width / 2, dialog.y + 50); // the dialog's header: nothing to click there
      await this.page.waitForTimeout(1500);
    }
    if (await option.isVisible().catch(() => false)) await option.click();
    await this.page.waitForTimeout(1500);
  }

  async removeSource(i: number) {
    await this.sourceRow(i).getByRole('button', { name: 'Remove' }).click();
    await this.page.waitForTimeout(800);
  }

  /** The text of a column of source row i ("Dela Rosa, Marco (1028100801)", "1,000", "900 → balance cert", "—"). */
  async sourceCell(i: number, column: keyof typeof SOURCE_COLUMNS) {
    return (await this.sourceRow(i).getByRole('cell').nth(SOURCE_COLUMNS[column]).innerText()).replace(/\s+/g, ' ').trim();
  }

  async sharesOnCert(i: number) { return toNumber(await this.sourceCell(i, 'Shares on cert')); }

  async setSharesToTransfer(i: number, n: number) { await this.typeAt(this.sharesToTransfer(i), n); }

  /** Adds source certificate i with its shares to transfer; returns its shares on cert and the shares used. */
  async addSourceCertificate(i: number, certificateNo: string, transfer: (onCert: number) => number) {
    await this.enterCertificate(i, certificateNo);
    const onCert = await this.sharesOnCert(i);
    expect(onCert, `Shares on cert of ${certificateNo} (a posted certificate of the company and stock type)`).toBeGreaterThan(0);
    const n = transfer(onCert);
    await this.setSharesToTransfer(i, n);
    return { onCert, transfer: n };
  }

  /** "Total to transfer 1,000" */
  async totalToTransfer() {
    const line = (await this.screenText()).split('\n').find((l) => /^Total to transfer /.test(l)) ?? '';
    return toNumber(line.replace(/^Total to transfer /, ''));
  }

  // ------------------------------------------------------------ Transferees

  get transfereeRows() { return this.form.getByRole('row').filter({ hasText: 'Assigned at printing' }); }
  transfereeRow(i: number) { return this.transfereeRows.nth(i); }
  transfereeField(i: number) { return this.transfereeRow(i).getByRole('textbox').first(); }
  sharesReceived(i: number) { return this.transfereeRow(i).getByRole('textbox').nth(1); }
  get addTransfereeButton() { return this.form.getByRole('button', { name: 'Add transferee' }); }

  /** Fills transferee line i (adds the line first when needed): stockholder, then Shares received. */
  async addTransferee(i: number, stockholder: string, received?: number) {
    if ((await this.transfereeRows.count()) <= i) {
      await scrollIntoView(this.page, this.addTransfereeButton);
      await this.addTransfereeButton.click();
      await this.page.waitForTimeout(800);
    }
    await this.typeAhead(this.transfereeField(i), stockholder);
    if (received !== undefined) await this.typeAt(this.sharesReceived(i), received);
  }

  async removeTransferee(i: number) {
    await this.transfereeRow(i).getByRole('button', { name: 'Remove' }).click();
    await this.page.waitForTimeout(800);
  }

  /** Transferee line i: the chosen stockholder (the field's value) and the row's texts. */
  async transfereeText(i: number) {
    const chosen = await this.transfereeField(i).inputValue().catch(() => '');
    return `${chosen} ${await textOf(this.transfereeRow(i))}`.trim();
  }

  /** "Shares to transfer 100 · Shares allocated 60 · Remaining 40" as numbers. */
  async allocation() {
    const line = (await this.screenText()).split('\n').find((l) => /^Shares to transfer [\d,-]+ · /.test(l)) ?? '';
    const [toTransfer, allocated, remaining] = [...line.matchAll(/(-?[\d,]+)/g)].map((m) => toNumber(m[1]));
    return { toTransfer, allocated, remaining, text: line };
  }

  /** The "Balance reissued to transferor · <shares> · Certificate <no.>" lines under the transferees. */
  async balanceLines() {
    // Every leaf text in screen order, repeats kept (screenText() drops repeated texts such as a second balance line).
    const lines = await this.page.locator('body').evaluate((body) => [...body.querySelectorAll('*')]
      .filter((e) => !/^(SCRIPT|STYLE|NOSCRIPT)$/.test(e.tagName))
      .map((e) => [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => (n.textContent ?? '').trim()).join(' ').trim() || (e.getAttribute('aria-label') ?? '').trim())
      .filter(Boolean));
    return lines.flatMap((l, n) => (l === TRANSFER_MESSAGES.balanceLine ? [[l, lines[n + 1], lines[n + 2]].join(' · ')] : []));
  }

  // ------------------------------------------------------------ Documents, messages

  /** "Attach File" since Dev 2026-11-24 (was "Upload"). */
  get documentUpload() { return this.form.getByRole('button', { name: /^(Upload|Attach File)$/i }).first(); }

  async attachDocument(testInfo: TestInfo, file = DEED_FILE) {
    await scrollIntoView(this.page, this.documentUpload);
    const chooser = this.page.waitForEvent('filechooser');
    await this.documentUpload.click();
    await (await chooser).setFiles(await sampleFile(this.page, testInfo, 'pdf', file));
    await this.page.waitForTimeout(1500);
  }

  /** The documents line: "Supporting documents · deed-of-transfer.pdf". */
  async documentsText() {
    const lines = (await this.screenText()).split('\n');
    const from = lines.findIndex((l) => /^Documents to upload$/i.test(l));
    return lines.slice(from, from + 5).join('\n');
  }

  async removeDocument() {
    await this.form.getByRole('button', { name: 'Remove' }).last().click();
    await this.page.waitForTimeout(800);
  }

  /** Is the message shown on the form (under a field, a row or the transferees)? */
  async shows(text: string | RegExp) {
    const all = await this.screenText();
    return typeof text === 'string' ? all.includes(text) : text.test(all);
  }

  /** Cancel; confirms "Discard" when the form asks to keep editing. */
  async cancel() {
    await this.cancelButton.click();
    const discard = this.page.getByRole('button', { name: 'Discard', exact: true });
    if (await discard.isVisible({ timeout: 2000 }).catch(() => false)) await discard.click();
    await this.page.waitForTimeout(1500);
  }

  // ------------------------------------------------------------ Whole form

  /** Opens the form with the common details and the transfer kind filled in. */
  async prepare(company: string, stockType: string, kind: TransferKind = 'Sale', srf = '') {
    await this.openForm();
    await this.chooseCompany(company);
    await this.chooseStockType(stockType);
    if (srf) await this.typeAt(this.srfNo, srf);
    if (kind !== 'Sale') await this.chooseKind(kind);
  }

  /** Saves the form (status Submitted); returns the reference no. and the save reply. */
  async save() {
    const saved = this.page.waitForResponse((r) => r.request().method() === 'POST' && /\/api\/transactions\/transfers$/.test(r.url()), { timeout: 20_000 });
    await scrollIntoView(this.page, this.saveButton);
    await this.saveButton.click();
    const res = await saved;
    const body = await res.text().catch(() => '');
    expect(res.status(), `saving the transfer: ${body.slice(0, 300)}`).toBeLessThan(300);
    const ref = body.match(TRANSFER_REFERENCE)?.[0];
    expect(ref, `the saved transfer has a TRF- reference no. (reply: ${body.slice(0, 200)})`).toBeTruthy();
    await this.page.waitForTimeout(3000);
    return { ref: ref!, body: JSON.parse(body) as { status: string; transferType: string } };
  }

  /** Clicks Save and checks nothing was saved and the form stays open. */
  async expectNotSaved(why: string) {
    const saved = this.page.waitForResponse((r) => r.request().method() === 'POST' && /\/api\/transactions\/transfers$/.test(r.url()), { timeout: 6000 }).catch(() => null);
    await scrollIntoView(this.page, this.saveButton);
    await this.saveButton.click();
    const res = await saved;
    expect(res === null || res.status() >= 400, `${why}: the transfer must not be saved`).toBe(true);
    await expect(this.form, `${why}: the STO stays on the form`).toBeVisible();
  }

  // ------------------------------------------------------------ Transfer list, printing, posting

  /** Opens the Transfer list page that shows ref (newest first; pages with Next). */
  async findInList(ref: string) {
    await this.openList();
    for (let p = 0; p < 20 && !(await this.listRow(ref).count()); p++) {
      await this.page.getByRole('button', { name: 'Next', exact: true }).click();
      await this.page.waitForTimeout(2000);
    }
    await expect(this.listRow(ref), `${ref} in the Transfer list`).toBeVisible({ timeout: 20_000 });
  }

  override async rowText(ref: string) {
    await this.findInList(ref);
    return textOf(this.listRow(ref));
  }

  /** The names of a row's Actions menu (the menu is slow: waits for View). */
  async rowActions(ref: string) {
    await this.findInList(ref);
    await this.listRow(ref).getByRole('button', { name: 'Actions' }).click();
    await this.page.getByRole('menuitem', { name: 'View' }).waitFor({ timeout: 8000 }).catch(() => undefined);
    await this.page.waitForTimeout(800);
    return this.page.getByRole('menuitem').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()));
  }

  /** Actions > View: the Transaction detail dialog text (source and destination certificates, documents). */
  override async detailsText(ref: string) {
    await this.rowActions(ref);
    await this.page.getByRole('menuitem', { name: 'View' }).click();
    await this.page.waitForTimeout(2500);
    const text = await textOf(this.detailsView);
    await this.page.keyboard.press('Escape');
    return text;
  }

  /** The transaction page /transactions/<ref> (title "TRF-000005 · Donation", status, actions, approval history). */
  async openTransaction(ref: string) {
    await gotoWithRetry(this.page, `/transactions/${ref}`);
    await enableFlutterSemantics(this.page);
    // The title is its own text, or (seen 2026-10-30) the start of the header group's label "TRF-000016 · Sale Status: ...".
    const title = new RegExp(`^${ref} · `);
    await expect(this.page.getByText(title).or(this.page.getByRole('group', { name: title })).first(), `${ref} page`).toBeVisible({ timeout: 30_000 });
  }

  /**
   * Actions > Print certificate(s) on a saved transfer (System template, the officers the dialog fills in), which also
   * sends it for approval. Returns the printed certificates (number, holder, shares).
   */
  async printCertificates(ref: string) {
    await this.rowActions(ref);
    const item = this.page.getByRole('menuitem', { name: /^Print certificate/ });
    expect(await item.isVisible(), `${ref}: Actions > Print certificate(s)`).toBe(true);
    await item.click();
    const dialog = anyDialog(this.page).last();
    await expect(dialog.getByRole('button', { name: /^(Print|Preview)$/ }).first(), 'the Print certificate dialog').toBeVisible({ timeout: 15_000 });
    const printed = this.page.waitForResponse((r) => r.request().method() === 'POST' && /\/api\/certificates\/print$/.test(r.url()), { timeout: 45_000 });
    const closePopup = (p: Page) => { p.close().catch(() => undefined); };
    this.page.on('popup', closePopup);
    // Dev 2026-11-21: the dialog offers only Cancel / Preview; Preview opens "Certificate preview" with the Print button.
    const printButton = this.page.getByRole('button', { name: /^Print( certificates?)?$/i }).last();
    if (!(await printButton.isVisible().catch(() => false))) {
      await dialog.getByRole('button', { name: 'Preview', exact: true }).click();
      await expect(printButton, `${ref}: Print after Preview`).toBeEnabled({ timeout: 30_000 });
      await this.page.waitForTimeout(1000);
    }
    await printButton.click();
    printed.finally(() => this.page.off('popup', closePopup)).catch(() => undefined);
    const res = await printed;
    expect(res.status(), `printing ${ref}: ${(await res.text().catch(() => '')).slice(0, 300)}`).toBeLessThan(300);
    const certificates = (await res.json()) as Array<{ number: string; holderStockholderCode: string; shares: number }>;
    for (let i = 0; i < 3 && (await anyDialog(this.page).count()); i++) {
      await anyDialog(this.page).last().getByRole('button', { name: 'Close', exact: true }).click({ timeout: 3000 }).catch(() => this.page.keyboard.press('Escape'));
      await this.page.waitForTimeout(800);
    }
    await this.page.waitForTimeout(1000);
    return certificates;
  }

  /** 1st Level Approver: "Mark printed → post" on the transaction page of an approved transfer. */
  async post(ref: string) {
    await this.openTransaction(ref);
    const posted = this.page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith(`/transactions/${ref}/mark-printed`), { timeout: 20_000 });
    await this.page.getByRole('button', { name: /^Mark printed/ }).click();
    const confirm = anyDialog(this.page).getByRole('button', { name: /^(Post|Confirm|Yes)/i }).last();
    if (await confirm.isVisible({ timeout: 2000 }).catch(() => false)) await confirm.click();
    const res = await posted;
    expect(res.status(), `posting ${ref}: ${(await res.text().catch(() => '')).slice(0, 300)}`).toBeLessThan(300);
  }

  /** Print (sends it for approval), 1st and 2nd level approval, and posting of a saved transfer. Returns the new certificates. */
  async printApproveAndPost(browser: Browser, ref: string, approvers: { firstApprover: Role; secondApprover: Role } = { firstApprover: 'firstApprover', secondApprover: 'secondApprover' }) {
    const certificates = await this.printCertificates(ref);
    await TransactionPage.approveAllLevels(browser, approvers, ref);
    const { page, close } = await openAsRole(browser, approvers.firstApprover);
    try {
      await new TransferPage(page).post(ref);
    } finally {
      await close();
    }
    return certificates;
  }
}
