import { test, Page } from '@playwright/test';
import { openAsRole } from '../helpers/roles';
import { approverAccount } from '../helpers/approverRoles';
import { SubscriptionPage } from '../pages/SubscriptionPage';
import { DirectIssuePage } from '../pages/DirectIssuePage';
import { TransactionPage } from '../pages/TransactionPage';
import { TxData, txData as envTxData } from '../helpers/transactionData';

// TEMPORARY probe (2026-11-26, tester: a fully paid subscription is offered in Direct issue only after Submit for
// approval + 1st level approval). Makes two subscriptions on the specs' test company and reads, at each step, the row
// Actions, the status and whether Direct issue (Fully paid subscription) offers it. No direct issue is saved.
const COMPANY = process.env.PROBE_COMPANY ?? '1026260850';
const HOLDER = process.env.PROBE_HOLDER ?? '1019165647';
const data = (): TxData => ({ ...envTxData(), company: COMPANY, singleTypeCompany: COMPANY, stockholders: [HOLDER], stockType: 'Common' });

async function actions(page: Page, ref: string) {
  const sp = new SubscriptionPage(page);
  await sp.openList();
  const row = sp.listRow(ref);
  await row.waitFor({ timeout: 20_000 });
  const label = ((await row.getAttribute('aria-label')) || (await row.innerText().catch(() => ''))).replace(/\s+/g, ' ');
  await row.getByRole('button', { name: 'Actions' }).click();
  await page.getByRole('menuitem').first().waitFor({ timeout: 8000 }).catch(() => undefined);
  await page.waitForTimeout(800);
  const items = await page.getByRole('menuitem').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()));
  await page.keyboard.press('Escape');
  return { label, items: items.filter(Boolean) };
}

async function offered(page: Page, ref: string) {
  const dp = new DirectIssuePage(page);
  await page.goto('/');
  await dp.openForm();
  await dp.chooseCompany(COMPANY);
  const sources = (await dp.chooseKind('Fully Paid Subscription')) as Array<{ refNumber?: string }>;
  await dp.cancel().catch(() => undefined);
  return sources.some((s) => s.refNumber === ref);
}

test('subscription approval flow', async ({ browser }, testInfo) => {
  test.setTimeout(1_200_000);
  const { page } = await openAsRole(browser, 'user');
  const sp = new SubscriptionPage(page);
  const make = async (paid: number) => {
    const saved = page.waitForResponse((r) => r.request().method() === 'POST' && /\/api\/subscriptions$/.test(r.url()), { timeout: 120_000 });
    const { ref } = await sp.create(testInfo, data(), { shares: 1000, price: '1.00', paid });
    const body = await (await saved).json();
    console.log(`MADE ${ref} no ${body.subscriptionNumber} paid ${paid} status ${body.status ?? body.transactionStatus ?? ''}`);
    return ref;
  };
  const log = async (tag: string, ref: string) => {
    const a = await actions(page, ref);
    console.log(`${tag} ${ref}\n  ROW: ${a.label}\n  ACTIONS: ${JSON.stringify(a.items)}\n  OFFERED IN DI: ${await offered(page, ref)}`);
    return a.items;
  };

  const nfp = await make(250);
  await log('NOT FULLY PAID (saved)', nfp);

  const fp = await make(1000);
  await log('FULLY PAID (saved, not submitted)', fp);
  const submitted = await sp.submitForApproval(fp).catch((e) => ({ error: String(e).slice(0, 300) }));
  console.log(`SUBMIT ${fp}: ${JSON.stringify(submitted)}`);
  await log('FULLY PAID (submitted)', fp);
  const decided = await TransactionPage.reviewAs(browser, await approverAccount(browser, 'firstApprover'), fp, 'Approve', 'Approved for testing (probe)').catch((e) => `ERR ${String(e).slice(0, 300)}`);
  console.log(`TEAM LEADER APPROVE ${fp}: ${JSON.stringify(decided)}`);
  await log('FULLY PAID (approved)', fp);
});
