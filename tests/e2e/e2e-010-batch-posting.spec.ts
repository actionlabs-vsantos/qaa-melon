import { expect } from '@playwright/test';
import { test } from '../fixtures';
import { runJourney } from './framework/scenario';
import { setUpCompany } from './framework/world';
import { postedCertificate, saveTransfer, approveAll, certs, certOf } from './framework/flows';
import { TransferPage } from '../pages/TransferPage';
import { BATCH_MESSAGES, BatchPostingPage } from '../pages/BatchPostingPage';
import { openAsRole } from '../helpers/roles';

// E2E-010: two approved transfers are posted together. Two posted certificates of A -> a transfer from each (to B and to C),
// printed and approved -> the Team Leader ticks both on the Transfer list and posts them as one batch -> both Posted, their
// certificates Posted.
// Stories: TR-011 batch posting (STS-35), TR-003 transfer, TR-013 posting.

test('E2E-010 Batch posting of two approved transfers', ({ browser }, testInfo) =>
  runJourney(browser, testInfo, 'E2E-010', async (e, j) => {
    const d = e.data;
    const refs: string[] = [];
    const sources: Record<string, { ref: string; certificate: string }> = {};

    await j.stage('Set up a fresh company with three stockholders', (s) => setUpCompany(e, s, { holders: 3, label: 'E2E-010 batch posting' }));

    await j.stage('Two approved, unposted transfers (A to B, A to C)', async (s) => {
      for (const to of [1, 2]) {
        const src = await postedCertificate(e, { holder: 0, remarks: `E2E-010 source ${to}` });
        const ref = await saveTransfer(e, src.certificate, d.transferShares, to);
        await new TransferPage(e.page).printCertificates(ref);
        await approveAll(e, ref);
        refs.push(ref);
        sources[ref] = src;
      }
      j.state.transfers = refs;
      j.state.sources = sources;
      s.note(refs.map((ref) => `${ref} (from certificate ${sources[ref].certificate})`).join(', '));
      for (const ref of refs) await s.check(`${ref} is Approved`, async () => expect(await new TransferPage(e.page).rowText(ref)).toMatch(/Approved/));
    });

    await j.stage('Team Leader posts both in one batch', async (s) => {
      const { page, close } = await openAsRole(e.browser, (await e.approverAccounts()).firstApprover);
      try {
        const bp = new BatchPostingPage(page);
        await bp.openList();
        await bp.select(refs);
        await s.check('two transactions selected', async () => expect(await bp.selectedCount()).toBe(2));
        await bp.openConfirm();
        const c = await bp.confirmContents();
        s.note(`confirm: ${c.transactions} transactions, ${c.cancelledCount} cancelled, ${c.newCount} new; ${c.lines.map((l) => `${l.ref} ${l.cancelled.join(',')} -> ${l.issued.join(',')}`).join('; ')}`);
        await s.check('the confirmation lists both transfers', () => {
          expect(c.lines.map((l) => l.ref).sort()).toEqual([...refs].sort());
          expect(c.transactions).toBe(2);
        });
        await s.check('each transfer cancels its source certificate and issues two new ones (transferee and balance)', () => {
          for (const ref of refs) expect(c.lines.find((l) => l.ref === ref), ref).toMatchObject({ cancelled: [String(sources[ref].certificate)], issued: [expect.any(String), expect.any(String)] });
          expect([c.cancelledCount, c.newCount], 'cards CERTIFICATES CANCELLED, NEW CERTIFICATES').toEqual([2, 4]);
        });
        await s.check('the Total row matches the cards', () => expect(c.totalRow).toMatchObject({ transactions: 2, shares: c.totalShares }));
        // SHARES TRANSFERRED shows the shares of the cancelled source certificates, not the shares that change hands.
        // Accepted for now (tester 2026-11-25): not checked and not reported; see memory / chat, not the documents.
        await s.check('the Undo note and the confirmation checkbox are shown', () => expect(c.text).toMatch(BATCH_MESSAGES.warning));
        const r = await bp.postBatch();
        s.note(`posting reply ${r.status} ${r.body.slice(0, 200)}${r.message ? ` · ${r.message}` : ''}`);
        await s.check('the batch is posted', () => expect(r.status).toBeLessThan(300));
      } finally {
        await close();
      }
    });

    await j.stage('Both transfers and their certificates are Posted', async (s) => {
      for (const ref of refs) {
        await s.check(`${ref} is Posted`, async () => expect(await new TransferPage(e.page).rowText(ref)).toMatch(/Posted/));
        await s.check(`${ref}: its new certificates are Posted`, async () => expect(new Set((await certs(e, ref)).map((c) => c.status))).toEqual(new Set(['Posted'])));
        const src = sources[ref];
        await s.check(`${ref}: source certificate ${src.certificate} is retired (Transferred / Cancelled)`, async () => expect((await certOf(e, src.ref, src.certificate))?.status).toMatch(/Transferred|Cancelled/));
      }
    });
  }));
