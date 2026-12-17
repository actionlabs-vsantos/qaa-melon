import { expect } from '@playwright/test';
import { test } from '../fixtures';
import { runJourney } from './framework/scenario';
import { setUpCompany } from './framework/world';
import { approveFirst, postIssue, issueStatus, certOf, report, checkShareDelta, certNoOfRow } from './framework/flows';
import { SubscriptionPage } from '../pages/SubscriptionPage';
import { DirectIssuePage } from '../pages/DirectIssuePage';
import { ShareRecord } from '../pages/MaintenancePage';

// E2E-003: a subscription paid in two instalments becomes a certificate. Subscription with a first payment (not fully
// paid, not offered for issuance, on the Not Fully Paid report) -> second payment for the balance (fully paid) -> direct
// issue "Fully paid subscription" picking it -> print -> approve -> post -> the shares are counted once.
// Stories: TR-001 subscription, payment monitoring, STS-41 issuance validation, TR-002 direct issue, TR-013 posting,
// STS-52 / STS-181 reports.

test('E2E-003 Subscription paid in instalments becomes a posted certificate', ({ browser }, testInfo) =>
  runJourney(browser, testInfo, 'E2E-003', async (e, j) => {
    const d = e.data;
    let before: ShareRecord | undefined;
    let approved: ShareRecord | undefined;
    let sub = { ref: '', no: '', total: 0 };
    let ref = '';
    let cert = '';

    await j.stage('Set up a fresh company with two stockholders', (s) => setUpCompany(e, s, { label: 'E2E-003 subscription' }));

    await j.stage('Encode the subscription with the first instalment', async (s) => {
      before = await e.shareRecord();
      const sp = new SubscriptionPage(e.page);
      const saved = e.page.waitForResponse((r) => r.request().method() === 'POST' && /\/api\/subscriptions$/.test(r.url()), { timeout: 120_000 }).catch(() => null);
      const total = d.subscriptionShares * Number(d.subscriptionPrice);
      const first = Math.round(total * d.firstPaymentPercent) / 100;
      const r = await sp.create(e.testInfo, e.tx(), { shares: d.subscriptionShares, price: d.subscriptionPrice, paid: first });
      const body = await (await saved)?.json().catch(() => ({})) ?? {};
      sub = { ref: r.ref, no: String(body.subscriptionNumber ?? ''), total };
      j.state.subscription = sub;
      s.note(`${sub.ref} (no. ${sub.no}): ${d.subscriptionShares} shares x ${d.subscriptionPrice} = ${total.toFixed(2)}, paid ${first.toFixed(2)}`);
      await s.check('payment status Not fully paid with the right balance', async () => {
        const p = SubscriptionPage.paymentSummary(await sp.detailsText(sub.ref));
        expect(p.status).toMatch(/^Not fully paid/i);
        expect(Number(p.balance.replace(/,/g, ''))).toBeCloseTo(total - first, 2);
      });
      // The subscription is saved as Draft and the share record does not count it yet: it is counted as subscribed once
      // approved (checked in the approval stage; fixed with STS-342, 2026-11-26).
      const after = await e.shareRecord();
      s.note(`Share record after saving: subscribed ${after.totalSubscribedShares} (was ${before!.totalSubscribedShares}), issued ${after.totalIssuedShares}`);
    });

    await j.stage('A not fully paid subscription cannot be issued yet', async (s) => {
      s.need(sub.ref, 'the subscription');
      const dp = new DirectIssuePage(e.page);
      await dp.openForm();
      await dp.chooseCompany(e.need().company.code);
      const sources = (await dp.chooseKind('Fully Paid Subscription')) as Array<{ subscriptionNumber?: string; refNumber?: string }>;
      await s.check('it is not offered as a Source subscription', () => expect(sources.some((x) => x.refNumber === sub.ref || (!!sub.no && x.subscriptionNumber === sub.no))).toBe(false));
      await dp.cancel();
      const nfp = await report(e, 'not-fully-paid-subscription').catch(() => []);
      // The report rows carry the stockholder's name, not the subscription no. / ref: match the holder's unique date stamp.
      const stamp = e.need().holderNames[0].split(', ').pop()!;
      await s.check('it is on the Not Fully Paid Subscription report', () => {
        const rows = (nfp as Array<Record<string, unknown>>).filter((r) => String(r.stockholderName ?? '').includes(stamp) || JSON.stringify(r).includes(sub.ref));
        expect(rows.length, `a row for ${e.need().holderNames[0]}`).toBeGreaterThan(0);
        expect(Number(rows[0].balance), 'balance on the report').toBeCloseTo(sub.total - Math.round(sub.total * d.firstPaymentPercent) / 100, 2);
      });
    }, { critical: false });

    await j.stage('Record the second instalment (balance)', async (s) => {
      s.need(sub.ref, 'the subscription');
      const sp = new SubscriptionPage(e.page);
      await sp.openList();
      const balance = sub.total - Math.round(sub.total * d.firstPaymentPercent) / 100;
      await sp.recordPayment(sub.ref, { amount: balance.toFixed(2) }, e.testInfo);
      await s.check('payment status Fully paid, balance 0.00', async () => {
        const p = SubscriptionPage.paymentSummary(await sp.detailsText(sub.ref));
        expect(p.status).toMatch(/^Fully paid/i);
        expect(p.balance).toBe('0.00');
      });
      await s.check('the list marks it ready for a certificate', async () => {
        await e.page.keyboard.press('Escape'); // the details view may still cover the list
        await sp.openList();
        expect(await sp.rowText(sub.ref)).toMatch(/Ready to Print|Fully paid/i);
      });
    });

    // Dev 2026-11-24: a subscription must be submitted and approved (1st level) before it can be issued.
    await j.stage('Submit the fully paid subscription for approval; the 1st Level Approver approves it', async (s) => {
      s.need(sub.ref, 'the subscription');
      const sp = new SubscriptionPage(e.page);
      const submitted = await sp.submitForApproval(sub.ref);
      await s.check('status For Approval after submitting', () => expect(submitted.status).toMatch(/For Approval/i));
      await approveFirst(e, sub.ref, 'Approved in the E2E-003 journey');
      await s.check('the list shows it Approved', async () => {
        await sp.openList();
        expect(await sp.rowText(sub.ref)).toMatch(/Approved/);
      });
      approved = await e.shareRecord();
      s.note(`Share record after approval: subscribed ${approved.totalSubscribedShares} (was ${before!.totalSubscribedShares}), issued ${approved.totalIssuedShares}`);
      await checkShareDelta(s, 'the approved subscription is counted as subscribed shares', before!, approved, { totalSubscribedShares: d.subscriptionShares });
    });

    await j.stage('Issue the certificate from the fully paid subscription', async (s) => {
      s.need(sub.ref, 'the approved subscription');
      const dp = new DirectIssuePage(e.page);
      await dp.prepare(e.testInfo, e.tx(), { kind: 'Fully Paid Subscription', source: sub.no || undefined, remarks: 'E2E-003 issuance from subscription' });
      ({ ref } = await dp.save());
      cert = await dp.printCertificate(ref);
      j.state.directIssue = ref;
      j.state.certificate = cert;
      s.note(`${ref} -> certificate ${cert}`);
      const c = await certOf(e, ref, cert);
      await s.check('the certificate carries the subscribed shares and holder', () => {
        expect(c?.shares).toBe(d.subscriptionShares);
        expect(c?.holderStockholderCode).toBe(e.need().holders[0]);
      });
    });

    await j.stage('Approve and post the direct issue', async (s) => {
      s.need(ref, 'the direct issue');
      await approveFirst(e, ref);
      await postIssue(e, ref);
      await s.check('the direct issue is Posted', async () => expect(await issueStatus(e, ref)).toMatch(/Posted/));
      const after = await e.shareRecord();
      s.note(`Share record after posting: subscribed ${after.totalSubscribedShares} (was ${before!.totalSubscribedShares}), issued ${after.totalIssuedShares} (was ${before!.totalIssuedShares})`);
      await checkShareDelta(s, 'issued once and the subscription not counted twice', before!, after, { totalIssuedShares: d.subscriptionShares });
      // Tester 2026-11-26 (STS-342): once issued, the subscribed shares become paid-up (issued) shares, so posting moves
      // them out of Subscribed (500 -> 0) into Issued (0 -> 500).
      s.need(approved, 'the share record after the subscription approval');
      await checkShareDelta(s, 'the subscribed shares move to issued shares', approved!, after, { totalSubscribedShares: -d.subscriptionShares, totalIssuedShares: d.subscriptionShares });
    });

    await j.stage('The subscription leaves the not fully paid report and the certificate shows in the reports', async (s) => {
      s.need(cert, 'the printed certificate');
      const nfp = await report(e, 'not-fully-paid-subscription').catch(() => []);
      await s.check('not on the Not Fully Paid Subscription report any more', () => expect(JSON.stringify(nfp)).not.toContain(`"${sub.ref}"`));
      const listing = await report(e, 'certificate-listing');
      await s.check('Certificate Listing lists the certificate', () => expect(listing.some((r) => certNoOfRow(r) === cert)).toBe(true));
      const pay = await report(e, 'subscription-payment').catch(() => []);
      // One row per subscription (referenceNo, subscribedShares, amountPaidUp; no subscription no.), Dev 2026-11-24.
      await s.check('Subscription Payment report shows the subscription fully paid up', () => {
        const row = (pay as Array<Record<string, unknown>>).find((r) => r.referenceNo === sub.ref || JSON.stringify(r).includes(`"${sub.ref}"`));
        expect(row, `${sub.ref} on the report`).toBeTruthy();
        expect(Number(row!.amountPaidUp ?? row!.totalAmountPaid), 'amount paid up = both instalments').toBeCloseTo(sub.total, 2);
      });
    }, { critical: false });
  }));
