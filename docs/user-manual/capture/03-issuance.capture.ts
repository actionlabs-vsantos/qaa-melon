import { test, expect } from '@playwright/test';
import { SubscriptionPage } from '../../../tests/pages/SubscriptionPage';
import { DirectIssuePage } from '../../../tests/pages/DirectIssuePage';
import { TransactionPage } from '../../../tests/pages/TransactionPage';
import { rec, signedIn, open, encoder, demo, saveDemo, narrate } from './manual';

// Chapters: Transactions page, Subscriptions, Direct issue, Approvals (approve / return / resubmit), Posting.
// Works on the demo company of 02-maintenance; each created record is remembered in demo-data.json, so a rerun goes on
// where the last one stopped (the sections of finished steps are not captured again).

const COMPANY_STEP = 'In **Company**, type the company code or name and pick the company in the list.';

test('03 Issuance', async ({ browser }, testInfo) => {
  test.setTimeout(90 * 60_000);
  const e = await encoder(browser, testInfo);
  const page = e.page;
  const d = demo();
  expect(d.company && d.holders, 'run 02 Maintenance first').toBeTruthy();
  try {
    // ---------------------------------------------------------------- subscription
    if (!d.subRef) {
      rec.begin('08-sub-add', 'Add a subscription', { role: 'User' });
      const sp = new SubscriptionPage(page);
      narrate(sp, 'chooseCompany', COMPANY_STEP, (o) => o.companyField);
      const saved = page.waitForResponse((r) => r.request().method() === 'POST' && /\/api\/subscriptions$/.test(r.url()), { timeout: 120_000 }).catch(() => null);
      const r = await sp.create(testInfo, e.tx(), { shares: 500, price: '1.00', paid: 200 });
      const body = await (await saved)?.json().catch(() => ({})) ?? {};
      await page.waitForTimeout(1500);
      await rec.show(`The subscription is saved (${r.ref}) as Draft and listed with its payment status (Not fully paid).`, page);
      await rec.endAsync();
      saveDemo({ subRef: r.ref, subNo: String(body.subscriptionNumber ?? '') });
    }
    const subRef = demo().subRef as string;

    if (!demo().subPaid) {
      rec.begin('08-sub-payment', 'Record a payment', { role: 'User' });
      const sp = new SubscriptionPage(page);
      await rec.quiet(() => sp.openList());
      await sp.recordPayment(subRef, { amount: '300.00' }, testInfo);
      await rec.show('The payment is added to the subscription; with the balance paid its status becomes Fully paid.', page);
      await rec.endAsync();
      saveDemo({ subPaid: true });
    }

    if (!demo().subSubmitted) {
      rec.begin('08-sub-submit', 'Submit a subscription for approval', { role: 'User' });
      const sp = new SubscriptionPage(page);
      await sp.submitForApproval(subRef);
      await rec.show('The subscription status becomes For Approval and the 1st Level Approver is notified. Payments can no longer be changed.', page);
      await rec.endAsync();
      await rec.quiet(() => TransactionPage.reviewAs(browser, 'firstApprover', subRef, 'Approve', 'Payments checked'));
      saveDemo({ subSubmitted: true });
    }

    // ---------------------------------------------------------------- direct issue (new shares) for holder A
    if (!demo().di) {
      rec.begin('09-di-add', 'Issue a certificate', { role: 'User' });
      const dp = new DirectIssuePage(page);
      narrate(dp, 'chooseCompany', COMPANY_STEP, (o) => o.companyField);
      await dp.prepare(testInfo, e.tx(), { kind: 'New', shares: 1000, stockholder: demo().holders![0], remarks: 'Original issue to Juan Dela Cruz' });
      const { ref } = await dp.save();
      await page.waitForTimeout(1500);
      await rec.show(`The direct issue is saved (${ref}) with status Submitted. Its certificate is printed next.`, page);
      await rec.endAsync();
      saveDemo({ di: ref });
    }
    const di = demo().di as string;

    if (!demo().diCert) {
      rec.begin('09-di-print', 'Print the certificate', { role: 'User' });
      const dp = new DirectIssuePage(page);
      const cert = await dp.printCertificate(di);
      await rec.show(`Certificate no. ${cert} is printed and the direct issue goes to the 1st Level Approver.`, page);
      await rec.endAsync();
      saveDemo({ diCert: cert });
    }

    // ---------------------------------------------------------------- approvals and posting (1st Level Approver)
    if (!demo().diApproved) {
      const t1 = await signedIn(browser, 'firstApprover');
      try {
        rec.begin('10-approvals', 'The Approvals page', { role: '1st and 2nd Level Approver' });
        await open(t1.page, '/transactions', 3000);
        await t1.page.getByRole('button', { name: 'Approvals', exact: true }).click();
        await t1.page.waitForTimeout(3000);
        await rec.say('The tabs at the top switch between **For my approval** (waiting for you), **Returned by me**, **Approved by me** and **All**.', t1.page,
          [t1.page.getByRole('button', { name: /^For my approval/ }), t1.page.getByRole('button', { name: 'All', exact: true }).first()]);
        await rec.say('The type buttons (Subscription, Direct issue, Transfer, ... Company creation) narrow the list to one kind of request. Click **Review →** on a row to open it.', t1.page,
          [t1.page.getByRole('button', { name: 'Subscription', exact: true }), t1.page.getByRole('button', { name: 'Company share creation', exact: true })]);
        await rec.endAsync();

        rec.begin('10-approve', 'Approve a transaction', { role: '1st Level Approver' });
        const tp = new TransactionPage(t1.page);
        await tp.review(di, 'Approve', 'Checked against the board resolution');
        await rec.show('The transaction is Approved (a direct issue needs one approval) and the encoder is notified. It can now be posted.', t1.page);
        await rec.endAsync();
      } finally { await t1.close(); }
      saveDemo({ diApproved: true });
    }

    if (!demo().diPosted) {
      rec.begin('11-post', 'Post a transaction', { role: '1st Level Approver' });
      await DirectIssuePage.asRole(browser, 'firstApprover', async (dp) => {
        await dp.postTransaction(di);
        await dp.page.waitForTimeout(2500);
        await rec.show('The transaction is Posted: the shares are added to the company share record and the certificate is official.', dp.page);
      });
      await rec.endAsync();
      saveDemo({ diPosted: true });
    }

    // ---------------------------------------------------------------- certificate from the fully paid subscription (not captured)
    if (!demo().diSub) {
      const dp = new DirectIssuePage(page);
      const ref = await rec.quiet(async () => {
        await dp.prepare(testInfo, e.tx(), { kind: 'Fully Paid Subscription', source: (demo().subNo as string) || undefined, remarks: 'Issued from the fully paid subscription' });
        const { ref } = await dp.save();
        const cert = await dp.printCertificate(ref);
        saveDemo({ diSubCert: cert });
        await TransactionPage.reviewAs(browser, 'firstApprover', ref, 'Approve', 'Subscription fully paid');
        await DirectIssuePage.asRole(browser, 'firstApprover', (a) => a.postTransaction(ref));
        return ref;
      });
      saveDemo({ diSub: ref });
    }

    // ---------------------------------------------------------------- return and resubmit (holder B)
    if (!demo().diB) {
      const dp = new DirectIssuePage(page);
      const made = await rec.quiet(() => dp.create(testInfo, e.tx(), { kind: 'New', shares: 500, stockholder: demo().holders![1], remarks: 'Original issue to Maria Clara Reyes' }));
      saveDemo({ diB: made.ref, diBCert: made.certificate });
    }
    const diB = demo().diB as string;
    if (!demo().diBReturned) {
      rec.begin('10-return', 'Return a transaction for correction', { role: '1st or 2nd Level Approver' });
      await TransactionPage.reviewAs(browser, 'firstApprover', diB, 'Return', 'Please attach the signed board resolution');
      await rec.endAsync();
      saveDemo({ diBReturned: true });
    }
    if (!demo().diBResubmitted) {
      rec.begin('10-resubmit', 'Correct and resubmit a returned transaction', { role: 'User' });
      await rec.say('Open the notification "... was returned for correction" (or find the transaction on the Transactions page). The approver\'s remarks say what to correct.');
      const dp = new DirectIssuePage(page);
      await dp.correct(diB, 'Board resolution attached');
      await rec.show('The correction is saved; the transaction stays Returned until it is resubmitted.', page);
      await open(page, `/transactions/${diB}`, 3000);
      await rec.show('Open the transaction (click its reference no.) to see its page.', page);
      const resubmit = page.getByRole('button', { name: /^Resubmit for Approval$/i }).or(page.getByRole('button', { name: /^Submit for approval$/i })).first();
      await resubmit.click();
      await page.waitForTimeout(2500);
      await rec.show('The transaction goes back to the approver.', page);
      await rec.endAsync();
      await rec.quiet(async () => {
        await TransactionPage.reviewAs(browser, 'firstApprover', diB, 'Approve', 'Board resolution checked');
        await DirectIssuePage.asRole(browser, 'firstApprover', (a) => a.postTransaction(diB));
      });
      saveDemo({ diBResubmitted: true });
    }

    // ---------------------------------------------------------------- the Transactions page
    rec.begin('07-tx-find', 'Find a transaction', { role: 'All users' });
    const tp = new TransactionPage(page);
    await open(page, '/transactions', 3000);
    await rec.say('The **Certificates** tab lists replacements and voiding; the **Companies** tab lists subscriptions, direct issues, transfers, redemptions and amendments.', page,
      [page.getByRole('button', { name: 'Certificates', exact: true }).first(), page.getByRole('button', { name: 'Companies', exact: true }).first()]);
    await page.getByRole('button', { name: 'Companies', exact: true }).first().click();
    await page.waitForTimeout(2000);
    await page.getByRole('button', { name: /^Direct issue/ }).first().click();
    await page.waitForTimeout(2000);
    // The company filter loses focus while typing when the accessibility tree is on (automation only), so it is shown.
    const filter = page.getByRole('textbox', { name: 'Type company code or name' }).filter({ visible: true }).first();
    await rec.say('To narrow the list, type a company code or name in **Company** (and pick a **Stock Type** if needed), then click **Search**. **Clear** empties the filters.', page,
      [filter, page.getByRole('button', { name: 'Search', exact: true })]);
    await rec.show('The list shows the matching transactions with their reference no., date, shares and status.', page);
    await rec.endAsync();

    rec.begin('07-tx-open', 'Open a transaction', { role: 'All users' });
    await tp.listRow(di).getByRole('button', { name: 'Actions' }).click();
    await page.waitForTimeout(1000);
    await rec.show('The Actions menu of a row offers what can be done with the transaction in its current status (View, Edit, Print certificate(s), Post transaction, Reprint ...).', page);
    await page.getByRole('menuitem', { name: /^View/ }).first().click();
    await page.waitForTimeout(2500);
    await rec.show('View shows the transaction\'s details, its documents and its approval trail.', page);
    await rec.endAsync();
  } finally {
    rec.end();
    await e.close();
  }
});
