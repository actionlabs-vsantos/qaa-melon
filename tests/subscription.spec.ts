import { test, expect, runAsUser } from './fixtures';
import {
  AGREEMENT_FILE, AGREEMENT_GROUP, CREATED_MESSAGE, PROOF_FILE, STOCK_SOURCES, SUBSCRIPTION_FIELDS, SUBSCRIPTION_MESSAGES, SUBSCRIPTION_TYPES, SUB_REFERENCE, SubscriptionPage,
} from './pages/SubscriptionPage';
import { TransactionPage, shares, toNumber } from './pages/TransactionPage';
import { DirectIssuePage } from './pages/DirectIssuePage';
import { TxData, needTx, txData as envTxData } from './helpers/transactionData';
import { availableOf, shareRecordOf, shareRecordsOf } from './helpers/shareRecords';
import { dateStamp } from './helpers/testData';
import { scrollIntoView } from './helpers/flutter';

// Test titles must start with the test case ID from the dashboard so it can map results.
// Stock subscriptions (user story TR-001, cases TC-339..TC-378). The STO is the User role (mrap_test1), so the file runs on
// the saved User session. Company and stockholder: TX_COMPANY / TX_SINGLE_TYPE_COMPANY / TX_STOCKHOLDERS when set (.env or
// the shell), else the tester's subscription test data below.
// Certificate eligibility (TC-373, 377, 378; Dev / tester 2026-11-26): the list shows the payment and transaction status
// (no Certificate Status any more). A fully paid Draft subscription offers Submit for Approval (a not fully paid one does
// not); once the Team Leader approves it, Direct issue (Fully paid subscription) offers it and issues its certificate.
// TC-353 subscribes every available share, so it creates its own company with a 100-share company share record.
// Aligned with the Dev form on 2026-10-26 (cases updated with the tester).

runAsUser();

/** The tester's subscription test data (2026-10-26): a Common-only company and an active stockholder. */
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

const seq = (ref: string) => Number(ref.replace(/^SUB-/, ''));
const isEditable = (sp: SubscriptionPage, label: RegExp) => sp.controlUnder(label, 'textbox').then(() => true, () => false);

test.describe('Subscription form', () => {
  test('TC-339 Verify the STO can open the Stock Subscription form', async ({ page }) => {
    const sp = new SubscriptionPage(page);
    await sp.openForm();
    for (const name of Object.keys(SUBSCRIPTION_FIELDS)) await expect.soft(sp.section(name), `section "${name}"`).toBeVisible();
  });

  test('TC-340 Verify the fields of the Stock Subscription form', async ({ page }) => {
    const sp = new SubscriptionPage(page);
    await sp.openForm();
    const text = await sp.screenText();
    for (const [section, fields] of Object.entries(SUBSCRIPTION_FIELDS)) {
      for (const f of fields) expect.soft(text, `${section}: ${f}`).toMatch(new RegExp(f.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&'), 'i'));
    }
    expect.soft(text, 'Reference No. is not on the form (given on save)').not.toMatch(SUB_REFERENCE);
    expect(await sp.opensDatePicker(sp.transactionDate), 'Transaction Date is a date selector').toBe(true);
    expect(await isEditable(sp, /^Subscription no\.?$/i), 'Subscription No. is read-only').toBe(false);
    expect(await isEditable(sp, /^Total subscription amount$/i), 'Total Subscription Amount is read-only').toBe(false);
  });

  test('TC-341 Verify company selection auto-fills the company and stock information', async ({ page }) => {
    const d = txData();
    needTx(d, { company: true });
    const record = await shareRecordOf(page, d.company, d.stockType);
    const sp = new SubscriptionPage(page);
    await sp.openForm();
    await sp.chooseCompany(d.company);
    // Read right after the pick: once the stock type is chosen the field no longer exposes its value.
    expect(await sp.companyText(), 'Company shows "Company Name (Company Code)"').toMatch(new RegExp(`${record.companyName}.*\\(.+\\)`, 'i'));
    await sp.chooseStockType(d.stockType);
    expect(await sp.subscriptionNoText(), 'Subscription No.').toMatch(/\d/);
    const f = await sp.shareFigures();
    expect(f.authorized, 'Authorized').toBe(record.authorizedShares);
    // The company share record counts approved subscriptions not issued yet (once issued they move to its issued shares,
    // STS-342); the form counts every subscription, the not approved and the issued ones too.
    expect(f.subscribed, 'Subscribed (at least the share record ones)').toBeGreaterThanOrEqual(record.totalSubscribedShares);
    expect(f.available, 'Available = Authorized - Subscribed').toBe(f.authorized - f.subscribed);
    expect(toNumber(await sp.priceText()), 'Subscription Price per Share is the Par Value').toBe(record.parValue);
    expect.soft(await isEditable(sp, /^Subscription no\.?$/i), 'Subscription No. cannot be edited').toBe(false);
    expect.soft(await isEditable(sp, /^AVAILABLE$/), 'Available Shares cannot be edited').toBe(false);
  });

  test('TC-342 Verify Stock Type / Class lists only the stock types assigned to the company', async ({ page }) => {
    const d = txData();
    needTx(d, { company: true, singleTypeCompany: true });
    const sp = new SubscriptionPage(page);
    for (const company of [...new Set([d.singleTypeCompany, d.company])]) {
      const expected = [...new Set((await shareRecordsOf(page, company)).map((r) => r.stockType))].sort();
      await sp.openForm();
      await sp.chooseCompany(company);
      expect((await sp.stockTypeOptions()).sort(), `${company}: Stock Type options`).toEqual(expected);
    }
  });

  test('TC-343 Verify Stock Source dropdown options', async ({ page }) => {
    const sp = new SubscriptionPage(page);
    await sp.openForm();
    expect(await sp.optionsOf(sp.stockSource), 'Stock Source options').toEqual(STOCK_SOURCES);
    await sp.choose(sp.stockSource, 'Subsequent Issue');
    expect(await sp.shownIn(sp.stockSource), 'one can be selected').toMatch(/Subsequent Issue/);
  });

  test('TC-344 Verify Reference No. is auto-generated in the SUB- format', async ({ page }, testInfo) => {
    const d = txData();
    needTx(d, { company: true, stockholders: 1 });
    const sp = new SubscriptionPage(page);
    await sp.openForm();
    expect(await sp.screenText(), 'no Reference No. on the form before saving').not.toMatch(SUB_REFERENCE);
    const { ref } = await sp.create(testInfo, d, { shares: 10 });
    expect(ref, 'SUB-[number sequence]').toMatch(/^SUB-\d+$/);
    expect(await sp.rowText(ref), 'REF NO. in the Transactions list').toContain(ref);
    expect(await sp.detailsText(ref), 'Reference No. in the transaction details').toContain(ref);
  });

  test('TC-345 Verify each subscription gets a unique, sequential reference number', async ({ page }, testInfo) => {
    test.setTimeout(300_000);
    const d = txData();
    needTx(d, { company: true, stockholders: 1 });
    const first = await new SubscriptionPage(page).create(testInfo, d, { shares: 10 });
    const second = await new SubscriptionPage(page).create(testInfo, d, { shares: 10 });
    expect(second.ref, 'no two subscriptions share a reference no.').not.toBe(first.ref);
    expect(seq(second.ref), 'the next SUB- number in the sequence').toBeGreaterThan(seq(first.ref));
  });

  test('TC-346 Verify Subscription Type offers New, Unissued and Additional', async ({ page }) => {
    const sp = new SubscriptionPage(page);
    await sp.openForm();
    expect(await sp.optionsOf(sp.subscriptionType), 'Subscription Type options').toEqual(SUBSCRIPTION_TYPES);
    for (const type of SUBSCRIPTION_TYPES) {
      await sp.chooseType(type);
      expect(await sp.shownIn(sp.subscriptionType), `${type} can be selected`).toContain(type);
    }
  });

  test('TC-347 Verify Subscription Price per Share is the par value and read-only', async ({ page }) => {
    const d = txData();
    needTx(d, { company: true });
    const record = await shareRecordOf(page, d.company, d.stockType);
    const sp = new SubscriptionPage(page);
    await sp.figuresFor(d);
    expect(toNumber(await sp.priceText()), 'is the Par Value').toBe(record.parValue);
    expect(await isEditable(sp, /^Subscription price per share$/i), 'is read-only').toBe(false);
  });

  test('TC-348 Verify Total Subscription Amount is computed automatically', async ({ page }) => {
    const d = txData();
    needTx(d, { company: true });
    const sp = new SubscriptionPage(page);
    await sp.figuresFor(d);
    await sp.setShares(1000, '1.00');
    expect(await sp.totalText()).toContain('1,000.00');
    await sp.setShares(2500);
    expect(await sp.totalText()).toContain('2,500.00');
    expect(await isEditable(sp, /^Total subscription amount$/i), 'read-only').toBe(false);
  });

  test('TC-349 Verify Remarks and Request Reference (SRF No.) are saved', async ({ page }, testInfo) => {
    const d = txData();
    needTx(d, { company: true, stockholders: 1 });
    const stamp = dateStamp();
    const sp = new SubscriptionPage(page);
    let sent = '';
    page.on('request', (r) => { if (r.method() === 'POST' && /\/api\/subscriptions$/.test(r.url())) sent = r.postData() ?? ''; });
    const { ref } = await sp.create(testInfo, d, { shares: 10, remarks: `sub${stamp}`, srf: `SRF-${stamp}` });
    // The View shows Remarks in a read-only box whose value Flutter does not expose: check the data the View loads.
    const loaded = page.waitForResponse((r) => r.request().method() === 'GET' && /\/api\/subscriptions\/\d+(\?|$)/.test(r.url()), { timeout: 20_000 })
      .then((r) => r.json()).catch(() => ({} as { remarks?: string }));
    const details = await sp.detailsText(ref);
    const shown = (await loaded).remarks ?? '';
    expect(`${details}\n${shown}`, `Remarks (sent on save: ${sent.match(/"remarks":[^,}]*/)?.[0] ?? 'no remarks field'})`).toContain(`sub${stamp}`);
    expect(details, 'SRF No.').toContain(`SRF-${stamp}`);
  });
});

test.describe('Share availability', () => {
  test('TC-350 Verify authorized, subscribed and available shares are displayed', async ({ page }) => {
    const d = txData();
    needTx(d, { company: true });
    const record = await shareRecordOf(page, d.company, d.stockType);
    const f = await new SubscriptionPage(page).figuresFor(d);
    expect(f.authorized, 'Authorized Shares').toBe(record.authorizedShares);
    // The company share record counts approved subscriptions not issued yet (once issued they move to its issued shares,
    // STS-342); the form counts every subscription, the not approved and the issued ones too.
    expect(f.subscribed, 'Subscribed Shares (at least the share record ones)').toBeGreaterThanOrEqual(record.totalSubscribedShares);
    expect(f.available, 'Available = Authorized - Subscribed').toBe(f.authorized - f.subscribed);
  });

  test('TC-351 Verify subscribed shares of zero or a negative number are rejected', async ({ page }) => {
    const d = txData();
    needTx(d, { company: true });
    const sp = new SubscriptionPage(page);
    await sp.figuresFor(d);
    await sp.setShares('0');
    await sp.expectNotSubmitted('Number of Shares 0');
    await sp.expectSharesMessage(SUBSCRIPTION_MESSAGES.sharesPositive, '0: message under Number of shares');
    // Number of shares only takes digits: the minus sign of -10 is not accepted.
    await sp.setShares('-10');
    expect(await sp.valueOf(sp.numberOfShares), '-10: the minus sign cannot be entered').not.toContain('-');
  });

  test('TC-352 Verify subscribed shares above the available shares are rejected', async ({ page }) => {
    const d = txData();
    needTx(d, { company: true });
    const sp = new SubscriptionPage(page);
    const { available } = await sp.figuresFor(d);
    await sp.setShares(available + 1);
    await sp.expectNotSubmitted('above the available shares');
    await sp.expectSharesMessage(SUBSCRIPTION_MESSAGES.exceedsAvailable, 'message under Number of shares');
    const m = (await sp.screenText()).match(SUBSCRIPTION_MESSAGES.exceedsAvailable);
    expect(m?.[1], 'the message shows the available shares').toBe(shares(available));
  });

  test('TC-353 Verify subscribed shares equal to the available shares are accepted', async ({ page, shareEnv }, testInfo) => {
    test.setTimeout(300_000);
    // Subscribes every available share, so it uses its own company (deactivated afterwards) with 100 authorized shares.
    await shareEnv.shares.create(shareEnv.data.code, { stockType: txData().stockType, authorized: '100', par: '1' });
    const d = { ...txData(), company: shareEnv.data.code };
    needTx(d, { stockholders: 1 });
    const { available } = await new SubscriptionPage(page).figuresFor(d);
    expect(available, 'nothing subscribed yet on the new company').toBe(100);
    const sp = new SubscriptionPage(page);
    await sp.prepare(testInfo, d, { shares: available });
    expect(await sp.screenText(), 'no shares validation message').not.toMatch(SUBSCRIPTION_MESSAGES.exceedsAvailable);
    const { ref } = await sp.submit(SUB_REFERENCE);
    testInfo.annotations.push({ type: 'note', description: `${ref} subscribes all ${available} shares of test company ${shareEnv.data.code}` });
  });

  test('TC-354 Verify Number of Shares accepts whole numbers only', async ({ page }) => {
    const d = txData();
    needTx(d, { company: true });
    const sp = new SubscriptionPage(page);
    await sp.figuresFor(d);
    for (const [value, kept] of [['abc', ''], ['10.5', '105'], ['1e3', '13']]) {
      await sp.setShares(value);
      expect.soft(await sp.valueOf(sp.numberOfShares), `"${value}": only the digits are entered`).toBe(kept);
    }
  });

  test('TC-355 Verify a not fully paid subscription is deducted from the available shares', async ({ page }, testInfo) => {
    const d = txData();
    needTx(d, { company: true, stockholders: 1 });
    const before = await new SubscriptionPage(page).figuresFor(d);
    await new SubscriptionPage(page).create(testInfo, d, { shares: 1000, price: '1.00', paid: 100 });
    const after = await new SubscriptionPage(page).figuresFor(d);
    expect(after.available, 'Available Shares reduced by 1,000').toBe(before.available - 1000);
    expect(after.subscribed, 'Subscribed Shares increased by 1,000').toBe(before.subscribed + 1000);
  });
});

test.describe('Initial payment', () => {
  test('TC-356 Verify recording an initial payment', async ({ page }, testInfo) => {
    const d = txData();
    needTx(d, { company: true, stockholders: 1 });
    const sp = new SubscriptionPage(page);
    await sp.openForm();
    await sp.chooseCommon(d);
    await sp.setShares(1000, '1.00');
    const or = `OR-${dateStamp()}`;
    await sp.addPayment(0, { amount: '500.00', or }, testInfo);
    expect(await sp.valueOf(sp.paymentAmount(0)), 'amount').toMatch(/^500(\.00)?$/);
    expect(await sp.valueOf(sp.orNo(0)), 'OR / Reference No.').toBe(or);
    expect(await sp.shownIn(sp.paymentDate(0)), 'payment date').toMatch(new RegExp(String(new Date().getFullYear())));
    await expect(sp.attachedFile(PROOF_FILE), 'proof of payment').toBeVisible();
  });

  test('TC-357 Verify an initial payment of zero or a negative amount is rejected', async ({ page }, testInfo) => {
    const d = txData();
    needTx(d, { company: true, stockholders: 1 });
    const sp = new SubscriptionPage(page);
    await sp.prepare(testInfo, d, { shares: 1000, price: '1.00' });
    await sp.type(sp.paymentAmount(0), '0');
    await sp.expectNotSubmitted('Payment Amount 0');
    await scrollIntoView(page, sp.paymentAmount(0));
    await sp.expectMessage(SUBSCRIPTION_MESSAGES.paymentPositive, '0: message under the payment');
    // Payment Amount does not accept the minus sign.
    await sp.type(sp.paymentAmount(0), '-100');
    expect(await sp.valueOf(sp.paymentAmount(0)), '-100: the minus sign cannot be entered').not.toContain('-');
  });

  test('TC-358 Verify a subscription can be submitted without an initial payment', async ({ page }, testInfo) => {
    const d = txData();
    needTx(d, { company: true, stockholders: 1 });
    const sp = new SubscriptionPage(page);
    const { total } = await sp.prepare(testInfo, d, { shares: 10, paid: 0 });
    expect(toNumber(await sp.totalPaidText()), 'Total Paid 0.00').toBe(0);
    expect(toNumber(await sp.balanceText()), 'Balance = Total Subscription Amount').toBe(total);
    expect(await sp.paymentStatus(), 'Payment Status').toMatch(/Not fully paid/i);
    const { ref } = await sp.submit(SUB_REFERENCE);
    await expect(sp.listRow(ref), `${ref} is saved`).toBeVisible({ timeout: 20_000 });
  });

  test('TC-359 Verify multiple initial payments can be recorded', async ({ page }, testInfo) => {
    const d = txData();
    needTx(d, { company: true, stockholders: 1 });
    const sp = new SubscriptionPage(page);
    await sp.openForm();
    await sp.chooseCommon(d);
    await sp.setShares(1000, '1.00');
    await sp.addPayment(0, { amount: '200.00', or: `OR-A${dateStamp()}` }, testInfo);
    await sp.addPayment(1, { amount: '300.00', or: `OR-B${dateStamp()}` }, testInfo);
    await expect(sp.paymentAmount(1), 'both payments are listed').toBeVisible();
    expect(await sp.totalPaidText()).toContain('500.00');
    expect(await sp.balanceText()).toContain('500.00');
  });

  test('TC-360 Verify payments above the balance are rejected', async ({ page }, testInfo) => {
    const d = txData();
    needTx(d, { company: true, stockholders: 1 });
    const sp = new SubscriptionPage(page);
    await sp.prepare(testInfo, d, { shares: 1000, price: '1.00', paid: 1000.01 });
    let m = (await sp.screenText()).match(SUBSCRIPTION_MESSAGES.exceedsBalance);
    expect(m?.[1], 'initial payment 1,000.01: balance 1,000.00').toBe('1,000.00');
    await sp.expectNotSubmitted('payment of 1,000.01');
    await sp.type(sp.paymentAmount(0), '600.00');
    const { ref } = await sp.submit(SUB_REFERENCE);
    // Further payments are recorded on the saved subscription (Actions > Edit > Record payment).
    await sp.openRecordPayment(ref);
    await sp.type(sp.form.getByRole('textbox', { name: 'Enter payment amount' }).first(), '500.00');
    const text = await sp.screenText();
    expect.soft(text, 'Balance after this payment -100.00').toContain('-100.00');
    expect.soft(text, 'Payment status Overpaid').toMatch(/Status: Overpaid/i);
    await sp.pickDate(sp.form.getByRole('button', { name: 'Choose date' }).first());
    await sp.type(sp.form.getByRole('textbox', { name: 'Enter OR number' }).first(), `OR-${dateStamp()}`);
    const tried = await sp.clickRecordPayment(8000);
    expect(tried === null || tried.status() >= 400, 'the 500.00 payment must not be recorded').toBe(true);
    // Record payment draws its "Payment can't exceed the balance (...)" banner without exposing it to the page (no text,
    // no accessibility node): check its wording where the test can read it (page text or the server's reply).
    m = `${text}\n${await sp.screenText()}\n${tried ? await tried.text().catch(() => '') : ''}`.match(SUBSCRIPTION_MESSAGES.exceedsBalance);
    if (m) expect(m[1], 'Record payment 500.00: balance 400.00').toBe('400.00');
    else testInfo.annotations.push({ type: 'note', description: 'Record payment banner not readable by the test browser; its wording (balance 400.00) needs a visual check' });
  });

  test('TC-361 Verify a payment can be recorded without a proof of payment', async ({ page }, testInfo) => {
    const d = txData();
    needTx(d, { company: true, stockholders: 1 });
    const sp = new SubscriptionPage(page);
    await sp.openForm();
    await sp.chooseCommon(d);
    await sp.chooseType('New');
    await sp.setShares(1000, '1.00');
    await sp.attachAgreement(testInfo);
    const orA = `OR-A${dateStamp()}`;
    const orB = `OR-B${dateStamp()}`;
    await sp.addPayment(0, { amount: '200.00', or: orA }, testInfo);
    await sp.addPayment(1, { amount: '300.00', or: orB, proof: false }, testInfo);
    const { ref } = await sp.submit(SUB_REFERENCE);
    const details = await sp.detailsText(ref);
    expect.soft(details, 'payment with proof').toContain(orA);
    expect.soft(details, 'payment without proof').toContain(orB);
    expect(details.split(PROOF_FILE).length - 1, 'the proof of payment is shown for the first payment only').toBe(1);
  });
});

test.describe('Payment status', () => {
  test('TC-362 Verify Total Paid and Balance are computed', async ({ page }, testInfo) => {
    const d = txData();
    needTx(d, { company: true, stockholders: 1 });
    const sp = new SubscriptionPage(page);
    await sp.openForm();
    await sp.chooseCommon(d);
    await sp.setShares(2000, '1.00');
    await sp.addPayment(0, { amount: '750.00' }, testInfo);
    expect(await sp.totalPaidText()).toContain('750.00');
    expect(await sp.balanceText()).toContain('1,250.00');
    expect(await isEditable(sp, /^Total paid/i), 'Total Paid is read-only').toBe(false);
    expect(await isEditable(sp, /^Balance/i), 'Balance is read-only').toBe(false);
  });

  test('TC-363 Verify Payment Status is Not Fully Paid when a balance remains', async ({ page }, testInfo) => {
    const d = txData();
    needTx(d, { company: true, stockholders: 1 });
    const sp = new SubscriptionPage(page);
    await sp.openForm();
    await sp.chooseCommon(d);
    await sp.setShares(1000, '1.00');
    await sp.addPayment(0, { amount: '999.99' }, testInfo);
    expect(await sp.balanceText()).toContain('0.01');
    expect(await sp.paymentStatus()).toMatch(/Not Fully Paid/i);
  });

  test('TC-364 Verify Payment Status is Fully Paid when the payments equal the subscription amount', async ({ page }, testInfo) => {
    const d = txData();
    needTx(d, { company: true, stockholders: 1 });
    const sp = new SubscriptionPage(page);
    await sp.openForm();
    await sp.chooseCommon(d);
    await sp.setShares(1000, '1.00');
    await sp.addPayment(0, { amount: '400.00' }, testInfo);
    await sp.addPayment(1, { amount: '600.00' }, testInfo);
    expect(await sp.totalPaidText()).toContain('1,000.00');
    expect(await sp.balanceText()).toMatch(/\b0\.00/);
    expect(await sp.paymentStatus()).toMatch(/^Fully Paid/i);
  });

  test('TC-365 Verify payment totals and status are recomputed when the subscription or payments change', async ({ page }, testInfo) => {
    const d = txData();
    needTx(d, { company: true, stockholders: 1 });
    const sp = new SubscriptionPage(page);
    await sp.openForm();
    await sp.chooseCommon(d);
    await sp.setShares(1000, '1.00');
    await sp.addPayment(0, { amount: '1000.00' }, testInfo);
    expect(await sp.paymentStatus()).toMatch(/^Fully Paid/i);
    await sp.setShares(2000);
    expect(await sp.balanceText(), 'after changing the shares').toContain('1,000.00');
    expect(await sp.paymentStatus()).toMatch(/Not Fully Paid/i);
    await sp.removePayment(0);
    await sp.addPayment(0, { amount: '500.00' }, testInfo);
    expect(await sp.totalPaidText(), 'after replacing the payment').toContain('500.00');
    expect(await sp.balanceText()).toContain('1,500.00');
    expect(await sp.paymentStatus()).toMatch(/Not Fully Paid/i);
  });
});

test.describe('Supporting documents', () => {
  test('TC-366 Verify the subscription agreement can be attached', async ({ page }, testInfo) => {
    const sp = new SubscriptionPage(page);
    await sp.openForm();
    await sp.attachAgreement(testInfo);
    await expect(sp.attachedFile(AGREEMENT_FILE), 'the file name').toBeVisible();
    await sp.removeAttachment();
    await expect(sp.attachedFile(AGREEMENT_FILE), 'removed before submission').toHaveCount(0);
  });

  test('TC-367 Verify a subscription can be submitted without a subscription agreement', async ({ page }, testInfo) => {
    const d = txData();
    needTx(d, { company: true, stockholders: 1 });
    const sp = new SubscriptionPage(page);
    await sp.prepare(testInfo, d, { shares: 10 });
    await sp.removeAttachment();
    const { ref } = await sp.submit(SUB_REFERENCE);
    await expect(sp.listRow(ref), `${ref} is saved`).toBeVisible({ timeout: 20_000 });
    expect(await sp.detailsText(ref), 'no supporting document').not.toContain(AGREEMENT_FILE);
  });
});

test.describe('Submission & approval', () => {
  test('TC-368 Verify the required fields are checked when Submit Transaction is clicked', async ({ page }, testInfo) => {
    const d = txData();
    needTx(d, { company: true, stockholders: 1 });
    const sp = new SubscriptionPage(page);
    await sp.openForm();
    await expect(sp.submitButton, 'Submit Transaction is enabled on the blank form').toBeEnabled();
    await sp.expectNotSubmitted('blank form');
    const text = await sp.screenText();
    for (const msg of SUBSCRIPTION_MESSAGES.required) expect.soft(text, `"${msg}"`).toContain(msg);
    await sp.chooseCommon(d);
    await sp.chooseType('New');
    await sp.setShares(10);
    await sp.attachAgreement(testInfo);
    const { ref } = await sp.submit(SUB_REFERENCE);
    await expect(sp.listRow(ref), `everything required filled in: ${ref} is saved`).toBeVisible({ timeout: 20_000 });
  });

  test('TC-369 Verify submitting a fully paid New subscription', async ({ page }, testInfo) => {
    const d = txData();
    needTx(d, { company: true, stockholders: 1 });
    const sp = new SubscriptionPage(page);
    const { ref, message } = await sp.create(testInfo, d, { type: 'New', shares: 100 });
    expect.soft(message, 'success message').toContain(CREATED_MESSAGE);
    const row = await sp.rowText(ref);
    expect.soft(row, 'Transaction Status Draft').toMatch(/Status: Draft/i);
    expect.soft(row, 'Certificate Status Ready to Print').toMatch(/Status: Ready to Print/i);
    const s = SubscriptionPage.paymentSummary(await sp.detailsText(ref));
    expect.soft(s.balance, 'Balance 0.00').toBe('0.00');
    expect(s.status, 'Payment Status Fully paid').toMatch(/^Fully paid/i);
  });

  test('TC-370 Verify submitting a not fully paid subscription', async ({ page }, testInfo) => {
    const d = txData();
    needTx(d, { company: true, stockholders: 1 });
    const sp = new SubscriptionPage(page);
    const { ref, message } = await sp.create(testInfo, d, { type: 'New', shares: 1000, price: '1.00', paid: 250 });
    expect.soft(message, 'success message').toContain(CREATED_MESSAGE);
    const row = await sp.rowText(ref);
    expect.soft(row, 'Transaction Status Draft').toMatch(/Status: Draft/i);
    expect.soft(row, 'Certificate Status Pending').toMatch(/Status: Pending/i);
    const s = SubscriptionPage.paymentSummary(await sp.detailsText(ref));
    expect.soft(s.balance, 'Balance 750.00').toBe('750.00');
    expect(s.status, 'Payment Status Not fully paid').toMatch(/^Not fully paid/i);
  });

  test('TC-371 Verify submitting an Additional subscription for an existing stockholder', async ({ page }, testInfo) => {
    test.setTimeout(300_000);
    const d = txData();
    needTx(d, { company: true, stockholders: 1 });
    await new SubscriptionPage(page).create(testInfo, d, { type: 'New', shares: 10 });
    const before = await new SubscriptionPage(page).figuresFor(d);
    const { ref } = await new SubscriptionPage(page).create(testInfo, d, { type: 'Additional', shares: 50 });
    expect(ref).toMatch(SUB_REFERENCE);
    const after = await new SubscriptionPage(page).figuresFor(d);
    expect(after.available, 'available shares reduced by 50').toBe(before.available - 50);
  });

  test('TC-372 Verify the submitted subscription keeps its payment details', async ({ page }, testInfo) => {
    const d = txData();
    needTx(d, { company: true, stockholders: 1 });
    const sp = new SubscriptionPage(page);
    await sp.openForm();
    await sp.chooseCommon(d);
    await sp.chooseType('New');
    await sp.setShares(1000, '1.00');
    const orA = `OR-A${dateStamp()}`;
    const orB = `OR-B${dateStamp()}`;
    await sp.addPayment(0, { amount: '200.00', or: orA }, testInfo);
    await sp.addPayment(1, { amount: '300.00', or: orB }, testInfo);
    await sp.attachAgreement(testInfo);
    const { ref } = await sp.submit(SUB_REFERENCE);
    const details = await sp.detailsText(ref);
    for (const [what, re] of [['reference no.', ref], ['payment A', orA], ['payment B', orB], ['proof', PROOF_FILE], ['agreement', AGREEMENT_FILE]] as const) {
      expect.soft(details, what).toContain(re);
    }
    expect(SubscriptionPage.paymentSummary(details), 'Total Paid, Balance and status').toEqual({ totalPaid: '500.00', balance: '500.00', status: expect.stringMatching(/^Not fully paid/i) });
  });

  test('TC-374 Verify a subscription is not routed to approval until it is fully paid and submitted for approval', async ({ page, browser }, testInfo) => {
    test.setTimeout(300_000); // signs in as the First Level Approver as well
    const d = txData();
    needTx(d, { company: true, stockholders: 1 });
    const sp = new SubscriptionPage(page);
    const { ref } = await sp.create(testInfo, d, { shares: 1000, price: '1.00', paid: 250 });
    expect.soft(await sp.rowActions(ref), 'no Submit for Approval while not fully paid').not.toContainEqual(expect.stringMatching(/submit for approval/i));
    const actions = await TransactionPage.asRole(browser, 'firstApprover', (tp) => tp.actionsOf(ref).catch(() => [] as string[]));
    expect(actions.filter((n) => /^(Approve|Endorse|Return|Reject)/i.test(n)), 'not pending the Team Leader\'s approval').toEqual([]);
    expect(await TransactionPage.notificationsOf(browser, 'firstApprover'), 'no for-approval notification').not.toContain(ref);
  });

  test('TC-376 Verify submitting an Unissued subscription', async ({ page }, testInfo) => {
    const d = txData();
    needTx(d, { company: true, stockholders: 1 });
    const before = await new SubscriptionPage(page).figuresFor(d);
    const sp = new SubscriptionPage(page);
    const { ref } = await sp.create(testInfo, d, { type: 'Unissued', shares: 100 });
    await expect(sp.listRow(ref), `${ref} in the Transactions list`).toBeVisible({ timeout: 20_000 });
    const after = await new SubscriptionPage(page).figuresFor(d);
    expect(after.available, 'available shares reduced by 100').toBe(before.available - 100);
  });
});

test.describe('Certificate issuance', () => {
  test('TC-373 Verify a stock certificate cannot be issued or printed for a not fully paid subscription', async ({ page }, testInfo) => {
    const d = txData();
    needTx(d, { company: true, stockholders: 1 });
    const sp = new SubscriptionPage(page);
    const { ref } = await sp.create(testInfo, d, { shares: 1000, price: '1.00', paid: 250 });
    const row = await sp.rowText(ref);
    expect.soft(row, 'payment status Not fully paid, transaction status Draft').toMatch(/Status: NOT FULLY PAID[\s\S]*Status: Draft/i);
    expect.soft(await sp.rowActions(ref), 'no Submit for Approval or printing action').not.toContainEqual(expect.stringMatching(/submit for approval|print|issue/i));
    expect(await new DirectIssuePage(page).offersSource(d.company, ref), 'not offered as a Source subscription in Direct issue').toBe(false);
  });

  test('TC-375 Verify the Team Leader is notified when a fully paid subscription is submitted for approval', async ({ page, browser }, testInfo) => {
    test.setTimeout(300_000);
    const d = txData();
    needTx(d, { company: true, stockholders: 1 });
    const sp = new SubscriptionPage(page);
    const { ref } = await sp.create(testInfo, d, { shares: 100 });
    const submitted = await sp.submitForApproval(ref);
    expect.soft(submitted.status, 'status For Approval').toMatch(/For Approval/i);
    const text = await TransactionPage.notificationsOf(browser, 'firstApprover');
    expect(text, `a notification for ${ref}`).toContain(ref);
    expect(text, 'needs their review or approval').toMatch(/review|approv/i);
  });

  test('TC-377 Verify a fully paid subscription allows stock certificate issuance once approved', async ({ page, browser }, testInfo) => {
    test.setTimeout(300_000);
    const d = txData();
    needTx(d, { company: true, stockholders: 1 });
    const sp = new SubscriptionPage(page);
    const { ref } = await sp.create(testInfo, d, { shares: 100 });
    expect.soft(await sp.rowText(ref), 'payment status Fully paid, transaction status Draft').toMatch(/Status: FULLY PAID[\s\S]*Status: Draft/i);
    expect.soft(await sp.rowActions(ref), 'Submit for Approval is offered').toContainEqual(expect.stringMatching(/^Submit for approval$/i));
    const dp = new DirectIssuePage(page);
    expect.soft(await dp.offersSource(d.company, ref), 'not offered in Direct issue before its approval').toBe(false);
    await sp.submitAndApprove(browser, ref);
    expect(await dp.offersSource(d.company, ref), 'offered as a Source subscription in Direct issue once approved').toBe(true);
  });

  test('TC-378 Verify a not fully paid subscription is tagged Fully Paid once fully paid', async ({ page }, testInfo) => {
    test.setTimeout(300_000);
    const d = txData();
    needTx(d, { company: true, stockholders: 1 });
    const sp = new SubscriptionPage(page);
    const { ref } = await sp.create(testInfo, d, { shares: 1000, price: '1.00', paid: 250 });
    expect.soft(await sp.rowText(ref), 'before the remaining payment: Not fully paid').toMatch(/Status: NOT FULLY PAID/i);
    expect.soft(await sp.rowActions(ref), 'before the remaining payment: no Submit for Approval').not.toContainEqual(expect.stringMatching(/submit for approval/i));
    // The remaining payment is recorded on the subscription: Actions > Edit > Record payment.
    await sp.recordPayment(ref, { amount: '750.00' }, testInfo);
    expect.soft(await sp.rowText(ref), 'after it: Fully paid').toMatch(/Status: FULLY PAID/i);
    expect.soft(await sp.rowActions(ref), 'after it: Submit for Approval is offered').toContainEqual(expect.stringMatching(/^Submit for approval$/i));
    const s = SubscriptionPage.paymentSummary(await sp.detailsText(ref));
    expect(s.status, 'tagged Fully paid').toMatch(/^Fully paid/i);
    expect(s.balance, 'balance 0.00').toBe('0.00');
  });
});
