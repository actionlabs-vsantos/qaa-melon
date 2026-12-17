import { test } from '@playwright/test';
import { openAsRole } from '../helpers/roles';
import { SubscriptionPage } from '../pages/SubscriptionPage';
import { DirectIssuePage } from '../pages/DirectIssuePage';
import { TxData } from '../helpers/transactionData';
import { shareRecordsOf } from '../helpers/shareRecords';
import { ShareClassesPage } from '../pages/MaintenancePage';

// TEMPORARY probe (E2E-003, Dev 2026-11-25): fills the Subscription form on the E2E-003 company WITHOUT submitting it,
// to see which steps of SubscriptionPage.prepare still work after the Dev changes. Read-only: the form is cancelled.
const company = process.env.PROBE_COMPANY ?? 'TESTCO1124235941';
const holder = process.env.PROBE_HOLDER ?? '1125000100';

test('share record read', async ({ browser }) => {
  const { page } = await openAsRole(browser, 'user');
  for (const r of await shareRecordsOf(page, company)) console.log(JSON.stringify(r));
});

// Share records whose company code or name matches PROBE_MATCH (regex, case-insensitive). Read-only.
test('share record search', async ({ browser }) => {
  const { page } = await openAsRole(browser, 'user');
  const re = new RegExp(process.env.PROBE_MATCH ?? 'test company 1', 'i');
  const sc = new ShareClassesPage(page);
  await sc.openList();
  const all = await sc.records();
  console.log('records loaded:', all.length);
  for (const r of all.filter((x) => re.test(x.companyCode) || re.test(x.companyName))) console.log(JSON.stringify(r));
});

// STS-342 follow-up (2026-11-26): the "available" figures the Subscription and Direct issue forms show after a
// subscription was issued and posted (subscribed back to 0, issued 500). Read-only: nothing is saved.
test('available figures', async ({ browser }) => {
  test.setTimeout(300_000);
  const { page } = await openAsRole(browser, 'user');
  const sp = new SubscriptionPage(page);
  await sp.openForm();
  await sp.chooseCompany(company);
  if (holder !== '-') await sp.chooseStockholder(holder);
  await sp.chooseStockType('Common');
  for (const r of await shareRecordsOf(page, company).catch(() => [])) console.log('share record:', JSON.stringify(r));
  await sp.openForm();
  await sp.chooseCompany(company);
  if (holder !== '-') await sp.chooseStockholder(holder);
  await sp.chooseStockType('Common');
  console.log('subscription form figures:', JSON.stringify(await sp.shareFigures()));
  const dp = new DirectIssuePage(page);
  await page.goto('/');
  await dp.openForm();
  await dp.chooseCompany(company);
  console.log('direct issue available Common:', JSON.stringify(await dp.available('Common')));
});

test('subscription form probe', async ({ browser }, testInfo) => {
  test.setTimeout(600_000);
  const { page } = await openAsRole(browser, 'user');
  const sp = new SubscriptionPage(page);
  const d = { company, stockType: 'Common', stockholders: [holder] } as unknown as TxData;
  const shot = (n: string) => page.screenshot({ path: testInfo.outputPath(`${n}.png`), fullPage: true });
  try {
    await sp.openForm();
    await sp.chooseCompany(company);
    console.log('company:', await sp.companyText());
    await shot('1-company');
    await sp.chooseStockholder(holder);
    await shot('2-holder');
    console.log('stock types:', await sp.stockTypeOptions());
    await sp.chooseStockType('Common');
    await sp.choose(sp.stockSource, /^Original Issue$/);
    await sp.chooseType('New');
    await sp.setShares(500, '1.00');
    console.log('total:', await sp.totalText(), 'figures:', JSON.stringify(await sp.shareFigures()));
    await sp.addPayment(0, { amount: '200.00' }, testInfo);
    await sp.attachAgreement(testInfo);
    await shot('3-filled');
    console.log('paid/balance/status:', await sp.totalPaidText(), await sp.balanceText(), await sp.paymentStatus());
  } finally {
    await shot('9-end');
    console.log((await sp.screenText()).slice(0, 3000));
  }
});
