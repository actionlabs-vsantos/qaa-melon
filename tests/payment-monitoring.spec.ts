import { test, expect, runAsUser } from './fixtures';
import { SUBSCRIPTION_MESSAGES, SubscriptionPage } from './pages/SubscriptionPage';
import { TransactionPage, money, shares, toNumber } from './pages/TransactionPage';
import { RecordPaymentPage, isoDate } from './pages/RecordPaymentPage';
import { DirectIssuePage } from './pages/DirectIssuePage';
import { TxData, needTx, txData as envTxData } from './helpers/transactionData';
import { dateStamp } from './helpers/testData';
import { typeInto } from './helpers/flutter';
import type { Page, TestInfo } from '@playwright/test';

// Test titles must start with the test case ID from the dashboard so it can map results.
// Stock Payments Monitoring (user story TR-019, cases TC-647..TC-669; moved to trash on 2026-10-27: TC-667 Create Direct
// Issue (TR-002) and TC-668 subscription payment report, both out of scope).
// The STO is the User role (mrap_test1), so the file runs on the saved User session. There is no Stock Payments
// Monitoring landing page: the payment page is the Record payment dialog of a subscription (Transactions > Companies >
// Actions > Record payment), see RecordPaymentPage. Cases aligned with Dev and the tester on 2026-10-27: the number of
// payments made is the numbered rows of Previous payments, the balance is a positive amount, recorded payments are
// edited in place, Remove is on the new payment rows only, and a minus sign cannot be typed in the amount.
// Each case creates its own subscription with the subscription test data (1,000 shares at 1.00 - the company's par
// value - with an initial payment of 250.00, balance 750.00).

runAsUser();
test.beforeEach(() => test.setTimeout(300_000));

/** The tester's subscription test data (2026-10-26), as in subscription.spec.ts: a Common-only company and an active stockholder. */
const SUBSCRIPTION_COMPANY = '1026260850';
const SUBSCRIPTION_STOCKHOLDER = '1019165647';

function txData(): TxData {
  const d = envTxData();
  return {
    ...d,
    company: d.company || SUBSCRIPTION_COMPANY,
    singleTypeCompany: d.singleTypeCompany || SUBSCRIPTION_COMPANY,
    stockholders: d.stockholders.length ? d.stockholders : [SUBSCRIPTION_STOCKHOLDER],
  };
}

/** A submitted not fully paid subscription (1,000 shares at 1.00, initial payment 250.00 by default); its Record payment dialog open. */
async function notFullyPaid(page: Page, testInfo: TestInfo, o: { shares?: number; paid?: number } = {}) {
  const d = txData();
  needTx(d, { company: true, stockholders: 1 });
  const { ref } = await new SubscriptionPage(page).create(testInfo, d, { shares: o.shares ?? 1000, price: '1.00', paid: o.paid ?? 250 });
  const rp = new RecordPaymentPage(page);
  await rp.openPayments(ref);
  return { rp, ref };
}

/** Banner of Record payment with an empty new payment row (tester, 2026-10-27). */
const NOTHING_TO_SAVE = 'Change a recorded payment or add a new one before submitting.';
const notSaved =(res: { status(): number } | null) => res === null || res.status() >= 400;

test.describe('Payment page', () => {
  test('TC-647 Verify the STO can open Record payment of a not fully paid subscription', async ({ page }, testInfo) => {
    const { rp, ref } = await notFullyPaid(page, testInfo);
    expect.soft(await rp.detailsText(), 'the subscription details').toContain(ref);
    await expect.soft(rp.previousHeading, 'the Previous payments section').toBeVisible();
    expect.soft(await rp.column(/^#$/), 'one numbered row per payment made').toEqual(['1']);
    expect.soft(await rp.valueIn(rp.prevOr(0)), 'row #1 is the initial payment').toBe(rp.data.payments[0].orNumber);
    expect.soft(toNumber(await rp.paidToDate()), 'Paid to date 250.00').toBe(250);
    await expect(rp.newPaymentsHeading, 'the New payments section').toBeVisible();
  });

  test('TC-648 Verify the subscription details are auto-filled on the payment page', async ({ page }, testInfo) => {
    const { rp } = await notFullyPaid(page, testInfo);
    const s = rp.data;
    const details = await rp.detailsText();
    const fields: [string, RegExp, string][] = [
      ['Reference No.', /REFERENCE NO/i, s.referenceNumber],
      ['Company', /COMPANY/i, s.company.name],
      ['Stock type', /STOCK TYPE/i, s.stockType.description],
      ['Stockholder', /STOCKHOLDER/i, s.stockholder.name],
      ['Subscribed shares', /SUBSCRIBED SHARES/i, shares(s.subscribedShares)],
      ['Total amount', /TOTAL AMOUNT/i, money(s.totalAmount)],
      ['Paid to date', /PAID TO DATE/i, money(s.totalPaid)],
      ['Current balance', /CURRENT BALANCE/i, money(s.balance)],
    ];
    const missing = fields.filter(([, label, value]) => !label.test(details) || !details.includes(value)).map(([name, , value]) => `${name} (${value})`);
    expect.soft(missing, `fields not shown with the subscription's value; the dialog shows: ${details}`).toEqual([]);
    await expect(rp.prevDate(0), 'the Previous payments row shows its date').toHaveAccessibleName(s.payments[0].paymentDate);
  });

  test('TC-649 Verify the auto-filled subscription fields cannot be edited', async ({ page }, testInfo) => {
    const { rp } = await notFullyPaid(page, testInfo);
    // Every editable control of the dialog sits under "Previous payments": the subscription details have none.
    const top = (await rp.previousHeading.boundingBox())!.y;
    const controls = await rp.form.getByRole('textbox').or(rp.form.getByRole('button', { name: /^(?!Close$)/ })).evaluateAll((els) =>
      els.map((e) => ({ name: (e.getAttribute('aria-label') || e.textContent || '').trim(), y: e.getBoundingClientRect().y })));
    expect(controls.filter((c) => c.y < top).map((c) => c.name || 'text box'), 'editable controls in the subscription details').toEqual([]);
  });
});

test.describe('Add payment', () => {
  test('TC-650 Verify Add payment shows the Payment amount, Payment date, OR / Reference No. and Proof of payment fields', async ({ page }, testInfo) => {
    const { rp } = await notFullyPaid(page, testInfo);
    const before = await rp.newRows();
    await rp.addPaymentRow.click();
    await page.waitForTimeout(800);
    expect(await rp.newRows(), 'Add payment adds a payment row').toBe(before + 1);
    await expect.soft(rp.form.getByRole('textbox', { name: 'Enter payment amount' }).last(), 'Payment amount').toBeVisible();
    await expect.soft(rp.form.getByRole('textbox', { name: 'Enter OR number' }).last(), 'OR / Reference No.').toBeVisible();
    // The initial payment has its proof attached ("Remove file"): every "Attach file" / "Remove" belongs to a new row.
    expect.soft(await rp.form.getByRole('button', { name: 'Attach file' }).count(), 'Proof of payment (Attach file) on each new row').toBe(before + 1);
    expect.soft(await rp.form.getByRole('button', { name: 'Remove', exact: true }).count(), 'Remove on each new row').toBe(before + 1);
    await expect.soft(rp.recordPaymentButton, 'the Record payment button').toBeVisible();
    await expect.soft(rp.dialogCancel, 'the Cancel button').toBeVisible();
    expect(await rp.opensDatePicker(rp.newDate(before)), 'Payment date is a date selector').toBe(true);
  });

  test('TC-651 Verify Record payment does not save a new payment until the amount, date and OR / Reference No. are complete', async ({ page }, testInfo) => {
    const { rp } = await notFullyPaid(page, testInfo);
    await expect(rp.recordPaymentButton, 'Record payment stays enabled').toBeEnabled();
    expect.soft(notSaved(await rp.save(6000)), 'step 2: the empty payment is not saved').toBe(true);
    // The empty row gives a banner at the top (like the exceeds-balance one, it may not be exposed to the page: TC-360).
    if (!(await rp.screenText()).includes(NOTHING_TO_SAVE)) {
      testInfo.annotations.push({ type: 'note', description: `Step 2 banner "Error: ${NOTHING_TO_SAVE}" not readable by the test browser; it needs a visual check` });
    }
    await rp.type(rp.newOr(), `OR-${dateStamp()}`);
    expect.soft(notSaved(await rp.save(6000)), 'step 3: OR / Reference No. only, not saved').toBe(true);
    await expect.soft(rp.shows(SUBSCRIPTION_MESSAGES.paymentPositive), 'step 3: amount message').toBeVisible();
    await rp.type(rp.newAmount(), '300.00');
    expect.soft(notSaved(await rp.save(6000)), 'step 4: no Payment date, not saved').toBe(true);
    await rp.pickDate(rp.newDate());
    const res = await rp.save();
    expect(res?.status(), 'step 5: all fields complete, the payment is saved').toBeLessThan(300);
    expect(rp.data.payments.length, 'the payment is recorded').toBe(2);
  });

  test('TC-652 Verify adding a payment to a not fully paid subscription', async ({ page }, testInfo) => {
    const { rp, ref } = await notFullyPaid(page, testInfo);
    const or = `OR-${dateStamp()}`;
    await rp.record({ amount: '300.00', or });
    await rp.openPayments(ref);
    expect(await rp.column(/^#$/), 'listed as row #2').toEqual(['1', '2']);
    expect.soft(await rp.valueIn(rp.prevOr(1)), 'OR / Reference No.').toBe(or);
    expect.soft(toNumber(await rp.valueIn(rp.prevAmount(1))), 'Amount 300.00').toBe(300);
    await expect.soft(rp.prevDate(1), 'Payment date today').toHaveAccessibleName(isoDate());
    expect.soft(toNumber(await rp.paidToDate()), 'Paid to date increases by 300.00').toBe(550);
    expect(await rp.currentBalance(), 'Current balance goes down by 300.00').toBe('450.00');
  });

  test('TC-653 Verify Cancel closes the add payment section without saving', async ({ page }, testInfo) => {
    const { rp, ref } = await notFullyPaid(page, testInfo);
    await rp.fillNew({ amount: '300.00' });
    expect.soft(await rp.cancel(), 'Cancel asks to discard the changes').toBe(true);
    await rp.openPayments(ref);
    expect(rp.data.payments.length, 'no payment is added').toBe(1);
    expect.soft(toNumber(await rp.paidToDate()), 'Paid to date unchanged').toBe(250);
    expect(toNumber(await rp.currentBalance()), 'Current balance unchanged').toBe(750);
  });

  test('TC-654 Verify a payment above the remaining balance cannot be added', async ({ page }, testInfo) => {
    const { rp, ref } = await notFullyPaid(page, testInfo);
    await rp.fillNew({ amount: '750.01' });
    const res = await rp.save(8000);
    expect(notSaved(res), 'the 750.01 payment must not be recorded').toBe(true);
    // The "Payment can't exceed the balance (...)" banner may not be exposed to the page (see TC-360): read it where possible.
    const m = `${await rp.screenText()}\n${res ? await res.text().catch(() => '') : ''}`.match(SUBSCRIPTION_MESSAGES.exceedsBalance);
    if (m) expect.soft(m[1], 'the message gives the remaining balance').toBe('750.00');
    else testInfo.annotations.push({ type: 'note', description: 'Exceeds-balance banner not readable by the test browser; its wording (750.00) needs a visual check' });
    await rp.cancel();
    await rp.openPayments(ref);
    expect(rp.data.payments.length, 'no payment is added').toBe(1);
    expect(toNumber(await rp.currentBalance()), 'Current balance unchanged').toBe(750);
  });

  test('TC-655 Verify a payment of zero cannot be added and the amount does not take a minus sign', async ({ page }, testInfo) => {
    const { rp, ref } = await notFullyPaid(page, testInfo);
    await rp.fillNew({ amount: '0' });
    expect.soft(notSaved(await rp.save(6000)), 'amount 0 is not recorded').toBe(true);
    await expect.soft(rp.shows(SUBSCRIPTION_MESSAGES.paymentPositive), 'amount 0: validation message').toBeVisible();
    await rp.retype(rp.newAmount(), '-100');
    expect.soft(await rp.valueIn(rp.newAmount()), 'the minus sign is not accepted').toBe('100');
    await rp.cancel();
    await rp.openPayments(ref);
    expect(rp.data.payments.length, 'no payment is added').toBe(1);
    expect(toNumber(await rp.paidToDate()), 'totals unchanged').toBe(250);
  });
});

test.describe('Totals & balance', () => {
  test('TC-656 Verify several payments update the number of payments and the total amount paid', async ({ page }, testInfo) => {
    const { rp, ref } = await notFullyPaid(page, testInfo);
    const orA = `OR-A${dateStamp()}`;
    const orB = `OR-B${dateStamp()}`;
    await rp.record({ amount: '100.00', or: orA });
    await rp.openPayments(ref);
    await rp.record({ amount: '200.00', or: orB });
    await rp.openPayments(ref);
    expect.soft(await rp.column(/^#$/), 'listed as rows #2 and #3').toEqual(['1', '2', '3']);
    expect.soft(await rp.valueIn(rp.prevOr(1)), 'row #2: the 100.00 payment').toBe(orA);
    expect.soft(await rp.valueIn(rp.prevOr(2)), 'row #3: the 200.00 payment').toBe(orB);
    expect(toNumber(await rp.paidToDate()), 'Paid to date increases by 300.00').toBe(550);
  });

  test('TC-657 Verify Current balance is the total subscription amount minus the payments made', async ({ page }, testInfo) => {
    // The subscription price is the company's par value (1.00, read-only): 3,000 shares at 1.00 make the case's 3,000.00 total.
    const { rp, ref } = await notFullyPaid(page, testInfo, { shares: 3000, paid: 500 });
    await rp.record({ amount: '500.00' });
    await rp.openPayments(ref);
    expect.soft(toNumber(await rp.paidToDate()), 'Paid to date').toBe(1000);
    expect(await rp.currentBalance(), 'Current balance = 3,000.00 - 1,000.00').toBe('2,000.00');
  });
});

test.describe('Payments list', () => {
  test('TC-658 Verify the Previous payments list shows #, Date, OR / Reference No., Payment amount, Proof of payment and Running total', async ({ page }, testInfo) => {
    const { rp, ref } = await notFullyPaid(page, testInfo);
    await rp.record({ amount: '300.00' });
    await rp.openPayments(ref);
    const text = await rp.screenText();
    for (const col of ['#', 'DATE *', 'OR / REFERENCE NO. *', 'PAYMENT AMOUNT *', 'PROOF OF PAYMENT', 'RUNNING TOTAL']) {
      expect.soft(text.split('\n'), `column ${col}`).toContain(col);
    }
    expect.soft(await rp.column(/^#$/), 'numbered rows').toEqual(['1', '2']);
    expect.soft(await rp.column(/^PROOF OF PAYMENT$/), 'proof of payment of row #1').toContain('proof-of-payment.pdf');
    expect(await rp.column(/^RUNNING TOTAL$/), 'running totals').toEqual(['250.00', '550.00']);
  });

  test('TC-659 Verify recorded payments are kept after leaving and reopening the subscription', async ({ page }, testInfo) => {
    const { rp, ref } = await notFullyPaid(page, testInfo);
    const or = `OR-${dateStamp()}`;
    await rp.record({ amount: '300.00', or });
    // Record payment closes the dialog: the STO is back on the Transactions list. Open the subscription again.
    await rp.openPayments(ref);
    expect(await rp.valueIn(rp.prevOr(1)), 'same OR / Reference No.').toBe(or);
    expect(toNumber(await rp.valueIn(rp.prevAmount(1))), 'same Amount').toBe(300);
    await expect(rp.prevDate(1), 'same Date').toHaveAccessibleName(isoDate());
    expect(toNumber(await rp.paidToDate()), 'Paid to date as after step 1').toBe(550);
    expect(toNumber(await rp.currentBalance()), 'Current balance as after step 1').toBe(450);
  });
});

test.describe('Edit & remove', () => {
  test('TC-660 Verify editing a recorded payment in Previous payments updates the totals', async ({ page }, testInfo) => {
    const { rp, ref } = await notFullyPaid(page, testInfo);
    const or = `OR-${dateStamp()}`;
    await rp.record({ amount: '300.00', or });
    await rp.openPayments(ref);
    expect.soft(await rp.valueIn(rp.prevOr(1)), 'the row shows the current OR / Reference No.').toBe(or);
    expect.soft(toNumber(await rp.valueIn(rp.prevAmount(1))), 'the row shows the current Amount').toBe(300);
    await expect.soft(rp.prevDate(1), 'the row shows the current Date').toHaveAccessibleName(isoDate());
    const yesterday = new Date(Date.now() - 86_400_000);
    const when = yesterday.getMonth() === new Date().getMonth() ? yesterday : new Date();
    await rp.retype(rp.prevOr(1), `${or}E`);
    await rp.retype(rp.prevAmount(1), '200.00');
    await rp.pickDate(rp.prevDate(1), when);
    await rp.removeNewRows();
    const res = await rp.save();
    expect(res?.status(), 'saving the changed payment').toBeLessThan(300);
    await rp.openPayments(ref);
    expect.soft(await rp.valueIn(rp.prevOr(1)), 'new OR / Reference No.').toBe(`${or}E`);
    expect.soft(toNumber(await rp.valueIn(rp.prevAmount(1))), 'new Amount').toBe(200);
    await expect.soft(rp.prevDate(1), 'new Date').toHaveAccessibleName(isoDate(when));
    expect.soft(rp.data.payments.length, 'number of rows unchanged').toBe(2);
    expect.soft(toNumber(await rp.paidToDate()), 'Paid to date goes down by 100.00').toBe(450);
    expect(toNumber(await rp.currentBalance()), 'Current balance goes up by 100.00').toBe(550);
  });

  test('TC-661 Verify Remove deletes an unsaved new payment row and recorded payments have no remove', async ({ page }, testInfo) => {
    const { rp, ref } = await notFullyPaid(page, testInfo);
    await rp.record({ amount: '300.00' });
    await rp.openPayments(ref);
    await rp.fillNew({ amount: '100.00' });
    await rp.addPaymentRow.click();
    await page.waitForTimeout(800);
    await rp.fillNew({ amount: '50.00' }, 1);
    expect.soft(toNumber(await rp.totalAfter()), 'Total paid after this with both new rows').toBe(700);
    await rp.form.getByRole('button', { name: 'Remove', exact: true }).last().click();
    await page.waitForTimeout(800);
    expect.soft(await rp.newRows(), 'the removed row disappears').toBe(1);
    expect.soft(toNumber(await rp.totalAfter()), 'Total paid after this without the removed row').toBe(650);
    expect.soft(toNumber(await rp.balanceAfter()), 'Balance after this without the removed row').toBe(350);
    // Remove is per new row only: as many Remove buttons as new rows, no Delete anywhere.
    expect.soft(await rp.form.getByRole('button', { name: 'Remove', exact: true }).count(), 'no Remove on the Previous payments rows').toBe(await rp.newRows());
    expect(await rp.form.getByRole('button', { name: /^Delete$/ }).count(), 'no Delete on the Previous payments rows').toBe(0);
    await rp.cancel();
  });
});

test.describe('Fully paid', () => {
  test('TC-662 Verify the subscription is tagged Fully Paid when the payments reach the subscribed amount', async ({ page }, testInfo) => {
    const { rp, ref } = await notFullyPaid(page, testInfo);
    await rp.record({ amount: '750.00' });
    await rp.openPayments(ref);
    expect.soft(toNumber(await rp.paidToDate()), 'Paid to date = subscribed amount').toBe(1000);
    expect.soft(await rp.currentBalance(), 'Current balance 0.00').toBe('0.00');
    expect(await rp.paymentStatus(), 'tagged Fully Paid').toMatch(/^Fully paid/i);
  });

  test('TC-663 Verify Add Payment is disabled for a fully paid subscription', async ({ page }, testInfo) => {
    const { rp, ref } = await notFullyPaid(page, testInfo);
    await rp.record({ amount: '750.00' });
    await rp.openPayments(ref);
    await expect.soft(rp.newPaymentsHeading, 'no New payments section').toBeHidden();
    expect(await rp.addPaymentRow.count(), 'no Add payment button').toBe(0);
  });
});

test.describe('Certificate issuance', () => {
  test('TC-664 Verify a stock certificate cannot be issued while payments leave a balance', async ({ page }, testInfo) => {
    const { rp, ref } = await notFullyPaid(page, testInfo);
    await rp.record({ amount: '300.00' });
    // Certificate Status Ready to Print = eligible for certificate printing (tester confirmation 2026-10-26, see TC-373).
    const row = await rp.rowText(ref);
    expect(row, 'Certificate Status Pending').toMatch(/Status: Pending/i);
    expect(row, 'not Ready to Print').not.toMatch(/Ready to Print/i);
    expect(row, 'no certificate number (Cert No. "—")').toMatch(new RegExp(`—\\s*${ref}`));
  });

  test('TC-665 Verify a stock certificate can be issued once the payments make the subscription fully paid', async ({ page, browser }, testInfo) => {
    test.setTimeout(300_000);
    const { rp, ref } = await notFullyPaid(page, testInfo);
    await rp.record({ amount: '750.00' });
    expect(rp.data.fullyPaid, 'the subscription is Fully Paid').toBe(true);
    // Tester 2026-11-26: the fully paid subscription is submitted for approval and approved before Direct issue offers it.
    await new SubscriptionPage(page).submitAndApprove(browser, ref);
    expect(await new DirectIssuePage(page).offersSource(txData().company, ref), 'offered as a Source subscription in Direct issue (certificate issuance)').toBe(true);
  });
});

test.describe('Navigation', () => {
  test('TC-666 Verify Cancel closes Record payment and returns to the Transactions list', async ({ page }, testInfo) => {
    const { rp, ref } = await notFullyPaid(page, testInfo);
    const before = rp.data;
    expect.soft(await rp.cancel(), 'no discard question without changes').toBe(false);
    await expect.soft(page, 'the Transactions list').toHaveURL(/\/transactions\/?(\?|$)/);
    await expect(rp.listRow(ref), `${ref} on the Transactions list`).toBeVisible();
    await rp.openPayments(ref);
    expect(rp.data.payments, 'nothing is changed on the subscription').toEqual(before.payments);
  });
});

test.describe('Access', () => {
  test('TC-669 Verify a Viewer cannot add, edit or delete payments', async ({ page, browser }, testInfo) => {
    const { rp, ref } = await notFullyPaid(page, testInfo);
    await rp.cancel();
    const d = txData();
    const actions = await TransactionPage.asRole(browser, 'viewer', async (tp) => {
      await tp.page.getByRole('button', { name: 'Companies', exact: true }).first().click();
      await tp.page.waitForTimeout(3000);
      if (!(await tp.listRow(ref).isVisible().catch(() => false))) {
        await typeInto(tp.page, tp.page.getByRole('textbox', { name: /company code or name/i }).first(), d.company);
        await tp.page.getByRole('button', { name: 'Search', exact: true }).click();
        await tp.page.waitForTimeout(3000);
      }
      const denied = tp.page.getByText(/do not have permission to view the subscription list/i);
      expect(await denied.isVisible().catch(() => false), 'the Viewer can view the subscriptions (Dev: "You do not have permission to view the subscription list.")').toBe(false);
      await expect(tp.listRow(ref), `${ref} is listed for the Viewer`).toBeVisible({ timeout: 20_000 });
      await tp.listRow(ref).getByRole('button', { name: 'Actions' }).click();
      await tp.page.waitForTimeout(800);
      return tp.page.getByRole('menuitem').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()));
    });
    expect.soft(actions, 'the Viewer can view the subscription').toContain('View');
    expect(actions.filter((a) => /Record payment|Edit/i.test(a)), 'no Record payment / Edit for the Viewer').toEqual([]);
  });
});
