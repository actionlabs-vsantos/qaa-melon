import { expect } from '@playwright/test';
import { test } from '../fixtures';
import { runJourney } from './framework/scenario';
import { setUpCompany } from './framework/world';
import { postedCertificate, approveFirst, certOf, report, auditOf, notificationsAbout, statusOfRow, certNoOfRow } from './framework/flows';
import { VoidPage } from '../pages/VoidPage';
import { TransactionPage } from '../pages/TransactionPage';

// E2E-006: a posted certificate is voided. Voiding request for the certificate (Void submits it to the Team Leader) ->
// Team Leader endorses -> Attorney approves -> Voided -> the certificate is no longer voidable, its record and the
// reports show it voided and the holder no longer holds the shares; the steps are in the Activity Audit Trail.
// Stories: TR-014 voiding (STS-44), SL-008 final approval (STS-42), STS-54 voiding audit trail, SL-004 notifications.
// The undo / correction journey (former E2E-007, TR-016) is left out for now at the tester's request (2026-11-24).

test('E2E-006 Certificate voiding: request, two-level approval and the certificate leaves the holdings', ({ browser }, testInfo) =>
  runJourney(browser, testInfo, 'E2E-006', async (e, j) => {
    const d = e.data;
    let source = { ref: '', certificate: '' };
    let voidRef = '';

    await j.stage('Set up a fresh company with two stockholders', (s) => setUpCompany(e, s, { label: 'E2E-006 voiding' }));

    await j.stage('Give stockholder A a posted certificate', async (s) => {
      source = await postedCertificate(e, { holder: 0, remarks: 'E2E-006 certificate to void' });
      j.state.source = source;
      s.note(`${source.ref} -> certificate ${source.certificate}`);
    });

    await j.stage('Request the voiding of the certificate', async (s) => {
      const vp = new VoidPage(e.page);
      await s.check('the posted certificate is voidable', async () => expect((await vp.voidableCertificates(e.need().company.code)).some((c) => c.number === source.certificate && c.stockType === d.mainStockType)).toBe(true));
      voidRef = await vp.requestAndSend({ company: e.need().company.code, certificate: source.certificate, stockType: d.mainStockType, remarks: 'E2E-006 certificate issued in error' });
      j.state.void = voidRef;
      s.note(voidRef);
      await s.check('the request waits for the Team Leader', async () => expect(await vp.voidRowText(voidRef)).toMatch(/Pending - (Team Leader|T1 Approver)|Pending 1st/i)); // "T1 Approver" since Dev 2026-11-24
      await s.check('the Team Leader is notified', async () => expect(await notificationsAbout(e, voidRef, 'firstApprover')).toMatch(/review|approv|void/i));
    });

    await j.stage('Team Leader endorses', async (s) => {
      const reply = await approveFirst(e, voidRef, 'Endorsed in the E2E journey');
      await s.check('a void needs a second approval', () => expect(reply).not.toMatch(/"status"\s*:\s*"(Posted|Voided|Approved)"/));
      await s.check('the request waits for the Attorney', async () => expect(await new VoidPage(e.page).voidRowText(voidRef)).toMatch(/Pending - (Attorney|T2 Approver)|Final|2nd/i));
    });

    await j.stage('Attorney approves', async (s) => {
      await TransactionPage.reviewAs(e.browser, (await e.approverAccounts()).secondApprover, voidRef, 'Approve', 'Approved in the E2E journey');
      await s.check('the request is Voided', async () => expect(await new VoidPage(e.page).voidRowText(voidRef)).toMatch(/Voided|Posted/));
      await s.check('the certificate record is Voided', async () => expect((await certOf(e, source.ref, source.certificate))?.status).toBe('Voided'));
      await s.check('the certificate cannot be voided again', async () => expect((await new VoidPage(e.page).voidableCertificates(e.need().company.code)).some((c) => c.number === source.certificate && c.stockType === d.mainStockType)).toBe(false));
      await s.check('the encoder is notified of the outcome', async () => expect(await notificationsAbout(e, voidRef)).toMatch(/approved|voided/i));
    });

    await j.stage('The reports no longer count the voided shares', async (s) => {
      const listing = await report(e, 'certificate-listing');
      await s.check('Certificate Listing shows the certificate as Voided', () => expect(statusOfRow(listing.find((r) => certNoOfRow(r) === source.certificate) ?? {})).toMatch(/Void/i));
      const cons = await report<{ stockholderName: string; sharesSubscribed: number }>(e, 'consolidated-stockholding');
      await s.check('Consolidated Stockholdings: A no longer holds the voided shares', () => expect(e.heldBy(cons, 0)).toBe(0));
    }, { critical: false });

    await j.stage('The voiding is in the Activity Audit Trail', async (s) => {
      const entries = await auditOf(e, voidRef).catch(() => []);
      const actions = entries.map((a) => a.action).join(', ');
      s.note(actions);
      await s.check('request, both approvals and the void are logged', () => { expect(entries.length).toBeGreaterThanOrEqual(3); expect(actions).toMatch(/void/i); });
      // The actor is the user id (intended, tester 2026-11-25), not the user name.
      await s.check('each entry records the user who did it', () => expect(entries.filter((a) => !String(a.actor ?? '').trim()).length).toBe(0));
    }, { critical: false });
  }));
