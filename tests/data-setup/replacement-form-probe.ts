import { test, runAsUser } from '../fixtures';
import { ReplacementPage } from '../pages/ReplacementPage';
import { DirectIssuePage } from '../pages/DirectIssuePage';
import { TxData, txData } from '../helpers/transactionData';

// TEMPORARY probe (2026-11-24, E2E-005 stage 5): the Replacement form's Company code type-ahead with semantics off, then
// the source certificate list. Read-only: the form is not saved.
// Run: npx playwright test -c playwright.replacement-form-probe.config.ts --project=replacement-form-probe --no-deps

const CODE = process.env.PROBE_COMPANY ?? 'TESTCO1123214321';
const OUT = 'C:/Users/v.santos/AppData/Local/Temp/replacement-form-probe';

runAsUser();

test('replacement form probe', async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  page.on('response', async (r) => {
    if (r.request().method() === 'GET' && /companies\?|replacements\/certificates/.test(r.url())) console.log('GET', r.status(), r.url(), (await r.text().catch(() => '')).slice(0, 200));
  });
  const rp = new ReplacementPage(page);
  const snapLines = async () => (await page.locator('body').ariaSnapshot()).split('\n').filter((l) => /button|menuitem|dialog|row|group/.test(l)).join('\n');
  // PROBE_NEXT_DI=<holder>: one more Common direct issue on PROBE_COMPANY (saved + printed): which number does it get
  // after the replacement? Also lists the company's replacements.
  if (process.env.PROBE_STATUS) {
    await rp.openTransaction(process.env.PROBE_STATUS);
    await page.screenshot({ path: `${OUT}/s1-page.png` });
    console.log('statusOf:', JSON.stringify(await rp.statusOf(process.env.PROBE_STATUS)));
    console.log('--- screen text ---\n' + (await rp.screenText()).slice(0, 2500));
    return;
  }
  if (process.env.PROBE_NEXT_DI) {
    console.log('replacements:', JSON.stringify((await rp.replacements()).filter((r) => r.companyCode === CODE).map((r) => [r.id, r.stockType, r.sourceCertificateNumber, r.newCertificateNumber, r.status])));
    const made = await new DirectIssuePage(page).create(testInfo, { ...txData(), company: CODE, stockType: 'Common', otherStockType: 'Redeemable Preferred', stockholders: [process.env.PROBE_NEXT_DI] } as TxData,
      { shares: 100, stockholder: process.env.PROBE_NEXT_DI, stockType: 'Common', remarks: 'E2E-005 numbering check' });
    console.log(`next Common direct issue ${made.ref}: certificate ${made.certificate}`);
    return;
  }
  if (process.env.PROBE_PRINT) {
    const ref = process.env.PROBE_PRINT;
    await rp.openList();
    await page.screenshot({ path: `${OUT}/p1-list.png` });
    console.log('row visible:', await rp.listRow(ref).isVisible().catch(() => false));
    console.log('--- list ---\n' + (await snapLines()).slice(0, 4000));
    if (!(await rp.listRow(ref).isVisible().catch(() => false))) return;
    await rp.listRow(ref).getByRole('button', { name: 'Actions' }).click();
    await page.waitForTimeout(1500);
    await page.screenshot({ path: `${OUT}/p2-actions.png` });
    console.log('--- actions ---\n' + (await snapLines()).split('\n').filter((l) => /menuitem/.test(l)).join('\n'));
    const item = page.getByRole('menuitem', { name: /^Print certificate/i });
    if (!(await item.isVisible().catch(() => false))) return;
    await item.click();
    await page.waitForTimeout(2500);
    await page.screenshot({ path: `${OUT}/p3-print.png` });
    console.log('--- print dialog ---\n' + (await snapLines()));
    return;
  }
  await rp.openForm();
  await rp.chooseCompanyCode(CODE);
  await page.screenshot({ path: `${OUT}/4-picked.png` });
  console.log('chosen:', await rp.chosenCompanyText());
  console.log('company text:', await rp.companyText());
  console.log('--- form lines ---\n' + (await rp.formLines()).join(' | '));
  if (process.env.PROBE_SOURCE) {
    const f = (await rp.sourceCertificateField.boundingBox())!;
    console.log('source field box', JSON.stringify(f));
    await page.mouse.click(f.x + f.width / 3, f.y + f.height / 2);
    await page.waitForTimeout(2000);
    console.log('focused:', await page.evaluate(() => document.activeElement?.tagName));
    await page.screenshot({ path: `${OUT}/6-source-click.png` });
    console.log('--- after click ---\n' + (await page.locator('body').ariaSnapshot()).split('\n').filter((l) => /button|textbox|option|menuitem|listitem/.test(l)).join('\n'));
    await page.keyboard.type('1', { delay: 40 });
    await page.waitForTimeout(2000);
    console.log('focused after typing:', await page.evaluate(() => document.activeElement?.tagName));
    await page.screenshot({ path: `${OUT}/7-source-typed.png` });
    console.log('--- after typing ---\n' + (await page.locator('body').ariaSnapshot()).split('\n').filter((l) => /button|textbox|option|menuitem|listitem/.test(l)).join('\n'));
    return;
  }
  console.log('offered:', await rp.offeredSources());
  await rp.chooseSourceCertificate('1', 'Common');
  await rp.chooseReason();
  await rp.attachDocument(testInfo);
  await page.screenshot({ path: `${OUT}/5-filled.png` });
  console.log('--- form lines ---\n' + (await rp.formLines()).join(' | '));
  console.log('Replace enabled:', await rp.replaceButton.isEnabled());
  await rp.cancel();
});
