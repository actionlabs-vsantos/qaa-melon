import { expect } from '@playwright/test';
import { test } from '../fixtures';
import { runJourney } from './framework/scenario';
import { setUpCompany } from './framework/world';
import { postedCertificate, saveTransfer, approveAll, certOf, certs, report, history, checkShareDelta, statusOfRow, certNoOfRow } from './framework/flows';
import { TransferPage } from '../pages/TransferPage';
import { openAsRole } from '../helpers/roles';
import { ShareRecord } from '../pages/MaintenancePage';

// E2E-004: a partial sale and a second sale from the balance certificate. A holds a posted certificate -> transfer of part
// of it to B (balance certificate back to A) -> print (= submit) -> Team Leader endorses -> Attorney approves -> Team
// Leader posts -> the source certificate is retired, the new certificates are posted, the totals do not change and every
// report, the certificate history and the transfer report agree -> second transfer from A's balance certificate to C.
// Stories: TR-003 transfer (STS-28), TR-005 tagging, SL-007 / SL-008 two-level approval, TR-013 posting,
// IR-002 certificate history (STS-51), STS-52 reports, transfer report (STS-309 / STS-310).

test('E2E-004 Share transfer: partial sale with balance certificate, two-level approval, posting and reconciliation', ({ browser }, testInfo) =>
  runJourney(browser, testInfo, 'E2E-004', async (e, j) => {
    const d = e.data;
    const N = d.issuanceShares;
    const T = d.transferShares;
    const T2 = d.secondTransferShares;
    let source = { ref: '', certificate: '' };
    let before: ShareRecord | undefined;
    let trf = '';
    let printed: Array<{ number: string; holderStockholderCode: string; shares: number }> = [];
    let balance = '';

    await j.stage('Set up a fresh company with three stockholders', (s) => setUpCompany(e, s, { holders: 3, label: 'E2E-004 share transfer' }));

    await j.stage('Give stockholder A a posted certificate', async (s) => {
      source = await postedCertificate(e, { holder: 0, shares: N, remarks: 'E2E-004 source certificate' });
      j.state.source = source;
      s.note(`${source.ref} -> certificate ${source.certificate} (${N} shares)`);
      before = await e.shareRecord();
    });

    await j.stage(`Save a transfer of ${T} shares from A to B`, async (s) => {
      trf = await saveTransfer(e, source.certificate, T, 1);
      j.state.transfer = trf;
      s.note(trf);
      await s.check('the transfer is Submitted', async () => expect(await new TransferPage(e.page).rowText(trf)).toMatch(/Submitted/));
    });

    await j.stage('Print the certificates (sends the transfer for approval)', async (s) => {
      printed = (await new TransferPage(e.page).printCertificates(trf)).map((c) => ({ ...c, number: String(c.number) }));
      j.state.transferCertificates = printed;
      const toB = printed.find((c) => c.holderStockholderCode === e.need().holders[1]);
      const toA = printed.find((c) => c.holderStockholderCode === e.need().holders[0]);
      balance = toA?.number ?? '';
      s.note(printed.map((c) => `#${c.number} ${c.holderStockholderCode} ${c.shares}`).join('; '));
      await s.check(`a certificate of ${T} shares for B`, () => expect(toB?.shares).toBe(T));
      await s.check(`a balance certificate of ${N - T} shares back to A`, () => expect(toA?.shares).toBe(N - T));
      await s.check('the transfer waits for the 1st-level review', async () => expect(await new TransferPage(e.page).rowText(trf)).toMatch(/Pending 1st-Level Review|For 1st Approval/i));
    });

    await j.stage('Team Leader endorses, Attorney approves', async (s) => {
      await approveAll(e, trf);
      await s.check('the transfer is Approved', async () => expect(await new TransferPage(e.page).rowText(trf)).toMatch(/Approved/));
    });

    await j.stage('Team Leader posts the transfer', async (s) => {
      const { page, close } = await openAsRole(e.browser, (await e.approverAccounts()).firstApprover);
      try { await new TransferPage(page).post(trf); } finally { await close(); }
      await s.check('the transfer is Posted', async () => expect(await new TransferPage(e.page).rowText(trf)).toMatch(/Posted/));
      await s.check('the source certificate is retired (Transferred / Cancelled)', async () => expect((await certOf(e, source.ref, source.certificate))?.status).toMatch(/Transferred|Cancelled/));
      await s.check('the new certificates are Posted', async () => expect((await certs(e, trf)).map((c) => c.status)).toEqual(printed.map(() => 'Posted')));
      const after = await e.shareRecord();
      await checkShareDelta(s, 'a transfer does not change the company\'s issued or subscribed totals', before!, after, { totalIssuedShares: 0, totalSubscribedShares: 0 });
    });

    await j.stage('The reports show the new ownership', async (s) => {
      const cons = await report<{ stockholderName: string; sharesSubscribed: number }>(e, 'consolidated-stockholding');
      const held = (i: number) => e.heldBy(cons, i);
      await s.check(`Consolidated: A ${N - T}, B ${T}, total ${N}`, () => {
        expect(held(0), 'A').toBe(N - T);
        expect(held(1), 'B').toBe(T);
        expect(cons.reduce((t, r) => t + r.sharesSubscribed, 0), 'total').toBe(N);
      });
      const listing = await report(e, 'certificate-listing');
      await s.check('Certificate Listing shows the source certificate as transferred', () => expect(statusOfRow(listing.find((r) => certNoOfRow(r) === source.certificate) ?? {})).toMatch(/Transferred|Cancelled/i));
      // Stockholdings per Stock Certificate lists every certificate, the cancelled / Transferred ones too, so its sum is not
      // the issued total (intended, tester 2026-11-25: it is not a consolidated view). Not reconciled here.
      const tr = await report<Record<string, unknown>>(e, 'transfer');
      const row = tr.find((r) => JSON.stringify(r).includes(trf));
      await s.check('Transfer Report lists the transfer', () => expect(row, trf).toBeTruthy());
      await s.check('Transfer Report has the transfer reason', () => expect(Object.keys(row ?? {}).some((k) => /reason|kind/i.test(k))).toBe(true), { knownIssue: 'STS-310' });
    }, { critical: false });

    await j.stage('Inquiry > Stock Certificate History follows the shares', async (s) => {
      const h = await history(e, source.certificate, d.mainStockType);
      const line = h.transactions?.find((t) => t.referenceNo === trf);
      await s.check('the transfer is in the source certificate\'s history', () => expect(line, trf).toBeTruthy());
      await s.check('the breakdown shows B\'s certificate and A\'s balance', () => {
        const to = line?.toBreakdown ?? [];
        expect(to.find((b) => b.shares === T)?.certificateNumber).toBeTruthy();
        expect(to.find((b) => b.balance)?.shares).toBe(N - T);
      });
      await s.check('the transfer date is today (Philippine time)', () => expect(String(line?.dateOfTransfer ?? '')).toContain(new Date().toLocaleDateString('en-CA')), { knownIssue: 'STS-330' });
    }, { critical: false });

    await j.stage(`Second transfer: ${T2} shares from A's balance certificate to C`, async (s) => {
      const ref2 = await saveTransfer(e, s.need(balance, 'A\'s balance certificate'), T2, 2);
      j.state.secondTransfer = ref2;
      const tp = new TransferPage(e.page);
      await tp.printApproveAndPost(e.browser, ref2, await e.approverAccounts());
      s.note(ref2);
      await s.check('the second transfer is Posted', async () => expect(await tp.rowText(ref2)).toMatch(/Posted/));
      const cons = await report<{ stockholderName: string; sharesSubscribed: number }>(e, 'consolidated-stockholding');
      await s.check(`Consolidated: A ${N - T - T2}, B ${T}, C ${T2}, total ${N}`, () => {
        expect(cons.reduce((t, r) => t + r.sharesSubscribed, 0), 'total').toBe(N);
        expect([e.heldBy(cons, 0), e.heldBy(cons, 1), e.heldBy(cons, 2)], 'A, B, C').toEqual([N - T - T2, T, T2]);
      });
    }, { critical: false });
  }));
