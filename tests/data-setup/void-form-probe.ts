import fs from 'fs';
import { test, runAsUser } from '../fixtures';
import { VoidPage } from '../pages/VoidPage';
import { chosenCompany } from '../helpers/companyTypeAhead';

// TEMPORARY probe (2026-11-24, E2E-006 stage 4): the Voiding form of Transactions > Certificates > Add a transaction after
// the Dev changes of 2026-11-23/24 (company type-ahead, labels, certificate list). Read-only: Void is never clicked.
// Run: npx playwright test -c playwright.void-form-probe.config.ts --project=void-form-probe --no-deps

const CODE = process.env.PROBE_COMPANY ?? 'TESTCO1124204256';
const OUT = 'C:/Users/v.santos/AppData/Local/Temp/void-form-probe';

runAsUser();

test('void form probe', async ({ page }) => {
  test.setTimeout(300_000);
  fs.mkdirSync(OUT, { recursive: true });
  page.on('response', async (r) => {
    if (r.request().method() === 'GET' && /companies\?|voids\//.test(r.url())) console.log('GET', r.status(), r.url(), (await r.text().catch(() => '')).slice(0, 300));
  });
  const vp = new VoidPage(page);
  const snap = async (l = page.locator('body')) => (await l.ariaSnapshot().catch(() => '')).split('\n').filter((x) => /button|textbox|group|radio|menuitem|dialog|text:/.test(x)).join('\n');

  await vp.openForm();
  await page.screenshot({ path: `${OUT}/1-form.png` });
  console.log('--- form ---\n' + (await snap(vp.form)));

  await vp.chooseCompany(CODE).catch((e) => console.log('chooseCompany error:', String(e).slice(0, 300)));
  await page.screenshot({ path: `${OUT}/2-picked.png` });
  console.log('chosen:', await chosenCompany(page, vp.companyField));
  console.log('form visible:', await vp.form.isVisible().catch(() => false));
  console.log('--- form after pick ---\n' + (await snap(vp.form)));
  console.log('--- form text ---\n' + (await vp.formText()));

  // Void Option card
  const spec = page.getByRole('group', { name: /Specific document/i }).or(page.getByText(/^Specific document/i)).first();
  console.log('specific option visible:', await spec.isVisible().catch(() => false));
  if (await spec.isVisible().catch(() => false)) {
    await spec.click();
    await page.waitForTimeout(1500);
  }
  await page.screenshot({ path: `${OUT}/3-option.png` });
  console.log('--- after option ---\n' + (await snap(vp.form)));
  console.log('companyNameText:', await vp.companyNameText());
  const search = vp.form.getByRole('button', { name: /^Search Certificate/i });
  console.log('Search Certificate visible:', await search.isVisible().catch(() => false));
  if (await search.isVisible().catch(() => false)) {
    await search.click();
    await page.waitForTimeout(3000);
    await page.screenshot({ path: `${OUT}/4-cert-list.png` });
    console.log('--- cert list ---\n' + (await snap(page.getByRole('dialog').last())));
    await page.keyboard.press('Escape');
  }
  await page.waitForTimeout(800);
  if (await vp.form.isVisible().catch(() => false)) await vp.cancelButton.click().catch(() => undefined);
});
