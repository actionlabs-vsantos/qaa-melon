import { test, runAsUser } from '../fixtures';
import { RedemptionPage } from '../pages/RedemptionPage';
import { apiFetch } from '../helpers/certificateRecords';

// TEMPORARY probe (2026-11-24, E2E-007 stage 4): the Redemption form after the Dev 2026-11-23/24 changes (Company
// type-ahead, certificate suggestions, Attach File), through the page object. Read-only: cancelled, never submitted.
// Run: npx playwright test -c playwright.redemption-form-probe.config.ts --project=redemption-form-probe --no-deps

const CODE = process.env.PROBE_COMPANY ?? 'TESTCO1124222730';
const CERT = process.env.PROBE_CERT ?? '1';
const OUT = 'C:/Users/v.santos/AppData/Local/Temp/redemption-form-probe';

runAsUser();

test('redemption form probe', async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  const rp = new RedemptionPage(page);
  // PROBE_RED=<RED-n> PROBE_DI=<DIR-n>: the API records after posting (where are the balance / treasury certificates?).
  if (process.env.PROBE_RED) {
    const red = process.env.PROBE_RED;
    const di = process.env.PROBE_DI ?? '';
    for (const q of [`transactions/${red}`, `certificates?transactionId=${red}`, `certificates?transactionId=${di}`, `transactions/redemptions/${red}`,
      `certificates?companyCode=${CODE}`, `reports/redemption?companyCode=${CODE}&fromDate=1900-01-01&toDate=2026-12-31&page=0&size=50`]) {
      const res = await apiFetch(page, q);
      console.log(`--- GET ${q}: ${res.status()}\n${(await res.text().catch(() => '')).slice(0, 2500)}`);
    }
    // What the posted redemption offers: its page's buttons and the Redemption list row (Print? View?).
    await rp.openTransaction(red);
    await page.screenshot({ path: `${OUT}/7-tx-page.png`, fullPage: true });
    console.log('--- tx page buttons ---\n' + (await page.getByRole('button').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()))).filter(Boolean).join(' | '));
    console.log('--- tx page text ---\n' + (await rp.screenText()).slice(0, 2500));
    await rp.findInList(red);
    await page.screenshot({ path: `${OUT}/8-list.png` });
    console.log('--- list row ---\n' + (await rp.listRow(red).ariaSnapshot()));
    const actions = rp.listRow(red).getByRole('button', { name: /^Actions$/i });
    if (await actions.count()) {
      await actions.click();
      await page.waitForTimeout(2000);
      console.log('--- row actions ---\n' + (await page.getByRole('menuitem').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()))).join(' | '));
    }
    return;
  }
  if (process.env.PROBE_STATUS) {
    console.log('statusOf:', await rp.statusOf(process.env.PROBE_STATUS));
    await page.screenshot({ path: `${OUT}/s-page.png` });
    return;
  }
  await rp.prepare(CODE, 'Redeemable Preferred', 'Reissuable');
  console.log('company text:', await rp.companyText());
  const r = await rp.addCertificateToRedeem(0, CERT, () => 200, '50.00');
  console.log('held / redeemed:', JSON.stringify(r));
  await rp.attachBoardResolution(testInfo);
  await page.screenshot({ path: `${OUT}/6-filled.png` });
  console.log('--- form lines ---\n' + (await rp.formLines()).join(' | '));
  console.log('Submit enabled:', await rp.submitButton.isEnabled());
  await rp.cancel().catch(() => undefined);
});
