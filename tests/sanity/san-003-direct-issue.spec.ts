import { test } from '../fixtures';
import { DirectIssuePage } from '../pages/DirectIssuePage';
import { ReportsPage } from '../pages/ReportsPage';
import { CertificateHistoryPage } from '../pages/CertificateHistoryPage';
import { leaveForm, sanityJourney, tryTyping } from './visual';

// SAN-003: Direct issue looks right. Visual only: the list opens, the form opens and takes typing, then is cancelled; the
// Certificate Listing report and Stock Certificate History open. Nothing is saved, printed, approved or posted.

test('SAN-003 Direct issue: the list and the form open and take typing (nothing saved)', ({ browser }, testInfo) =>
  sanityJourney(browser, testInfo, 'SAN-003', async (e, j) => {
    await j.stage('The Direct issue list opens', async (s) => {
      await s.check('Transactions > Companies > Direct issue', () => new DirectIssuePage(e.page).openList());
    }, { critical: false });

    await j.stage('The Direct issue form opens and takes typing, then is cancelled', async (s) => {
      const dp = new DirectIssuePage(e.page);
      await s.check('Add a transaction > Direct issue form opens', () => dp.openForm());
      await s.check('typing in Remarks works', () => tryTyping(e.page, dp.remarks));
      await s.check('the form closes without saving', () => leaveForm(e.page));
    }, { critical: false });

    await j.stage('The report and the inquiry for certificates open', async (s) => {
      await s.check('Reports > Certificate Listing', () => new ReportsPage(e.page).open('certificate-listing'));
      await s.check('Inquiry > Stock Certificate History', () => new CertificateHistoryPage(e.page).open());
    }, { critical: false });
  }));
