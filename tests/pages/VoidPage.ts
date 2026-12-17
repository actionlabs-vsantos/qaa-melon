import { Browser, Locator, Page, expect } from '@playwright/test';
import { TransactionPage, escapeRe, textOf } from './TransactionPage';
import { openAsRole } from '../helpers/roles';
import type { Role } from '../helpers/testUsers';
import { blocked } from '../helpers/blocked';
import { scrollIntoView, typeInto } from '../helpers/flutter';
import { anyDialog } from '../helpers/dialogs';
import { pickCompany } from '../helpers/companyTypeAhead';

// Transactions > Certificates tab > Add a transaction > Voiding: the voiding form of the "Add a transaction" dialog (user
// story TR-014, Jira STS-44), as rebuilt in Dev (seen 2026-11-10; since 2026-11-23 only the Certificates tab offers it).
// How Dev works:
// - The dialog has the type chips Replacement | Voiding. Voiding shows "Void information": Void Date (date button,
//   today), Company Code (type-ahead "Search by company code or name" + Search button) and Company Name (read-only text,
//   "Filled after company code is selected"); "Document to void": Void Option radio cards Batch ("Void a batch posting by
//   reference no.") | Specific document ("Void a single stock certificate"), none chosen at first; Reference no. and
//   Certificate no. (read-only, filled from a search dialog; disabled until a company and the matching option are chosen,
//   their search button is only labelled - Search Certificate - once enabled); Remarks (textarea "Enter reason for
//   voiding ..."). Footer: "Requires T1 and T2 approval. The voided certificate keeps the same certificate number."
//   Cancel, Void.
// - Company Code suggestions ("<code> · <name>") show after the Search button next to the field (not always the first
//   time: Escape, a click on the dialog title and a tap on the field help, as on the Redemption form).
// - Search Certificate lists "Cert #<no> <holder> (<holder code>) · <stock type> <shares> sh." (GET
//   /transactions/voids/certificates?companyCode=); the batch search lists the company's references (GET
//   /transactions/voids/references?companyCode=). Picking one shows the "Selected target for voiding" card.
// - Void sends POST /transactions/voids (Submitted) and then POST /transactions/<ref>/submit by itself: "Voiding request
//   VOID-000152 submitted. Certificate 1 is pending Team Leader approval." List status Pending - Team Leader; the Team
//   Leader approves -> Pending - Attorney; the Attorney approves -> Voided (the void's page header still says Posted).
// - The void list is Transactions > Certificates tab > Voiding chip; a row's View opens a menu View / Print transaction /
//   Download PDF.

export const VOID_MESSAGES = {
  // Dev 2026-11-10: "Voiding request VOID-000152 submitted. Certificate 1 is pending Team Leader approval."
  submitted: /Void(?:ing)? request (\S+) (submitted|created and forwarded for Team Leader review|submitted successfully for approval)/i,
  noCertificates: 'This company does not have any voidable stock certificates.',
  noReferences: 'This company does not have any voidable batch references.',
};
/** Dev labels the card "Specific document" (2026-11-10); the option locator ignores the case. */
export type VoidOption = 'Specific Document' | 'Batch';

export class VoidPage extends TransactionPage {
  constructor(page: Page) { super(page); }

  /** The "Voiding" type chip of the Add a transaction > Certificates dialog. */
  get entry() { return this.page.getByRole('dialog').last().getByRole('button', { name: /^Voiding/ }).first(); }
  get form() { return this.page.getByRole('dialog').filter({ hasText: /Void information/ }).last(); }

  /**
   * Transactions > Certificates tab > Add a transaction: true when the dialog offers Voiding (the dialog stays open).
   * Since Dev 2026-11-23 voiding is only offered from the Certificates tab (with Replacement); the Companies tab's dialog
   * has Subscription / Direct issue / Transfer / Redemption.
   */
  async offersVoid() {
    await this.openTransactions();
    if (!(await this.addTransaction.isVisible().catch(() => false))) return false;
    if (!(await this.addTransactionFor('Certificates'))) return false;
    await this.page.waitForTimeout(500);
    return this.entry.isVisible().catch(() => false);
  }

  /** Opens the voiding form. Blocks the case when Dev does not offer it. */
  async openForm() {
    if (!(await this.offersVoid())) blocked('Transactions > Certificates tab > Add a transaction offers no "Voiding" (TR-014 / STS-44)');
    // The dialog opens on Replacement: where the chip sits before it is chosen (see chooseCompany).
    this.entryBox = (await this.entry.boundingBox()) ?? undefined;
    await this.entry.click();
    await expect(this.form, 'the voiding form (Void information)').toBeVisible({ timeout: 20_000 });
    await this.page.waitForTimeout(1000);
  }

  // ------------------------------------------------------------ Fields

  get voidDate() { return this.form.getByRole('button', { name: /^\d{4}-\d{2}-\d{2}$/ }).first(); }
  override get companyField() { return this.form.getByRole('textbox').nth(0); }
  get referenceField() { return this.form.getByRole('textbox').nth(1); }
  get certificateField() { return this.form.getByRole('textbox').nth(2); }
  override get remarks() { return this.form.getByRole('textbox').nth(3); }
  /** The Void Option radio card (a group "Batch Void a batch posting by reference no." / "Specific document Void a ..."). */
  option(o: VoidOption) { return this.form.getByRole('group', { name: o === 'Batch' ? /^Batch\b/ : /^Specific document\b/i }).first(); }
  get companySearch() { return this.form.getByRole('button', { name: 'Search', exact: true }); }
  get searchCertificate() { return this.form.getByRole('button', { name: 'Search Certificate' }); }
  get searchReference() { return this.form.getByRole('button', { name: /^Search (Batch )?Reference/ }); }
  get voidButton() { return this.form.getByRole('button', { name: 'Void', exact: true }); }
  override get cancelButton() { return this.form.getByRole('button', { name: 'Cancel', exact: true }); }
  get clearCompany() { return this.form.getByRole('button', { name: 'Clear' }).first(); }

  /** Closes the voiding form with Cancel when it is still open (Escape on a search list may close it already). */
  async closeForm() {
    if (await this.form.isVisible().catch(() => false)) await this.cancelButton.click().catch(() => this.page.keyboard.press('Escape'));
    await this.page.waitForTimeout(800);
  }

  async formText() { return (await this.form.innerText().catch(() => '')).replace(/\s+/g, ' '); }

  /** What the read-only Company Name shows ('' while it shows its hint "Filled after company code is selected"). */
  async companyNameText() {
    // Text order: "Company Name * <void date> [Clear] Search <name or hint> Document to void".
    const name = (await this.formText()).match(/Company Name \*? ?(?:\d{4}-\d{2}-\d{2} )?(?:Clear )?Search (.*?) Document to void/)?.[1]?.trim() ?? '';
    return /^Filled after/i.test(name) ? '' : name;
  }

  /** The "Selected target for voiding" card, as text ('' when none). */
  async targetText() {
    return (await this.formText()).match(/Selected target for voiding.*?(?= Remarks)/)?.[0] ?? '';
  }

  private async tapTitle() {
    await this.page.keyboard.press('Escape');
    const box = await this.form.boundingBox();
    if (box) await this.page.mouse.click(box.x + box.width / 2, box.y + 30);
    await this.page.waitForTimeout(800);
  }

  /** Types into Company Code and returns the suggestions shown ("<code> · <name>"). */
  async companySuggestions(text: string) {
    const b = (await this.companyField.boundingBox())!;
    const items = this.page.getByRole('button', { name: / · / });
    await this.page.mouse.click(b.x + b.width / 3, b.y + b.height / 2);
    await this.page.waitForTimeout(800);
    await this.page.keyboard.type(text, { delay: 60 });
    await this.page.waitForTimeout(2000);
    // The suggestions show after the Search button next to the field; when they do not, take the focus away and back.
    for (let i = 0; i < 6 && !(await items.first().isVisible().catch(() => false)); i++) {
      if (i % 2) {
        await this.tapTitle();
        await this.page.mouse.click(b.x + b.width / 3, b.y + b.height / 2);
      } else {
        await this.companySearch.click();
      }
      await this.page.waitForTimeout(2000);
    }
    return (await items.evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()))).filter((n) => !/^Cert #/.test(n));
  }

  /**
   * Picks the company. Since Dev 2026-11-23 the type-ahead loses the focus as soon as its search answers while Flutter
   * semantics is on (no suggestion appears), so it is typed with semantics off (helpers/companyTypeAhead), like the
   * Replacement form. The reload behind it resets the form: call it right after openForm().
   */
  override async chooseCompany(code: string, typed = code) {
    const loaded = this.page.waitForResponse((r) => /\/voids\/(certificates|references)\?companyCode=/.test(r.url()), { timeout: 30_000 }).catch(() => null);
    await pickCompany({ page: this.page, addTransaction: this.addTransaction, chip: this.entry, chipBox: this.entryBox, companyField: this.companyField, blur: () => this.tapTitle(), tab: 'Certificates' }, 'Voiding', code, typed);
    await loaded;
    await this.page.waitForTimeout(1500);
  }
  private entryBox?: { x: number; y: number; width: number; height: number };

  async chooseOption(o: VoidOption) {
    await this.option(o).click();
    await this.page.waitForTimeout(1200);
  }

  /**
   * Opens a search dialog (certificate or reference) and returns all its entries; closes it unless close is false.
   * The query is typed and sent with Enter (Dev 2026-10-29: the search sends &q= but the reply is not filtered). The list
   * only draws ~10 entries (sorted as text: #10 before #2), so it is scrolled to the end, collecting entries; with until,
   * it stops (dialog open) once a matching entry is drawn.
   */
  private async listOf(open: Locator, item: RegExp, query = '', close = true, until?: RegExp) {
    await open.click();
    await this.page.waitForTimeout(3000);
    if (query) {
      await typeInto(this.page, this.page.getByRole('dialog').last().getByRole('textbox').first(), query);
      await this.page.keyboard.press('Enter');
      await this.page.waitForTimeout(2500);
    }
    const items = this.page.getByRole('button', { name: item });
    const drawn = () => items.evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').replace(/\s+/g, ' ').trim()));
    const names: string[] = [];
    // Scroll over the middle of the search dialog's list (a drawn item can sit above the list once it has scrolled).
    const dlg = (await this.page.getByRole('dialog').last().boundingBox())!;
    for (let unchanged = 0, i = 0; unchanged < 4 && i < 80; i++) {
      const now = await drawn();
      const fresh = now.filter((n) => !names.includes(n));
      names.push(...fresh);
      if (until && now.some((n) => until.test(n))) break;
      unchanged = fresh.length ? 0 : unchanged + 1;
      await this.page.mouse.move(dlg.x + dlg.width / 2, dlg.y + dlg.height * 0.65);
      await this.page.mouse.wheel(0, 250);
      await this.page.waitForTimeout(600);
    }
    const text = await textOf(this.page.getByRole('dialog').last());
    if (close) { await this.page.keyboard.press('Escape'); await this.page.waitForTimeout(800); }
    return { names, text };
  }

  /** Search Certificate entries ("Cert #3 Dela Rosa, ... · Common 1000 sh.") and the dialog text (empty-list message). */
  async certificateList(query = '') {
    await this.ensureOption('Specific Document', this.searchCertificate);
    return this.listOf(this.searchCertificate, /^Cert #/, query);
  }
  /** Search Batch Reference entries ("DIR-000105 Direct issue · 2026-10-28 1 certs") and the dialog text. */
  async referenceList(query = '') {
    await this.ensureOption('Batch', this.searchReference);
    return this.listOf(this.searchReference, /^[A-Z]{3,4}-\d+ /, query);
  }

  /** Dev 2026-11-10 has no Void Option chosen at first: picks o when its search button is not offered yet. */
  private async ensureOption(o: VoidOption, search: Locator) {
    if (!(await search.isVisible().catch(() => false))) await this.chooseOption(o);
  }

  /**
   * The company's certificates as listed by Search Certificate ({ number, stockType }); the form is cancelled again.
   * Used to read printed certificate numbers back (TR-018): Dev lists a certificate once it is printed, before approval.
   */
  async voidableCertificates(company: string) {
    await this.openForm();
    await this.chooseCompany(company);
    const { names } = await this.certificateList();
    await this.closeForm();
    return names
      .map((n) => n.match(/^Cert #(\S+) .*· (.+?) [\d,]+ sh\.?$/))
      .filter((m): m is RegExpMatchArray => !!m)
      .map((m) => ({ number: m[1], stockType: m[2] }));
  }

  async chooseCertificate(no: string, stockType?: string) {
    const re = new RegExp(`^Cert #${escapeRe(no)} .*· ${stockType ? escapeRe(stockType) : ''}`);
    await this.ensureOption('Specific Document', this.searchCertificate);
    await this.listOf(this.searchCertificate, /^Cert #/, no, false, re);
    await this.page.getByRole('button', { name: re }).first().click();
    await this.page.waitForTimeout(2000);
  }

  async chooseReference(ref: string) {
    await this.ensureOption('Batch', this.searchReference);
    await this.listOf(this.searchReference, /^[A-Z]{3,4}-\d+ /, ref, false, new RegExp(`^${escapeRe(ref)} .* [1-9]\\d* certs$`));
    // Dev lists each direct issue twice ("Direct issue · n certs" and "DirectIssue · 0 certs"): take the one with certificates.
    const rows = this.page.getByRole('button', { name: new RegExp(`^${escapeRe(ref)} `) });
    const withCerts = rows.filter({ hasNotText: / 0 certs/ }).first();
    await (await withCerts.isVisible().catch(() => false) ? withCerts : rows.first()).click();
    await this.page.waitForTimeout(2000);
  }

  async typeRemarks(text: string) {
    await this.tapTitle();
    // The target card pushes Remarks below the dialog's fold: scroll the dialog first.
    await scrollIntoView(this.page, this.remarks, 120);
    const b = (await this.remarks.boundingBox())!;
    await this.page.mouse.click(b.x + 40, b.y + b.height / 2);
    await this.page.waitForTimeout(500);
    await this.page.keyboard.type(text, { delay: 20 });
    await this.page.waitForTimeout(500);
  }

  /** Fills the form (not submitted). */
  async fill(target: { company: string; certificate?: string; stockType?: string; reference?: string; remarks?: string }) {
    await this.chooseCompany(target.company);
    if (target.reference) {
      await this.chooseOption('Batch');
      await this.chooseReference(target.reference);
    } else {
      await this.chooseOption('Specific Document');
      await this.chooseCertificate(target.certificate!, target.stockType);
    }
    if (target.remarks) await this.typeRemarks(target.remarks);
  }

  /**
   * Clicks Void; returns the void request no., the banner, the POST /transactions/voids reply and the status after the
   * automatic POST /transactions/<ref>/submit (null when Dev did not send it).
   */
  async submit() {
    const sent = this.page.waitForResponse((r) => r.request().method() === 'POST' && /\/api\/transactions\/voids$/.test(r.url()), { timeout: 20_000 });
    const forwarded = this.page.waitForResponse((r) => r.request().method() === 'POST' && /\/api\/transactions\/VOID-\d+\/submit$/.test(r.url()), { timeout: 20_000 }).catch(() => null);
    const banner = this.page.getByText(VOID_MESSAGES.submitted).or(this.page.getByRole('button', { name: VOID_MESSAGES.submitted })).first();
    const shown = banner.waitFor({ timeout: 20_000 }).then(() => textOf(banner), () => '');
    await this.voidButton.click();
    const res = await sent;
    const body = await res.json().catch(() => ({})) as { id?: string; status?: string };
    expect(res.status(), `void request: ${JSON.stringify(body).slice(0, 300)}`).toBeLessThan(300);
    const sub = await forwarded;
    const submitted = sub ? { status: sub.status(), body: (await sub.json().catch(() => ({}))) as { status?: string } } : null;
    const message = await shown;
    return { ref: body.id ?? message.match(VOID_MESSAGES.submitted)?.[1] ?? '', message, body, submitted };
  }

  /** Opens the form, fills and submits it. */
  async request(target: Parameters<VoidPage['fill']>[0]) {
    await this.openForm();
    await this.fill(target);
    return this.submit();
  }

  // ------------------------------------------------------------ Void list and details (Transactions > Certificates > Voiding)

  /**
   * Transactions > Certificates with the Voiding type chip: VOID-000152 | void date | option | Ref. / Cert. no. |
   * stockholder | shares | Status: Pending - Team Leader | View.
   */
  async openVoidList() {
    await this.openTransactions();
    await this.page.getByRole('button', { name: 'Certificates', exact: true }).first().click();
    await this.page.waitForTimeout(2500);
    await this.page.getByRole('button', { name: /^Voiding( Voiding)?$/ }).first().click(); // chip label is doubled
    await this.page.waitForTimeout(2500);
  }

  /** The void list row text ("... Status: Submitted View"). */
  async voidRowText(ref: string) {
    await this.openVoidList();
    for (let p = 0; p < 10 && !(await this.listRow(ref).count()); p++) {
      const next = this.page.getByRole('button', { name: /^Next/ });
      if (!(await next.isEnabled().catch(() => false))) break;
      await next.click();
      await this.page.waitForTimeout(2000);
    }
    // The row's own label is empty: its cells carry the text (the snapshot reads them).
    return (await this.listRow(ref).first().ariaSnapshot()).replace(/^\s*- /gm, '').replace(/\s+/g, ' ');
  }

  /** Opens a void request's page (row View > View): VOID-000152 · Void, Voided certificates, Approval history. */
  async openVoid(ref: string) {
    await this.voidRowText(ref);
    await this.listRow(ref).getByRole('button', { name: 'View' }).click();
    // Dev 2026-11-10: View opens a menu (View / Print transaction / Download PDF).
    const item = this.page.getByRole('menuitem', { name: 'View', exact: true });
    if (await item.isVisible({ timeout: 3000 }).catch(() => false)) await item.click();
    await expect(this.voidHeader(ref), `${ref} page`).toBeVisible({ timeout: 20_000 });
    await this.page.waitForTimeout(1500);
  }

  /** The page's header group: "VOID-000006 · Void Status: Posted Company ... Void option ... Target cert 1 ...". */
  voidHeader(ref: string) {
    // A group when the page has an action button (Submit for approval, Undo / Correction Request), plain text otherwise.
    const name = new RegExp(`^${escapeRe(ref)} · Void`);
    return this.page.getByRole('group', { name }).or(this.page.getByText(name)).first();
  }

  /** Header, Voided certificates and Approval history of the open void page, as text. */
  async voidPageText() { return (await this.page.locator('body').ariaSnapshot()).replace(/\s+/g, ' '); }

  /**
   * The requester sends a saved (Submitted) void request to the Team Leader: its page > Submit for approval. Only for a
   * request that stayed Submitted: since 2026-11-10 Void sends it by itself.
   */
  async sendForApproval(ref: string) {
    await this.openVoid(ref);
    const sent = this.page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith(`/transactions/${ref}/submit`), { timeout: 20_000 });
    await this.page.getByRole('button', { name: /^Submit for approval/ }).click();
    const confirm = anyDialog(this.page).getByRole('button', { name: /^(Submit|Confirm|Yes)/i }).last();
    if (await confirm.isVisible({ timeout: 2000 }).catch(() => false)) await confirm.click();
    const res = await sent;
    expect(res.status(), `submitting ${ref} for approval: ${(await res.text().catch(() => '')).slice(0, 300)}`).toBeLessThan(300);
    return (await res.json().catch(() => ({}))) as { status?: string };
  }

  /** Requests the voiding (Void sends it to the Team Leader by itself); returns the void request no. */
  async requestAndSend(target: Parameters<VoidPage['fill']>[0]) {
    const { ref, submitted } = await this.request(target);
    expect(ref, 'void request no. (VOID-......)').toMatch(/^VOID-\d+$/);
    if (!submitted) await this.sendForApproval(ref); // the older Dev flow: saved as Submitted only
    return ref;
  }

  /** Signs in as a role and runs body with the void page on the Transactions list. */
  static async asRole<T>(browser: Browser, role: Role, body: (vp: VoidPage) => Promise<T>): Promise<T> {
    const { page, close } = await openAsRole(browser, role);
    try {
      const vp = new VoidPage(page);
      await vp.openTransactions();
      return await body(vp);
    } finally {
      await close();
    }
  }
}
