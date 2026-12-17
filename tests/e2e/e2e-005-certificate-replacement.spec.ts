import { expect } from '@playwright/test';
import { test } from '../fixtures';
import { runJourney } from './framework/scenario';
import { setUpCompany } from './framework/world';
import { postedCertificate, certOf, certs, report, history, checkShareDelta, statusOfRow, certNoOfRow } from './framework/flows';
import { ReplacementPage } from '../pages/ReplacementPage';
import { ShareRecord } from '../pages/MaintenancePage';

// E2E-005: a lost certificate is replaced. A holds posted certificates of both stock types (both no. 1) -> replacement of
// the main one (Lost/Destroyed, affidavit uploaded) -> print (assigns the next number of the stock type, 2, and sends it
// for approval; STS-376) -> Team
// Leader approves and posts -> the source is Replaced, the replacement is the holder's certificate, the totals do not change, the reports count the
// shares once and the replacement's audit log and the certificate history show it.
// Stories: STS-173 replacement transaction, STS-29 numbering, STS-30 tagging, STS-32 format, STS-31 audit log,
// STS-232 replacement report, STS-51 certificate history, STS-52 reports.

test('E2E-005 Lost certificate replacement: replacement certificate, approval, posting and reports', ({ browser }, testInfo) =>
  runJourney(browser, testInfo, 'E2E-005', async (e, j) => {
    const d = e.data;
    const N = d.issuanceShares;
    let source = { ref: '', certificate: '' };
    let other = { ref: '', certificate: '' };
    let before: ShareRecord | undefined;
    let rep = '';
    let newNo = '';

    await j.stage('Set up a fresh company with two stockholders', (s) => setUpCompany(e, s, { label: 'E2E-005 replacement' }));

    await j.stage('Give stockholder A a posted certificate of each stock type', async (s) => {
      source = await postedCertificate(e, { holder: 0, shares: N, remarks: 'E2E-005 certificate to replace' });
      other = await postedCertificate(e, { holder: 0, shares: d.otherIssuanceShares, stockType: d.otherStockType, remarks: 'E2E-005 other stock type' });
      j.state.source = source;
      j.state.other = other;
      s.note(`${d.mainStockType} #${source.certificate} (${source.ref}), ${d.otherStockType} #${other.certificate} (${other.ref})`);
      before = await e.shareRecord();
    });

    await j.stage('Both posted certificates are offered as replacement sources', async (s) => {
      const list = await new ReplacementPage(e.page).sourceCertificates(e.need().company.code);
      s.note(list.map((c) => `${c.certificateNumber} ${c.stockType}`).join('; '));
      await s.check(`${d.mainStockType} #${source.certificate} is offered`, () => expect(list.some((c) => c.certificateNumber === source.certificate && c.stockType === d.mainStockType)).toBe(true));
      await s.check(`${d.otherStockType} #${other.certificate} is offered too (same number, other stock type)`, () => expect(list.some((c) => c.certificateNumber === other.certificate && c.stockType === d.otherStockType)).toBe(true), { knownIssue: 'STS-308' });
    }, { critical: false });

    await j.stage('Encode the replacement of the lost certificate', async (s) => {
      const rp = new ReplacementPage(e.page);
      const saved = await rp.replace(e.need().company.code, source.certificate, e.testInfo, { reason: 'Lost/Destroyed', remarks: 'E2E-005 lost certificate', stockType: d.mainStockType });
      rep = saved.id;
      j.state.replacement = rep;
      s.note(`${rep} (${saved.status})`);
      await s.check('the replacement is Submitted with no certificate no. yet', () => { expect(saved.status).toMatch(/Submitted/i); expect(saved.newCertificateNumber ?? '').toBe(''); });
      await s.check('it copies the source certificate\'s holder and shares', () => { expect(saved.sourceStockholderCode).toBe(e.need().holders[0]); expect(saved.newShares).toBe(N); });
    });

    await j.stage('Print the replacement certificate (assigns the replacement number, sends it for approval)', async (s) => {
      const printed = await new ReplacementPage(e.page).print(rep);
      newNo = String(printed.newCertificateNumber);
      j.state.newCertificate = newNo;
      s.note(`new certificate ${newNo}`);
      // STS-376 (Hypercare, tester 2026-12-15): no separate replacement counter; the replacement takes the next number of the
      // company and stock type sequence shared with the originals (it replaced STS-283's own series of 2026-11-26).
      const next = `${Number(source.certificate) + 1}`;
      await s.check(`the replacement continues the ${d.mainStockType} certificate sequence (${next}, numbers only)`, () => expect(newNo).toBe(next));
      await s.check('it waits for the 1st-level approval', () => expect(printed.status).toMatch(/Pending|PendingFirstApproval/i));
    });

    await j.stage('Team Leader approves and posts the replacement', async (s) => {
      await ReplacementPage.approveAndPost(e.browser, rep, (await e.approverAccounts()).firstApprover);
      await s.check('the replacement is Posted', async () => expect(await new ReplacementPage(e.page).statusOf(rep)).toBe('Posted'));
      await s.check('the source certificate is Replaced', async () => expect((await certOf(e, source.ref, source.certificate))?.status).toMatch(/Replaced|Cancelled/));
      await s.check(`${newNo} belongs to A with the same shares`, async () => {
        const c = (await certs(e, rep)).find((x) => x.number === newNo);
        expect(c?.holderStockholderCode).toBe(e.need().holders[0]);
        expect(c?.shares).toBe(N);
        expect(c?.origin).toBe('replacement');
      });
      // Under STS-283 the replacement could carry the source's number; since STS-376 it cannot, but the check still allows
      // it: the source is gone when its number is offered at most once (as the replacement).
      await s.check('the replaced certificate is no longer offered as a source', async () => {
        const offered = (await new ReplacementPage(e.page).sourceCertificates(e.need().company.code)).filter((c) => c.certificateNumber === source.certificate && c.stockType === d.mainStockType);
        expect(offered.length).toBeLessThanOrEqual(newNo === source.certificate ? 1 : 0);
      });
      await checkShareDelta(s, 'a replacement does not change the totals', before!, await e.shareRecord(), { totalIssuedShares: 0, totalSubscribedShares: 0 });
    });

    await j.stage('The reports count the shares once', async (s) => {
      const listing = await report(e, 'certificate-listing');
      // Both rows are looked up by number and status (under STS-283 the source and the replacement could share a number).
      await s.check('Certificate Listing: source Replaced, replacement listed', () => {
        const rows = (no: string) => listing.filter((r) => certNoOfRow(r) === no && JSON.stringify(r).includes(d.mainStockType));
        expect(rows(source.certificate).some((r) => /Replaced|Cancelled/i.test(statusOfRow(r)))).toBe(true);
        expect(rows(newNo).some((r) => !/Replaced|Cancelled/i.test(statusOfRow(r)))).toBe(true);
      });
      // Stockholdings per Stock Certificate lists every certificate, the replaced one too (intended, tester 2026-11-25: it is
      // not a consolidated view), so it is not reconciled here; Consolidated counts the shares once.
      const cons = await report<{ stockholderName: string; sharesSubscribed: number; stockType: string }>(e, 'consolidated-stockholding');
      await s.check(`Consolidated: A holds ${N} ${d.mainStockType}`, () => expect(e.heldBy(cons.filter((r) => r.stockType === d.mainStockType), 0)).toBe(N));
      const rr = await report(e, 'replacement');
      await s.check('Replacement Report lists the replacement', () => expect(JSON.stringify(rr)).toContain(newNo));
    }, { critical: false });

    await j.stage('Audit log and certificate history show the replacement', async (s) => {
      const log = await new ReplacementPage(e.page).auditLog(rep);
      s.note(log.activity.map((a) => a.action).join(' -> '));
      await s.check('the audit log has the request, print, approval and posting', () => expect(log.activity.length).toBeGreaterThanOrEqual(3));
      await s.check('the audit log links original and replacement', () => { expect(log.originalCertificate.certificateNumber).toBe(source.certificate); expect(log.replacementCertificate.certificateNumber).toBe(newNo); });
      const h = await history(e, source.certificate, d.mainStockType);
      await s.check(`the source certificate's history says it was replaced by ${newNo}`, () => expect(h.replacedByCertificateNumber).toBe(newNo));
    }, { critical: false });
  }));
