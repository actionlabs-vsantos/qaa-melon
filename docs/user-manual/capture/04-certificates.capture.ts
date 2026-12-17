import { test, expect } from '@playwright/test';
import { TransferPage } from '../../../tests/pages/TransferPage';
import { BatchPostingPage } from '../../../tests/pages/BatchPostingPage';
import { ReplacementPage } from '../../../tests/pages/ReplacementPage';
import { VoidPage } from '../../../tests/pages/VoidPage';
import { RedemptionPage } from '../../../tests/pages/RedemptionPage';
import { AmendmentPage } from '../../../tests/pages/AmendmentPage';
import { AmendmentHistoryPage } from '../../../tests/pages/AmendmentHistoryPage';
import { DirectIssuePage } from '../../../tests/pages/DirectIssuePage';
import { PrintTransactionPage } from '../../../tests/pages/PrintTransactionPage';
import { TransactionPage } from '../../../tests/pages/TransactionPage';
import { rec, signedIn, encoder, demo, saveDemo, narrate } from './manual';

// Chapters: Transfer, Batch posting, Replacement, Voiding (+ final approval), Redemption, Amendment, Reprint, Print
// transaction. Starts from the posted certificates of 03-issuance; progress is kept in demo-data.json.

const COMPANY_STEP = 'In **Company**, type the company code or name and pick the company in the list.';

test('04 Certificates', async ({ browser }, testInfo) => {
  test.setTimeout(120 * 60_000);
  const e = await encoder(browser, testInfo);
  const page = e.page;
  const d = demo();
  expect(d.diPosted && d.diBResubmitted, 'run 03 Issuance first').toBeTruthy();
  const code = d.company!.code;
  const [juan, maria, jose] = d.holders!;
  try {
    // ---------------------------------------------------------------- transfer: 300 of Juan's certificate to Jose
    if (!demo().trf) {
      rec.begin('12-transfer-add', 'Prepare a transfer', { role: 'User' });
      const tp = new TransferPage(page);
      narrate(tp, 'chooseCompany', COMPANY_STEP, (o) => o.companyField);
      await tp.prepare(code, 'Common', 'Sale');
      await tp.addSourceCertificate(0, String(d.diCert), () => 300);
      await tp.addTransferee(0, jose, 300);
      await rec.say('Check the allocation: the shares given to the transferees must equal the shares to transfer. A balance certificate for the remaining shares goes back to the transferor.', page);
      await tp.attachDocument(testInfo);
      const { ref } = await tp.save();
      await rec.show(`The transfer is saved (${ref}) with status Submitted. Its certificates are printed next.`, page);
      await rec.endAsync();
      saveDemo({ trf: ref });
    }
    const trf = demo().trf as string;
    if (!demo().trfPrinted) {
      rec.begin('12-transfer-print', 'Print the new certificates', { role: 'User' });
      const certs = await new TransferPage(page).printCertificates(trf);
      await rec.show(`The new certificates (${certs.map((c) => (typeof c === 'string' ? c : (c as { number: string }).number)).join(', ')}) are printed and the transfer goes to the 1st Level Approver.`, page);
      await rec.endAsync();
      saveDemo({ trfPrinted: true, trfCerts: certs });
      await rec.quiet(() => TransactionPage.approveAllLevels(browser, { firstApprover: 'firstApprover', secondApprover: 'secondApprover' }, trf));
    }
    if (!demo().trfPosted) {
      rec.begin('11-batch', 'Post several transfers at once (batch posting)', { role: '1st Level Approver' });
      const t1 = await signedIn(browser, 'firstApprover');
      try {
        const bp = new BatchPostingPage(t1.page);
        await rec.quiet(() => bp.openList());
        await t1.page.setViewportSize({ width: 1440, height: 900 });
        await t1.page.waitForTimeout(1500);
        await rec.show('Approved transfers have a tick box in the Transfer list (Transactions > Companies > Transfer).', t1.page);
        await bp.select([trf]);
        await rec.say('Tick each transfer to post. The bar above the list shows how many are selected.', t1.page, bp.postBatchButton);
        await bp.openConfirm();
        await rec.show('The confirmation lists each transfer with the certificates it cancels and the new certificates it issues.', t1.page);
        await bp.tickConfirmation();
        const r = await bp.postBatch();
        expect(r.status, 'batch posting').toBeLessThan(300);
        await t1.page.waitForTimeout(2000);
        await rec.show('The transfers are Posted.', t1.page);
      } finally { await t1.close(); }
      await rec.endAsync();
      saveDemo({ trfPosted: true });
    }
    // printCertificates gives the print reply's certificates (objects with number and holder).
    const trfCerts = (demo().trfCerts as Array<string | { number: string; holderStockholderCode?: string }>);
    const certNo = (c: string | { number: string }) => (typeof c === 'string' ? c : c.number);
    const joseCert = certNo(trfCerts.find((c) => typeof c !== 'string' && c.holderStockholderCode === jose) ?? trfCerts[0]);

    // ---------------------------------------------------------------- replacement of Jose's new certificate
    // repSource in demo-data.json picks another certificate when the chapter is recorded again (a replaced certificate can't
    // be replaced twice): 2026-12-15 re-recorded on Juan's balance certificate 5 for STS-376 (replacements take the next
    // number of the stock type's certificate sequence, no separate replacement counter).
    if (!demo().rep) {
      rec.begin('13-rep-add', 'Request a replacement', { role: 'User' });
      const rp = new ReplacementPage(page);
      narrate(rp, 'chooseCompanyCode', 'In **Company code**, type the company code or name and pick the company in the list.', (o) => o.companyField);
      const source = (demo().repSource as string | undefined) ?? joseCert;
      const saved = await rp.replace(code, source, testInfo, { reason: 'Lost/Destroyed', remarks: 'Certificate reported lost by the stockholder', stockType: 'Common' });
      await rec.show(`The replacement is saved (${saved.id}). Its new certificate is printed next.`, page);
      await rec.endAsync();
      saveDemo({ rep: saved.id });
    }
    const rep = demo().rep as string;
    if (!demo().repPrinted) {
      rec.begin('13-rep-print', 'Print the replacement certificate', { role: 'User' });
      const printed = await new ReplacementPage(page).print(rep);
      await rec.show(`Replacement certificate ${printed.newCertificateNumber ?? ''} is printed. It takes the next certificate number of the stock type, and the replacement goes to the 1st Level Approver, who approves and posts it.`, page);
      await rec.endAsync();
      await rec.quiet(() => ReplacementPage.approveAndPost(browser, rep, 'firstApprover'));
      saveDemo({ repPrinted: true });
    }
    rec.begin('13-rep-audit', 'View the replacement audit log', { role: 'All users' });
    await new ReplacementPage(page).openAuditLog(rep);
    await rec.show('The audit log shows the original and the replacement certificate and every action on the replacement, with date, time and user.', page);
    await rec.quiet(() => page.keyboard.press('Escape'));
    await rec.endAsync();

    // ---------------------------------------------------------------- voiding of Maria's certificate (1st + 2nd level)
    if (!demo().void) {
      rec.begin('14-void-add', 'Request voiding', { role: 'User' });
      const vp = new VoidPage(page);
      narrate(vp, 'chooseCompany', COMPANY_STEP);
      const ref = await vp.requestAndSend({ company: code, certificate: String(d.diBCert), stockType: 'Common', remarks: 'Certificate issued in error' });
      await page.waitForTimeout(1500);
      await rec.show(`The voiding request (${ref}) is sent to the 1st Level Approver. After the 1st and the 2nd Level Approver approve it, the certificate is Voided.`, page);
      await rec.endAsync();
      saveDemo({ void: ref });
      await rec.quiet(() => TransactionPage.reviewAs(browser, 'firstApprover', ref, 'Approve', 'Endorsed: issued in error'));
    }
    if (!demo().voidFinal) {
      rec.begin('10-final', 'Final (2nd level) approval', { role: '2nd Level Approver' });
      await TransactionPage.reviewAs(browser, 'secondApprover', demo().void as string, 'Approve', 'Approved');
      await rec.endAsync();
      saveDemo({ voidFinal: true });
    }

    // ---------------------------------------------------------------- redemption (Redeemable Preferred certificate of Juan)
    if (!demo().rpCert) {
      const made = await rec.quiet(async () => {
        const dp = new DirectIssuePage(page);
        const m = await dp.create(testInfo, e.tx('Redeemable Preferred'), { kind: 'New', shares: 500, stockholder: juan, stockType: 'Redeemable Preferred', remarks: 'Redeemable preferred shares' });
        await TransactionPage.reviewAs(browser, 'firstApprover', m.ref, 'Approve', 'Checked');
        await DirectIssuePage.asRole(browser, 'firstApprover', (a) => a.postTransaction(m.ref));
        return m;
      });
      saveDemo({ rpCert: made.certificate, rpDi: made.ref });
    }
    if (!demo().red) {
      rec.begin('15-red-add', 'Prepare a redemption', { role: 'User' });
      const rp = new RedemptionPage(page);
      narrate(rp, 'chooseCompany', COMPANY_STEP, (o) => o.companyField);
      await rp.prepare(code, 'Redeemable Preferred', 'Reissuable');
      await rp.addCertificateToRedeem(0, String(demo().rpCert), () => 200, '50.00');
      await rp.attachBoardResolution(testInfo);
      const { ref } = await rp.submitRedemption();
      await page.waitForTimeout(1500);
      await rec.show(`The redemption is saved (${ref}) with status Submitted.`, page);
      await rec.endAsync();
      saveDemo({ red: ref });
    }
    if (!demo().redSubmitted) {
      rec.begin('15-red-submit', 'Submit the redemption for approval', { role: 'User' });
      const rp = new RedemptionPage(page);
      await rp.submitForApproval(demo().red as string);
      await rec.show('The redemption goes to the 1st Level Approver, who approves and posts it. Posting cancels the certificate and issues a new one for the shares the stockholder keeps.', page);
      await rec.endAsync();
      await rec.quiet(async () => {
        await TransactionPage.reviewAs(browser, 'firstApprover', demo().red as string, 'Approve', 'Board resolution checked');
        await RedemptionPage.postAs(browser, 'firstApprover', demo().red as string);
      });
      saveDemo({ redSubmitted: true });
    }

    // ---------------------------------------------------------------- amendment (company address)
    if (!demo().amd) {
      rec.begin('16-amd-add', 'Add an amendment', { role: 'User' });
      const ap = new AmendmentPage(page);
      narrate(ap, 'chooseCompanyCode', 'In **Company code**, type the company code or name and pick the company in the list.');
      const a = await ap.create(testInfo, { types: ['Company Address'], address: '25/F Sample Center, 6789 Ayala Avenue, Makati City', remarks: 'SEC-approved change of principal office address' }, code);
      await page.waitForTimeout(1500);
      await rec.show(`The amendment (${a.transactionId}) is sent to the 1st Level Approver. Once approved it is posted and the company record shows the new values.`, page);
      await rec.endAsync();
      saveDemo({ amd: a.transactionId });
      await rec.quiet(() => AmendmentPage.asRole(browser, 'firstApprover', (x) => x.decideOn(a.transactionId, 'Approve', 'SEC certificate checked')));
    }
    rec.begin('16-amd-history', 'Amendment history', { role: 'All users' });
    const hp = new AmendmentHistoryPage(page);
    await hp.openHistory(code);
    await rec.show('The History table lists every amendment of the company with its old and new values.', page);
    await hp.viewDetails(demo().amd as string).catch(() => undefined);
    await rec.show('View details shows the amendment, its documents and its approvals; Download PDF saves it as a PDF.', page);
    await rec.quiet(() => hp.closeDetails().catch(() => page.keyboard.press('Escape')));
    await rec.endAsync();

    // ---------------------------------------------------------------- reprint (Juan's certificate from the subscription)
    if (!demo().reprinted) {
      rec.begin('18-reprint', 'Reprint a certificate', { role: 'User' });
      await rec.say('A posted certificate can be printed again (e.g. when the printout was damaged). The certificate keeps its number.');
      const dp = new DirectIssuePage(page);
      const ref = demo().diSub as string;
      await dp.findInList(ref);
      const item = await dp.rowAction(ref, /^Reprint certificate/);
      expect(item, `${ref}: Actions > Reprint certificate(s)`).toBeTruthy();
      await item!.click();
      await page.waitForTimeout(3000);
      await rec.show('The print dialog opens with the certificate\'s details.', page);
      await rec.say('Check the print option, print date and signatories, click **Preview**, then **Print Certificate**. The reprint is recorded in the certificate\'s history.', page,
        page.getByRole('button', { name: /^(Preview|Print( certificates?)?)$/i }).last());
      await rec.quiet(async () => {
        await page.getByRole('button', { name: /^(Cancel|Close)$/ }).last().click().catch(() => page.keyboard.press('Escape'));
        await page.waitForTimeout(1000);
      });
      await rec.endAsync();
      saveDemo({ reprinted: true });
    }

    // ---------------------------------------------------------------- print transaction (the transfer)
    rec.begin('19-print-tx', 'Print a transaction', { role: 'All users' });
    const pt = new PrintTransactionPage(page);
    await rec.quiet(() => new TransferPage(page).openList());
    await pt.openDetail(trf);
    await rec.show('The Transaction detail shows the transaction as it will be printed: parties, certificates cancelled and issued, documents and approvals.', page);
    await rec.say('Click **Print** to open it as a PDF in a new tab (print it from there), or **Download PDF** to save the file.', page, [pt.detailButton('Print'), pt.detailButton('Download PDF')]);
    await rec.quiet(() => pt.closeDetail());
    await rec.endAsync();
  } finally {
    rec.end();
    await e.close();
  }
  void maria;
});
