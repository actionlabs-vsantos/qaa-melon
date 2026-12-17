import { Browser, Page, TestInfo, expect } from '@playwright/test';
import { TransactionPage, ReviewAction, escapeRe, textOf } from './TransactionPage';
import { SubscriptionPage } from './SubscriptionPage';
import { blocked } from '../helpers/blocked';
import { enableFlutterSemantics, gotoWithRetry, scrollIntoView } from '../helpers/flutter';
import { USER_STATE, openAsRole } from '../helpers/roles';
import { apiGet } from '../helpers/certificateRecords';
import { sampleFile } from '../helpers/sampleFiles';
import type { Role } from '../helpers/testUsers';
import { anyDialog } from '../helpers/dialogs';
import { chosenCompany, pickCompany } from '../helpers/companyTypeAhead';

// Transactions > Add a transaction > Certificates > Replacement (Jira STS-173 Replacement Transaction; its certificate
// number comes from STS-29 (TR-004), the tag of the retired certificate from STS-30 (TR-005), the indicator from STS-32).
// Seen in Dev 2026-11-09 (tests/data-setup/replacement-probe.ts):
// - "Add a transaction" menu: Certificates / Companies / Voiding request. Certificates opens the dialog "Add a transaction"
//   with one type chip, Replacement. The list is Transactions > Certificates tab > Replacement chip (columns REF NO.,
//   SOURCE CERTIFICATE, NEW CERTIFICATE NO., STOCKHOLDER NAME, NO. OF ISSUED SHARES, REPLACEMENT REASON, TRANSACTION
//   STATUS, ACTIONS).
// - Company information: Company code (textbox "Type company code or name"; suggestions "<code> · <name>" show once the
//   focus leaves the field), Company (read-only, "Filled after company code is selected"), Reference no. (read-only
//   RPL-000001, GET /transactions/replacements/next-ref), Date (date picker button "YYYY-MM-DD", today, no future days).
// - Certificate information: Source certificate (textbox "Search certificates of this company"; it does not take typing,
//   a click opens the company's certificates as buttons "<no> <holder> · <stock type> · <shares>", from GET
//   /transactions/replacements/certificates?companyCode=), then read-only Stockholder code, Stockholder name, Stock type,
//   Old par value, No. of issued shares (source) and, for the replacement certificate, New certificate no. ("Assigned by
//   the system"), Current par value and No. of issued shares (copied from the source, not typed), Replacement reason
//   (dropdown "Select a reason": Lost/Destroyed, Buy-back, Transferred), Remarks (textbox "Optional").
// - Documents to upload: Supporting document (e.g. affidavit of loss), Upload / Remove. Dev 2026-11-09 kept Replace
//   disabled with the banner "Blocked: Replace unlocks once every required field is filled and the documents are
//   uploaded." until it was attached, but the document is OPTIONAL for every replacement reason (tester 2026-11-26): a
//   form without it must still enable Replace. Cancel / Replace.
// - Replace: POST /transactions/replacements -> Submitted (newCertificateNumber null), then POST .../<ref>/documents,
//   toast "Replacement RPL-… was created." Row Actions (User): View, Edit, Print certificate. Print certificate asks
//   "Print certificate for RPL-…? This assigns the new certificate number and submits the replacement for first approval.
//   It can only be done once." -> POST .../<ref>/print -> Pending 1st-Level Review, new certificate no. "R-1" (own R-
//   series; since 2026-11-26 a plain "1" of the own series per stock type, STS-283). Team Leader: Approve / Return / Reject on /transactions/<ref> (also listed in Approvals) -> Approved (1st
//   level only) -> "Mark printed → post" -> Posted (then "Undo / Correction Request").
// - Certificate records: the new certificate (GET /certificates?transactionId=RPL-…) is Issued, indicator Replacement,
//   origin replacement, already after printing; the source is tagged Replaced / Lost/Destroyed once posted and is then no
//   longer offered as source certificate.
// Field values are read from the screen texts (Flutter shows read-only values as text) or from the app's API.

const NOT_AVAILABLE = /Not available yet|not implemented yet|Coming soon/i;
export const NOT_IMPLEMENTED = 'The Replacement transaction is not available in Dev: Transactions > Add a transaction > Certificates offers no Replacement (STS-173, numbering STS-29, tagging STS-30)';

export const REASONS = ['Lost/Destroyed', 'Buy-back', 'Transferred'] as const;
export type ReplacementReason = (typeof REASONS)[number];
export const DEFAULT_REASON: ReplacementReason = 'Lost/Destroyed';
/** Reference no. of a replacement (RPL-000001). */
export const REPLACEMENT_REF = /\bRPL-\d+\b/;
/**
 * A replacement certificate no.: a plain number, the next of the company and stock type's certificate sequence shared
 * with the original issuances (STS-376, tester 2026-12-15). From 2026-11-26 to 2026-12-15 (STS-283) replacements had
 * their own series, so older replacements can carry the same number as an original of their stock type.
 */
export const REPLACEMENT_NO = /^(\d+)$/;
/** The old format ("R-1", Dev to 2026-11-23); such certificates still exist on the reusable company. */
export const LEGACY_REPLACEMENT_NO = /^R-(\d+)$/;
export const DOCUMENT_FILE = 'affidavit-of-loss.pdf';
/** The "Blocked: Replace unlocks once ..." banner (any wording). */
export const BLOCKED_BANNER = /Replace unlocks once/i;
/** The banner wording that also asks for the documents (out of date: the document is optional, tester 2026-11-26). */
export const DOCUMENTS_BLOCK = /documents? (are|is) uploaded/i;

/** Read-only fields of the source certificate (left column) and the replacement certificate (right column). */
export const SOURCE_FIELDS = ['Stockholder code', 'Stockholder name', 'Stock type', 'Old par value', 'No. of issued shares'] as const;
export const NEW_FIELDS = ['New certificate no.', 'Current par value', 'No. of issued shares'] as const;
/** @deprecated name kept for older imports. */
export const AUTO_FILLED = SOURCE_FIELDS;

/** A certificate the Source certificate field offers. */
export interface SourceCertificate { certificateNumber: string; stockholderCode: string; stockholderName: string; stockType: string; parValue: number; shares: number }
/** A replacement transaction as the API returns it. */
export interface Replacement {
  id: string; companyCode: string; transactionDate: string; status: string; sourceCertificateNumber: string; sourceStockholderCode: string;
  stockType: string; oldParValue: number; oldShares: number; newCertificateNumber: string | null; newParValue: number; newShares: number;
  replacementReason: string; remarks: string | null;
}

/** A certificate as the replacement audit log records it. */
export interface AuditLogCertificate { certificateNumber: string; shares: number; stockholderName: string; status: string; statusDetail: string | null; statusChangedAt: string | null; issuedOn: string | null }
/** One activity row of the replacement audit log (oldest first). */
export interface AuditLogActivity { timestamp: string; action: string; actorName: string; actorRole: string | null; details: string; documents: Array<{ documentId: number; name: string }> }
/** GET /api/transactions/replacements/<ref>/audit-log. */
export interface ReplacementAuditLog { requestDate: string; initiatedBy: string; originalCertificate: AuditLogCertificate; replacementCertificate: AuditLogCertificate; activity: AuditLogActivity[] }

export type FormField ='Company code' | 'Date' | 'Source certificate' | 'Replacement reason' | 'Supporting document';

/** A Source certificate suggestion: "<no> <holder> · <stock type> · <shares>" (to 2026-11-23) or "Cert #<no> (<shares> sh) <code> · <holder>". */
const SOURCE_SUGGESTION = /^(\S+\s.* · [^·]+ · [\d,]+|Cert #\S+ \([\d,]+ sh\) .+)$/;
/** The certificate no. of a Source certificate suggestion. */
export const suggestionNo = (label: string) => label.match(/^Cert #(\S+)/)?.[1] ?? label.split(' ')[0];

/** "12" (or the old "R-12") -> 12 */
export const replacementSeq = (no: string | null | undefined) => Number(String(no ?? '').match(/^(?:R-)?(\d+)$/)?.[1] ?? NaN);

export class ReplacementPage extends TransactionPage {
  private sub: SubscriptionPage;
  constructor(page: Page) { super(page); this.sub = new SubscriptionPage(page); }

  // ------------------------------------------------------------ Form and fields

  get form() { return this.page.getByRole('dialog').filter({ has: this.page.getByRole('button', { name: 'Replace', exact: true }) }).first(); }
  get companyCodeField() { return this.form.getByRole('textbox').nth(0); }
  get sourceCertificateField() { return this.form.getByRole('textbox').nth(1); }
  override get remarks() { return this.form.getByRole('textbox').nth(2); }
  get dateField() { return this.form.getByRole('button', { name: /^\d{4}-\d{2}-\d{2}$/ }).first(); }
  get reasonField() { return this.form.getByRole('button', { name: new RegExp(`^(Select a reason|${REASONS.map(escapeRe).join('|')})$`) }).first(); }
  /** "Upload" until Dev 2026-11-23, then "Attach File". */
  get uploadDocumentButton() { return this.form.getByRole('button', { name: /^(Upload|Attach File)$/ }).first(); }
  get removeDocumentButton() { return this.form.getByRole('button', { name: 'Remove', exact: true }); }
  get replaceButton() { return this.page.getByRole('button', { name: 'Replace', exact: true }); }
  get blockedBanner() { return this.form.getByText(BLOCKED_BANNER).first(); }
  get typeChip() { return this.form.getByRole('button', { name: /^Replacement/ }).first(); }

  /** Transactions > Add a transaction > Certificates: the Replacement form. Blocks the case when Dev does not offer it. */
  async openForm() {
    await this.openTransactions();
    // Dev 2026-11-23: Add a transaction on the Certificates tab opens the Replacement / Voiding dialog directly.
    if (!(await this.addTransactionFor('Certificates'))) blocked(NOT_IMPLEMENTED);
    await this.page.waitForTimeout(500);
    if (await this.typeChip.isVisible().catch(() => false)) await this.typeChip.click();
    if (await this.page.getByText(NOT_AVAILABLE).first().isVisible().catch(() => false)) blocked(NOT_IMPLEMENTED);
    if (!(await this.replaceButton.isVisible({ timeout: 15_000 }).catch(() => false))) blocked(NOT_IMPLEMENTED);
    await expect(this.companyCodeField, 'the Replacement form').toBeVisible();
  }

  /** Checks the Replacement form can be opened (blocks the case otherwise) and closes it again. */
  async ensureAvailable() {
    await this.openForm();
    await this.cancel();
  }

  async cancel() {
    await this.cancelButton.click().catch(() => this.page.keyboard.press('Escape'));
    await this.page.waitForTimeout(800);
  }

  blur() { return this.sub.blur(); }

  /**
   * Picks the company. Since Dev 2026-11-23 the field loses the focus as soon as its search answers while Flutter semantics
   * is on, so no suggestion appears: typed with semantics off (helpers/companyTypeAhead), like Direct issue and Transfer.
   * The reload behind it resets the form: call it right after openForm().
   */
  async chooseCompanyCode(company: string) {
    const loaded = this.page.waitForResponse((r) => r.url().includes(`/replacements/certificates?companyCode=${encodeURIComponent(company)}`), { timeout: 60_000 }).catch(() => null);
    await pickCompany({ page: this.page, addTransaction: this.addTransaction, chip: this.typeChip, companyField: this.companyCodeField, blur: () => this.blur(), tab: 'Certificates' }, 'Replacement', company);
    await loaded;
    await this.page.waitForTimeout(1500);
  }
  /** What the chosen company shows (see helpers/companyTypeAhead.chosenCompany). */
  chosenCompanyText() { return chosenCompany(this.page, this.companyCodeField); }

  /**
   * The Source certificate suggestions: an overlay outside the dialog, opened by a click on the field and a click off it.
   * The automation cannot search it (typed text reaches the DOM input but the app does not react, 2026-11-09) and the
   * overlay does not scroll, so only the entries drawn on screen can be picked: the list is sorted as text (10, 100,
   * 104, ...) and shows about 7-9 of them. helpers/replacementData.ts therefore takes its certificates from the top.
   */
  // Dev 2026-11-24: "Cert #1 (1000 sh) <holder code> · <holder name>" (no stock type, like the Transfer form).
  get sourceSuggestions() { return this.page.getByRole('button', { name: SOURCE_SUGGESTION }); }

  private async openSourceList() {
    // Scroll the dialog so the field sits near its top: more suggestions fit under it.
    const box = await this.form.boundingBox();
    for (let i = 0; i < 4 && box; i++) {
      const fb = await this.sourceCertificateField.boundingBox();
      if (fb && fb.y < box.y + 200) break;
      await this.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await this.page.mouse.wheel(0, 200);
      await this.page.waitForTimeout(500);
    }
    for (let i = 0; i < 3 && !(await this.sourceSuggestions.first().isVisible().catch(() => false)); i++) {
      await scrollIntoView(this.page, this.sourceCertificateField);
      const b = (await this.sourceCertificateField.boundingBox())!;
      await this.page.mouse.click(b.x + b.width / 3, b.y + b.height / 2);
      await this.page.waitForTimeout(1200);
      // Dev 2026-11-24 opens the list on the click; older Dev only once the focus left the field.
      if (!(await this.sourceSuggestions.first().isVisible().catch(() => false))) await this.blur();
      await this.sourceSuggestions.first().waitFor({ timeout: 4000 }).catch(() => undefined);
    }
  }

  /** The Source certificate suggestions on screen ("<no> <holder> · <stock type> · <shares>"); the list is closed again. */
  async offeredSources(): Promise<string[]> {
    await this.openSourceList();
    const names = await this.sourceSuggestions.evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim().replace(/\s+/g, ' ')));
    await this.blur();
    return names;
  }

  /** Certificate numbers the Source certificate list shows on screen. */
  async offeredCertificates(): Promise<string[]> {
    return (await this.offeredSources()).map(suggestionNo);
  }

  /** Certificate numbers the list shows on screen for a company (opens the form, picks the company, cancels). */
  async visibleSources(company: string): Promise<string[]> {
    await this.openForm();
    await this.chooseCompanyCode(company);
    const nos = await this.offeredCertificates();
    await this.cancel();
    return nos;
  }

  /** Picks the source certificate by its number (it must be among the suggestions drawn on screen). */
  /** stockType: only that stock type's certificate (each stock type numbers from 1, so numbers repeat in a company). */
  async chooseSourceCertificate(certificate: number | string, stockType?: string) {
    const no = String(certificate);
    await this.openSourceList();
    const type = stockType ? escapeRe(stockType) : '.*';
    const oldStyle = this.page.getByRole('button', { name: new RegExp(`^${escapeRe(no)}\\s.* · ${type} · [\\d,]+$`) });
    const newStyle = this.page.getByRole('button', { name: new RegExp(`^Cert #${escapeRe(no)} \\(`) });
    // The new labels carry no stock type: when the number repeats, take the entry at the same place in the app's list.
    let nth = 0;
    if (stockType && (await newStyle.count()) > 1) {
      const company = (await this.chosenCompanyText()).split(' · ')[0];
      const same = (await this.sourceCertificates(company)).filter((c) => c.certificateNumber === no);
      nth = Math.max(0, same.findIndex((c) => c.stockType === stockType));
    }
    const option = oldStyle.first().or(newStyle.nth(nth)).first();
    const shown = await this.sourceSuggestions.evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()));
    await expect(option, `certificate ${no} among the Source certificate suggestions on screen (${shown.map(suggestionNo).join(', ')})`).toBeVisible();
    await option.click();
    await this.page.waitForTimeout(2000);
    await this.blur();
  }

  async pickDate(date = new Date()) { await this.sub.pickDate(this.dateField, date); }
  async dateText() { return textOf(this.dateField); }
  async chooseReason(reason: ReplacementReason = DEFAULT_REASON) { await this.choose(this.reasonField, new RegExp(`^${escapeRe(reason)}$`)); }
  async reasonOptions() { return this.optionsOf(this.reasonField); }

  supportingFile(testInfo: TestInfo) { return sampleFile(this.page, testInfo, 'pdf', DOCUMENT_FILE); }
  /** Whether the form being filled has a supporting document (save() then expects its upload). */
  private attached = false;
  async attachDocument(testInfo: TestInfo) {
    const file = await this.supportingFile(testInfo);
    await scrollIntoView(this.page, this.uploadDocumentButton);
    const chooser = this.page.waitForEvent('filechooser');
    await this.uploadDocumentButton.click();
    await (await chooser).setFiles(file);
    await this.page.waitForTimeout(2000);
    this.attached = true;
  }
  async removeDocument() {
    await this.removeDocumentButton.first().click();
    await this.page.waitForTimeout(1000);
    this.attached = false;
  }

  /**
   * The form's text, one line per text (Flutter merges labels and read-only values into a few large text nodes, so values
   * cannot be read per field; the cases check that the expected values are shown in the form).
   */
  async formLines(): Promise<string[]> {
    return (await this.form.innerText()).split('\n').map((l) => l.trim()).filter(Boolean);
  }

  /** The company name shown in Company once a code is picked ('' while it shows the placeholder). */
  async companyText() {
    const lines = await this.formLines();
    if (lines.some((l) => /Filled after company code is selected/.test(l))) return '';
    const i = lines.findIndex((l) => /^Company \*?$/.test(l) || l === 'Company *');
    return i >= 0 ? lines.slice(i + 1).find((l) => l !== 'Clear' && !/^Reference no/.test(l)) ?? '' : '';
  }
  async referenceText() { return (await this.form.innerText()).match(REPLACEMENT_REF)?.[0] ?? ''; }

  /** Opens the form and fills it for a source certificate (the fields in skip are left empty). */
  async prepare(company: string, certificate: number | string, testInfo: TestInfo, opts: { reason?: ReplacementReason; remarks?: string; skip?: FormField[]; stockType?: string } = {}) {
    const skip = new Set(opts.skip ?? []);
    this.attached = false;
    await this.openForm();
    if (!skip.has('Company code')) await this.chooseCompanyCode(company);
    if (!skip.has('Source certificate') && !skip.has('Company code')) await this.chooseSourceCertificate(certificate, opts.stockType);
    if (!skip.has('Replacement reason')) await this.chooseReason(opts.reason ?? DEFAULT_REASON);
    if (opts.remarks) await this.sub.type(this.remarks, opts.remarks);
    if (!skip.has('Supporting document')) await this.attachDocument(testInfo);
  }

  /** Whether the last save() showed the success message "Replacement REP-… was created." (read at once: it fades). */
  createdMessageShown = false;

  /** Clicks Replace; returns the saved replacement (Submitted, no certificate no. yet). */
  async save(): Promise<Replacement> {
    await expect(this.replaceButton, 'Replace is enabled').toBeEnabled();
    const saved = this.page.waitForResponse((r) => r.request().method() === 'POST' && /\/transactions\/replacements$/.test(r.url()), { timeout: 30_000 });
    const docs = this.page.waitForResponse((r) => r.request().method() === 'POST' && /\/transactions\/replacements\/[^/]+\/documents$/.test(r.url()), { timeout: 30_000 }).catch(() => null);
    await this.replaceButton.click();
    const res = await saved;
    const body = await res.text();
    expect(res.status(), `saving the replacement: ${body.slice(0, 300)}`).toBeLessThan(300);
    // The toast is gone by the time the document upload has finished (run 130): look for it right after the save reply.
    const created = new RegExp(`Replacement ${escapeRe((JSON.parse(body) as Replacement).id)} was created`, 'i');
    this.createdMessageShown = await this.page.getByText(created).or(this.page.getByRole('button', { name: created })).first()
      .waitFor({ timeout: 10_000 }).then(() => true, () => false);
    if (this.attached) {
      const d = await docs;
      expect(d?.status() ?? 0, 'uploading the supporting document').toBeLessThan(300);
    }
    await this.page.waitForTimeout(2000);
    return JSON.parse(body) as Replacement;
  }

  /** Fills and saves a replacement of a certificate (Submitted). */
  async replace(company: string, certificate: number | string, testInfo: TestInfo, opts: { reason?: ReplacementReason; remarks?: string; stockType?: string } = {}) {
    await this.prepare(company, certificate, testInfo, opts);
    return this.save();
  }

  /** Saves and prints a replacement: returns it with its new certificate no. (Pending 1st-Level Review). */
  async replaceAndPrint(company: string, certificate: number | string, testInfo: TestInfo, opts: { reason?: ReplacementReason; remarks?: string } = {}) {
    const saved = await this.replace(company, certificate, testInfo, opts);
    return this.print(saved.id);
  }

  // ------------------------------------------------------------ List, print

  /** Transactions > Certificates > Replacement. */
  async openList() {
    await this.openTransactions();
    await this.page.getByRole('button', { name: 'Certificates', exact: true }).first().click();
    await this.page.waitForTimeout(1500);
    await this.page.getByRole('button', { name: /^Replacement/ }).first().click();
    await this.page.waitForTimeout(2500);
  }

  override listRow(ref: string) { return this.page.getByRole('row', { name: new RegExp(`^${escapeRe(ref)}\\b`) }).first(); }
  /** The row's cells on one line ("RPL-000005 100 R-4 Dela Rosa, ... Status: Pending 1st-Level Review Actions"). */
  override async rowText(ref: string) { return (await super.rowText(ref)).replace(/\s+/g, ' ').trim(); }

  /** The row's Actions menu items (the menu is closed again). */
  async rowActions(ref: string) {
    await this.openList();
    // The list shows 20 rows per page, newest first: an older replacement is on a later page.
    for (let p = 0; p < 20 && !(await this.listRow(ref).isVisible().catch(() => false)); p++) {
      const next = this.page.getByRole('button', { name: /^Next/ });
      if (!(await next.isEnabled().catch(() => false))) break;
      await next.click();
      await this.page.waitForTimeout(2500);
    }
    await expect(this.listRow(ref), `${ref} in the Replacement list`).toBeVisible({ timeout: 20_000 });
    await this.listRow(ref).getByRole('button', { name: 'Actions' }).click();
    await this.page.getByRole('menuitem').first().waitFor({ timeout: 8000 }).catch(() => undefined);
    await this.page.waitForTimeout(800);
    const names = await this.page.getByRole('menuitem').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()));
    await this.page.keyboard.press('Escape');
    return names.filter(Boolean);
  }

  get printConfirm() { return this.page.getByRole('alertdialog').or(this.page.getByRole('dialog')).filter({ hasText: /Print certificate for/ }).last(); }

  /** Opens Actions > Print certificate of a replacement (the confirmation is left open). */
  async openPrint(ref: string) {
    await this.openList();
    await this.listRow(ref).getByRole('button', { name: 'Actions' }).click();
    // "Print Certificate" since Dev 2026-11-24 (next to the new "Print transaction").
    await this.page.getByRole('menuitem', { name: /^Print certificate/i }).click();
    await expect(this.printConfirm.or(this.printDialog).first(), 'the Print certificate confirmation / dialog').toBeVisible({ timeout: 15_000 });
  }

  /**
   * Dev 2026-11-21: the same Print certificate dialog as direct issues ("Review the certificate before it's printed..."; Cancel / Preview).
   * Dev 2026-12-09 (STS-361): "Choose a print option and the signatories before previewing." with Print date and Signatories.
   */
  get printDialog() { return anyDialog(this.page).filter({ has: this.page.getByRole('group', { name: /^Print certificate (Review the certificate|Choose a print option)/i }) }).last(); }

  /**
   * Actions > Print certificate: assigns the new certificate no. and sends the replacement to the 1st Level Approver.
   * Older Dev: a confirmation (Cancel / Print certificate). Dev 2026-11-21: the Print certificate dialog, Preview, then Print.
   */
  async print(ref: string): Promise<Replacement> {
    await this.openPrint(ref);
    const printed = this.page.waitForResponse((r) => r.request().method() === 'POST' && (r.url().endsWith(`/transactions/replacements/${ref}/print`) || /\/api\/certificates\/print$/.test(r.url())), { timeout: 45_000 });
    const closePopup = (p: Page) => { p.close().catch(() => undefined); };
    this.page.on('popup', closePopup);
    if (await this.printDialog.isVisible().catch(() => false)) {
      const printButton = this.page.getByRole('button', { name: /^Print( certificates?)?$/i }).last();
      if (!(await printButton.isVisible().catch(() => false))) {
        await this.printDialog.getByRole('button', { name: 'Preview', exact: true }).click();
        await expect(printButton, `${ref}: Print after Preview`).toBeEnabled({ timeout: 30_000 });
        await this.page.waitForTimeout(1000);
      }
      await printButton.click();
    } else {
      await this.printConfirm.getByRole('button', { name: /^Print certificate$/ }).click();
    }
    const res = await printed.finally(() => this.page.off('popup', closePopup));
    const body = await res.text();
    expect(res.status(), `printing ${ref}: ${body.slice(0, 300)}`).toBeLessThan(300);
    await this.page.waitForTimeout(2000);
    for (let i = 0; i < 3 && (await anyDialog(this.page).count()); i++) {
      await anyDialog(this.page).last().getByRole('button', { name: 'Close', exact: true }).click({ timeout: 3000 }).catch(() => this.page.keyboard.press('Escape'));
      await this.page.waitForTimeout(800);
    }
    // The certificates/print reply is a list of certificates: read the replacement record for its new certificate no.
    const parsed = JSON.parse(body) as Replacement | Array<{ number: string }>;
    let r = parsed as Replacement;
    if (Array.isArray(parsed)) {
      const rec = await this.record(ref);
      r = { ...rec, newCertificateNumber: rec.newCertificateNumber || parsed[0]?.number };
    }
    expect(r.newCertificateNumber, `${ref}: new certificate no. in the print reply`).toBeTruthy();
    return r;
  }

  // ------------------------------------------------------------ Audit log (STS-31 / TR-006)

  /**
   * The "Audit log · REP-n" dialog: Certificates (original / replacement) and Activity (oldest first). Its title, the
   * "Read only" badge and the footer "No role can edit or delete entries." are drawn but not in the semantics tree (Dev
   * 2026-11-21), so the dialog is found by its content.
   */
  get auditLogDialog() { return this.page.getByRole('dialog').filter({ hasText: 'Original and replacement' }).last(); }

  /** Replacement list row Actions > View audit log. */
  async openAuditLog(ref: string) {
    await this.openList();
    await expect(this.listRow(ref), `${ref} in the Replacement list`).toBeVisible({ timeout: 20_000 });
    await this.listRow(ref).getByRole('button', { name: 'Actions' }).click();
    await this.page.getByRole('menuitem', { name: 'View audit log' }).click();
    await expect(this.auditLogDialog, `${ref}: the audit log dialog`).toBeVisible({ timeout: 20_000 });
    await expect(this.auditLogDialog, `${ref}: the audit log Activity`).toContainText('DATE AND TIME', { timeout: 20_000 });
    await this.page.waitForTimeout(1500);
    return this.auditLogDialog;
  }

  /** GET /api/transactions/replacements/<ref>/audit-log (what the dialog shows). */
  auditLog(ref: string) { return apiGet<ReplacementAuditLog>(this.page, `transactions/replacements/${ref}/audit-log`); }

  // ------------------------------------------------------------ API reads

  record(ref: string) { return apiGet<Replacement>(this.page, `transactions/replacements/${ref}`); }
  async replacements(): Promise<Replacement[]> {
    return (await apiGet<{ content: Replacement[] }>(this.page, 'transactions/replacements?page=0&size=1000')).content;
  }
  sourceCertificates(company: string) { return apiGet<SourceCertificate[]>(this.page, `transactions/replacements/certificates?companyCode=${encodeURIComponent(company)}`); }

  // ------------------------------------------------------------ Transaction page, approval, posting

  /** The transaction page /transactions/<ref>. */
  async openTransaction(ref: string) {
    await gotoWithRetry(this.page, `/transactions/${ref}`);
    await enableFlutterSemantics(this.page);
    await expect(this.page.getByRole('button', { name: 'Back to transactions' }), `${ref} page`).toBeVisible({ timeout: 30_000 });
    await this.page.waitForTimeout(3000);
  }

  /**
   * The status the transaction page shows. Since Dev 2026-11-24 the page's header card (status badge, company, dates) is
   * drawn but not in the semantics tree: then the replacement's own record gives it, in the page's wording.
   */
  async statusOf(ref: string) {
    await this.openTransaction(ref);
    const shown = (await this.screenText()).match(/Status:\s*(Submitted|Pending 1st-Level Review|Pending Final Approval|Approved|Posted|Returned|Rejected|Voided)/)?.[1];
    if (shown) return shown;
    const status = (await this.record(ref)).status;
    const words: Record<string, string> = { PendingFirstApproval: 'Pending 1st-Level Review', PendingSecondApproval: 'Pending Final Approval', PendingFinalApproval: 'Pending Final Approval' };
    return words[status] ?? status;
  }

  /** Buttons offered on the transaction page. */
  async pageActions(ref: string) {
    await this.openTransaction(ref);
    return (await this.page.getByRole('button').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()))).filter(Boolean);
  }

  /** 1st Level Approver: is the replacement listed in Approvals > For my approval (paged)? */
  async inApprovals(ref: string) {
    await this.approvalsMenu.click();
    await this.page.waitForTimeout(3000);
    const row = this.page.getByRole('row', { name: new RegExp(escapeRe(ref)) }).first();
    for (let p = 0; p < 15 && !(await row.isVisible().catch(() => false)); p++) {
      const next = this.page.getByRole('button', { name: /^Next/ });
      if (!(await next.isEnabled().catch(() => false))) break;
      await next.click();
      await this.page.waitForTimeout(3000);
    }
    return row.isVisible().catch(() => false);
  }

  /** Approve / Return / Reject on the transaction page. */
  async decideOn(ref: string, action: ReviewAction, remarks = '') {
    await this.openTransaction(ref);
    return this.decide(ref, action, remarks);
  }

  /** Team Leader: "Mark printed → post" on the transaction page of an approved replacement. */
  async post(ref: string) {
    await this.openTransaction(ref);
    const posted = this.page.waitForResponse((r) => r.request().method() === 'POST' && r.url().includes(`/transactions/${ref}/`), { timeout: 30_000 });
    await this.page.getByRole('button', { name: /^(Mark printed|Post( transaction)?)/ }).first().click();
    const confirm = anyDialog(this.page).getByRole('button', { name: /^(Post|Confirm|Yes)/i }).last();
    if (await confirm.isVisible({ timeout: 2000 }).catch(() => false)) await confirm.click();
    const res = await posted;
    expect(res.status(), `posting ${ref}: ${(await res.text().catch(() => '')).slice(0, 300)}`).toBeLessThan(300);
    await this.page.waitForTimeout(1500);
  }

  /** Signs in as a role and runs body on a ReplacementPage. */
  static async asRole<T>(browser: Browser, role: Role, body: (rp: ReplacementPage) => Promise<T>): Promise<T> {
    const { page, close } = await openAsRole(browser, role);
    try {
      return await body(new ReplacementPage(page));
    } finally {
      await close();
    }
  }

  /** The Team Leader approves and posts a printed replacement. */
  static approveAndPost(browser: Browser, ref: string, role: Role = 'firstApprover') {
    return ReplacementPage.asRole(browser, role, async (rp) => {
      await rp.decideOn(ref, 'Approve', 'Approved for testing');
      await rp.post(ref);
    });
  }

  /** A second User session (separate browser context). */
  static async secondSession(browser: Browser) {
    const context = await browser.newContext({ storageState: USER_STATE });
    const page = await context.newPage();
    return { rp: new ReplacementPage(page), close: () => context.close() };
  }
}
