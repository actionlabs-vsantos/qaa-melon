import { expect } from '@playwright/test';
import { test } from '../fixtures';
import { runJourney } from './framework/scenario';
import { setUpCompany } from './framework/world';
import { approveFirst, postIssue, issueStatus, certOf, report, auditOf, history, notificationsAbout, checkShareDelta, statusOfRow, certNoOfRow, sharesOfRow } from './framework/flows';
import { DirectIssuePage } from '../pages/DirectIssuePage';
import { ShareRecord } from '../pages/MaintenancePage';

// E2E-002: one new issuance from encoding to the reports. Direct issue saved (Submitted) -> printed by the encoder (= sent
// to the Team Leader, certificate no. assigned) -> approved by the 1st Level Approver (Approved) -> posted by the 1st Level
// Approver (Posted) -> share record, certificate record, reports, certificate history, audit trail and notifications agree.
// Stories: TR-002 direct issue, TR-017/TR-018 printing and numbering, SL-007 review, TR-013 posting, SL-004 notifications,
// TR-012 status, IR-002 certificate history, STS-52 standard reports, STS-167 audit trail.

test('E2E-002 New share issuance: direct issue, print, approve, post and reconcile the reports', ({ browser }, testInfo) =>
  runJourney(browser, testInfo, 'E2E-002', async (e, j) => {
    const d = e.data;
    let before: ShareRecord | undefined;
    let ref = '';
    let cert = '';

    await j.stage('Set up a fresh company with two stockholders', (s) => setUpCompany(e, s, { label: 'E2E-002 new issuance' }));

    await j.stage('Encode and save the direct issue', async (s) => {
      before = await e.shareRecord();
      const dp = new DirectIssuePage(e.page);
      await dp.prepare(e.testInfo, e.tx(), { shares: d.issuanceShares, stockholder: e.need().holders[0], remarks: 'E2E-002 new issuance' });
      ({ ref } = await dp.save());
      j.state.directIssue = ref;
      s.note(`${ref}: ${d.issuanceShares} ${d.mainStockType} shares to ${e.need().holders[0]}`);
      await s.check('the saved direct issue is Submitted', async () => expect(await issueStatus(e, ref)).toMatch(/Submitted/));
    });

    await j.stage('Print the certificate (sends it to the Team Leader)', async (s) => {
      const dp = new DirectIssuePage(e.page);
      cert = await dp.printCertificate(ref);
      j.state.certificate = cert;
      s.note(`certificate no. ${cert}`);
      await s.check('the first certificate of the company is no. 1', () => expect(cert).toBe('1'));
      await s.check('the direct issue waits for the 1st-level review', async () => expect(await issueStatus(e, ref)).toMatch(/Pending 1st-Level Review|For 1st Approval/i));
      await s.check('the certificate record exists as Issued', async () => expect((await certOf(e, ref, cert))?.status).toBe('Issued'));
      await s.check('the Team Leader is notified', async () => expect(await notificationsAbout(e, ref, 'firstApprover')).toMatch(/review|approv/i));
    });

    await j.stage('The 1st Level Approver approves it', async (s) => {
      const reply = await approveFirst(e, ref);
      await s.check('the direct issue is Approved after one level', async () => expect(await issueStatus(e, ref)).toMatch(/Approved/));
      await s.check('the approval is recorded with the approver\'s remarks', () => expect(reply).toMatch(/Approved in the E2E journey/));
      await s.check('the encoder is notified that it was approved', async () => expect(await notificationsAbout(e, ref)).toMatch(/approved/i));
      await s.check('approval alone does not post the certificate', async () => expect((await certOf(e, ref, cert))?.status).toBe('Issued'));
    });

    await j.stage('The 1st Level Approver posts it', async (s) => {
      await postIssue(e, ref);
      await s.check('the direct issue is Posted', async () => expect(await issueStatus(e, ref)).toMatch(/Posted/));
      await s.check('the certificate record is Posted', async () => expect((await certOf(e, ref, cert))?.status).toBe('Posted'));
      const after = await e.shareRecord();
      await checkShareDelta(s, `the ${d.mainStockType} share record counts the ${d.issuanceShares} shares once`, before!, after, { totalIssuedShares: d.issuanceShares, authorizedShares: 0 });
      await s.check('the encoder can reprint the posted certificate', async () => { const dp = new DirectIssuePage(e.page); await dp.findInList(ref); expect(await dp.rowAction(ref, /^Reprint certificate/)).toBeTruthy(); });
    });

    await j.stage('The reports show the new holding', async (s) => {
      const w = e.need();
      const listing = await report(e, 'certificate-listing');
      const row = listing.find((r) => certNoOfRow(r) === cert);
      await s.check('Certificate Listing lists the certificate with its shares', () => { expect(row, `certificate ${cert}`).toBeTruthy(); expect(sharesOfRow(row!)).toBe(d.issuanceShares); });
      await s.check('Certificate Listing shows it as issued', () => expect(statusOfRow(row ?? {})).toMatch(/Issued|Posted/i));
      const cons = await report<{ stockholderName: string; sharesSubscribed: number; percentHoldings: number }>(e, 'consolidated-stockholding');
      await s.check('Consolidated Stockholdings: the holder has all the shares (100%)', () => {
        expect(cons.length, 'one holder').toBe(1);
        expect(e.heldBy(cons, 0), 'stockholder A').toBe(d.issuanceShares);
        expect(cons[0].percentHoldings).toBeCloseTo(100, 2);
      });
      const per = await report<{ companyCode: string; sharesSubscribed?: number }>(e, 'stockholding-per-stockholder', { companyCode: '', stockholderCode: w.holders[0] });
      await s.check('Stockholding per Stockholder lists the company for the holder', () => expect(per.some((r) => r.companyCode === w.company.code)).toBe(true));
      const di = await report(e, 'direct-issue');
      await s.check('Direct Issue Report lists the certificate', () => expect(di.some((r) => certNoOfRow(r) === cert || JSON.stringify(r).includes(ref))).toBe(true));
    }, { critical: false });

    await j.stage('Inquiry > Stock Certificate History shows the certificate', async (s) => {
      const h = await history(e, cert, d.mainStockType);
      await s.check('the certificate is found', () => expect(h.outcome).toBe('FOUND'));
      await s.check('original holder and shares', () => {
        expect(h.summary?.originalStockholderCode).toBe(e.need().holders[0]);
        expect(h.summary?.originalShares).toBe(d.issuanceShares);
      });
    }, { critical: false });

    await j.stage('Every step is in the Activity Audit Trail', async (s) => {
      const entries = await auditOf(e, ref, () => true).catch(() => []);
      const actions = entries.map((a) => a.action).join(', ');
      s.note(`${entries.length} entries for ${ref}: ${actions}`);
      await s.check('create, print / submit, approve and post are logged', () => {
        for (const word of [/creat/i, /approv/i, /post|mark/i]) expect(actions, String(word)).toMatch(word);
      });
      // The actor is the user id (intended, tester 2026-11-25), not the user name.
      await s.check('each entry records the user who did it', () => expect(entries.filter((a) => !String(a.actor ?? '').trim()).length).toBe(0));
    }, { critical: false });
  }));
