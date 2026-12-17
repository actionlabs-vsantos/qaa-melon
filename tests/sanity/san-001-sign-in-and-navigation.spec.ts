import { test } from '../fixtures';
import { sanityJourney } from './visual';
import { CompanyPage } from '../pages/CompanyPage';
import { StockholdersPage, ShareClassesPage } from '../pages/MaintenancePage';
import { TransactionPage } from '../pages/TransactionPage';
import { DirectIssuePage } from '../pages/DirectIssuePage';
import { SubscriptionPage } from '../pages/SubscriptionPage';
import { TransferPage } from '../pages/TransferPage';
import { ReportsPage } from '../pages/ReportsPage';
import { AuditTrailPage } from '../pages/AuditTrailPage';
import { CertificateHistoryPage } from '../pages/CertificateHistoryPage';
import { TransactionHistoryPage } from '../pages/TransactionHistoryPage';
import { UsersPage } from '../pages/UsersPage';
import { RolesPage } from '../pages/RolesPage';
import { hasProdSession, isProd, prodSessionFile } from '../helpers/prodSessions';

// SAN-001: the build is usable at all. Every test account signs in through PingOne and the main screens of each menu
// open without an error. No data is made. Each screen is its own check, so one broken screen does not hide the others.

const ADMIN_STATE = '.auth/user.json'; // on production: the saved admin session (.auth/prod/state.json)

test('SAN-001 Sign-in and navigation: every role signs in and the main screens open', ({ browser }, testInfo) =>
  sanityJourney(browser, testInfo, 'SAN-001', async (e, j) => {
    await j.stage('The encoder opens the Maintenance screens', async (s) => {
      await s.check('Maintenance > Companies', () => new CompanyPage(e.page).openCompanies());
      await s.check('Maintenance > Stockholders', () => new StockholdersPage(e.page).openTab());
      await s.check('Maintenance > Company Shares', () => new ShareClassesPage(e.page).openList());
    }, { critical: false });

    await j.stage('The encoder opens the Transactions lists', async (s) => {
      await s.check('Transactions', () => new TransactionPage(e.page).openTransactions());
      await s.check('Subscription list (Companies tab)', () => new SubscriptionPage(e.page).openList());
      await s.check('Direct issue list', () => new DirectIssuePage(e.page).openList());
      await s.check('Transfer list', () => new TransferPage(e.page).openList());
    }, { critical: false });

    await j.stage('The encoder opens Reports and Inquiry', async (s) => {
      await s.check('Reports > Certificate Listing', () => new ReportsPage(e.page).open('certificate-listing'));
      await s.check('Reports > Consolidated Stockholdings', () => new ReportsPage(e.page).open('consolidated-stockholding'));
      await s.check('Reports > Activity Audit Trail', () => new AuditTrailPage(e.page).open());
      await s.check('Inquiry > Stock Certificate History', () => new CertificateHistoryPage(e.page).open());
      await s.check('Inquiry > Transaction History', () => new TransactionHistoryPage(e.page).open());
    }, { critical: false });

    await j.stage('The approvers and the viewer sign in', async (s) => {
      const { firstApprover, secondApprover } = await e.approverAccounts();
      await s.check(`1st Level Approver (${firstApprover}) signs in and opens Transactions`, () => e.as(firstApprover, (page) => new TransactionPage(page).openTransactions()));
      await s.check(`2nd Level Approver (${secondApprover}) signs in and opens Transactions`, () => e.as(secondApprover, (page) => new TransactionPage(page).openTransactions()));
      // Production: the Viewer is checked when its session is saved (.auth/prod/viewer.json).
      if (isProd(testInfo) && !hasProdSession('viewer')) s.note('No Viewer session saved for production: not checked');
      else await s.check('Viewer signs in and opens a report', () => e.as('viewer', (page) => new ReportsPage(page).open('certificate-listing')));
    }, { critical: false });

    await j.stage('The Admin opens Settings > Users & Roles', async (s) => {
      const context = await e.browser.newContext({ storageState: isProd(testInfo) ? prodSessionFile('admin') : ADMIN_STATE });
      try {
        const page = await context.newPage();
        await s.check('the user list opens', () => new UsersPage(page).openUsers());
        await s.check('the Roles table opens', () => new RolesPage(page).openRoles());
      } finally {
        await context.close();
      }
    }, { critical: false });
  }));
