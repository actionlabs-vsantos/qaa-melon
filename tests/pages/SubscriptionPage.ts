import { Browser, Locator, Page, TestInfo, expect } from '@playwright/test';
import { TransactionPage, escapeRe, money, textOf, toNumber } from './TransactionPage';
import { approverAccount } from '../helpers/approverRoles';
import { sampleFile } from '../helpers/sampleFiles';
import { pickMenuItem, scrollIntoView, typeInto } from '../helpers/flutter';
import { TxData } from '../helpers/transactionData';
import { dateStamp } from '../helpers/testData';
import { chosenCompany, pickCompany } from '../helpers/companyTypeAhead';

// Transactions > Add a transaction > Companies > Subscription (user story TR-001), as built in Dev (2026-10-26).
// Dev quirks this page object works around:
// - The form's fields have no accessible names: text fields are found by their order in the dialog, dropdowns by the
//   value they show, read-only values by their position under the field label.
// - The Company / Stockholder type-ahead lists only appear after another field of the form changes: chooseCompany and
//   chooseStockholder toggle Stock source to make them appear (chooseCommon sets Stock source afterwards).
// - Right after a dropdown change a text field may not take focus for a moment: type() retries.
// - Pick the stockholder before the stock type: after a stock type is chosen the stockholder search stops taking focus.
// - Subscription Price per Share is the par value and read-only; the Reference No. (SUB-) is only given on save.

export type SubscriptionType = 'New' | 'Unissued' | 'Additional';
export const SUBSCRIPTION_TYPES: SubscriptionType[] = ['New', 'Unissued', 'Additional'];
export const STOCK_SOURCES = ['Original Issue', 'Subsequent Issue', 'Stock Dividend'];
export const SUB_REFERENCE = /SUB-\d+/;
export const AGREEMENT_FILE = 'subscription-agreement.pdf';
export const PROOF_FILE = 'proof-of-payment.pdf';
export const AGREEMENT_GROUP = /Supporting documents/i;
export const CREATED_MESSAGE = 'The subscription was created successfully.';

export const SUBSCRIPTION_MESSAGES = {
  sharesPositive: 'Enter at least 1 share',
  exceedsAvailable: /Cannot exceed the available shares \(([\d,]+)\)/,
  paymentPositive: 'Enter a payment amount more than 0',
  exceedsBalance: /Payment can't exceed the balance \(([\d,.]+)\)\./,
  /** Shown for each empty required field when Submit transaction is clicked (TC-368). */
  required: ['Choose a company', 'Choose a stock type', 'Choose a stock source', 'Choose a stockholder', 'Choose a subscription type', 'Enter at least 1 share'],
};

/** The field labels per section of the Dev form (TC-340). */
export const SUBSCRIPTION_FIELDS: Record<string, string[]> = {
  'Common details': ['Company', 'Stock type', 'Request reference (SRF no.)', 'Transaction date', 'Stock source', 'Stockholder', 'Remarks'],
  'Subscription details': ['Subscription no.', 'Subscription type', 'Available shares', 'AUTHORIZED', 'SUBSCRIBED', 'AVAILABLE', 'Number of shares',
    'Subscription price per share', 'Total subscription amount'],
  Payments: ['PAYMENT AMOUNT', 'PAYMENT DATE', 'OR / REFERENCE NO.', 'PROOF OF PAYMENT', 'Add payment', 'Total paid', 'Balance', 'Payment status'],
  'Supporting documents': ['Document', 'Attach file'],
};

const DATE = /^(Choose date|\d{4}-\d{2}-\d{2})$/;
const sourceName = new RegExp(`^(Select a stock source|${STOCK_SOURCES.join('|')})$`);
const typeName = new RegExp(`^(Select a subscription type|${SUBSCRIPTION_TYPES.join('|')})$`);

export interface Payment { amount: number | string; or?: string; proof?: boolean }

export class SubscriptionPage extends TransactionPage {
  constructor(page: Page) { super(page); }

  /** The open dialog: the Add a company transaction form, or the Record payment form. */
  get form() { return this.page.getByRole('dialog').first(); }

  async openForm() {
    await this.openTypeForm('Subscription', /^Subscription details$/i, 'TR-001');
  }

  /** Transactions > Companies tab (the list of company transactions). */
  async openList() {
    await this.openTransactions();
    await this.page.getByRole('button', { name: 'Companies', exact: true }).first().click();
    await this.page.waitForTimeout(2500);
  }

  // ------------------------------------------------------------ Fields

  override get companyField() { return this.form.getByRole('textbox').nth(0); }
  override get srfNo() { return this.form.getByRole('textbox').nth(1); }
  get stockholderField() { return this.form.getByRole('textbox').nth(2); }
  override get remarks() { return this.form.getByRole('textbox').nth(3); }
  get numberOfShares() { return this.form.getByRole('textbox').nth(4); }
  override get transactionDate() { return this.form.getByRole('button', { name: DATE }).first(); }
  get stockSource() { return this.form.getByRole('button', { name: sourceName }).first(); }
  get subscriptionType() { return this.form.getByRole('button', { name: typeName }).first(); }
  // Payment rows follow Number of shares: amount and OR no. per row (named by their placeholder only while empty).
  paymentAmount(i = 0) { return this.form.getByRole('textbox').nth(5 + 2 * i); }
  orNo(i = 0) { return this.form.getByRole('textbox').nth(6 + 2 * i); }
  /** Payment date i (the first date button of the create form is the Transaction date). */
  paymentDate(i = 0) { return this.form.getByRole('button', { name: DATE }).nth(i + 1); }
  get addPaymentButton() { return this.form.getByRole('button', { name: 'Add payment' }); }
  get recordPaymentButton() { return this.page.getByRole('button', { name: 'Record payment' }).last(); }

  /** The control right under a field label (same left edge), e.g. the Stock type dropdown. */
  async controlUnder(label: RegExp, role: 'button' | 'textbox' = 'button'): Promise<Locator> {
    const lab = this.form.getByText(label).first();
    await scrollIntoView(this.page, lab);
    const lb = (await lab.boundingBox())!;
    const all = this.form.getByRole(role);
    const boxes = await all.evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return [r.x, r.y]; }));
    let best = -1;
    boxes.forEach(([x, y], i) => {
      const dy = y - lb.y;
      if (dy > 0 && dy < 100 && Math.abs(x - lb.x) < 40 && (best < 0 || dy < boxes[best][1] - lb.y)) best = i;
    });
    if (best < 0) throw new Error(`No ${role} under the "${label.source}" label`);
    return all.nth(best);
  }

  stockTypeButton() { return this.controlUnder(/^Stock type/i); } // "Stock Type" since Dev 2026-11-23

  /** Every text under root (own text of an element, else its aria-label) with its position. */
  texts(root: Locator) {
    return root.evaluate((el) => {
      const out: { t: string; x: number; y: number }[] = [];
      el.querySelectorAll('*').forEach((e) => {
        if (/^(SCRIPT|STYLE|NOSCRIPT)$/.test(e.tagName)) return;
        const own = [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => (n.textContent ?? '').trim()).join(' ').trim();
        const t = own || (e.getAttribute('aria-label') ?? '').trim();
        if (!t) return;
        const r = e.getBoundingClientRect();
        out.push({ t, x: r.x, y: r.y });
      });
      return out;
    });
  }

  /** Every text on screen, one per line (this Flutter build draws labels as plain text, not as semantics nodes). */
  override async screenText() {
    return [...new Set((await this.texts(this.page.locator('body'))).map((n) => n.t))].join('\n');
  }

  /** The read-only value shown under a label of the form (Subscription no., AUTHORIZED, Total paid, ...). */
  async valueUnder(label: RegExp): Promise<string> {
    await scrollIntoView(this.page, this.form.getByText(label).first()).catch(() => undefined);
    const nodes = await this.texts(this.form);
    const lab = nodes.find((n) => label.test(n.t));
    if (!lab) return '';
    const under = nodes.filter((n) => n !== lab && n.y > lab.y && n.y - lab.y < 90 && Math.abs(n.x - lab.x) < 60).sort((a, b) => a.y - b.y);
    return under[0]?.t ?? '';
  }

  async amountUnder(label: RegExp) { return toNumber(await this.valueUnder(label)); }
  async subscriptionNoText() { return this.valueUnder(/^Subscription no\.?$/i); }
  async priceText() { return this.valueUnder(/^Subscription price per share$/i); }
  async totalText() { return this.valueUnder(/^Total subscription amount$/i); }
  async totalPaidText() { return this.valueUnder(/^Total paid/i); }
  async balanceText() { return this.valueUnder(/^Balance/i); }
  async paymentStatus() {
    const s = await this.form.getByText(/^Status: /).first().textContent().catch(() => '');
    return (s ?? '').replace(/^Status:\s*/, '').trim();
  }
  /** What the Company field shows (Flutter only puts the value in the page while the field has the focus). */
  async companyText() {
    // The field's own node, else Flutter's editing box (after pickCompany the form's node stays empty): see chosenCompany.
    return chosenCompany(this.page, this.companyField);
  }
  /** The value a dropdown shows. */
  async shownIn(dropdown: Locator) { return textOf(dropdown); }

  /** Authorized / Subscribed / Available of Subscription details. */
  async shareFigures() {
    return {
      authorized: await this.amountUnder(/^AUTHORIZED$/),
      subscribed: await this.amountUnder(/^SUBSCRIBED$/),
      available: await this.amountUnder(/^AVAILABLE$/),
    };
  }

  /** Options of a dropdown, without its "Select a ..." placeholder. */
  override async optionsOf(field: Locator): Promise<string[]> {
    // The options load after the form opens and the menu can open before all its items are built: read it again
    // until the list is not empty and stops growing.
    const read = async () => {
      await scrollIntoView(this.page, field);
      await field.click();
      await this.page.getByRole('menuitem').first().waitFor();
      await this.page.waitForTimeout(1200); // the items after the placeholder are built a moment later
      const all = await this.page.getByRole('menuitem').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()));
      await this.page.keyboard.press('Escape');
      await this.page.waitForTimeout(300);
      return all.filter(Boolean);
    };
    let names: string[] = [];
    for (let i = 0; i < 6; i++) {
      const now = (await read()).filter((n) => !/^Select a /.test(n));
      if (i > 0 && now.length && now.length === names.length) return now;
      names = now;
      await this.page.waitForTimeout(800);
    }
    return names;
  }

  // ------------------------------------------------------------ Steps

  /** Types into a text field; retries while the form keeps the field from taking focus after a change. */
  override async type(field: Locator, text: string | number, leave = true) {
    for (let i = 0; ; i++) {
      await scrollIntoView(this.page, field);
      await this.page.keyboard.press('Escape');
      const box = await this.form.boundingBox();
      if (box) await this.page.mouse.click(box.x + box.width / 2, box.y + 30); // the dialog title: closes leftover overlays
      await this.page.waitForTimeout(600 + i * 400);
      try {
        await typeInto(this.page, field, String(text));
        break;
      } catch (e) {
        if (i >= 4) throw e;
      }
    }
    if (leave) await this.page.keyboard.press('Tab');
    await this.page.waitForTimeout(500);
  }

  /** Changes Stock source, which makes a pending type-ahead list appear. */
  private async nudge() {
    const now = (await this.stockSource.getAttribute('aria-label')) || (await this.stockSource.textContent()) || '';
    await this.stockSource.click();
    await pickMenuItem(this.page, now.trim() === 'Subsequent Issue' ? /^Original Issue$/ : /^Subsequent Issue$/);
    await this.page.waitForTimeout(800);
  }

  /** Types in a type-ahead field and picks the suggestion that contains the text (name or code). */
  private async typeAhead(field: Locator, text: string) {
    const option = this.page.getByRole('button', { name: new RegExp(escapeRe(text), 'i') })
      .or(this.page.getByRole('menuitem', { name: new RegExp(escapeRe(text), 'i') })).first();
    await this.type(field, text, false); // Tab would close the suggestions
    await this.page.waitForTimeout(1500);
    for (let i = 0; i < 3 && !(await option.isVisible().catch(() => false)); i++) await this.nudge();
    await option.click();
    await this.page.waitForTimeout(1500);
    await this.blur(); // the suggestions can open again over the form while the field keeps the focus
  }

  /** Takes the focus off the form's fields (Escape, then a click on the dialog title). */
  async blur() {
    await this.page.keyboard.press('Escape');
    const box = await this.form.boundingBox();
    if (box) await this.page.mouse.click(box.x + box.width / 2, box.y + 30);
    await this.page.waitForTimeout(600);
  }

  /**
   * Since Dev 2026-11-24 the Company field loses the focus as soon as its search answers while Flutter semantics is on (no
   * suggestion appears): typed with semantics off (helpers/companyTypeAhead), like Direct issue. Call it right after openForm().
   */
  override async chooseCompany(company: string) {
    await pickCompany({ page: this.page, addTransaction: this.addTransaction, chip: this.typeOption('Subscription'), companyField: this.companyField, blur: () => this.blur() }, 'Subscription', company);
  }
  async chooseStockholder(stockholder: string) { await this.typeAhead(this.stockholderField, stockholder); }
  override async chooseStockType(name: string) {
    await this.choose(await this.stockTypeButton(), new RegExp(`^${escapeRe(name)}$`, 'i'));
    await this.page.waitForTimeout(1500);
  }
  override async stockTypeOptions() {
    // The company's stock types load after the company is chosen: look again when the list is still empty.
    for (let i = 0; ; i++) {
      const names = await this.optionsOf(await this.stockTypeButton());
      if (names.length || i >= 2) return names;
      await this.page.waitForTimeout(2000);
    }
  }

  async chooseCommon(d: TxData, stockholder = d.stockholders[0], company = d.company, stockType = d.stockType) {
    await this.chooseCompany(company);
    await this.chooseStockholder(stockholder);
    await this.chooseStockType(stockType);
    await this.choose(this.stockSource, /^Original Issue$/);
  }

  async chooseType(type: SubscriptionType) { await this.choose(this.subscriptionType, new RegExp(`^${type}$`, 'i')); }

  /** Number of shares. The price per share is the read-only par value: a different price cannot be entered. */
  async setShares(n: number | string, price?: string) {
    await this.type(this.numberOfShares, n);
    if (price !== undefined) {
      const shown = await this.priceText();
      expect(toNumber(shown), `Subscription price per share ${price}: it is read-only and shows the par value ${shown}`).toBe(toNumber(price));
    }
  }

  /** Picks a day in the date picker a date button opens (today by default). */
  async pickDate(button: Locator, date = new Date()) {
    await scrollIntoView(this.page, button);
    await button.click();
    const picker = this.page.getByRole('dialog').last();
    await picker.getByRole('button', { name: new RegExp(`^${date.getDate()}, `) }).first().click();
    await picker.getByRole('button', { name: 'OK' }).click();
    await this.page.waitForTimeout(600);
  }

  /** Attach file buttons above (proofs of payment) or below (supporting documents) the Supporting documents heading. */
  private async buttonsBy(name: string | RegExp, belowDocuments: boolean): Promise<Locator[]> {
    // The Record payment dialog has no Supporting documents section: every button counts as "above" it there.
    // Dev uses Title Case now ("Attach File", "Supporting Documents"): match both without case.
    const heading = this.form.getByText(/^Supporting documents$/i).first();
    let hy = Infinity;
    if (await heading.count()) {
      await scrollIntoView(this.page, heading).catch(() => undefined);
      hy = (await heading.boundingBox())?.y ?? Infinity;
    }
    const all = this.form.getByRole('button', { name: typeof name === 'string' ? new RegExp(`^${escapeRe(name)}$`, 'i') : name });
    const ys = await all.evaluateAll((els) => els.map((e) => e.getBoundingClientRect().y));
    return ys.map((y, i) => ({ y, i })).filter(({ y }) => (belowDocuments ? y > hy : y < hy)).map(({ i }) => all.nth(i));
  }

  private async upload(button: Locator, file: string) {
    await scrollIntoView(this.page, button);
    const chooser = this.page.waitForEvent('filechooser');
    await button.click();
    await (await chooser).setFiles(file);
    await this.page.waitForTimeout(1500);
  }

  /** Fills payment i (adds the row first when needed): amount, today's date, OR no. and (by default) the proof. */
  async addPayment(i: number, p: Payment, testInfo: TestInfo) {
    if ((await this.paymentAmount(i).count()) === 0) {
      await scrollIntoView(this.page, this.addPaymentButton);
      await this.addPaymentButton.click();
      await this.page.waitForTimeout(800);
    }
    await this.type(this.paymentAmount(i), p.amount);
    await this.pickDate(this.paymentDate(i));
    await this.type(this.orNo(i), p.or ?? `OR-${dateStamp()}${i ? `-${i}` : ''}`);
    if (p.proof !== false) {
      const [proof] = await this.buttonsBy('Attach file', false);
      expect(proof, `an Attach file (proof of payment) button for payment ${i + 1}`).toBeTruthy();
      await this.upload(proof, await sampleFile(this.page, testInfo, 'pdf', PROOF_FILE));
    }
  }

  async removePayment(i: number) {
    const rows = await this.buttonsBy('Remove', false);
    await rows[i].click();
    await this.page.waitForTimeout(600);
  }

  async attachAgreement(testInfo: TestInfo) {
    const [attach] = await this.buttonsBy('Attach file', true);
    await this.upload(attach, await sampleFile(this.page, testInfo, 'pdf', AGREEMENT_FILE));
  }

  override async removeAttachment() {
    const [remove] = await this.buttonsBy(/^Remove( file)?$/, true);
    await remove.click();
    await this.page.waitForTimeout(800);
  }

  /** Opens the form and fills a complete subscription (not submitted). paid: amount of the one payment (default: all; 0: none). */
  async prepare(testInfo: TestInfo, d: TxData, o: { type?: SubscriptionType; shares?: number; price?: string; paid?: number; remarks?: string; srf?: string; stockholder?: string } = {}) {
    await this.openForm();
    await this.chooseCommon(d, o.stockholder);
    if (o.srf) await this.type(this.srfNo, o.srf);
    if (o.remarks) await this.type(this.remarks, o.remarks);
    await this.chooseType(o.type ?? 'New');
    await this.setShares(o.shares ?? 100, o.price);
    const total = toNumber(await this.totalText());
    if (o.paid !== 0) await this.addPayment(0, { amount: money(o.paid ?? total).replace(/,/g, '') }, testInfo);
    await this.attachAgreement(testInfo);
    return { total };
  }

  async create(testInfo: TestInfo, d: TxData, o: Parameters<SubscriptionPage['prepare']>[2] = {}) {
    const { total } = await this.prepare(testInfo, d, o);
    const r = await this.submit(SUB_REFERENCE);
    return { ...r, total };
  }

  /** Fresh form, company and stock type chosen: the share figures it shows. */
  async figuresFor(d: TxData) {
    await this.openForm();
    await this.chooseCompany(d.company);
    await this.chooseStockType(d.stockType);
    return this.shareFigures();
  }

  /** Opens Record payment of a listed subscription (Actions > Record payment, or Actions > Edit > Record payment). */
  async openRecordPayment(ref: string) {
    const row = this.listRow(ref);
    await expect(row, `${ref} in the Transactions list`).toBeVisible({ timeout: 20_000 });
    await row.getByRole('button', { name: 'Actions' }).click();
    await this.page.waitForTimeout(800);
    const direct = this.page.getByRole('menuitem', { name: 'Record payment' });
    if (await direct.isVisible().catch(() => false)) await direct.click();
    else {
      await this.page.getByRole('menuitem', { name: 'Edit' }).click();
      await this.page.waitForTimeout(1500);
      await this.page.getByRole('button', { name: 'Record payment' }).or(this.page.getByRole('menuitem', { name: 'Record payment' })).first().click();
    }
    await expect(this.form.getByText(/^New payments$/), 'the Record payment form').toBeVisible();
  }

  /** Fills the new payment of Record payment (the row still showing its placeholders; previous payments are above it). */
  async fillNewPayment(p: Payment, testInfo: TestInfo) {
    await this.type(this.form.getByRole('textbox', { name: 'Enter payment amount' }).first(), p.amount);
    await this.pickDate(this.form.getByRole('button', { name: 'Choose date' }).first());
    await this.type(this.form.getByRole('textbox', { name: 'Enter OR number' }).first(), p.or ?? `OR-${dateStamp()}`);
    if (p.proof !== false) {
      const [proof] = await this.buttonsBy('Attach file', false);
      await this.upload(proof, await sampleFile(this.page, testInfo, 'pdf', PROOF_FILE));
    }
  }

  /** Clicks Record payment; returns the save reply (null when nothing was sent). */
  async clickRecordPayment(timeout = 15_000) {
    const saved = this.page.waitForResponse((r) => r.request().method() === 'POST' && /\/api\/subscriptions\/\d+\/payments$/.test(r.url()), { timeout }).catch(() => null);
    await this.recordPaymentButton.click();
    return saved;
  }

  /** Record payment on a listed subscription: fills the new payment and records it. */
  /**
   * Row Actions > Submit for Approval (Dev 2026-11-24: a subscription is saved as Draft and must be submitted and approved
   * at the 1st level before Direct issue offers it as a Source subscription; payments are locked once submitted).
   * No confirmation box: POST /api/subscriptions/<id>/submit, status For Approval. Returns the API reply.
   */
  async submitForApproval(ref: string) {
    await this.openList();
    const row = this.listRow(ref);
    await expect(row, `${ref} in the Subscription list`).toBeVisible({ timeout: 20_000 });
    const sent = this.page.waitForResponse((r) => r.request().method() === 'POST' && /\/api\/subscriptions\/\d+\/submit$/.test(r.url()), { timeout: 20_000 });
    await row.getByRole('button', { name: 'Actions' }).click();
    await this.page.getByRole('menuitem', { name: /^Submit for approval$/i }).click();
    const res = await sent;
    expect(res.status(), `submitting ${ref} for approval`).toBeLessThan(300);
    await this.page.waitForTimeout(2000);
    return res.json() as Promise<{ status: string; paymentsLocked?: boolean }>;
  }

  /**
   * Submit for Approval, then the First Level Approver (Team Leader) approves it. Dev 2026-11-26 (tester): only then is a
   * fully paid subscription offered as a Source subscription in Direct issue (Draft and For Approval are not).
   */
  async submitAndApprove(browser: Browser, ref: string) {
    const submitted = await this.submitForApproval(ref);
    await TransactionPage.reviewAs(browser, await approverAccount(browser, 'firstApprover'), ref, 'Approve', 'Approved for testing');
    return submitted;
  }

  /** The row's Actions menu items (the menu is closed again). Not fully paid: View, Edit, Record Payment; fully paid
   *  Draft adds Submit for Approval; For Approval / Approved: View only (Dev 2026-11-26). */
  async rowActions(ref: string) {
    await this.openList();
    const row = this.listRow(ref);
    await expect(row, `${ref} in the Subscription list`).toBeVisible({ timeout: 20_000 });
    await row.getByRole('button', { name: 'Actions' }).click();
    await this.page.getByRole('menuitem').first().waitFor({ timeout: 8000 }).catch(() => undefined);
    await this.page.waitForTimeout(800);
    const names = await this.page.getByRole('menuitem').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()));
    await this.page.keyboard.press('Escape');
    return names.filter(Boolean);
  }

  async recordPayment(ref: string, p: Payment, testInfo: TestInfo) {
    await this.openRecordPayment(ref);
    await this.fillNewPayment(p, testInfo);
    const saved = await this.clickRecordPayment();
    expect(saved?.status(), 'recording the payment').toBeLessThan(300);
    await this.page.waitForTimeout(2500);
  }

  /** Text of the transaction details (Actions > View), plus the values of its read-only text boxes (e.g. Remarks). */
  override async detailsText(ref: string) {
    await this.openDetails(ref);
    const view = this.detailsView;
    const text = await textOf(view);
    // Read-only text boxes (e.g. Remarks) only hold their value in the page while focused.
    const values: string[] = [];
    const boxes = view.getByRole('textbox');
    for (let i = 0; i < (await boxes.count()); i++) {
      await scrollIntoView(this.page, boxes.nth(i)).catch(() => undefined);
      await boxes.nth(i).click().catch(() => undefined);
      await this.page.waitForTimeout(300);
      values.push(await this.page.evaluate(() => (document.activeElement as HTMLInputElement | null)?.value ?? ''));
    }
    return [text, ...values.filter(Boolean)].join('\n');
  }

  /** Total paid / Balance / Payment status of the transaction details text (labels first, then their values). */
  static paymentSummary(details: string) {
    const m = details.match(/Total paid\s+Balance\s+Payment status\s+([\d,.]+)\s+([\d,.]+)\s+Status:\s*([^\n]+)/i);
    return { totalPaid: m?.[1] ?? '', balance: m?.[2] ?? '', status: m?.[3]?.trim() ?? '' };
  }

  /** Text of a group (e.g. the payments table) around a label. */
  async markerNear(label: RegExp) { return textOf(this.page.getByRole('group', { name: label }).last()); }

  /** A validation message under Number of shares (scrolled into view first: Flutter only builds what is on screen). */
  async expectSharesMessage(text: string | RegExp, why: string) {
    await scrollIntoView(this.page, this.numberOfShares);
    await expect(this.message(text), why).toBeVisible();
  }

  expectMessage(text: string | RegExp, why: string) { return expect(this.message(text), why).toBeVisible(); }
}
