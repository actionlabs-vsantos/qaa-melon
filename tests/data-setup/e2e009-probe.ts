import { Page } from '@playwright/test';
import { test } from '../fixtures';
import { runJourney } from '../e2e/framework/scenario';
import { setUpCompany } from '../e2e/framework/world';
import { issue } from '../e2e/framework/flows';
import { TransactionPage } from '../pages/TransactionPage';
import { DirectIssuePage } from '../pages/DirectIssuePage';
import { openAsRole } from '../helpers/roles';
import { apiGet } from '../helpers/certificateRecords';
import { gotoWithRetry, enableFlutterSemantics, typeInto } from '../helpers/flutter';
import { anyDialog } from '../helpers/dialogs';
import { STORAGE_STATE } from '../../playwright.config';
import { routeGstatic } from '../helpers/gstatic';

// TEMPORARY discovery for E2E-009 (2026-11-24): how Return / Reject behave in the Review dialog now, what a returned /
// rejected direct issue offers afterwards (status, Actions, page buttons, API record, bell), and SoD for the Admin account.
// Makes its own data (fresh company + stockholders); only reads otherwise.

const log = (...a: unknown[]) => console.log('[probe]', ...a);
async function buttons(page: Page, scope = page.locator('body')) {
  return scope.getByRole('button').evaluateAll((els) => els.map((e) => `${(e.getAttribute('aria-label') || e.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 80)}${e.getAttribute('aria-disabled') === 'true' ? ' [disabled]' : ''}`).filter((t) => t && !t.startsWith('[')));
}
async function textboxes(page: Page) {
  return page.getByRole('textbox').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') || (e as HTMLInputElement).placeholder || '?'));
}
async function screen(page: Page) { return new TransactionPage(page).screenText(); }

async function reviewProbe(e: { browser: import('@playwright/test').Browser }, role: Parameters<typeof openAsRole>[1], ref: string, action: 'Return' | 'Reject', remarks: string, shot: string, testInfo: import('@playwright/test').TestInfo) {
  const { page, close } = await openAsRole(e.browser, role);
  try {
    const tp = new TransactionPage(page);
    await tp.openTransactions();
    await tp.openApproval(ref);
    log(action, 'review dialog visible:', await tp.reviewDialog.isVisible().catch(() => false));
    log(action, 'buttons before:', await buttons(page));
    log(action, 'textboxes before:', await textboxes(page));
    const btn = (await tp.reviewDialog.isVisible().catch(() => false) ? tp.reviewDialog : page).getByRole('button', { name: new RegExp(`^${action}`, 'i') }).last();
    log(action, 'button name:', await btn.getAttribute('aria-label').catch(() => null), 'enabled:', await btn.isEnabled().catch(() => null));
    const responses: string[] = [];
    page.on('response', (r) => { if (r.request().method() !== 'GET' && r.url().includes('/api/')) responses.push(`${r.request().method()} ${r.url()} ${r.status()}`); });
    await btn.click();
    await page.waitForTimeout(2500);
    await page.screenshot({ path: testInfo.outputPath(`${shot}-after-click.png`) });
    log(action, 'dialogs after click:', await anyDialog(page).count(), 'responses:', responses);
    log(action, 'buttons after click:', await buttons(page));
    log(action, 'textboxes after click:', await textboxes(page));
    log(action, 'screen after click:\n', (await screen(page)).slice(0, 1500));
    // Type the remarks in the last textbox shown (second dialog, else the Comments box) and confirm.
    const box = page.getByRole('textbox').last();
    await typeInto(page, box, remarks);
    await page.waitForTimeout(800);
    log(action, 'buttons after remarks:', await buttons(page));
    const confirm = page.getByRole('button', { name: new RegExp(`^(Confirm|${action}|Yes|Submit)`, 'i') }).last();
    log(action, 'confirm:', await confirm.getAttribute('aria-label').catch(() => null), 'enabled:', await confirm.isEnabled().catch(() => null));
    if (!responses.length) await confirm.click().catch((err) => log('confirm click failed', String(err).slice(0, 200)));
    await page.waitForTimeout(4000);
    await page.screenshot({ path: testInfo.outputPath(`${shot}-after-confirm.png`) });
    log(action, 'responses after confirm:', responses);
    log(action, 'buttons after confirm:', await buttons(page));
    log(action, 'screen after confirm:\n', (await screen(page)).slice(0, 1200));
  } finally { await close(); }
}

async function encoderView(page: Page, ref: string, shot: string, testInfo: import('@playwright/test').TestInfo) {
  const rec = await apiGet<Record<string, unknown>>(page, `transactions/${ref}`);
  log(ref, 'API record:', JSON.stringify(rec).slice(0, 2500));
  const dp = new DirectIssuePage(page);
  await dp.findInList(ref);
  log(ref, 'list row:', await dp.rowText(ref));
  await dp.findInList(ref);
  await dp.listRow(ref).getByRole('button', { name: 'Actions' }).click();
  await page.getByRole('menuitem', { name: 'View' }).waitFor({ timeout: 5000 }).catch(() => undefined);
  await page.waitForTimeout(800);
  log(ref, 'Actions menu:', await page.getByRole('menuitem').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim())));
  await page.keyboard.press('Escape');
  await gotoWithRetry(page, `/transactions/${ref}`);
  await enableFlutterSemantics(page);
  await page.waitForTimeout(4000);
  await page.screenshot({ path: testInfo.outputPath(`${shot}-page.png`), fullPage: true });
  log(ref, 'page buttons:', await buttons(page));
  log(ref, 'page screen:\n', (await screen(page)).slice(0, 2000));
  const tp = new TransactionPage(page);
  await tp.openTransactions();
  const bell = await tp.notificationsText();
  log(ref, 'bell (all):\n', bell.slice(0, 2500));
}

test('E2E-009 probe (discovery)', ({ browser }, testInfo) =>
  runJourney(browser, testInfo, 'E2E-009-PROBE', async (e, j) => {
    test.setTimeout(30 * 60_000);
    await j.stage('company', (s) => setUpCompany(e, s, { label: 'E2E-009 probe' }));
    await j.stage('return', async () => {
      const { ref } = await issue(e, { remarks: 'E2E-009 probe to be returned' });
      log('returned ref', ref);
      j.state.returned = ref;
      await reviewProbe(e, (await e.approverAccounts()).firstApprover, ref, 'Return', 'E2E-009 probe: please correct the remarks', 'return', testInfo);
      await encoderView(e.page, ref, 'returned', testInfo);
    }, { critical: false });
    await j.stage('reject', async () => {
      const { ref } = await issue(e, { holder: 1, remarks: 'E2E-009 probe to be rejected' });
      log('rejected ref', ref);
      j.state.rejected = ref;
      await reviewProbe(e, (await e.approverAccounts()).firstApprover, ref, 'Reject', 'E2E-009 probe: not supported', 'reject', testInfo);
      await encoderView(e.page, ref, 'rejected', testInfo);
    }, { critical: false });
    await j.stage('firstApprover bell', async () => {
      log('TL bell:\n', (await TransactionPage.notificationsOf(e.browser, (await e.approverAccounts()).firstApprover)).slice(0, 2500));
    }, { critical: false });
    await j.stage('sod', async () => {
      const context = await e.browser.newContext({ storageState: STORAGE_STATE });
      await routeGstatic(context);
      try {
        const page = await context.newPage();
        const dp = new DirectIssuePage(page);
        const { ref } = await dp.create(e.testInfo, e.tx(), { shares: 10, stockholder: e.need().holders[0], remarks: 'E2E-009 probe own transaction (SoD)' });
        log('sod ref', ref);
        j.state.own = ref;
        await dp.openTransactions();
        await dp.openApproval(ref).catch((err) => log('openApproval failed', String(err).slice(0, 300)));
        await page.waitForTimeout(2000);
        await page.screenshot({ path: testInfo.outputPath('sod.png') });
        log('sod buttons:', await buttons(page));
        log('sod screen:\n', (await screen(page)).slice(0, 1500));
        const approve = page.getByRole('button', { name: /^(Approve|Endorse)/ }).last();
        await approve.hover().catch(() => undefined);
        await page.waitForTimeout(1500);
        log('sod tooltip screen:\n', (await screen(page)).slice(0, 600));
      } finally { await context.close(); }
    }, { critical: false });
  }));
