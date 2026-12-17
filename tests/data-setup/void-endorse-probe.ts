import fs from 'fs';
import { test } from '../fixtures';
import { TransactionPage } from '../pages/TransactionPage';
import { openAsRole } from '../helpers/roles';
import { anyDialog } from '../helpers/dialogs';

// TEMPORARY probe (2026-11-24, E2E-006 stage 5): the Team Leader endorses a void from Approvals > Review. Logs the
// "Endorse Transaction" remarks dialog and every non-GET request. Acts on the probe's own void (PROBE_VOID).
// Run: npx playwright test -c playwright.void-form-probe.config.ts --project=void-form-probe --no-deps -g "endorse"

const REF = process.env.PROBE_VOID ?? 'VOID-000192';
const OUT = 'C:/Users/v.santos/AppData/Local/Temp/void-form-probe';

test('void endorse probe', async ({ browser }) => {
  test.setTimeout(300_000);
  fs.mkdirSync(OUT, { recursive: true });
  const { page, close } = await openAsRole(browser, 'firstApprover');
  try {
    page.on('request', (r) => { if (r.method() !== 'GET') console.log('REQ', r.method(), r.url(), (r.postData() ?? '').slice(0, 300)); });
    page.on('response', async (r) => { if (r.request().method() !== 'GET') console.log('RES', r.status(), r.url(), (await r.text().catch(() => '')).slice(0, 300)); });
    const tp = new TransactionPage(page);
    await tp.openTransactions();
    if (process.env.PROBE_REVIEW) {
      const reply = await tp.review(REF, 'Approve', 'Endorsed in the void probe');
      console.log('REVIEW reply:', reply.slice(0, 600));
      return;
    }
    await tp.openApproval(REF);
    console.log('review dialog visible:', await tp.reviewDialog.isVisible().catch(() => false));
    console.log('dialogs before:', await anyDialog(page).count());
    await tp.reviewDialog.getByRole('button', { name: /^(Approve|Endorse)/i }).last().click();
    await page.waitForTimeout(2500);
    console.log('dialogs after:', await anyDialog(page).count());
    await page.screenshot({ path: `${OUT}/e1-endorse.png` });
    const snap = (await page.locator('body').ariaSnapshot()).split('\n');
    const i = snap.findIndex((l) => /Endorse Transaction|Mandatory remarks/.test(l));
    console.log('--- around remarks dialog ---\n' + snap.slice(Math.max(0, i - 8), i + 20).join('\n'));
    console.log('--- all dialogs / buttons ---\n' + snap.filter((l) => /dialog|button "(Endorse|Cancel|Approve)|textbox/.test(l)).join('\n'));
    if (process.env.PROBE_CONFIRM) {
      const confirm = anyDialog(page).last().getByRole('button', { name: /^Endorse/i }).last();
      console.log('confirm visible/enabled:', await confirm.isVisible().catch(() => false), await confirm.isEnabled().catch(() => false));
      await confirm.click();
      await page.waitForTimeout(5000);
      await page.screenshot({ path: `${OUT}/e2-after.png` });
      console.log('dialogs at end:', await anyDialog(page).count());
    }
  } finally {
    await close();
  }
});
