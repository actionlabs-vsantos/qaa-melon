import { expect } from '@playwright/test';
import { test } from '../fixtures';
import { AppShell } from '../pages/AppShell';
import { ReportsPage } from '../pages/ReportsPage';
import { TransactionPage } from '../pages/TransactionPage';
import { StockholdersPage, ShareClassesPage } from '../pages/MaintenancePage';
import { CompanyPage } from '../pages/CompanyPage';
import { CertificateHistoryPage } from '../pages/CertificateHistoryPage';
import { TransactionHistoryPage } from '../pages/TransactionHistoryPage';
import { enableFlutterSemantics, gotoWithRetry } from '../helpers/flutter';
import { expectNoError, lookAtNotifications, sanityJourney } from './visual';

// SAN-010: the Viewer role can only look. Signed in as the Viewer: the header shows VIEWER, the screens open, and the
// ways to change data are absent (no Add a transaction, no Add a record, no Approvals, a row offers only View, Settings has
// only Certificate Numbering). Visual only: nothing is clicked that would save, and every write request is blocked.

test('SAN-010 Viewer: the Viewer role can open the screens but has no way to add, approve or change data', async ({ browser }, testInfo) => {
  testInfo.annotations.push({ type: 'start-as', description: 'viewer' });
  await sanityJourney(browser, testInfo, 'SAN-010', async (e, j) => {
    const page = e.page;
    const absent = (name: RegExp | string) => expect(page.getByRole('button', { name, exact: typeof name === 'string' }), `${name} must not be offered to the Viewer`).toHaveCount(0);

    await j.stage('The Viewer is recognised', async (s) => {
      await s.check('the header shows the VIEWER role', async () => expect((await new AppShell(page).signedInUser()).roles).toContain('VIEWER'));
    }, { critical: false });

    await j.stage('Transactions: lists open, nothing can be added', async (s) => {
      const tp = new TransactionPage(page);
      await s.check('Transactions opens', async () => { await tp.openTransactions(); await expectNoError(page); });
      await s.check('there is no "Add a transaction" button', () => absent('Add a transaction'));
      await s.check('the Companies tab opens', async () => { await page.getByRole('button', { name: 'Companies', exact: true }).first().click(); await page.waitForTimeout(1500); await expectNoError(page); });
      await s.check('there is no Approvals menu', () => absent('Approvals'));
      await s.check('the Approvals address leads back to Transactions', async () => {
        await gotoWithRetry(page, '/approvals');
        await enableFlutterSemantics(page);
        await page.waitForTimeout(2500);
        expect(page.url()).not.toMatch(/\/approvals/);
      });
    }, { critical: false });

    await j.stage('Maintenance: lists open, nothing can be added', async (s) => {
      await s.check('Maintenance > Companies opens', async () => { await new CompanyPage(page).openMaintenance(); await expectNoError(page); });
      await s.check('there is no "Add a record" button', () => absent('Add a record'));
      await s.check('Maintenance > Stockholders opens', () => new StockholdersPage(page).openTab());
      await s.check('Maintenance > Company Shares opens', () => new ShareClassesPage(page).openList());
      await s.check('a row offers only View', async () => {
        const actions = page.getByRole('button', { name: 'Actions', exact: true }).first();
        if (!(await actions.isVisible().catch(() => false))) { s.note('No rows to look at'); return; }
        await actions.click();
        await page.waitForTimeout(800);
        const items = await page.getByRole('menuitem').evaluateAll((els) => els.map((x) => (x.getAttribute('aria-label') || x.textContent || '').trim()));
        await page.keyboard.press('Escape');
        expect(items, 'actions offered on a row').toEqual(['View']);
      });
    }, { critical: false });

    await j.stage('Inquiry and Reports open', async (s) => {
      await s.check('Inquiry > Transaction History', () => new TransactionHistoryPage(page).open());
      await s.check('Inquiry > Stock Certificate History', () => new CertificateHistoryPage(page).open());
      await s.check('Reports > Certificate Listing', () => new ReportsPage(page).open('certificate-listing'));
      await s.check('Reports > Consolidated Stockholdings', () => new ReportsPage(page).open('consolidated-stockholding'));
    }, { critical: false });

    await j.stage('Settings and notifications', async (s) => {
      await s.check('Settings offers Certificate Numbering and no Users & Roles', async () => {
        await gotoWithRetry(page, '/settings');
        await enableFlutterSemantics(page);
        await page.waitForTimeout(3000);
        await expect(page.getByRole('button', { name: /Certificate Numbering/ }).first()).toBeVisible();
        await absent(/Users & Roles/);
      });
      await s.check('the notification panel opens', () => lookAtNotifications(page));
    }, { critical: false });
  });
});
