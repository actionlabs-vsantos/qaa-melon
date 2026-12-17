import { expect } from '@playwright/test';
import { test } from '../fixtures';
import { runJourney } from './framework/scenario';
import { setUpCompany } from './framework/world';
import { issue, auditOf } from './framework/flows';
import { CompanyPage } from '../pages/CompanyPage';
import { StockholdersPage } from '../pages/MaintenancePage';
import { DirectIssuePage } from '../pages/DirectIssuePage';

// E2E-001: a new company is set up in Maintenance and is ready for transactions: it shows in the lists, the transaction
// forms offer its share records and stockholders, its first certificate of each stock type is number 1, and the setup is
// in the Activity Audit Trail. Stories: SL-001 company profile, SL-003 stockholders, company shares, SL-002 / TR-018 numbering,
// STS-167 audit trail.

test('E2E-001 Company onboarding: new company, share records and stockholders are ready for transactions', ({ browser }, testInfo) =>
  runJourney(browser, testInfo, 'E2E-001', async (e, j) => {
    await j.stage('Create the company, a share record per stock type and three stockholders', (s) => setUpCompany(e, s, { holders: 3, label: 'E2E-001 company onboarding' }));

    await j.stage('Find the company and its stockholders in Maintenance', async (s) => {
      const w = e.need();
      const co = new CompanyPage(e.page);
      await co.openMaintenance();
      await co.setStatusFilter('Active');
      await co.search(w.company.code);
      await s.check('the company is listed as Active', async () => expect(await co.row(new RegExp(w.company.code)).count(), `${w.company.code} in the Active companies`).toBeGreaterThan(0));
      const sp = new StockholdersPage(e.page);
      await sp.openTab();
      await sp.filterStatus('All');
      for (const code of w.holders) {
        await sp.search(code);
        await s.check(`stockholder ${code} is listed as Active`, async () => expect(await sp.row(new RegExp(`^${code}(?!\\d).*Status: Active`)).count()).toBeGreaterThan(0));
      }
    });

    await j.stage('The Direct issue form offers the company\'s stock types', async (s) => {
      const dp = new DirectIssuePage(e.page);
      await dp.openForm();
      await dp.chooseCompany(e.need().company.code);
      const offered = await dp.lineStockTypeOptions(0);
      await s.check('both share records are offered as stock types', () => expect(offered).toEqual(expect.arrayContaining([e.data.mainStockType, e.data.otherStockType])));
      await dp.cancel();
    });

    await j.stage('The first certificate of each stock type is number 1', async (s) => {
      const main = await issue(e, { remarks: 'E2E-001 first certificate (main stock type)' });
      const other = await issue(e, { stockType: e.data.otherStockType, shares: e.data.otherIssuanceShares, remarks: 'E2E-001 first certificate (second stock type)' });
      j.state.firstIssues = [main, other];
      s.note(`${main.ref} -> certificate ${main.certificate}; ${other.ref} -> certificate ${other.certificate}`);
      await s.check(`${e.data.mainStockType}: certificate no. 1`, () => expect(main.certificate).toBe('1'));
      await s.check(`${e.data.otherStockType}: certificate no. 1 (numbering per company and stock type)`, () => expect(other.certificate).toBe('1'));
    }, { critical: false });

    await j.stage('The setup is in the Activity Audit Trail', async (s) => {
      const code = e.need().company.code;
      const entries = await auditOf(e, code).catch(() => []);
      s.note(`${entries.length} entries for ${code}: ${[...new Set(entries.map((a) => a.action))].join(', ')}`);
      await s.check('the company creation is logged', () => expect(entries.map((a) => a.action).join(' ')).toMatch(/compan/i));
      // The actor is the user id (intended, tester 2026-11-25), not the user name.
      await s.check('each entry records the user who did it', () => expect(entries.filter((a) => !String(a.actor ?? '').trim()).length).toBe(0));
    }, { critical: false });
  }));
