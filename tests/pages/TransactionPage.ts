import { Browser, Locator, Page, Response, expect } from '@playwright/test';
import { AppShell } from './AppShell';
import { enableFlutterSemantics, fieldValue, gotoWithRetry, pickMenuItem, scrollIntoView, typeInto } from '../helpers/flutter';
import { blocked } from '../helpers/blocked';
import { openAsRole } from '../helpers/roles';
import type { Role } from '../helpers/testUsers';
import { anyDialog } from '../helpers/dialogs';

// Shared parts of Transactions > Add a transaction > Companies > <type> (TR-001 Subscription, TR-002 Direct issue,
// TR-003 Transfer, TR-008 Redemption...) plus the Transactions list, a transaction's details, the approver actions
// (SL-007) and the in-app notifications (SL-004).
// Written from the UI designs before these screens could be tried in Dev: labels are the designs'. When Dev names
// something differently, change it here (or in the type's own page object) only.

export type CompanyTransactionType = 'Subscription' | 'Stock payment' | 'Direct issue' | 'Transfer' | 'Replacement' | 'Redemption' | 'Amendments';
/** Transaction type options of "Add a company transaction" per the latest UI design (TC-443). */
export const COMPANY_TRANSACTION_TYPES: CompanyTransactionType[] = ['Subscription', 'Stock payment', 'Direct issue', 'Transfer', 'Replacement', 'Redemption'];

/** Approver actions. The first level action is "Endorse" in SL-007 and "Approve" in the transaction stories. */
export type ReviewAction = 'Approve' | 'Return' | 'Reject';
const ACTION_WORDS: Record<ReviewAction, string> = { Approve: 'Approve|Endorse', Return: 'Return', Reject: 'Reject' };
const ACTION_NAME = (a: ReviewAction) => new RegExp(`^(${ACTION_WORDS[a]})`, 'i');

export const STATUS = {
  pending: /Pending( for)? Approval|For approval|Submitted|1st Level|First Level/i,
  approved: /Approved/i,
  returned: /Returned/i,
  rejected: /Rejected/i,
  printed: /Printed/i,
  posted: /Posted/i,
};

export const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** 2000 -> "2,000" */
export const shares = (n: number) => n.toLocaleString('en-US');
/** 100000 -> "100,000.00" */
export const money = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** "20,000" -> 20000 */
export const toNumber = (s: string) => Number(s.replace(/[^\d.-]/g, ''));
/** MM/DD/YYYY */
export const mmddyyyy = (d = new Date()) => `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}/${d.getFullYear()}`;

/** Text of an element as Flutter exposes it (aria-label and/or inner text). */
export async function textOf(l: Locator) {
  return (((await l.getAttribute('aria-label').catch(() => '')) ?? '') + ' ' + (await l.innerText().catch(() => ''))).trim();
}

const isPost = (r: Response) => r.request().method() === 'POST';

export class TransactionPage extends AppShell {
  constructor(page: Page) { super(page); }

  // ------------------------------------------------------------ Transactions list and the form

  get addTransaction() { return this.page.getByRole('button', { name: /^Add a transaction/i }); }
  /** The "Add a company transaction" dialog (Dev does not expose its title text, only the dialog and its type chips). */
  get formTitle() { return this.page.getByRole('dialog').filter({ hasText: /Transaction type/i }).first(); }
  typeOption(name: string) {
    const re = new RegExp(`^${escapeRe(name)}`, 'i');
    return this.page.getByRole('button', { name: re }).or(this.page.getByRole('radio', { name: re })).or(this.page.getByRole('tab', { name: re })).first();
  }
  /** A section heading / label of the form. */
  section(name: string | RegExp) {
    return typeof name === 'string' ? this.page.getByText(new RegExp(`^${escapeRe(name)}$`, 'i')).first() : this.page.getByText(name).first();
  }
  get cancelButton() { return this.page.getByRole('button', { name: 'Cancel', exact: true }); }
  get resetButton() { return this.page.getByRole('button', { name: /^(Reset|Clear form)$/i }); }
  get submitButton() { return this.page.getByRole('button', { name: /^Submit transaction/i }); }

  async openTransactions() {
    await gotoWithRetry(this.page, '/');
    await enableFlutterSemantics(this.page);
    await expect(this.menu('Transactions'), 'Transactions menu').toBeVisible({ timeout: 30_000 });
    await this.goTo('Transactions', /\/transactions/);
    await this.page.waitForTimeout(1500);
  }

  /**
   * On the Transactions page: selects the tab and clicks Add a transaction. Returns false when the old menu ("Add a
   * transaction for") does not offer the tab.
   * Dev 2026-11-23: Add a transaction opens the dialog of the page's active tab directly: Companies -> Subscription /
   * Direct issue / Transfer / Redemption; Certificates -> Replacement / Voiding. Earlier it showed a menu
   * (Companies / Certificates / Voiding request); both are handled.
   */
  async addTransactionFor(tab: 'Companies' | 'Certificates') {
    await this.page.getByRole('button', { name: tab, exact: true }).first().click();
    await this.page.waitForTimeout(1000);
    await this.addTransaction.click();
    const menu = this.page.getByText(/^Add a transaction for$/i).first();
    await expect(menu.or(this.page.getByRole('dialog')).first(), 'Add a transaction dialog').toBeVisible();
    if (await menu.isVisible().catch(() => false)) {
      const item = this.page.getByRole('menuitem', { name: new RegExp(`^${tab}`) }).or(this.page.getByRole('button', { name: new RegExp(`^${tab}`) })).last();
      if (!(await item.isVisible().catch(() => false))) return false;
      await item.click();
    }
    await this.page.waitForTimeout(1500);
    return true;
  }

  /** Transactions > Companies tab > Add a transaction: the "Add a company transaction" form (type not chosen yet). */
  async openCompanyTransaction() {
    await this.openTransactions();
    await this.addTransactionFor('Companies');
    await expect(this.formTitle, '"Add a company transaction" form').toBeVisible();
  }

  /**
   * Opens the form of a transaction type and waits for one of its sections. Blocks the case when Dev does not offer
   * the type yet (the pre-condition of every case of the story).
   */
  async openTypeForm(type: CompanyTransactionType, marker: string | RegExp, story: string) {
    await this.openCompanyTransaction();
    if (!(await this.typeOption(type).isVisible())) blocked(`The ${type} transaction type is not available in Dev yet (Add a company transaction offers no ${type}; ${story})`);
    await this.typeOption(type).click();
    await expect(this.section(marker), `the ${type} form`).toBeVisible();
  }

  /** Every transaction type the form offers, out of the known ones (in the design's order). */
  async typeOptions(): Promise<string[]> {
    const names: string[] = [];
    for (const t of [...COMPANY_TRANSACTION_TYPES, 'Amendments'] as const) if (await this.typeOption(t).isVisible()) names.push(t);
    return names;
  }

  // ------------------------------------------------------------ Generic fields

  textbox(label: string | RegExp, i = 0) {
    const name = typeof label === 'string' ? new RegExp(`^${escapeRe(label)}`, 'i') : label;
    return this.page.getByRole('textbox', { name }).nth(i);
  }
  dropdown(label: string | RegExp, i = 0) {
    const name = typeof label === 'string' ? new RegExp(`^${escapeRe(label)}`, 'i') : label;
    return this.page.getByRole('button', { name }).or(this.page.getByRole('combobox', { name })).nth(i);
  }

  /** What a (read-only) field shows (Flutter puts a disabled field's value in its label or value attribute, if anywhere). */
  async readOnlyText(field: Locator) {
    await scrollIntoView(this.page, field);
    return [await field.getAttribute('aria-label'), await field.getAttribute('value'), await field.inputValue().catch(() => '')].filter(Boolean).join(' ');
  }

  /** The value of an editable text field. */
  async valueOf(field: Locator) {
    await scrollIntoView(this.page, field);
    return fieldValue(this.page, field);
  }

  async type(field: Locator, text: string | number) {
    await typeInto(this.page, field, String(text));
    await this.page.keyboard.press('Tab');
    await this.page.waitForTimeout(400);
  }

  /** Picks an option in a dropdown by (part of) its name. */
  async choose(field: Locator, option: string | RegExp) {
    await scrollIntoView(this.page, field);
    await field.click();
    await pickMenuItem(this.page, typeof option === 'string' ? new RegExp(`^${escapeRe(option)}`, 'i') : option);
    await this.page.waitForTimeout(800);
  }

  /** Names offered by a dropdown (the menu is closed again afterwards). */
  async optionsOf(field: Locator): Promise<string[]> {
    await scrollIntoView(this.page, field);
    await field.click();
    const items = this.page.getByRole('menuitem');
    await items.first().waitFor();
    const names = (await items.evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()))).filter(Boolean);
    await this.page.keyboard.press('Escape');
    await this.page.waitForTimeout(300);
    return names;
  }

  /** Picks an entry in a searchable field (types part of it, then clicks the match) or a plain dropdown. */
  async search(field: Locator, text: string, match: string | RegExp = new RegExp(escapeRe(text), 'i')) {
    await scrollIntoView(this.page, field);
    const isSearch = (await field.getAttribute('role')) === 'textbox' || (await field.evaluate((e) => e.tagName === 'INPUT'));
    const re = typeof match === 'string' ? new RegExp(escapeRe(match), 'i') : match;
    if (isSearch) {
      await typeInto(this.page, field, text);
      await this.page.waitForTimeout(1500);
      await this.page.getByRole('menuitem', { name: re }).or(this.page.getByRole('option', { name: re })).or(this.page.getByRole('button', { name: re })).first().click();
    } else {
      await field.click();
      await pickMenuItem(this.page, re);
    }
    await this.page.waitForTimeout(1000);
  }

  /** Is the option drawn as selected (radio checked, or the selected state Flutter exposes on a button)? */
  async isSelected(el: Locator) {
    const state = (await el.getAttribute('aria-checked')) ?? (await el.getAttribute('aria-selected')) ?? (await el.getAttribute('aria-pressed'));
    return state === 'true';
  }

  // ------------------------------------------------------------ Common details

  get companyField() {
    return this.page.getByRole('button', { name: /^Company( code)?\b/i }).or(this.page.getByRole('textbox', { name: /^Company( code)?\b/i })).first();
  }
  get companyName() { return this.page.getByRole('textbox', { name: /^Company name/i }); }
  get transactionDate() { return this.page.getByRole('textbox', { name: /^Transaction date/i }).or(this.page.getByRole('button', { name: /^Transaction date/i })).first(); }
  get stockTypeField() { return this.dropdown(/^Stock type/i); }
  get parValue() { return this.textbox(/^Par value/i); }
  get referenceNo() { return this.page.getByRole('textbox', { name: /^Reference No/i }).or(this.page.getByText(/^Reference No/i)).first(); }
  get srfNo() { return this.textbox(/^(Request reference|SRF)/i); }
  get remarks() { return this.textbox(/^Remarks/i); }

  async chooseCompany(company: string) { await this.search(this.companyField, company); }
  async chooseStockType(name: string, field = this.stockTypeField) { await this.choose(field, new RegExp(`^${escapeRe(name)}$`, 'i')); }
  async stockTypeOptions(field = this.stockTypeField) { return this.optionsOf(field); }

  /** Sets a date field (date picker: picks the given day; plain field: types MM/DD/YYYY). Returns what was entered. */
  async setDate(field: Locator, date = new Date()) {
    const typed = mmddyyyy(date);
    await scrollIntoView(this.page, field);
    await field.click();
    const picker = this.page.getByRole('dialog').or(anyDialog(this.page)).last();
    if (await picker.isVisible().catch(() => false)) {
      await picker.getByRole('button', { name: new RegExp(`\\b${date.getDate()}\\b`) }).first().click().catch(() => undefined);
      await picker.getByRole('button', { name: /^(OK|Select|Done)$/i }).click();
    } else {
      await typeInto(this.page, field, typed);
      await this.page.keyboard.press('Tab');
    }
    await this.page.waitForTimeout(500);
    return typed;
  }

  /** True when clicking the field opens a date picker. */
  async opensDatePicker(field: Locator) {
    await scrollIntoView(this.page, field);
    await field.click();
    const picker = this.page.getByRole('dialog').or(anyDialog(this.page)).last();
    const shown = await picker.isVisible({ timeout: 3000 }).catch(() => false);
    if (shown) await this.page.keyboard.press('Escape');
    return shown;
  }

  /** The text a date field shows. */
  async dateText(field: Locator) {
    const label = (await field.getAttribute('aria-label')) ?? '';
    if (/\d/.test(label)) return label;
    return fieldValue(this.page, field);
  }

  setTransactionDate(date = new Date()) { return this.setDate(this.transactionDate, date); }
  transactionDateText() { return this.dateText(this.transactionDate); }

  // ------------------------------------------------------------ Panels, banners, documents

  /** Text of a group / panel whose accessible name matches. */
  async panelText(name: RegExp) {
    const panel = this.page.getByRole('group', { name }).last();
    await scrollIntoView(this.page, panel).catch(() => undefined);
    return textOf(panel);
  }

  /** Every text Flutter shows on screen (for checks on messages whose place is not designed yet). */
  async screenText() {
    const texts = await this.page.locator('flt-semantics').evaluateAll((els) =>
      els.filter((e) => e.childElementCount === 0 || e.getAttribute('aria-label')).map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()));
    return [...new Set(texts.filter(Boolean))].join('\n');
  }

  message(text: string | RegExp) { return this.page.getByText(text).first(); }
  /** The "Blocked: Submit unlocks once ..." message under the form. */
  get blockedMessage() { return this.page.getByText(/^Blocked:/).first(); }

  documentGroup(name: RegExp) { return this.page.getByRole('group', { name }).last(); }
  uploadButton(name: RegExp) {
    return this.documentGroup(name).getByRole('button', { name: /^(Upload|Attach|Choose file|Browse|Replace)/i })
      .or(this.page.getByRole('button', { name: new RegExp(`^(Upload|Attach) ${name.source}`, 'i') })).first();
  }
  removeButton(name: RegExp) { return this.documentGroup(name).getByRole('button', { name: /^(Remove|Delete)/i }).first(); }
  attachedFile(fileName: string) { return this.page.getByText(new RegExp(escapeRe(fileName))).first(); }

  async attach(name: RegExp, file: string) {
    await scrollIntoView(this.page, this.uploadButton(name));
    const chooser = this.page.waitForEvent('filechooser');
    await this.uploadButton(name).click();
    await (await chooser).setFiles(file);
    await this.page.waitForTimeout(1500);
  }

  async removeAttachment(name: RegExp) {
    await scrollIntoView(this.page, this.removeButton(name));
    await this.removeButton(name).click();
    await this.page.waitForTimeout(800);
  }

  // ------------------------------------------------------------ Submit

  /** Clicks Submit transaction and returns the save response (null when nothing was sent). */
  async submitAndCapture(timeout = 15_000) {
    const saved = this.page.waitForResponse((r) => isPost(r) && /\/api\/[^?]*(transaction|subscription|issue|transfer|redemption)/i.test(r.url()), { timeout }).catch(() => null);
    await scrollIntoView(this.page, this.submitButton);
    await this.submitButton.click();
    return saved;
  }

  /** Clicks Submit and checks the transaction was NOT saved and the form stays open. */
  async expectNotSubmitted(why: string) {
    if (await this.submitButton.isEnabled()) {
      const res = await this.submitAndCapture(8000);
      expect(res === null || res.status() >= 400, `${why}: the transaction must not be saved`).toBe(true);
    }
    await expect(this.formTitle, `${why}: the STO stays on the form`).toBeVisible();
  }

  /**
   * Submits the form, checks it was saved and the STO is back on the Transactions list; returns the reference no.
   * (matched in the save reply, else in the success message) and the success message text.
   */
  async submit(refRe: RegExp): Promise<{ ref: string; message: string }> {
    await expect(this.submitButton, 'Submit transaction is enabled').toBeEnabled();
    const res = await this.submitAndCapture();
    const body = res ? await res.text().catch(() => '') : '';
    expect(res?.status(), `submitting the transaction${res && !res.ok() ? `: ${body.slice(0, 300)}` : ''}`).toBeLessThan(300);
    // The toast's text can sit in its aria-label (Flutter) rather than in the element's own text.
    const toast = this.page.getByText(/submitted|success/i).or(this.page.getByRole('button', { name: /submitted|success/i })).first();
    const message = await toast.waitFor({ timeout: 5000 }).then(() => textOf(toast), () => '');
    await expect(this.page, 'the STO is returned to the Transactions list').toHaveURL(/\/transactions\/?(\?|$)/, { timeout: 20_000 });
    const ref = body.match(refRe)?.[0] ?? message.match(refRe)?.[0];
    expect(ref, `the saved transaction must have a ${refRe.source} reference no. (reply: ${body.slice(0, 200)})`).toBeTruthy();
    return { ref: ref!, message };
  }

  // ------------------------------------------------------------ Transactions list and details

  listRow(ref: string) { return this.page.getByRole('row', { name: new RegExp(escapeRe(ref)) }); }

  /** Every reference no. of a format the Transactions list shows. */
  async listedReferences(refRe: RegExp): Promise<string[]> {
    const text = await this.page.getByRole('row').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '')).join(' '));
    return [...new Set(text.match(new RegExp(refRe.source, 'g')) ?? [])];
  }

  /** The Transactions list row text of a transaction (status, kind, ...). */
  async rowText(ref: string) {
    const row = this.listRow(ref);
    await expect(row, `${ref} in the Transactions list`).toBeVisible({ timeout: 20_000 });
    return textOf(row);
  }

  /** Opens the details of a listed transaction (Actions > View, or a click on the row). */
  async openDetails(ref: string) {
    const row = this.listRow(ref);
    await expect(row, `${ref} in the Transactions list`).toBeVisible({ timeout: 20_000 });
    const actions = row.getByRole('button', { name: 'Actions' });
    if (await actions.isVisible()) {
      await actions.click();
      await this.page.getByRole('menuitem', { name: /^(View|Review|Open)/ }).first().click();
    } else {
      await row.click();
    }
    await this.page.waitForTimeout(2000);
  }

  get detailsView() { return this.page.getByRole('alertdialog').or(this.page.getByRole('dialog')).last(); }

  /** Opens the details of a listed transaction and returns their text (the dialog, else the whole screen). */
  async detailsText(ref: string) {
    await this.openDetails(ref);
    if (await this.detailsView.isVisible().catch(() => false)) return textOf(this.detailsView);
    return this.screenText();
  }

  /** The audit trail / history of a transaction, as text (its details, on the Audit trail / History tab when there is one). */
  async historyText(ref: string) {
    await this.openTransactions();
    await this.openDetails(ref);
    const tab = this.page.getByRole('button', { name: /^(Audit trail|History|Activity|Print log)/i }).or(this.page.getByRole('tab', { name: /^(Audit trail|History|Activity)/i })).first();
    if (await tab.isVisible().catch(() => false)) {
      await tab.click();
      await this.page.waitForTimeout(1500);
    }
    return this.screenText();
  }

  /** Names of the action buttons / menu items offered for a transaction (on its row menu and in its details). */
  async actionsOf(ref: string): Promise<string[]> {
    const names = new Set<string>();
    const row = this.listRow(ref);
    await expect(row, `${ref} in the Transactions list`).toBeVisible({ timeout: 20_000 });
    const menu = row.getByRole('button', { name: 'Actions' });
    if (await menu.isVisible()) {
      await menu.click();
      for (const n of await this.page.getByRole('menuitem').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()))) names.add(n);
      await this.page.keyboard.press('Escape');
    }
    await this.openDetails(ref);
    for (const n of await this.page.getByRole('button').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()))) names.add(n);
    return [...names].filter(Boolean);
  }

  /** Searches the Transactions list (search box or filters) for a text. */
  async searchList(text: string) {
    const box = this.page.getByRole('textbox', { name: /^Search/i }).first();
    if (await box.isVisible().catch(() => false)) {
      await typeInto(this.page, box, text);
      await this.page.keyboard.press('Enter');
      await this.page.waitForTimeout(2000);
    }
  }

  // ------------------------------------------------------------ Review actions (SL-007)

  get approvalsMenu() { return this.page.getByRole('button', { name: 'Approvals', exact: true }); }

  /**
   * Approvals (sidebar of the approver roles, seen 2026-10-28): the transactions pending the user's review. A row's
   * button (Endorse) opens the transaction page with Endorse / Reject / Return; the Transactions details have none.
   */
  async openApproval(ref: string) {
    await this.approvalsMenu.click();
    await this.page.waitForTimeout(2500);
    const row = this.page.getByRole('row', { name: new RegExp(escapeRe(ref)) }).first();
    // Narrow the queue to the transaction's type (chips above the list, seen 2026-11-06 with 159 pending items).
    const chip = { RED: 'Redemption', DIR: 'Direct issue', TRF: 'Transfer', SUB: 'Subscription', REP: 'Replacement', RPL: 'Replacement', RPC: 'Replacement' }[ref.split('-')[0]];
    const typeChip = chip ? this.page.getByRole('button', { name: chip, exact: true }).first() : null;
    if (typeChip && !(await row.isVisible().catch(() => false)) && (await typeChip.isVisible().catch(() => false))) {
      await typeChip.click();
      await this.page.waitForTimeout(2500);
    }
    // The queue is paged: page on with Next until the transaction shows.
    for (let p = 0; p < 15 && !(await row.isVisible().catch(() => false)); p++) {
      const next = this.page.getByRole('button', { name: /^Next/ });
      if (!(await next.isEnabled().catch(() => false))) break;
      await next.click();
      await this.page.waitForTimeout(3000);
    }
    if (!(await row.isVisible({ timeout: 10_000 }).catch(() => false))) {
      // Still not listed (long or slow queue): the row only opens the transaction page, so open it by its route.
      await gotoWithRetry(this.page, `/transactions/${ref}`);
      await enableFlutterSemantics(this.page);
      await expect(this.page.getByRole('button', { name: ACTION_NAME('Approve') }).first(), `${ref}: not found in Approvals; its page offers no Endorse / Approve`).toBeVisible({ timeout: 30_000 });
      await this.page.waitForTimeout(1000);
      return;
    }
    await row.getByRole('button').first().click();
    const opened = this.page.getByRole('button', { name: 'Back to transactions' }).or(this.reviewDialog).first();
    if (!(await opened.waitFor({ timeout: 20_000 }).then(() => true, () => false))) {
      // Dev 2026-11-09: a click on the row's first button no longer always opens the transaction (the REF NO. is drawn as
      // a link); open its page by its route, as above.
      await gotoWithRetry(this.page, `/transactions/${ref}`);
      await enableFlutterSemantics(this.page);
      await expect(this.page.getByRole('button', { name: ACTION_NAME('Approve') }).first(), `${ref}: listed in Approvals, but its page offers no Endorse / Approve`).toBeVisible({ timeout: 30_000 });
    }
    await this.page.waitForTimeout(1000);
  }

  /**
   * The "Review transaction" dialog that Approvals > Review → opens (Dev 2026-11-05, STS-40): details, Approval trail,
   * "Comments · required to return or reject" (sent as the reason of Approve), Close / Reject / Return to encoder / Approve.
   * Return to encoder and Reject open a second dialog with mandatory remarks (Confirm return / Reject disabled until typed).
   */
  get reviewDialog() { return this.page.getByRole('dialog').filter({ has: this.page.getByRole('textbox', { name: 'Add a note for the encoder' }) }).last(); }
  get reviewComments() { return this.reviewDialog.getByRole('textbox', { name: 'Add a note for the encoder' }); }
  /** Text of the open Review transaction dialog. */
  async reviewText() { return (await textOf(this.reviewDialog.getByRole('group').first())).replace(/\s+/g, ' '); }

  /**
   * Approve / endorse, return or reject a transaction, with remarks when the dialog asks for them: from Approvals when the
   * user has that menu, else from the transaction's details.
   */
  async review(ref: string, action: ReviewAction, remarks = '') {
    if (await this.approvalsMenu.isVisible().catch(() => false)) await this.openApproval(ref);
    else await this.openDetails(ref);
    return this.decide(ref, action, remarks);
  }

  /** Approve / return / reject the transaction whose page, details or Review dialog is open; returns the decision reply. */
  async decide(ref: string, action: ReviewAction, remarks = '') {
    const decided = this.page.waitForResponse((r) => r.request().method() !== 'GET' && r.url().includes(ref), { timeout: 20_000 }).catch(() => null);
    const inDialog = await this.reviewDialog.isVisible().catch(() => false);
    // Review dialog: Approve takes the remarks from its Comments box and decides at once (no second dialog).
    if (inDialog && action === 'Approve' && remarks) await typeInto(this.page, this.reviewComments, remarks);
    const button = (inDialog ? this.reviewDialog : this.page).getByRole('button', { name: ACTION_NAME(action) }).last();
    await expect(button, `${action} action on ${ref}`).toBeVisible();
    await button.click();
    // Dev 2026-11-24: after Approve the Review dialog stays open ("Review closed"); it is not a confirm dialog. But when
    // the transaction carries an override / exception (e.g. a void), Endorse opens an alertdialog "Endorse Transaction -
    // An override or exception is present. Mandatory remarks are required:" (textbox "Remarks (Required) *", Cancel /
    // Endorse, disabled until remarks are typed); while it is open the Review dialog leaves the semantics tree.
    const prompt = anyDialog(this.page).filter({ has: this.page.getByRole('textbox', { name: /^Remarks \(Required\)/i }) }).last();
    const remarksPrompt = inDialog && action === 'Approve' && await prompt.waitFor({ timeout: 4000 }).then(() => true, () => false);
    const dialog = remarksPrompt ? prompt : inDialog ? anyDialog(this.page).last() : this.page.getByRole('alertdialog').or(this.page.getByRole('dialog')).last();
    const confirmStep = !(inDialog && action === 'Approve') || remarksPrompt;
    if (confirmStep && await dialog.isVisible({ timeout: 3000 }).catch(() => false)) {
      // Return / Reject ask for mandatory remarks; the confirm button stays disabled until they are typed (the field is
      // drawn a moment after the dialog, so wait for it and type again if the text did not take). Approve's confirm is
      // enabled without remarks, so always type them once.
      const box = dialog.getByRole('textbox').first();
      const confirm = dialog.getByRole('button', { name: new RegExp(`^(${ACTION_WORDS[action]}|Confirm|Yes|Submit)`, 'i') }).last();
      if (remarksPrompt && !remarks) remarks = 'Approved for testing';
      if (remarks &&(await box.waitFor({ timeout: 3000 }).then(() => true, () => false))) {
        await typeInto(this.page, box, remarks);
        await this.page.waitForTimeout(500);
        for (let attempt = 0; attempt < 2 && !(await confirm.isEnabled().catch(() => false)); attempt++) {
          await typeInto(this.page, box, remarks);
          await this.page.waitForTimeout(500);
        }
      }
      await expect(confirm, `${action} ${ref}: confirm button`).toBeEnabled();
      await confirm.click();
    }
    const res = await decided;
    const reply = res && !res.ok() ? `: ${(await res.text().catch(() => '')).slice(0, 300)}` : '';
    expect(res?.status(), `${action} ${ref}${reply}`).toBeLessThan(300);
    await this.page.waitForTimeout(2000);
    /** The decision reply (the transaction with its approvals: level, decision, actor, reason, decidedAt). */
    return res ? await res.text().catch(() => '') : '';
  }

  /**
   * Team Leader approval, then the 2nd level only when the transaction still waits for it. Dev (2026-11-06): a Redemption is
   * Approved after the 1st level (RED-000034: one approval); voids keep the 2nd level (SL-008).
   */
  static async approveAllLevels(browser: Browser, approvers: { firstApprover: Role; secondApprover: Role }, ref: string) {
    const reply = await TransactionPage.reviewAs(browser, approvers.firstApprover, ref, 'Approve', 'Endorsed for testing');
    const status = (() => { try { return (JSON.parse(reply) as { status?: string }).status; } catch { return undefined; } })();
    if (status !== 'Approved') await TransactionPage.reviewAs(browser, approvers.secondApprover, ref, 'Approve', 'Approved for testing');
  }

  /** Signs in as a role, opens the Transactions list and acts on the transaction; returns the decision reply. */
  static async reviewAs(browser: Browser, role: Role, ref: string, action: ReviewAction, remarks = '') {
    const { page, close } = await openAsRole(browser, role);
    try {
      const tp = new TransactionPage(page);
      await tp.openTransactions();
      return await tp.review(ref, action, remarks);
    } finally {
      await close();
    }
  }

  /** Signs in as a role and runs body on the Transactions list. */
  static async asRole<T>(browser: Browser, role: Role, body: (tp: TransactionPage) => Promise<T>): Promise<T> {
    const { page, close } = await openAsRole(browser, role);
    try {
      const tp = new TransactionPage(page);
      await tp.openTransactions();
      return await body(tp);
    } finally {
      await close();
    }
  }

  // ------------------------------------------------------------ Notifications (SL-004)

  get notificationsButton() { return this.page.getByRole('button', { name: /^Notifications?/i }); }

  /** Opens the in-app notifications and returns their text. Blocks the case when the app has no notifications yet. */
  async notificationsText() {
    if (!(await this.notificationsButton.isVisible())) blocked('In-app notifications (SL-004) are not available in Dev yet: no Notifications button in the header');
    await this.notificationsButton.click();
    await this.page.waitForTimeout(1500);
    // The panel (seen 2026-10-26) is an unnamed group: "Notifications", Mark all as read, All / Unread, the list, View all.
    const panel = this.page.getByRole('group').filter({ has: this.page.getByRole('button', { name: 'View all notifications' }) })
      .or(this.page.getByRole('menu')).or(this.page.getByRole('dialog')).last();
    const text = await textOf(panel);
    await this.page.keyboard.press('Escape');
    return text;
  }

  /** The notifications of a role, signed in in a fresh context. */
  static notificationsOf(browser: Browser, role: Role) {
    return TransactionPage.asRole(browser, role, (tp) => tp.notificationsText());
  }
}

/** The notification lines that mention a reference no. (lines of the notifications panel text). */
export const notificationsFor = (text: string, ref: string) => text.split(/\n| {2,}/).filter((l) => l.includes(ref)).join('\n');
