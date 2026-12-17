import { test, expect, runAsUser } from './fixtures';
import type { CompanyData } from './pages/CompanyPage';
import type { ShareClassesPage } from './pages/MaintenancePage';
import { anyDialog } from './helpers/dialogs';
import {
  DI_MESSAGES, DI_REFERENCE, DOCUMENTS, DirectIssuePage, ISSUANCE_DATES, ISSUANCE_KINDS, PENDING, SUPPORTING_FILE, detailsDate,
} from './pages/DirectIssuePage';
import { SubscriptionPage } from './pages/SubscriptionPage';
import { notificationsFor, shares, toNumber } from './pages/TransactionPage';
import { TxData, needTx } from './helpers/transactionData';
import { ownTxData as txData, prepareTxData } from './helpers/reusableTxData';
import { shareRecordOf, shareRecordsOf } from './helpers/shareRecords';
import { requireApproverRoles } from './helpers/approverRoles';
import { dateStamp } from './helpers/testData';

// Test titles must start with the test case ID from the dashboard so it can map results.
// Direct share issuance (user story TR-002, cases TC-408..TC-441). The STO is the User role (mrap_test1), so the file runs on
// the saved User session; approver steps sign in as the test account that holds the First / Second Level Approver role
// now and are Blocked when none does (helpers/approverRoles.ts).
// Company and stockholders: TX_COMPANY / TX_STOCKHOLDERS when set (.env or the shell), else the automation's own reusable
// test data (helpers/reusableTxData.ts: a company with Common and Redeemable Preferred share records and two stockholders,
// made once and kept). Cases that need a small number of available shares make their own company (deactivated afterwards).
// Aligned with the Dev form on 2026-10-27 with the tester: the cases follow the Dev implementation (Save, then Submit for
// approval; DIR- reference; Dev messages). Reset, Stock Source and treasury shares are out of scope for now.

runAsUser();
test.beforeAll(async ({ browser }) => {
  test.setTimeout(600_000);
  await prepareTxData(browser);
});

/** A fresh company (deactivated by the shareEnv fixture) with company share records for both stock types. */
async function freshCompany(env: { data: CompanyData; shares: ShareClassesPage }, d: TxData, authorized = '1000000', other = d.otherStockType): Promise<TxData> {
  await env.shares.create(env.data.code, { stockType: d.stockType, authorized, par: '1' });
  if (other) await env.shares.create(env.data.code, { stockType: other, authorized, par: '1' });
  return { ...d, company: env.data.code };
}

const seq = (ref: string) => Number(ref.replace(/^DIR?-/, ''));
/** A plain whole number of shares (what the field may keep after dropping invalid characters). */
const WHOLE = /^(\d+|\d{1,3}(,\d{3})+)$/;

test.describe('Direct Issue form', () => {
  test('TC-408 Verify the STO can open the Direct Issue form', async ({ page }) => {
    const dp = new DirectIssuePage(page);
    await dp.openForm();
    for (const name of ['Common details', 'Issuance kind', 'Issuances', 'Issuance dates', DOCUMENTS]) {
      await expect.soft(dp.section(name), `section "${name}"`).toBeVisible();
    }
    await expect(dp.cancelButton).toBeVisible();
    await expect(dp.saveButton).toBeVisible();
  });

  test('TC-409 Verify company selection auto-fills the Company Name', async ({ page }) => {
    const d = txData();
    needTx(d, { company: true });
    const record = await shareRecordOf(page, d.company, d.stockType);
    const dp = new DirectIssuePage(page);
    await dp.openForm();
    await dp.chooseCompany(d.company, d.company.slice(0, Math.max(3, Math.ceil(d.company.length / 2))));
    expect(await dp.companyText(), 'Company shows "Company Name (Company Code)"').toMatch(new RegExp(`${record.companyName}.*\\(.+\\)`, 'i'));
  });

  test('TC-410 Verify Transaction Date uses a date selector and Remarks are optional', async ({ page }, testInfo) => {
    const d = txData();
    needTx(d, { company: true, stockholders: 1 });
    const dp = new DirectIssuePage(page);
    await dp.openForm();
    await dp.expectNotSubmitted('empty form');
    expect(await dp.screenText(), 'an empty Remarks gives no message').not.toMatch(/(enter|required)[^\n]*remarks|remarks[^\n]*required/i);
    const remarks = `Direct issue ${dateStamp()}`;
    await dp.prepare(testInfo, d, { remarks, document: false });
    expect(await dp.opensDatePicker(dp.transactionDate), 'Transaction Date opens a date selector').toBe(true);
    const date = await dp.setTransactionDate();
    const { ref, body } = await dp.save();
    expect(body.transactionDate, 'Transaction Date saved as entered').toBe(date);
    expect(body.remarks, 'Remarks saved as entered').toBe(remarks);
    const details = await dp.detailsText(ref);
    expect(details, 'the details show the Transaction Date').toContain(detailsDate());
    if (!details.includes(remarks)) testInfo.annotations.push({ type: 'note', description: `${ref}: Remarks are saved but the direct issue details do not show them` });
  });

  test('TC-411 Verify Reference No. is auto-generated in the DIR- format', async ({ page }, testInfo) => {
    const d = txData();
    needTx(d, { company: true, stockholders: 1 });
    const dp = new DirectIssuePage(page);
    await dp.prepare(testInfo, d);
    expect(await dp.screenText(), 'no Reference No. to type in on the form (given on save)').not.toMatch(DI_REFERENCE);
    const { ref, message } = await dp.save();
    expect(ref, 'DIR-[number sequence]').toMatch(/^DIR-\d{6}$/);
    expect(message, 'success message').toContain(DI_MESSAGES.created);
    expect(await dp.rowText(ref), 'REF NO. in the Direct issue list').toContain(ref);
    expect(await dp.detailsText(ref), 'Reference No. in the direct issue details').toContain(ref);
  });

  test('TC-412 Verify each direct issue gets a unique, sequential reference number', async ({ page }, testInfo) => {
    test.setTimeout(300_000);
    const d = txData();
    needTx(d, { company: true, stockholders: 1 });
    const first = await new DirectIssuePage(page).create(testInfo, d, { draft: true, document: false });
    const second = await new DirectIssuePage(page).create(testInfo, d, { draft: true, document: false });
    expect(second.ref, 'the reference nos. are unique').not.toBe(first.ref);
    expect(seq(second.ref), 'the second follows the first in sequence').toBeGreaterThan(seq(first.ref));
  });
});

test.describe('Issuance kind', () => {
  test('TC-413 Verify Issuance kind offers New and Fully Paid Subscription', async ({ page }) => {
    const dp = new DirectIssuePage(page);
    await dp.openForm();
    for (const kind of ISSUANCE_KINDS) await expect(dp.issuanceKind(kind), `option ${kind}`).toBeVisible();
    expect(await dp.form.getByRole('radio').count(), 'exactly two issuance kinds').toBe(2);
    await dp.chooseKind('New');
    expect(await dp.isSelected(dp.issuanceKind('New'))).toBe(true);
    await dp.chooseKind('Fully Paid Subscription');
    expect(await dp.isSelected(dp.issuanceKind('Fully Paid Subscription')), 'Fully Paid Subscription is selected').toBe(true);
    expect(await dp.isSelected(dp.issuanceKind('New')), 'New is deselected').toBe(false);
  });

  test('TC-414 Verify submitting a New direct issue for a newly incorporated company', async ({ page, shareEnv }, testInfo) => {
    test.setTimeout(400_000);
    const d = await freshCompany(shareEnv, txData(), '1000000', '');
    needTx(d, { stockholders: 1 });
    const dp = new DirectIssuePage(page);
    // Since 2026-10-29 printing the certificate submits it (no Submit for approval, no "submitted" message).
    const { ref, message, certificate } = await dp.create(testInfo, d, { kind: 'New' });
    expect(message, 'success message on Save').toContain(DI_MESSAGES.created);
    expect(certificate, 'printing assigned a certificate no.').toMatch(/^\d+$/);
    const row = await dp.rowText(ref);
    expect(row, 'Issuance Kind New').toMatch(/\bNew\b/);
    expect(row, 'Transaction Status Pending for Approval').toMatch(PENDING);
  });

  test('TC-415 Verify submitting a Fully Paid Subscription direct issue after the New one', async ({ page }, testInfo) => {
    test.setTimeout(400_000);
    const d = txData();
    needTx(d, { company: true, stockholders: 1 });
    const dp = new DirectIssuePage(page);
    const { ref } = await dp.create(testInfo, d, { kind: 'Fully Paid Subscription', shares: 50 });
    const row = await dp.rowText(ref);
    expect(row, 'Issuance Kind Fully paid subscription').toMatch(/Fully paid subscription/i);
    expect(row, 'Transaction Status Pending for Approval').toMatch(PENDING);
  });

  test('TC-429 Verify the Direct Issue form has no payment or Not Fully Paid option', async ({ page }) => {
    const d = txData();
    const dp = new DirectIssuePage(page);
    await dp.openForm();
    await dp.chooseCompany(d.company);
    const text = await dp.screenText();
    expect(text, 'no payment fields or payment status').not.toMatch(/Payment amount|Payment balance|Outstanding balance|Partial payment|Not Fully Paid|Payment status|Add payment/i);
  });
});

test.describe('Issuance lines', () => {
  test('TC-416 Verify the fields of a direct issuance line', async ({ page }) => {
    const d = txData();
    needTx(d, { company: true, stockholders: 1 });
    const dp = new DirectIssuePage(page);
    await dp.openForm();
    await dp.chooseCompany(d.company);
    await dp.chooseKind('New');
    const text = (await dp.screenText()).split('\n');
    for (const column of ['STOCKHOLDER', 'STOCK TYPE', 'PAR VALUE', 'PAID SHARES', 'CERTIFICATE NO.']) expect.soft(text, `column ${column}`).toContain(column);
    expect(await dp.lineCount(), 'one issuance line').toBe(1);
    await expect(dp.stockholder(0), 'Stockholder is a search field').toBeEditable();
    await expect(dp.paidShares(0), 'Paid shares is an input').toBeEditable();
    await expect(dp.inColumn(/^PAR VALUE$/, 'textbox'), 'Par Value is read-only').rejects.toThrow();
    expect(await dp.valueUnder(/^CERTIFICATE NO\.$/), 'Certificate No.').toBe('Assigned at printing');
    await expect(dp.form.getByRole('button', { name: 'Remove' }).first(), 'Remove on the line').toBeVisible();
  });

  test('TC-417 Verify Stock Type lists only the stock types of the selected company', async ({ page }) => {
    const d = txData();
    needTx(d, { company: true });
    const expected = [...new Set((await shareRecordsOf(page, d.company)).map((r) => r.stockType))].sort();
    const dp = new DirectIssuePage(page);
    await dp.openForm();
    await dp.chooseCompany(d.company);
    expect((await dp.lineStockTypeOptions(0)).sort(), 'Stock Type options').toEqual(expected);
  });

  test('TC-418 Verify Par Value is auto-filled and read-only', async ({ page }) => {
    const d = txData();
    needTx(d, { company: true, stockholders: 1 });
    const record = await shareRecordOf(page, d.company, d.stockType);
    const dp = new DirectIssuePage(page);
    await dp.openForm();
    await dp.chooseCompany(d.company);
    await dp.fillLine(0, { stockholder: d.stockholders[0], stockType: d.stockType, shares: 100 });
    expect(toNumber(await dp.parValueText()), `Par Value of ${d.company} / ${d.stockType}`).toBe(record.parValue);
    await expect(dp.inColumn(/^PAR VALUE$/, 'textbox'), 'Par Value cannot be edited').rejects.toThrow();
  });

  test('TC-419 Verify the stockholder is searchable and the stock type can be selected on an issuance line', async ({ page }) => {
    const d = txData();
    needTx(d, { company: true, stockholders: 2 });
    const stockholder = d.stockholders[1];
    const record = await shareRecordOf(page, d.company, d.stockType);
    const types = [...new Set((await shareRecordsOf(page, d.company)).map((r) => r.stockType))].sort();
    const dp = new DirectIssuePage(page);
    await dp.openForm();
    await dp.chooseCompany(d.company);
    await dp.chooseKind('New');
    await dp.pickStockholder(0, stockholder, stockholder.slice(0, Math.max(3, Math.ceil(stockholder.length / 2))));
    expect(await dp.stockholder(0).ariaSnapshot(), 'the searched stockholder is selected: "Name (Code)"').toMatch(new RegExp(`\\(${stockholder}\\)`));
    expect((await dp.lineStockTypeOptions(0)).sort(), 'Stock Type lists the company stock types').toEqual(types);
    await dp.chooseLineStockType(0, d.stockType);
    expect(await dp.form.getByRole('button', { name: d.stockType, exact: true }).count(), `${d.stockType} is selected`).toBeGreaterThan(0);
    expect(toNumber(await dp.parValueText()), 'Par Value is filled in').toBe(record.parValue);
  });

  test('TC-420 Verify Certificate No. cannot be entered or edited', async ({ page }) => {
    const d = txData();
    needTx(d, { company: true });
    const dp = new DirectIssuePage(page);
    await dp.openForm();
    await dp.chooseCompany(d.company);
    expect(await dp.valueUnder(/^CERTIFICATE NO\.$/), 'Certificate No. is assigned by the system').toBe('Assigned at printing');
    await expect(dp.inColumn(/^CERTIFICATE NO\.$/, 'textbox'), 'Certificate No. cannot be typed in').rejects.toThrow();
  });

  test('TC-421 Verify one transaction can hold several direct issuances', async ({ page, shareEnv }) => {
    test.setTimeout(400_000);
    const d = await freshCompany(shareEnv, txData());
    needTx(d, { stockholders: 2 });
    const [a, b] = d.stockholders;
    const dp = new DirectIssuePage(page);
    await dp.openForm();
    await dp.chooseCompany(d.company);
    await dp.chooseKind('New');
    const lines = [[a, d.stockType], [a, d.otherStockType], [b, d.stockType], [b, d.otherStockType]];
    for (const [i, [stockholder, stockType]] of lines.entries()) await dp.fillLine(i, { stockholder, stockType, shares: 100 });
    expect(await dp.lineCount(), 'the issuance count shows 4').toBe(4);
    await dp.fillIssuanceDates();
    const { ref, message, body } = await dp.save();
    expect(message, 'success message').toContain(DI_MESSAGES.created);
    expect((body.lines ?? []).length, 'all four issuances are saved').toBe(4);
    const details = await dp.detailsText(ref);
    expect(details, 'the details list 4 issuances').toMatch(/4 issuances/);
  });
});

test.describe('Share availability', () => {
  test('TC-422 Verify available authorized shares are displayed per stock type', async ({ page, shareEnv }) => {
    test.setTimeout(300_000);
    // Available treasury shares are out of scope for now (tester 2026-10-27).
    const d = await freshCompany(shareEnv, txData());
    const dp = new DirectIssuePage(page);
    await dp.openForm();
    await dp.chooseCompany(d.company);
    for (const stockType of [d.stockType, d.otherStockType]) {
      const shown = await dp.available(stockType);
      expect(shown.authorized, `${stockType}: available shares are shown (${shown.text})`).toBe(1_000_000);
    }
  });

  test('TC-423 Verify available authorized shares are computed from the authorized and subscribed shares', async ({ page }) => {
    const d = txData();
    needTx(d, { company: true });
    // The Subscription form shows the company's Authorized and Subscribed shares (posted and not yet posted).
    const f = await new SubscriptionPage(page).figuresFor(d);
    const dp = new DirectIssuePage(page);
    await dp.openForm();
    await dp.chooseCompany(d.company);
    expect((await dp.available(d.stockType)).authorized, `available = ${shares(f.authorized)} - ${shares(f.subscribed)}`).toBe(f.authorized - f.subscribed);
  });

  test('TC-424 Verify subscribed shares of zero or a negative number are rejected', async ({ page }) => {
    const d = txData();
    needTx(d, { company: true, stockholders: 1 });
    const dp = new DirectIssuePage(page);
    await dp.openForm();
    await dp.chooseCompany(d.company);
    await dp.fillLine(0, { stockholder: d.stockholders[0], stockType: d.stockType, shares: 0 });
    await dp.expectNotSubmitted('Paid shares 0');
    await dp.expectMessage(DI_MESSAGES.sharesPositive, '0: validation message');
    // Paid shares only takes digits: the minus sign of -10 is not accepted.
    await dp.type(dp.paidShares(0), '-10');
    expect(await dp.valueOf(dp.paidShares(0)), '-10: the minus sign is not accepted').not.toContain('-');
  });

  test('TC-425 Verify invalid Subscribed Shares input cannot be submitted', async ({ page }) => {
    const d = txData();
    needTx(d, { company: true, stockholders: 1 });
    const dp = new DirectIssuePage(page);
    await dp.openForm();
    await dp.chooseCompany(d.company);
    await dp.fillLine(0, { stockholder: d.stockholders[0], stockType: d.stockType, shares: 1 });
    for (const value of ['abc', '10.5', '1,0a0']) {
      await dp.type(dp.paidShares(0), value);
      const kept = await dp.valueOf(dp.paidShares(0));
      if (kept === '' || WHOLE.test(kept)) {
        expect.soft(kept, `"${value}": the invalid characters are not accepted`).not.toBe(value);
        continue;
      }
      await dp.expectNotSubmitted(`Paid shares "${value}" (field shows "${kept}")`);
    }
  });

  test('TC-426 Verify subscribed shares above the available shares are rejected', async ({ page }) => {
    const d = txData();
    needTx(d, { company: true, stockholders: 1 });
    const dp = new DirectIssuePage(page);
    await dp.openForm();
    await dp.chooseCompany(d.company);
    const available = (await dp.available(d.stockType)).authorized;
    await dp.fillLine(0, { stockholder: d.stockholders[0], stockType: d.stockType, shares: available + 1 });
    await dp.expectNotSubmitted(`${shares(available + 1)} shares (available ${shares(available)})`);
    await dp.expectMessage(DI_MESSAGES.exceedsAvailable, 'message for more than the available shares');
  });

  test('TC-427 Verify the total of several direct issuances of one stock type cannot exceed the available shares', async ({ page, shareEnv }) => {
    test.setTimeout(400_000);
    const d = await freshCompany(shareEnv, txData(), '600');
    needTx(d, { stockholders: 2 });
    const dp = new DirectIssuePage(page);
    await dp.openForm();
    await dp.chooseCompany(d.company);
    expect((await dp.available(d.otherStockType)).authorized, `${d.otherStockType} available`).toBe(600);
    await dp.fillLine(0, { stockholder: d.stockholders[0], stockType: d.otherStockType, shares: 400 });
    await dp.fillLine(1, { stockholder: d.stockholders[1], stockType: d.otherStockType, shares: 300 });
    await dp.fillIssuanceDates();
    await dp.expectNotSubmitted(`${d.otherStockType} 400 + 300 > 600 available`);
    await dp.expectMessage(DI_MESSAGES.exceedsAvailable, `message for ${d.otherStockType}`);
  });

  test('TC-428 Verify subscribed shares equal to the available shares are accepted', async ({ page, shareEnv }, testInfo) => {
    test.setTimeout(300_000);
    // Issues every available share, so it uses its own company (deactivated afterwards) with 100 authorized shares.
    const d = await freshCompany(shareEnv, txData(), '100', '');
    needTx(d, { stockholders: 1 });
    const dp = new DirectIssuePage(page);
    await dp.prepare(testInfo, d, { shares: 100 });
    expect((await dp.available(d.stockType)).authorized, 'nothing issued yet on the new company').toBe(100);
    expect(await dp.screenText(), 'no validation message for the boundary value').not.toContain(DI_MESSAGES.exceedsAvailable);
    const { ref } = await dp.save();
    testInfo.annotations.push({ type: 'note', description: `${ref} issues all 100 shares of test company ${d.company}` });
  });
});

test.describe('Supporting documents', () => {
  test('TC-430 Verify the issuance dates are entered with date selectors', async ({ page }, testInfo) => {
    const d = txData();
    needTx(d, { company: true, stockholders: 1 });
    const dp = new DirectIssuePage(page);
    await dp.prepare(testInfo, d, { document: false });
    const date = new Date();
    date.setDate(date.getDate() === 1 ? 2 : 1); // a day of the current month other than the default
    for (const name of ISSUANCE_DATES) {
      expect(await dp.opensDatePicker(await dp.issuanceDate(name)), `${name} opens a date selector`).toBe(true);
      await dp.pickDate(await dp.issuanceDate(name), date);
    }
    const { ref, body } = await dp.save();
    const shown = detailsDate(date);
    for (const key of ['dstPaymentDate', 'certificateIssuanceDate', 'meetingDate']) {
      expect.soft(new Date(body[key]).getDate(), `${key} saved as entered`).toBe(date.getDate());
    }
    expect((await dp.detailsText(ref)).split(shown).length - 1, `the details show the three dates (${shown})`).toBeGreaterThanOrEqual(3);
  });

  test('TC-431 Verify supporting documents can be attached, linked and removed', async ({ page }, testInfo) => {
    const d = txData();
    needTx(d, { company: true, stockholders: 1 });
    const dp = new DirectIssuePage(page);
    await dp.prepare(testInfo, d, { document: false });
    await dp.attachDocument(testInfo);
    await expect(dp.attachedFile(SUPPORTING_FILE), 'the attached file name').toBeVisible();
    await dp.removeAttachment();
    await expect(dp.attachedFile(SUPPORTING_FILE), 'the file is removed').toHaveCount(0);
    const link = 'https://drive.google.com/file/d/sts-test-direct-issue/view';
    await dp.addDriveLink(link);
    await expect(dp.form.getByText(link), 'the Google Drive link is added').toBeVisible();
    const { ref } = await dp.save();
    expect(await dp.detailsText(ref), 'the link is kept (Documents lists it as "Google Drive link")').toMatch(/Google Drive link|drive\.google\.com/);
  });
});

test.describe('Submission & approval', () => {
  // Save, print (which submits) and the approver's review take a few minutes.
  test.describe.configure({ timeout: 600_000 });

  test('TC-432 Verify Save shows a validation message for each missing field of a direct issuance', async ({ page }) => {
    const d = txData();
    needTx(d, { company: true, stockholders: 1 });
    const dp = new DirectIssuePage(page);
    await dp.openForm();
    await dp.expectNotSubmitted('empty form');
    for (const m of [DI_MESSAGES.company, DI_MESSAGES.stockholder, DI_MESSAGES.stockType, DI_MESSAGES.sharesPositive]) await dp.expectMessage(m, `empty form: "${m}"`);
    await dp.chooseCompany(d.company);
    await dp.fillLine(0, { stockholder: d.stockholders[0], stockType: d.stockType, shares: 100 });
    await dp.addIssuance();
    await dp.chooseLineStockType(1, d.stockType);
    await dp.type(dp.paidShares(1), 100);
    await dp.expectNotSubmitted('second line without a stockholder');
    await dp.expectMessage(DI_MESSAGES.stockholder, 'second line without a stockholder');
    await dp.pickStockholder(1, d.stockholders[0]);
    await dp.type(dp.paidShares(0), '');
    await dp.expectNotSubmitted('first line without paid shares');
    await dp.expectMessage(DI_MESSAGES.sharesPositive, 'first line without paid shares');
  });

  test('TC-433 Verify the Team Leader is notified when a direct issue is submitted', async ({ page, browser }, testInfo) => {
    const d = txData();
    needTx(d, { company: true, stockholders: 1 });
    const { firstApprover } = await requireApproverRoles(browser);
    const { ref } = await new DirectIssuePage(page).create(testInfo, d);
    const text = await DirectIssuePage.asRole(browser, firstApprover, (dp) => dp.notificationsText());
    expect(text, `a notification for ${ref}`).toContain(ref);
    expect(notificationsFor(text, ref), 'for approval').toMatch(/approv|review/i);
  });

  test('TC-434 Verify a direct issue is Approved after the first level approval only', async ({ page, browser }, testInfo) => {
    const d = txData();
    needTx(d, { company: true, stockholders: 1 });
    const { firstApprover, secondApprover } = await requireApproverRoles(browser, ['firstApprover', 'secondApprover']);
    const { dp, ref } = await DirectIssuePage.approved(page, browser, testInfo, d, {}, firstApprover);
    expect(await dp.rowText(ref)).toMatch(/Approved/i);
    const second = await DirectIssuePage.asRole(browser, secondApprover,(x) => x.actionsOf(ref).catch(() => [] as string[]));
    expect(second.filter((n) => /^(Approve|Endorse|Return|Reject)/i.test(n)), 'nothing to approve for the Second Level Approver').toEqual([]);
  });

  test('TC-435 Verify the second level approver is not notified of a direct issue', async ({ page, browser }, testInfo) => {
    const d = txData();
    needTx(d, { company: true, stockholders: 1 });
    const { firstApprover, secondApprover } = await requireApproverRoles(browser, ['firstApprover', 'secondApprover']);
    const { ref } = await DirectIssuePage.approved(page, browser, testInfo, d, {}, firstApprover);
    expect(await DirectIssuePage.asRole(browser, secondApprover,(dp) => dp.notificationsText()), `no notification for ${ref}`).not.toContain(ref);
  });

  for (const [id, action, word] of [['TC-436', 'Approve', 'approved'], ['TC-437', 'Return', 'returned'], ['TC-438', 'Reject', 'rejected']] as const) {
    test(`${id} Verify the STO is notified when the direct issue is ${word}`, async ({ page, browser }, testInfo) => {
      const d = txData();
      needTx(d, { company: true, stockholders: 1 });
      const { firstApprover } = await requireApproverRoles(browser);
      const dp = new DirectIssuePage(page);
      const { ref } = await dp.create(testInfo, d);
      await DirectIssuePage.reviewAs(browser, firstApprover, ref, action, `${word} for testing`);
      await dp.openList();
      const text = await dp.notificationsText();
      expect(text, `a notification for ${ref}`).toContain(ref);
      expect(notificationsFor(text, ref), `the direct issue was ${word}`).toMatch(new RegExp(word, 'i'));
    });
  }
});

test.describe('Form actions & search', () => {
  test('TC-439 Verify Cancel closes the Direct Issue form without saving', async ({ page }) => {
    const d = txData();
    needTx(d, { company: true });
    let saved = false;
    page.on('request', (r) => { if (r.method() === 'POST' && /\/direct-issues$/.test(r.url())) saved = true; });
    const dp = new DirectIssuePage(page);
    await dp.openForm();
    await dp.chooseCompany(d.company);
    await dp.type(dp.remarks, `Cancel test ${dateStamp()}`);
    await dp.cancel();
    await expect(dp.formTitle, 'the form is closed').toBeHidden();
    expect(saved, 'no direct issue is saved').toBe(false);
  });

  test('TC-440 Verify Cancel asks before discarding entered details', async ({ page }) => {
    // Dev has no Reset button (out of scope, tester 2026-10-27): the form actions are Cancel and Save.
    const d = txData();
    needTx(d, { company: true, stockholders: 1 });
    const dp = new DirectIssuePage(page);
    await dp.openForm();
    await expect(dp.resetButton, 'no Reset button').toHaveCount(0);
    await dp.chooseCompany(d.company);
    await dp.fillLine(0, { stockholder: d.stockholders[0], stockType: d.stockType, shares: 100 });
    await dp.cancelButton.click();
    const ask = anyDialog(page);
    await expect(ask, 'the discard question').toContainText('Discard your changes?');
    await ask.getByRole('button', { name: 'Keep editing' }).click();
    await page.waitForTimeout(800);
    await expect(dp.formTitle, 'Keep editing: the form stays open').toBeVisible();
    expect(await dp.valueOf(dp.paidShares(0)), 'Keep editing: the entered details are kept').toBe('100');
  });

  test('TC-441 Verify the Direct Issue list can be searched by company and stock type', async ({ page }) => {
    const d = txData();
    needTx(d, { company: true });
    const dp = new DirectIssuePage(page);
    await dp.openList();
    await dp.filterList(d.company, d.stockType);
    const headers = await dp.columnHeaders();
    for (const h of ['Ref No', 'Issuance Kind', 'Stockholders', 'Total Paid Shares', 'Transaction Status', 'Actions']) {
      expect.soft(headers.some((x) => x.toLowerCase().startsWith(h.toLowerCase())), `column ${h} (${headers.join(', ')})`).toBe(true);
    }
    const found = await dp.listedReferences(DI_REFERENCE);
    expect(found.length, `direct issues of ${d.company} / ${d.stockType} are listed`).toBeGreaterThan(0);
    // Clear resets the whole search: company, stock type and the transaction type (back to the first one, Subscription).
    await page.getByRole('button', { name: 'Clear', exact: true }).last().click();
    await page.waitForTimeout(2500);
    await expect(page.getByRole('textbox', { name: 'Type company code or name' }), 'Clear empties Company').toBeVisible();
    await expect(page.getByRole('button', { name: 'All types' }), 'Clear resets Stock type').toBeVisible();
    expect((await dp.listRowsText()).length, 'the list is loaded again without filters').toBeGreaterThan(1);
  });
});
