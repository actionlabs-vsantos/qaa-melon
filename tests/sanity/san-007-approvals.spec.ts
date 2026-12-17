import { expect } from '@playwright/test';
import { test } from '../fixtures';
import { TransactionPage } from '../pages/TransactionPage';
import { expectNoError, lookAtNotifications, sanityJourney } from './visual';

// SAN-007: the Approvals screen looks right for both approvers. Visual only: the queue, its three tabs and the type
// chips are opened and clicked through (they only filter the list); nothing is endorsed, approved, returned or rejected.
// An empty queue is fine (production often has nothing pending).

const TABS: Array<[string, RegExp]> = [['For my approval', /^For my approval/], ['Returned by me', /^Returned by me/], ['Approved by me', /^Approved by me/]];
const TYPES = ['Subscription', 'Direct issue', 'Transfer', 'Redemption', 'Amendments', 'Voiding', 'Replacement', 'All'];

test('SAN-007 Approvals: both approvers open the queue, its tabs and filters (nothing approved)', ({ browser }, testInfo) =>
  sanityJourney(browser, testInfo, 'SAN-007', async (e, j) => {
    const { firstApprover, secondApprover } = await e.approverAccounts();
    for (const [label, account] of [['1st Level Approver', firstApprover], ['2nd Level Approver', secondApprover]] as const) {
      await j.stage(`${label}: Approvals opens with its tabs and filters`, async (s) => {
        await e.as(account, async (page) => {
          const tp = new TransactionPage(page);
          await s.check('Approvals opens from the menu', async () => {
            await tp.openTransactions();
            await tp.approvalsMenu.click();
            await page.waitForTimeout(2500);
            await expect(page.getByText(/^Approvals$/).first()).toBeVisible();
            await expectNoError(page);
          });
          for (const [name, tab] of TABS) {
            await s.check(`tab ${name} opens`, async () => {
              await page.getByRole('button', { name: tab }).first().click();
              await page.waitForTimeout(1500);
              await expectNoError(page);
            });
          }
          await page.getByRole('button', { name: TABS[0][1] }).first().click().catch(() => undefined);
          for (const type of TYPES) {
            await s.check(`type filter ${type}`, async () => {
              await page.getByRole('button', { name: type, exact: true }).first().click();
              await page.waitForTimeout(1200);
              await expectNoError(page);
            });
          }
          await s.check('the notification panel opens', () => lookAtNotifications(page));
        });
      }, { critical: false });
    }
  }));
