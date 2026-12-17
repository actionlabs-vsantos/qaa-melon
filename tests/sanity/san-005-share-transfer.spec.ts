import { test } from '../fixtures';
import { TransferPage } from '../pages/TransferPage';
import { leaveForm, sanityJourney, tryTyping } from './visual';

// SAN-005: Share transfer looks right. Visual only: the list opens, the form opens and takes typing, then is cancelled.
// Nothing is saved, printed or approved.

test('SAN-005 Share transfer: the list and the form open and take typing (nothing saved)', ({ browser }, testInfo) =>
  sanityJourney(browser, testInfo, 'SAN-005', async (e, j) => {
    await j.stage('The Transfer list opens', async (s) => {
      await s.check('Transactions > Companies > Transfer', () => new TransferPage(e.page).openList());
    }, { critical: false });

    await j.stage('The Transfer form opens and takes typing, then is cancelled', async (s) => {
      const tp = new TransferPage(e.page);
      await s.check('Add a transaction > Transfer form opens', () => tp.openForm());
      await s.check('typing in Remarks works', () => tryTyping(e.page, tp.remarks));
      await s.check('the form closes without saving', () => leaveForm(e.page));
    }, { critical: false });
  }));
