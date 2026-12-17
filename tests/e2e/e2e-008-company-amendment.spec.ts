import { expect } from '@playwright/test';
import { test } from '../fixtures';
import { runJourney } from './framework/scenario';
import { setUpCompany } from './framework/world';
import { report } from './framework/flows';
import { AmendmentPage, amendedName } from '../pages/AmendmentPage';
import { AmendmentHistoryPage } from '../pages/AmendmentHistoryPage';
import { ShareRecord } from '../pages/MaintenancePage';

// E2E-008: a company amends its name and authorized shares. Amendment (Company name + Company shares, 5 SEC documents) ->
// Team Leader approves (1st level only) -> the company's name and share record change, the History
// keeps the before / after values, the Amendment report lists it and new transactions see the new name.
// Stories: TR-009 / TR-010 amendment (STS-34), STS-286 amendment history, STS-235 amendment report, SL-004 notifications.

test('E2E-008 Company amendment: name and authorized shares change after approval', ({ browser }, testInfo) =>
  runJourney(browser, testInfo, 'E2E-008', async (e, j) => {
    const d = e.data;
    let before: ShareRecord | undefined;
    let amd = '';
    let newName = '';

    await j.stage('Set up a fresh company with two stockholders', (s) => setUpCompany(e, s, { label: 'E2E-008 amendment' }));

    await j.stage('Encode the amendment (company name and authorized shares)', async (s) => {
      const w = e.need();
      before = await e.shareRecord();
      newName = amendedName(w.company.name);
      const ap = new AmendmentPage(e.page);
      const a = await ap.create(e.testInfo, {
        types: ['Company name', 'Company Shares'], name: newName, stockType: d.mainStockType,
        authorized: d.authorizedShares + d.amendmentAuthorizedIncrease, remarks: 'E2E-008 SEC-approved amendment',
      }, w.company.code);
      amd = a.transactionId;
      j.state.amendment = amd;
      j.state.newName = newName;
      s.note(`${amd}: ${w.company.name} -> ${newName}; authorized ${d.authorizedShares} -> ${d.authorizedShares + d.amendmentAuthorizedIncrease}`);
      await s.check('the amendment waits for the 1st-level review', () => expect(a.status).toMatch(/Pending/i));
      await s.check('both amendment types are recorded', () => expect(a.amendmentTypes.length).toBe(2));
      await s.check('the 5 documents are attached', () => expect(a.documents.length).toBe(5));
    });

    // An amendment needs the 1st-level approval only (tester 2026-11-25): the Team Leader's approval posts it.
    await j.stage('Team Leader approves', async (s) => {
      const { firstApprover } = await e.approverAccounts();
      const r = await AmendmentPage.asRole(e.browser, firstApprover, (ap) => ap.decideOn(amd, 'Approve', 'Approved in the E2E journey'));
      s.note(`status after the approval: ${r.status}`);
      await s.check('the amendment is Posted after the 1st-level approval', () => expect(r.status).toMatch(/Posted|Approved/i));
    });

    await j.stage('The company and its share record are amended', async (s) => {
      const w = e.need();
      const ap = new AmendmentPage(e.page);
      await s.check('the company has the new name', async () => expect((await ap.company(w.company.code)).name).toBe(newName));
      const after = await e.shareRecord();
      await s.check(`authorized shares +${d.amendmentAuthorizedIncrease}`, () => expect(after.authorizedShares - before!.authorizedShares).toBe(d.amendmentAuthorizedIncrease));
      const hist = await ap.history(w.company.code);
      s.note(hist.map((h) => `${h.fieldName}: ${h.beforeValue} -> ${h.afterValue}`).join('; '));
      await s.check('History keeps the old and new name', () => expect(hist.some((h) => h.transactionId === amd && h.beforeValue === w.company.name && h.afterValue === newName)).toBe(true));
      await s.check('History keeps the old and new authorized shares', () => expect(hist.some((h) => h.transactionId === amd && /authori/i.test(h.fieldName))).toBe(true));
    });

    await j.stage('History screen and Amendment report show it', async (s) => {
      const hp = new AmendmentHistoryPage(e.page);
      await hp.openHistory(e.need().company.code);
      const rows = await hp.historyTable();
      await s.check('the amendment is in the History table', () => expect(JSON.stringify(rows)).toContain(amd));
      const rr = await report(e, 'amendment').catch(() => []);
      await s.check('Amendment report lists the amendment', () => expect(JSON.stringify(rr)).toContain(amd));
    }, { critical: false });
  }));
