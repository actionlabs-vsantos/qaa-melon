import { expect } from '@playwright/test';
import { test } from '../fixtures';
import { runJourney } from './framework/scenario';
import { setUpCompany } from './framework/world';
import { postedCertificate, saveTransfer, completeTransfer, report, history, auditOf, statusOfRow, sharesOfRow } from './framework/flows';
import { ReplacementPage } from '../pages/ReplacementPage';

// E2E-011: the life of one company's shares, then a full reconciliation. Issue to A -> transfer part to B -> transfer
// part of A's balance to C -> B loses the certificate and gets a replacement -> every view of ownership must agree:
// share record, Consolidated Stockholdings, Certificate Listing (live certificates), Stockholding per
// Stockholder of each holder, the certificate history chain and the audit trail.
// Stories: TR-002, TR-003, STS-173 / STS-29 / STS-30, TR-013, STS-51, STS-52, STS-167.

test('E2E-011 Ownership lifecycle: issuance, two transfers and a replacement, then every report reconciles', ({ browser }, testInfo) =>
  runJourney(browser, testInfo, 'E2E-011', async (e, j) => {
    const d = e.data;
    const N = d.issuanceShares;
    const T = d.transferShares;
    const T2 = d.secondTransferShares;
    const refs: string[] = [];
    let source = { ref: '', certificate: '' };
    let toB = '';
    let balance = '';
    let t1 = '';
    let t2 = '';
    let rep = '';
    let newNo = '';
    // Every main stock type certificate number printed so far: the replacement takes the highest + 1 (STS-376).
    const numbers: number[] = [];

    await j.stage('Set up a fresh company with three stockholders', (s) => setUpCompany(e, s, { holders: 3, label: 'E2E-011 lifecycle' }));

    await j.stage(`Issue ${N} shares to A`, async (s) => {
      source = await postedCertificate(e, { holder: 0, shares: N, remarks: 'E2E-011 original issuance' });
      refs.push(source.ref);
      numbers.push(Number(source.certificate));
      s.note(`${source.ref} -> #${source.certificate}`);
    });

    await j.stage(`Transfer ${T} shares from A to B`, async (s) => {
      t1 = await saveTransfer(e, source.certificate, T, 1);
      const printed = await completeTransfer(e, t1);
      toB = String(printed.find((c) => c.holderStockholderCode === e.need().holders[1])?.number ?? '');
      balance = String(printed.find((c) => c.holderStockholderCode === e.need().holders[0])?.number ?? '');
      refs.push(t1);
      numbers.push(...printed.map((c) => Number(c.number)));
      s.note(`${t1}: B #${toB}, A balance #${balance}`);
    });

    await j.stage(`Transfer ${T2} shares from A's balance to C`, async (s) => {
      t2 = await saveTransfer(e, s.need(balance, 'A\'s balance certificate'), T2, 2);
      numbers.push(...(await completeTransfer(e, t2)).map((c) => Number(c.number)));
      refs.push(t2);
      s.note(t2);
    }, { critical: false });

    await j.stage('B reports the certificate lost: replacement, approval and posting', async (s) => {
      const rp = new ReplacementPage(e.page);
      rep = (await rp.replace(e.need().company.code, s.need(toB, 'B\'s certificate'), e.testInfo, { reason: 'Lost/Destroyed', remarks: 'E2E-011 lost', stockType: d.mainStockType })).id;
      newNo = String((await rp.print(rep)).newCertificateNumber);
      // STS-376 (Hypercare, tester 2026-12-15): the replacement continues the company's stock type certificate sequence
      // (shared with the originals, numbers only); STS-283's own replacement series is gone.
      const next = `${Math.max(...numbers.filter((n) => !Number.isNaN(n))) + 1}`;
      await s.check(`the replacement certificate is ${next} (next number of the ${d.mainStockType} sequence)`, () => expect(newNo).toBe(next));
      await ReplacementPage.approveAndPost(e.browser, rep, (await e.approverAccounts()).firstApprover);
      refs.push(rep);
      s.note(`${rep}: #${toB} -> ${newNo}`);
    }, { critical: false });
    j.state.refs = refs;

    await j.stage('Reconcile every view of ownership', async (s) => {
      const w = e.need();
      const record = await e.shareRecord();
      const expected = [N - T - (t2 ? T2 : 0), T, t2 ? T2 : 0];
      const cons = await report<{ stockholderName: string; sharesSubscribed: number; stockType: string }>(e, 'consolidated-stockholding');
      const listing = await report(e, 'certificate-listing');
      const consTotal = cons.reduce((t, r) => t + r.sharesSubscribed, 0);
      s.note(`share record issued ${record.totalIssuedShares}; consolidated ${consTotal}; holders ${[0, 1, 2].map((i) => e.heldBy(cons, i)).join('/')}`);
      await s.check('share record: issued shares unchanged by transfers and replacement', () => expect(record.totalIssuedShares).toBe(N));
      await s.check('Consolidated Stockholdings adds up to the issued shares', () => expect(consTotal).toBe(record.totalIssuedShares));
      await s.check(`Consolidated per holder: A ${expected[0]}, B ${expected[1]}, C ${expected[2]}`, () => expect([0, 1, 2].map((i) => e.heldBy(cons, i))).toEqual(expected));
      // Stockholdings per Stock Certificate lists every certificate, retired ones too (intended, tester 2026-11-25: not a
      // consolidated view), so its sum is not reconciled.
      await s.check('Certificate Listing: the live certificates add up to the same total', () => {
        const live = listing.filter((r) => /Issued|Posted/i.test(statusOfRow(r)));
        expect(live.reduce((t, r) => t + sharesOfRow(r), 0)).toBe(consTotal);
      });
      for (const i of [0, 1, 2]) {
        const per = await report<{ companyCode: string; sharesSubscribed?: number; shares?: number }>(e, 'stockholding-per-stockholder', { companyCode: '', stockholderCode: w.holders[i] }).catch(() => []);
        const mine = per.filter((r) => r.companyCode === w.company.code).reduce((t, r) => t + Number(r.sharesSubscribed ?? r.shares ?? 0), 0);
        await s.check(`Stockholding per Stockholder of ${'ABC'[i]} = ${expected[i]}`, () => expect(mine).toBe(expected[i]));
      }
    }, { critical: false });

    await j.stage('The certificate history follows the chain', async (s) => {
      const first = await history(e, source.certificate, d.mainStockType);
      await s.check(`#${source.certificate} shows the transfer to B`, () => expect(first.transactions?.some((t) => t.referenceNo === t1)).toBe(true));
      if (balance && t2) {
        const second = await history(e, balance, d.mainStockType);
        await s.check(`balance #${balance} shows the transfer to C`, () => expect(second.transactions?.some((t) => t.referenceNo === t2)).toBe(true));
      }
      if (toB && newNo) {
        const lost = await history(e, toB, d.mainStockType);
        await s.check(`#${toB} shows it was replaced by ${newNo}`, () => expect(lost.replacedByCertificateNumber).toBe(newNo));
      }
    }, { critical: false });

    await j.stage('Every transaction is in the Activity Audit Trail', async (s) => {
      for (const ref of refs) {
        const entries = await auditOf(e, ref).catch(() => []);
        await s.check(`${ref} is logged`, () => expect(entries.length).toBeGreaterThan(0));
      }
    }, { critical: false });
  }));
