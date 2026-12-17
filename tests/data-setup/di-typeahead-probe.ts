import { test, runAsUser } from '../fixtures';
import { TransferPage } from '../pages/TransferPage';

// TEMPORARY probe (2026-11-23): does the Transfer form's Company type-ahead still work (the Direct issue one stopped
// showing its suggestions with Flutter semantics on)? Read-only: the form is not saved.
// Run: npx playwright test -c playwright.di-typeahead-probe.config.ts --project=di-typeahead-probe --no-deps

const CODE = process.env.PROBE_COMPANY ?? 'TESTCO1123184321';

runAsUser();

test('transfer chooseCompany probe', async ({ page }) => {
  test.setTimeout(300_000);
  const tp = new TransferPage(page);
  await tp.openForm();
  const t0 = Date.now();
  await tp.chooseCompany(CODE).then(() => console.log(`transfer company OK in ${Date.now() - t0} ms`), (e) => console.log(`transfer company FAILED: ${String(e).split('\n')[0]}`));
  console.log((await page.locator('body').ariaSnapshot()).split('\n').filter((l) => /textbox/.test(l)).join('\n'));
  await page.screenshot({ path: 'C:/Users/v.santos/AppData/Local/Temp/di-typeahead-probe/transfer-company.png' });
});
