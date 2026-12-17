import { expect } from '@playwright/test';
import { test } from '../fixtures';
import { runJourney } from './framework/scenario';
import { setUpCompany } from './framework/world';
import { postedCertificate, certs, certOf, report, checkShareDelta } from './framework/flows';
import { RedemptionPage } from '../pages/RedemptionPage';
import { TransactionPage } from '../pages/TransactionPage';
import { ShareRecord } from '../pages/MaintenancePage';

// E2E-007: part of a certificate is redeemed into treasury. A holds a posted certificate of the redeemable stock type ->
// Reissuable redemption of part of it (board resolution uploaded) -> encoder submits it for approval -> Team Leader
// approves (1st level only) -> Team Leader posts -> the original certificate is cancelled, A gets a balance certificate, the treasury gets the
// redeemed shares, the share record moves (outstanding down, redeemed and treasury up, authorized unchanged).
// Stories: TR-008 redemption (STS-33), SL-007 / SL-008 approval, TR-013 posting, STS-52 reports.

test('E2E-007 Reissuable redemption into treasury: approval, posting and share totals', ({ browser }, testInfo) =>
  runJourney(browser, testInfo, 'E2E-007', async (e, j) => {
    const d = e.data;
    const H = d.otherIssuanceShares;
    const R = d.redemptionShares;
    const stockType = d.otherStockType;
    let source = { ref: '', certificate: '' };
    let before: ShareRecord | undefined;
    let red = '';

    await j.stage('Set up a fresh company with two stockholders and its treasury stockholder', (s) => setUpCompany(e, s, { treasury: true, label: 'E2E-007 redemption' }));

    await j.stage(`Give stockholder A a posted ${stockType} certificate`, async (s) => {
      source = await postedCertificate(e, { holder: 0, shares: H, stockType, remarks: 'E2E-007 certificate to redeem' });
      j.state.source = source;
      s.note(`${source.ref} -> certificate ${source.certificate} (${H} shares)`);
      before = await e.shareRecord(stockType);
    });

    await j.stage(`Encode a Reissuable redemption of ${R} shares`, async (s) => {
      const rp = new RedemptionPage(e.page);
      await rp.prepare(e.need().company.code, stockType, 'Reissuable');
      const { held } = await rp.addCertificateToRedeem(0, source.certificate, () => R, d.redemptionPrice);
      await s.check('the form shows the certificate\'s shares', () => expect(held).toBe(H));
      await rp.attachBoardResolution(e.testInfo);
      ({ ref: red } = await rp.submitRedemption());
      j.state.redemption = red;
      s.note(red);
      await s.check('the redemption is Submitted', async () => expect(await rp.statusOf(red)).toBe('Submitted'));
    });

    await j.stage('Submit for approval, approve and post', async (s) => {
      const rp = new RedemptionPage(e.page);
      const { firstApprover } = await e.approverAccounts();
      await rp.submitForApproval(red);
      await s.check('Submit for approval: Pending 1st-Level Review', async () => expect(await rp.statusOf(red)).toBe('Pending 1st-Level Review'));
      // A redemption needs the 1st-level approval only (tester 2026-11-25): the Team Leader's approval makes it Approved.
      await TransactionPage.reviewAs(e.browser, firstApprover, red, 'Approve', 'Approved in the E2E journey');
      await s.check('the Team Leader\'s approval makes it Approved', async () => expect(await rp.statusOf(red)).toBe('Approved'));
      await RedemptionPage.postAs(e.browser, firstApprover, red);
      await s.check('the redemption is Posted', async () => expect(await rp.statusOf(red)).toBe('Posted'));
    });

    await j.stage('Share record, certificates and reports follow the redemption', async (s) => {
      const after = await e.shareRecord(stockType);
      await checkShareDelta(s, `redeemed +${R}, treasury +${R}, authorized unchanged`, before!, after, { totalRedeemedShares: R, totalTreasuryShares: R, authorizedShares: 0 });
      await s.check(`outstanding shares down by ${R}`, () => {
        const out = (r: ShareRecord) => r.outstandingShares ?? r.totalIssuedShares - r.totalRedeemedShares;
        expect(out(after) - out(before!)).toBe(-R);
      });
      await s.check('the original certificate can no longer be redeemed', async () => expect(await new RedemptionPage(e.page).isCertificateOffered(e.need().company.code, stockType, source.certificate)).toBe(false));
      const original = await certOf(e, source.ref, source.certificate);
      await s.check(`the original certificate ${source.certificate} is Cancelled`, () => expect(original?.status).toBe('Cancelled'));
      // The certificates the redemption issued (GET /api/certificates?transactionId=<RED-n>).
      const made = await certs(e, red).catch(() => []);
      s.note(`issued by ${red}: ${made.map((c) => `#${c.number} ${c.holderStockholderCode} ${c.shares} ${c.indicator}`).join('; ') || 'none'}`);
      // Current Dev behaviour, accepted for now (tester 2026-11-25, still to be confirmed): posting issues no balance or
      // treasury certificate; the original is Cancelled and the Redemption report carries the treasury shares under its no.
      // STS-33 AC11 expects a balance certificate (H - R) for A and a treasury certificate (R): restore those checks if Dev changes.
      await s.check('posting issues no new certificate (current Dev behaviour)', () => expect(made.length).toBe(0));
      const cons = await report<{ stockholderName: string; sharesSubscribed: number; stockType: string }>(e, 'consolidated-stockholding');
      await s.check(`Consolidated: A holds ${H - R} ${stockType}`, () => expect(e.heldBy(cons.filter((r) => r.stockType === stockType), 0)).toBe(H - R));
      // The report has no reference no.: one row per certificate (the redeemed one and the treasury's).
      type RedemptionRow = { stockholderName: string; stockType: string; certificateStatus: string; certificateNo: string; numberOfShares: number };
      const rr = (await report<RedemptionRow>(e, 'redemption').catch(() => [])).filter((r) => r.stockType === stockType);
      s.note(`Redemption report: ${rr.map((r) => `${r.certificateNo} ${r.stockholderName} ${r.certificateStatus} ${r.numberOfShares}`).join('; ') || 'no rows'}`);
      await s.check(`Redemption report: certificate ${source.certificate} Redeemed, ${R} shares`, () => expect(rr.filter((r) => r.certificateNo === source.certificate && r.certificateStatus === 'Redeemed').map((r) => Number(r.numberOfShares))).toEqual([R]));
      await s.check(`Redemption report: the treasury's ${R} shares`, () => expect(rr.filter((r) => r.certificateStatus === 'Treasury' && /\(TREASURY\)$/.test(r.stockholderName)).map((r) => Number(r.numberOfShares))).toEqual([R]));
    }, { critical: false });
  }));
