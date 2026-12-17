import { Page } from '@playwright/test';
import { test } from '../fixtures';
import { runJourney } from '../e2e/framework/scenario';
import { setUpCompany, E2e } from '../e2e/framework/world';
import { issue, postedCertificate, saveTransfer } from '../e2e/framework/flows';
import { TransactionPage } from '../pages/TransactionPage';
import { DirectIssuePage } from '../pages/DirectIssuePage';
import { TransferPage } from '../pages/TransferPage';
import { SubscriptionPage } from '../pages/SubscriptionPage';
import { openAsRole } from '../helpers/roles';
import { apiGet } from '../helpers/certificateRecords';
import { gotoWithRetry, enableFlutterSemantics } from '../helpers/flutter';
import { anyDialog } from '../helpers/dialogs';
import { StockholdersPage, newStockholderData } from '../pages/MaintenancePage';
import { CompanyData } from '../pages/CompanyPage';
import { shareRecordsOf } from '../helpers/shareRecords';

// TEMPORARY discovery (2026-12-09): how Return works in Dev now, per transaction type and approval level. Direct issue
// (T1 return -> correct -> resubmit -> approve), Transfer (T1 return -> resubmit -> T1 approve -> T2 return -> resubmit),
// Subscription (T1 return). Makes its own data (fresh company + stockholders); only reads otherwise.

const log = (...a: unknown[]) => console.log('[return-probe]', ...a);
const short = (s: string, n = 1500) => s.replace(/\s+/g, ' ').slice(0, n);

async function buttons(page: Page) {
  return page.getByRole('button').evaluateAll((els) => els.map((e) => `${(e.getAttribute('aria-label') || e.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 60)}${e.getAttribute('aria-disabled') === 'true' ? ' [disabled]' : ''}`).filter((t) => t && !t.startsWith('[')));
}

/** API record (status + approvals) of a transaction as the encoder sees it. */
async function record(page: Page, ref: string, label: string) {
  const rec = await apiGet<Record<string, unknown>>(page, `transactions/${ref}`).catch((err) => ({ error: String(err).slice(0, 200) }));
  const { status, approvals, remarks, returnNote, history } = rec as Record<string, unknown>;
  log(label, ref, 'status:', status, '| remarks:', remarks, '| returnNote:', returnNote);
  log(label, ref, 'approvals:', JSON.stringify(approvals ?? null).slice(0, 1500));
  if (history) log(label, ref, 'history:', JSON.stringify(history).slice(0, 1500));
  log(label, ref, 'keys:', Object.keys(rec).join(','));
  return String(status ?? '');
}

/** The transaction page /transactions/<ref>: buttons and text. */
async function pageView(page: Page, ref: string, label: string) {
  await gotoWithRetry(page, `/transactions/${ref}`);
  await enableFlutterSemantics(page);
  await page.waitForTimeout(4000);
  log(label, ref, 'page buttons:', await buttons(page));
  log(label, ref, 'page text:', short(await new TransactionPage(page).screenText(), 2000));
}

/** Return with remarks as role; logs the reply. */
async function returnAs(e: E2e, role: 'firstApprover' | 'secondApprover', ref: string, note: string) {
  const r = (await e.approverAccounts())[role];
  const reply = await TransactionPage.reviewAs(e.browser, r, ref, 'Return', note);
  log(role, 'Return reply', ref, short(reply, 1500));
}

/** The approver's Approvals screen: For my approval / Returned by me. */
async function approverQueues(e: E2e, role: 'firstApprover' | 'secondApprover', ref: string) {
  const { page, close } = await openAsRole(e.browser, (await e.approverAccounts())[role]);
  try {
    const tp = new TransactionPage(page);
    await tp.openTransactions();
    await tp.approvalsMenu.click();
    await page.waitForTimeout(3000);
    log(role, 'Approvals tabs/buttons:', (await buttons(page)).slice(0, 25));
    const forMe = await page.getByRole('row', { name: new RegExp(ref) }).count();
    log(role, `${ref} in For my approval:`, forMe);
    const returnedTab = page.getByRole('tab', { name: /Returned by me/i }).or(page.getByRole('button', { name: /Returned by me/i })).first();
    if (await returnedTab.isVisible().catch(() => false)) {
      await returnedTab.click();
      await page.waitForTimeout(3000);
      const row = page.getByRole('row', { name: new RegExp(ref) }).first();
      log(role, `${ref} in Returned by me:`, await row.count(), (await row.count()) ? short(await row.textContent().catch(() => '') ?? '', 400) : '');
    } else log(role, 'no Returned by me tab');
    const bell = await tp.notificationsText().catch((err) => `bell error ${String(err).slice(0, 100)}`);
    log(role, 'bell lines about', ref, ':', bell.split('\n').filter((l) => l.includes(ref)).join(' | ') || short(bell, 600));
  } finally { await close(); }
}

async function encoderBell(e: E2e, ref: string) {
  const tp = new TransactionPage(e.page);
  await tp.openTransactions();
  const bell = await tp.notificationsText().catch((err) => `bell error ${String(err).slice(0, 100)}`);
  log('encoder bell about', ref, ':', short(bell.split('\n').filter((l) => l.includes(ref)).join(' | ') || bell, 800));
}

/** Submit for Approval on the transaction page; logs what was sent. */
async function resubmit(page: Page, ref: string) {
  await gotoWithRetry(page, `/transactions/${ref}`);
  await enableFlutterSemantics(page);
  await page.waitForTimeout(3000);
  const sent: string[] = [];
  const onRes = (r: import('@playwright/test').Response) => { if (r.request().method() !== 'GET' && r.url().includes('/api/')) sent.push(`${r.request().method()} ${r.url().replace(/^.*\/api/, '/api')} ${r.status()}`); };
  page.on('response', onRes);
  // Dev 2026-12-09: the page button is "Resubmit for Approval".
  const btn = page.getByRole('button', { name: /^(Re)?submit for approval/i }).first();
  if (!(await btn.isVisible({ timeout: 10_000 }).catch(() => false))) { log(ref, 'NO Submit for approval button on the page'); page.off('response', onRes); return false; }
  await btn.click();
  await page.waitForTimeout(1500);
  const confirm = anyDialog(page).getByRole('button', { name: /^(Submit|Confirm|Yes)/i }).last();
  if (await confirm.isVisible({ timeout: 2000 }).catch(() => false)) { log(ref, 'resubmit confirm dialog:', short(await anyDialog(page).last().textContent() ?? '', 300)); await confirm.click(); }
  await page.waitForTimeout(4000);
  page.off('response', onRes);
  log(ref, 'resubmit calls:', sent);
  return true;
}

// Phase 2: resubmission of the transactions phase 1 returned (DIR-000898 corrected, DIR-000899 not edited, TRF-010585,
// SUB-001310), approval after resubmission, and a 2nd-level return of the transfer.
test('Return process probe phase 2 (resubmit)', ({ browser }, testInfo) =>
  runJourney(browser, testInfo, 'RETURN-PROBE-2', async (e, j) => {
    test.setTimeout(60 * 60_000);
    const T1 = async () => (await e.approverAccounts()).firstApprover;
    await j.stage('DI corrected: resubmit, T1 approve', async () => {
      const ref = 'DIR-000898';
      await resubmit(e.page, ref);
      await record(e.page, ref, 'DI resubmitted');
      await approverQueues(e, 'firstApprover', ref);
      log(ref, 'approve reply:', short(await TransactionPage.reviewAs(e.browser, await T1(), ref, 'Approve', 'Return probe approved after correction'), 300));
      await record(e.page, ref, 'DI approved');
      await encoderBell(e, ref);
    }, { critical: false });
    await j.stage('DI not edited: resubmit', async () => {
      const ref = 'DIR-000899';
      await resubmit(e.page, ref);
      await record(e.page, ref, 'DI2 resubmitted without edit');
    }, { critical: false });
    await j.stage('TRF: resubmit, T1 approve, T2 return, resubmit', async () => {
      const ref = 'TRF-010585';
      const tp = new TransferPage(e.page);
      await resubmit(e.page, ref);
      await record(e.page, ref, 'TRF resubmitted');
      log(ref, 'T1 approve:', short(await TransactionPage.reviewAs(e.browser, await T1(), ref, 'Approve', 'Return probe T1 approves'), 200));
      await record(e.page, ref, 'TRF after T1 approve');
      await returnAs(e, 'secondApprover', ref, 'Return probe: T2 returns the transfer');
      await record(e.page, ref, 'TRF after T2 return');
      log(ref, 'TRF actions after T2 return:', await tp.rowActions(ref));
      await e.page.keyboard.press('Escape');
      await pageView(e.page, ref, 'TRF returned (T2)');
      await encoderBell(e, ref);
      await approverQueues(e, 'firstApprover', ref);
      await approverQueues(e, 'secondApprover', ref);
      if (await resubmit(e.page, ref)) await record(e.page, ref, 'TRF after resubmit 2 (T1 or T2?)');
    }, { critical: false });
    await j.stage('SUB: resubmit', async () => {
      const ref = 'SUB-001310';
      const sp = new SubscriptionPage(e.page);
      const reply = await sp.submitForApproval(ref).catch((err) => ({ status: `error ${String(err).slice(0, 200)}` }));
      log(ref, 'resubmit reply:', JSON.stringify(reply).slice(0, 300));
      log(ref, 'SUB actions after resubmit:', await sp.rowActions(ref));
    }, { critical: false });
  }));

test.skip('Return process probe (discovery)', ({ browser }, testInfo) =>
  runJourney(browser, testInfo, 'RETURN-PROBE', async (e, j) => {
    test.setTimeout(60 * 60_000);
    // 2026-12-09: a new company is not offered by the Company shares search, so reuse this morning's company (Common,
    // 20,000 authorized, 10,000 issued) and only make fresh stockholders.
    await j.stage('company (existing) + stockholders', async (s) => {
      // New stockholders are held for approval too: use E2E-009's (2026-11-26) company and stockholders.
      const recs = await shareRecordsOf(e.page, 'TESTCO1127002413').catch((err) => `error ${String(err).slice(0, 200)}`);
      log('share records TESTCO1127002413:', JSON.stringify(recs).slice(0, 600));
      const holders = ['1127002539', '1127002610'];
      s.note(`Stockholders ${holders.join(', ')}`);
      void StockholdersPage; void newStockholderData;
      e.world = { company: { code: 'TESTCO1127002413', name: 'existing' } as CompanyData, holders, holderNames: ['', ''] };
      log('holders', holders);
    });
    if (!e.world) return;
    void setUpCompany;

    // ---------------------------------------------------------------- Direct issue
    await j.stage('direct issue: T1 return, correct, resubmit, approve', async () => {
      const { ref } = await issue(e, { remarks: 'Return probe DI original remarks' }).catch((err) => { log('STACK', String((err as Error).stack).slice(0, 2000)); throw err; });
      j.state.di = ref;
      await record(e.page, ref, 'DI before');
      await returnAs(e, 'firstApprover', ref, 'Return probe: please correct the remarks');
      await record(e.page, ref, 'DI after return');
      const dp = new DirectIssuePage(e.page);
      log(ref, 'list row:', short(await dp.rowText(ref), 400));
      await dp.findInList(ref);
      await dp.listRow(ref).getByRole('button', { name: 'Actions' }).click();
      await e.page.waitForTimeout(1200);
      log(ref, 'Actions menu:', await e.page.getByRole('menuitem').evaluateAll((els) => els.map((x) => (x.getAttribute('aria-label') || x.textContent || '').trim())));
      await e.page.keyboard.press('Escape');
      await pageView(e.page, ref, 'DI returned');
      await encoderBell(e, ref);
      await approverQueues(e, 'firstApprover', ref);
      // Resubmit WITHOUT editing first: allowed?
      const saved = await dp.correct(ref, 'Return probe DI corrected remarks').catch((err) => { log('correct failed', String(err).slice(0, 300)); return null; });
      log(ref, 'correction reply status:', saved?.status, 'remarks:', saved?.remarks);
      await record(e.page, ref, 'DI after correction');
      await resubmit(e.page, ref);
      await record(e.page, ref, 'DI after resubmit');
      const reply = await TransactionPage.reviewAs(e.browser, (await e.approverAccounts()).firstApprover, ref, 'Approve', 'Return probe approved after correction');
      log(ref, 'approve reply status:', short(reply, 300));
      await record(e.page, ref, 'DI after approve');
    }, { critical: false });

    // ---------------------------------------------------------------- Direct issue: resubmit with no edit
    await j.stage('direct issue: resubmit without editing', async () => {
      const { ref } = await issue(e, { holder: 1, remarks: 'Return probe DI no-edit' });
      j.state.diNoEdit = ref;
      await returnAs(e, 'firstApprover', ref, 'Return probe: resubmit without edit test');
      await record(e.page, ref, 'DI2 after return');
      await resubmit(e.page, ref);
      await record(e.page, ref, 'DI2 after resubmit (no edit)');
    }, { critical: false });

    // ---------------------------------------------------------------- Transfer (two levels)
    await j.stage('transfer: T1 return, resubmit, T1 approve, T2 return, resubmit', async () => {
      const { certificate } = await postedCertificate(e, { remarks: 'Return probe source certificate' });
      log('source cert', certificate);
      const ref = await saveTransfer(e, certificate, 100, 1);
      j.state.trf = ref;
      const tp = new TransferPage(e.page);
      await tp.printCertificates(ref);
      await record(e.page, ref, 'TRF after print');
      await returnAs(e, 'firstApprover', ref, 'Return probe: T1 returns the transfer');
      await record(e.page, ref, 'TRF after T1 return');
      log(ref, 'TRF row:', short(await tp.rowText(ref), 400));
      log(ref, 'TRF actions:', await tp.rowActions(ref));
      await e.page.keyboard.press('Escape');
      await pageView(e.page, ref, 'TRF returned (T1)');
      await encoderBell(e, ref);
      if (await resubmit(e.page, ref)) {
        await record(e.page, ref, 'TRF after resubmit 1');
        const r1 = await TransactionPage.reviewAs(e.browser, (await e.approverAccounts()).firstApprover, ref, 'Approve', 'Return probe T1 approves');
        log(ref, 'T1 approve reply:', short(r1, 300));
        await record(e.page, ref, 'TRF after T1 approve');
        await returnAs(e, 'secondApprover', ref, 'Return probe: T2 returns the transfer');
        await record(e.page, ref, 'TRF after T2 return');
        log(ref, 'TRF actions after T2 return:', await tp.rowActions(ref));
        await e.page.keyboard.press('Escape');
        await pageView(e.page, ref, 'TRF returned (T2)');
        await encoderBell(e, ref);
        await approverQueues(e, 'firstApprover', ref);
        await approverQueues(e, 'secondApprover', ref);
        if (await resubmit(e.page, ref)) await record(e.page, ref, 'TRF after resubmit 2 (goes to T1 or T2?)');
      }
    }, { critical: false });

    // ---------------------------------------------------------------- Subscription
    await j.stage('subscription: T1 return', async () => {
      const sp = new SubscriptionPage(e.page);
      const { ref } = await sp.create(e.testInfo, e.tx(), { shares: 50, remarks: 'Return probe subscription' });
      j.state.sub = ref;
      log(ref, 'SUB actions before submit:', await sp.rowActions(ref));
      await sp.submitForApproval(ref);
      await returnAs(e, 'firstApprover', ref, 'Return probe: T1 returns the subscription');
      await sp.openList();
      log(ref, 'SUB row after return:', short(await sp.listRow(ref).textContent().catch(() => '') ?? '', 400));
      log(ref, 'SUB actions after return:', await sp.rowActions(ref));
      await encoderBell(e, ref);
    }, { critical: false });
  }));
