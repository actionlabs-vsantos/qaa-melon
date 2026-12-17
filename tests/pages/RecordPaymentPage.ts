import { Locator, Page, Response, expect } from '@playwright/test';
import { SubscriptionPage } from './SubscriptionPage';
import { escapeRe } from './TransactionPage';
import { typeInto } from '../helpers/flutter';
import { dateStamp } from '../helpers/testData';

// Stock Payments Monitoring (user story TR-019) as built in Dev (2026-10-27): there is no landing page or menu entry;
// payments are recorded in the "Record payment" dialog of a subscription (Transactions > Companies > Actions >
// Record payment). The dialog shows:
// - Subscription: Reference no., Company, Stock type, Stockholder, Subscribed shares, Total amount, Paid to date,
//   Current balance (read-only text). The subscription no. is in the dialog subtitle, which the page does not expose.
// - Previous payments: one row per recorded payment (date button, OR no. and amount text boxes, proof, running total),
//   edited in place (PUT .../payments/<id>); no Edit / Delete buttons, no User column.
// - New payments (only while not fully paid): amount, date, OR no., proof, Remove; "Add payment" adds a row.
// - Total paid after this / Balance after this / Payment status; Cancel (asks to discard changes) and Record payment.
// Text boxes have no labels: previous rows come first (OR no., amount per row), then the new rows (amount, OR no.).

const PAYMENTS = /\/api\/subscriptions\/\d+\/payments(\/\d+)?$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The subscription as the payments API returns it (GET/POST/PUT .../subscriptions/<id>/payments). */
export interface PaymentData {
  referenceNumber: string;
  subscriptionNumber: string;
  company: { code: string; name: string };
  stockholder: { code: string; name: string };
  stockType: { description: string };
  transactionDate: string;
  remarks: string | null;
  subscribedShares: number;
  parValue: number;
  unitPrice: number;
  totalAmount: number;
  totalPaid: number;
  balance: number;
  latestPaymentAmount: number;
  paymentCount: number;
  paymentStatus: string;
  fullyPaid: boolean;
  canAddPayment: boolean;
  canCreateDirectIssue: boolean;
  payments: { id: number; orNumber: string; amount: number; paymentDate: string; userEmail: string; runningTotal: number }[];
}

export interface NewPayment { amount: string; or?: string; date?: Date }

/** YYYY-MM-DD (as the dialog shows dates). */
export const isoDate = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export class RecordPaymentPage extends SubscriptionPage {
  /** The subscription as last loaded or saved. */
  data!: PaymentData;

  constructor(page: Page) { super(page); }

  get previousHeading() { return this.form.getByText(/^Previous payments$/).first(); }
  get newPaymentsHeading() { return this.form.getByText(/^New payments$/).first(); }
  get addPaymentRow() { return this.form.getByRole('button', { name: 'Add payment' }); }
  get dialogCancel() { return this.page.getByRole('button', { name: 'Cancel', exact: true }).last(); }

  /** Opens Record payment of a listed subscription (Transactions > Companies > Actions) and keeps what the dialog loaded. */
  async openPayments(ref: string) {
    await this.openList();
    const row = this.listRow(ref);
    await expect(row, `${ref} in the Transactions list`).toBeVisible({ timeout: 20_000 });
    await row.getByRole('button', { name: 'Actions' }).click();
    await this.page.waitForTimeout(800);
    const loaded = this.page.waitForResponse((r) => r.request().method() === 'GET' && PAYMENTS.test(r.url()), { timeout: 20_000 });
    await this.page.getByRole('menuitem', { name: 'Record payment' }).click();
    this.data = await (await loaded).json();
    await expect(this.previousHeading, 'the Record payment dialog').toBeVisible();
    await this.page.waitForTimeout(1000);
  }

  // ------------------------------------------------------------ Fields

  /** OR no. / amount / date of recorded payment i. */
  prevOr(i: number) { return this.form.getByRole('textbox').nth(2 * i); }
  prevAmount(i: number) { return this.form.getByRole('textbox').nth(2 * i + 1); }
  prevDate(i: number) { return this.form.getByRole('button', { name: DATE }).nth(i); }
  /** Amount / OR no. / date of new payment row i. */
  newAmount(i = 0) { return this.form.getByRole('textbox').nth(2 * this.data.payments.length + 2 * i); }
  newOr(i = 0) { return this.form.getByRole('textbox').nth(2 * this.data.payments.length + 2 * i + 1); }
  newDate(i = 0) { return this.form.getByRole('button', { name: /^(Choose date|\d{4}-\d{2}-\d{2})$/ }).nth(this.data.payments.length + i); }
  /** Number of new payment rows shown. */
  async newRows() {
    return (await this.newPaymentsHeading.isVisible().catch(() => false)) ? (await this.form.getByRole('textbox').count()) / 2 - this.data.payments.length : 0;
  }

  /** What a text box holds (Flutter only puts the value in the page while the box has the focus). */
  async valueIn(box: Locator) {
    await box.click();
    await this.page.waitForTimeout(200);
    const v = await this.page.evaluate(() => (document.activeElement as HTMLInputElement | null)?.value ?? '');
    await this.blur();
    return v;
  }

  /** Text of the Subscription section (from its heading to "Previous payments"). */
  async detailsText() {
    const snap = await this.form.ariaSnapshot();
    const all = snap.replace(/\s+/g, ' ');
    return all.slice(all.indexOf('Subscription'), all.indexOf('Previous payments'));
  }

  /** Paid to date / Current balance as shown. */
  paidToDate() { return this.valueUnder(/^PAID TO DATE$/); }
  currentBalance() { return this.valueUnder(/^CURRENT BALANCE$/); }

  // ------------------------------------------------------------ Steps

  /** Fills new payment row i: amount, date (today by default) and OR no. */
  async fillNew(p: NewPayment, i = 0) {
    await this.type(this.newAmount(i), p.amount);
    await this.pickDate(this.newDate(i), p.date);
    await this.type(this.newOr(i), p.or ?? `OR-${dateStamp()}${i ? `-${i}` : ''}`);
  }

  /** Clicks Record payment; returns the save reply (new payments: POST, changed ones: PUT), null when nothing was sent. */
  async save(timeout = 15_000): Promise<Response | null> {
    const saved = this.page.waitForResponse((r) => r.request().method() !== 'GET' && PAYMENTS.test(r.url()), { timeout }).catch(() => null);
    await this.recordPaymentButton.click();
    const res = await saved;
    if (res?.ok()) {
      this.data = await res.json();
      await this.page.waitForTimeout(2500);
    }
    return res;
  }

  /** Records one new payment on the open dialog and checks it was saved. */
  async record(p: NewPayment) {
    await this.fillNew(p);
    const res = await this.save();
    expect(res?.status(), `recording the payment of ${p.amount}`).toBeLessThan(300);
  }

  /** Removes the new payment rows (so that only changes to recorded payments are saved). */
  async removeNewRows() {
    for (let n = await this.newRows(); n > 0; n--) {
      await this.form.getByRole('button', { name: 'Remove', exact: true }).last().click();
      await this.page.waitForTimeout(600);
    }
  }

  /** Cancel, discarding unsaved changes when asked; returns whether it asked. */
  async cancel() {
    await this.dialogCancel.click();
    await this.page.waitForTimeout(1000);
    const discard = this.page.getByRole('button', { name: 'Discard', exact: true });
    const asked = await discard.isVisible().catch(() => false);
    if (asked) await discard.click();
    await expect(this.previousHeading, 'the Record payment dialog is closed').toBeHidden();
    return asked;
  }

  /** The texts shown under a column header of Previous payments (one per row, top to bottom). */
  async column(header: RegExp): Promise<string[]> {
    const end = (await this.newPaymentsHeading.boundingBox().catch(() => null))?.y ?? Infinity;
    const nodes = await this.form.locator('*').evaluateAll((els) => els.map((e) => {
      const own = [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => (n.textContent ?? '').trim()).join(' ').trim();
      const r = e.getBoundingClientRect();
      return { t: own || (e.getAttribute('aria-label') ?? '').trim(), x: r.x, y: r.y };
    }).filter((n) => n.t));
    const head = nodes.find((n) => header.test(n.t));
    if (!head) return [];
    return [...new Set(nodes.filter((n) => n.y > head.y + 5 && n.y < end && Math.abs(n.x - head.x) < 40).sort((a, b) => a.y - b.y).map((n) => n.t))];
  }

  /** Total paid after this / Balance after this (the figures under the new payments). */
  totalAfter() { return this.valueUnder(/^Total paid after this$/); }
  balanceAfter() { return this.valueUnder(/^Balance after this$/); }

  /** Types into a text box of the dialog and leaves it. */
  async retype(box: Locator, text: string) {
    await typeInto(this.page, box, text);
    await this.page.keyboard.press('Tab');
    await this.page.waitForTimeout(600);
  }

  /** A visible text of the dialog (labels, messages), whole-line match. */
  shows(text: string | RegExp) {
    return this.form.getByText(typeof text === 'string' ? new RegExp(`^${escapeRe(text)}$`, 'i') : text).first();
  }
}
