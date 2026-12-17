import { test, expect, runAsUser } from './fixtures';
import { SubscriptionPage } from './pages/SubscriptionPage';
import { DirectIssuePage } from './pages/DirectIssuePage';
import { RecordPaymentPage } from './pages/RecordPaymentPage';
import { AuditTrailPage } from './pages/AuditTrailPage';
import { TxData, txData as envTxData } from './helpers/transactionData';
import type { Page, TestInfo } from '@playwright/test';

// Test titles must start with the test case ID from the dashboard so it can map results.
// Certificate Issuance Validation (user story STS-41, cases TC-795..TC-801): no stock certificate is issued / printed for
// shares that are not fully paid. How Dev works (probe tests/data-setup/issuance-validation-probe.ts, 2026-11-07):
// - A not fully paid subscription offers View / Edit / Record payment only on the Transactions list (no printing).
// - A subscription gets its certificate through a Direct issue with Issuance kind "Fully paid subscription"; its Source
//   subscription (GET /transactions/direct-issues/fully-paid-subscriptions) lists fully paid subscriptions only, and the
//   chosen source fills the issuance line. Since Dev 2026-11-24 only approved ones: a fully paid subscription is
//   submitted for approval and approved by the Team Leader first (tester 2026-11-26).
// - The server rejects a not fully paid source: 409 direct_issue:source_not_fully_paid "Source subscription <id> is not
//   fully paid." (red banner on the form).
// Each case creates its own not fully paid subscription with the subscription test data of subscription.spec.ts
// (1,000 shares at 1.00 with an initial payment of 250.00, balance 750.00). Runs as the User role (STO).

runAsUser();
test.beforeEach(() => test.setTimeout(300_000));

const COMPANY = '1026260850';
const STOCKHOLDER = '1019165647';
const SOURCE_NOT_FULLY_PAID = /is not fully paid/i;
/** The STS-41 validation: only fully paid shares / subscriptions can be issued a certificate (wording not given in Jira). */
const ONLY_FULLY_PAID = /only fully paid|no fully paid subscriptions? match|not fully paid/i;

function txData(): TxData {
  const d = envTxData();
  return { ...d, company: COMPANY, singleTypeCompany: COMPANY, stockholders: [STOCKHOLDER], stockType: 'Common' };
}

interface Subscription { ref: string; id: number; no: string }

/** A submitted not fully paid subscription (1,000 shares at 1.00, initial payment 250.00): reference no., id and subscription no. */
async function notFullyPaid(page: Page, testInfo: TestInfo): Promise<Subscription> {
  const saved = page.waitForResponse((r) => r.request().method() === 'POST' && /\/api\/subscriptions$/.test(r.url()), { timeout: 120_000 });
  const { ref } = await new SubscriptionPage(page).create(testInfo, txData(), { shares: 1000, price: '1.00', paid: 250 });
  const body = await (await saved).json();
  return { ref, id: Number(body.id), no: String(body.subscriptionNumber) };
}

/** Direct issue form with the company and Issuance kind Fully paid subscription chosen; the sources the API offers. */
async function fullyPaidKind(page: Page) {
  const di = new DirectIssuePage(page);
  await di.openForm();
  await di.chooseCompany(COMPANY);
  const sources = (await di.chooseKind('Fully Paid Subscription')) as { journalId: number; refNumber: string; subscriptionNumber: string }[];
  return { di, sources };
}

const optionNos = (options: string[]) => options.map((o) => o.split('·')[0].trim());

/** Saves a Fully paid subscription direct issue whose source is swapped (in the save request) for the subscription id. */
async function saveWithSource(page: Page, testInfo: TestInfo, id: number) {
  const { di, sources } = await fullyPaidKind(page);
  await di.chooseSourceSubscription(COMPANY, sources);
  await di.fillIssuanceDates();
  await di.attachDocument(testInfo);
  await page.route(/\/api\/transactions\/direct-issues$/, async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    const body = JSON.parse(route.request().postData() ?? '{}');
    await route.continue({ postData: JSON.stringify({ ...body, sourceSubscriptionId: id }) });
  });
  const res = await di.submitAndCapture();
  await page.unroute(/\/api\/transactions\/direct-issues$/);
  return { di, res, reply: (await res?.text().catch(() => '')) ?? '' };
}

test.describe('Not fully paid shares', () => {
  test('TC-795 Verify a not fully paid subscription offers no certificate issuance or printing', async ({ page }, testInfo) => {
    const { ref } = await notFullyPaid(page, testInfo);
    const sub = new SubscriptionPage(page);
    const listed = page.waitForResponse((r) => /\/api\/subscriptions\?/.test(r.url()), { timeout: 30_000 }).then((r) => r.json(), () => null);
    await sub.openList();
    const row = (await listed)?.content?.find((s: { refNumber: string }) => s.refNumber === ref);
    expect.soft(await sub.rowText(ref), 'Payment status Not fully paid').toMatch(/NOT FULLY PAID/i);
    expect.soft(row?.certificateNumber ?? null, 'no certificate number').toBeNull();
    expect.soft(row?.readyToPrint, 'not ready to print').not.toBe(true);
    await sub.listRow(ref).getByRole('button', { name: 'Actions' }).click();
    await page.waitForTimeout(800);
    const actions = await page.getByRole('menuitem').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()));
    await page.keyboard.press('Escape');
    expect(actions.filter((a) => /print|issue|certificate/i.test(a)), `no certificate issuance / printing action (Actions: ${actions.join(', ')})`).toEqual([]);
  });

  test('TC-796 Verify a not fully paid subscription is not offered for certificate issuance in Direct issue', async ({ page }, testInfo) => {
    const s = await notFullyPaid(page, testInfo);
    const { di, sources } = await fullyPaidKind(page);
    expect.soft(sources.map((x) => x.refNumber), 'the API offers fully paid subscriptions only').not.toContain(s.ref);
    const options = await di.openSourceOptions();
    expect.soft(options.length, 'the company\'s fully paid subscriptions are listed').toBeGreaterThan(0);
    expect(optionNos(options), `subscription no. ${s.no} (${s.ref}) is not offered`).not.toContain(s.no);
  });

  test('TC-797 Verify a validation message is shown when looking for a not fully paid subscription to issue its certificate', async ({ page }, testInfo) => {
    const s = await notFullyPaid(page, testInfo);
    const { di } = await fullyPaidKind(page);
    const options = await di.openSourceOptions(s.no);
    await expect.soft(di.sourceField, `${s.no} is typed in Source subscription`).toHaveAccessibleName(/Select a fully paid subscription/);
    expect.soft(await page.locator('input:focus, textarea:focus').inputValue().catch(() => ''), `${s.no} is typed in Source subscription`).toBe(s.no);
    expect.soft(optionNos(options), `subscription no. ${s.no} is not offered`).not.toContain(s.no);
    await expect(page.getByText(ONLY_FULLY_PAID).first(), `a validation that only fully paid shares are available for certificate issuance / printing after typing ${s.no} (offered instead: ${options.length} fully paid subscriptions, the list is not filtered by the typed text)`).toBeVisible({ timeout: 5000 });
  });

  test('TC-798 Verify a Fully paid subscription direct issue cannot be saved without a fully paid source subscription', async ({ page }) => {
    const { di } = await fullyPaidKind(page);
    await expect.soft(di.form.getByText('Select a fully paid subscription before adding issuances.'), 'the Issuances hint').toBeVisible();
    await expect.soft(di.addIssuanceButton, 'Add another issuance is disabled').toBeDisabled();
    await di.expectNotSubmitted('no Source subscription');
    await expect(di.form.getByText(/^Choose a fully paid subscription$/).first(), 'the Source subscription message').toBeVisible();
  });

  test('TC-799 Verify the system hard-blocks certificate issuance for a not fully paid subscription', async ({ page }, testInfo) => {
    const s = await notFullyPaid(page, testInfo);
    const { di, res, reply } = await saveWithSource(page, testInfo, s.id);
    expect(res, 'the save request was sent').not.toBeNull();
    expect.soft(res!.status(), `the server rejects the not fully paid source (reply: ${reply.slice(0, 200)})`).toBeGreaterThanOrEqual(400);
    expect.soft(reply, 'the reply says the source is not fully paid').toMatch(SOURCE_NOT_FULLY_PAID);
    await expect.soft(page.getByText(SOURCE_NOT_FULLY_PAID).first(), 'the message is shown on the form').toBeVisible();
    await expect(di.formTitle, 'the form stays open (nothing saved)').toBeVisible();
    expect(reply, 'no direct issue reference / certificate number is given').not.toMatch(/DIR-\d+|"number"\s*:/);
  });
});

test.describe('Fully paid', () => {
  test('TC-800 Verify a subscription becomes available for certificate issuance once fully paid and approved', async ({ page, browser }, testInfo) => {
    const s = await notFullyPaid(page, testInfo);
    let { di } = await fullyPaidKind(page);
    expect.soft(optionNos(await di.openSourceOptions()), 'not offered while not fully paid').not.toContain(s.no);
    await page.keyboard.press('Escape');
    const rp = new RecordPaymentPage(page);
    await rp.openPayments(s.ref);
    await rp.record({ amount: '750.00' });
    expect(rp.data.fullyPaid, 'the subscription is Fully paid').toBe(true);
    // Tester 2026-11-26: fully paid is not enough; it is offered once submitted for approval and approved (1st level).
    expect.soft(await new DirectIssuePage(page).offersSource(COMPANY, s.ref), 'not offered while fully paid but not approved').toBe(false);
    await new SubscriptionPage(page).submitAndApprove(browser, s.ref);
    let sources: { refNumber: string }[];
    ({ di, sources } = await fullyPaidKind(page));
    expect.soft(sources.map((x) => x.refNumber), 'the API offers the fully paid subscription').toContain(s.ref);
    expect(optionNos(await di.openSourceOptions()), `subscription no. ${s.no} is offered once fully paid`).toContain(s.no);
    await di.chooseSourceSubscription(COMPANY, sources, s.no);
    const line = (await di.screenText()).replace(/\s+/g, ' ');
    expect.soft(line, 'the issuance line has the stockholder').toContain(STOCKHOLDER);
    expect(line, 'the issuance line has 1,000 shares').toMatch(/Common 1(\.00)? 1,?000\b/);
  });
});

test.describe('Blocked attempt log', () => {
  test('TC-801 Verify a blocked certificate issuance attempt is logged', async ({ page }, testInfo) => {
    const s = await notFullyPaid(page, testInfo);
    const audit = new AuditTrailPage(page);
    const { di, res } = await saveWithSource(page, testInfo, s.id);
    // From the Save click on: the form's own uploads etc. come before it.
    const from = Date.now() - 20_000;
    expect(res?.status(), 'the attempt is blocked').toBeGreaterThanOrEqual(400);
    await expect(di.formTitle).toBeVisible();
    await page.waitForTimeout(3000);
    const { items } = await audit.entries('', 'User', 100);
    const recent = items.filter((e) => Date.parse(e.timestamp) >= from && !/^nav\./.test(e.action));
    const listing = recent.map((e) => `${e.timestamp} ${e.action} ${e.entityRef} ${e.outcome}`).join('; ') || 'none';
    // The blocked attempt: an entry that is not a success and names the direct issue or the subscription.
    const blockedEntry = recent.find((e) => e.outcome !== 'SUCCESS' && new RegExp(`${s.id}|${s.ref}|direct.?issue|fully.?paid`, 'i').test(JSON.stringify(e)));
    expect(blockedEntry, `an audit entry (not SUCCESS) for the blocked attempt; entries in the 20 s up to it: ${listing}`).toBeTruthy();
  });
});
