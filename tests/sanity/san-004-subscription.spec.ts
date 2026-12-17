import { test } from '../fixtures';
import { SubscriptionPage } from '../pages/SubscriptionPage';
import { expectNoError, leaveForm, lookAtRowMenu, sanityJourney, tryTyping } from './visual';

// SAN-004: Subscription looks right. Visual only: the list opens, the form opens and takes typing (remarks, number of
// shares), then is cancelled. Nothing is saved, submitted or approved.

test('SAN-004 Subscription: the list and the form open and take typing (nothing saved)', ({ browser }, testInfo) =>
  sanityJourney(browser, testInfo, 'SAN-004', async (e, j) => {
    await j.stage('The Subscription list opens', async (s) => {
      await s.check('Transactions > Companies', () => new SubscriptionPage(e.page).openList());
    }, { critical: false });

    await j.stage('The Transactions tabs and filters open', async (s) => {
      const page = e.page;
      await s.check('Certificates tab: Replacement and Voiding filters', async () => {
        await new SubscriptionPage(page).openTransactions();
        await page.getByRole('button', { name: 'Certificates', exact: true }).first().click();
        await page.waitForTimeout(1500);
        for (const type of [/^Voiding/, /^Replacement/]) {
          await page.getByRole('button', { name: type }).first().click();
          await page.waitForTimeout(1500);
          await expectNoError(page);
        }
      });
      await s.check('Companies tab opens', async () => {
        await new SubscriptionPage(page).openList();
        await expectNoError(page);
      });
      await s.check('a row Actions menu opens (nothing clicked in it)', async () => { await lookAtRowMenu(page); });
    }, { critical: false });

    await j.stage('The Subscription form opens and takes typing, then is cancelled', async (s) => {
      const sp = new SubscriptionPage(e.page);
      await s.check('Add a transaction > Subscription form opens', () => sp.openForm());
      await s.check('typing in Remarks works', () => tryTyping(e.page, sp.remarks));
      await s.check('typing in Number of shares works', () => tryTyping(e.page, sp.numberOfShares, '100'));
      await s.check('the form closes without saving', () => leaveForm(e.page));
    }, { critical: false });
  }));
