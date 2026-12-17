import { test, runAsUser } from '../fixtures';
import { TransferPage } from '../pages/TransferPage';
import { scrollIntoView } from '../helpers/flutter';

// TEMPORARY probe (2026-11-24, E2E-004 stage 4): what does the Transfer form's source certificate row look like after a
// certificate is picked? Read-only: the form is not saved.
// Run: npx playwright test -c playwright.transfer-form-probe.config.ts --project=transfer-form-probe --no-deps

const CODE = process.env.PROBE_COMPANY ?? 'TESTCO1124184141';
const CERT = process.env.PROBE_CERT ?? '1';
const OUT = 'C:/Users/v.santos/AppData/Local/Temp/transfer-form-probe';

runAsUser();

const HOLDER_B = process.env.PROBE_HOLDER ?? '1124184303';

test('transfer form probe', async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  const tp = new TransferPage(page);
  await tp.prepare(CODE, 'Common');
  await page.screenshot({ path: `${OUT}/1-prepared.png` });
  console.log('source rows:', await tp.sourceRows.count());
  if (process.env.PROBE_LOOK) {
    page.on('response', async (r) => { if (/certificates|transfers/.test(r.url()) && r.request().method() === 'GET') console.log('GET', r.status(), r.url(), (await r.text().catch(() => '')).slice(0, 400)); });
    const input = tp.certificateInput(0);
    await scrollIntoView(page, input);
    const b = (await input.boundingBox())!;
    await page.mouse.click(b.x + b.width / 3, b.y + b.height / 2);
    await page.keyboard.type(CERT, { delay: 40 });
    await page.waitForTimeout(3000);
    await page.screenshot({ path: `${OUT}/3-typed.png` });
    console.log('--- after typing ---\n' + (await page.locator('body').ariaSnapshot()).split('\n').filter((l) => /button|option|menuitem|listitem/.test(l) && !/Subscription|Direct issue|Redemption|Amendment|Sale|Assignment|Donation|nominee|Others/.test(l)).join('\n'));
    const dialog = (await tp.form.boundingBox())!;
    await page.mouse.click(dialog.x + dialog.width / 2, dialog.y + 50);
    await page.waitForTimeout(2000);
    await page.screenshot({ path: `${OUT}/4-clicked-away.png` });
    console.log('--- after click away ---\n' + (await page.locator('body').ariaSnapshot()).split('\n').filter((l) => /button|option|menuitem|listitem/.test(l) && !/Subscription|Direct issue|Redemption|Amendment|Sale|Assignment|Donation|nominee|Others/.test(l)).join('\n'));
    return;
  }
  console.log('source:', await tp.addSourceCertificate(0, CERT, () => 300));
  console.log('row 0:', await tp.sourceCell(0, 'Stockholder'), '|', await tp.sourceCell(0, 'Shares to transfer'), '|', await tp.sourceCell(0, 'Balance'));
  await tp.addTransferee(0, HOLDER_B, 300);
  console.log('transferee 0:', await tp.transfereeText(0));
  console.log('allocation:', (await tp.allocation()).text);
  await tp.attachDocument(testInfo);
  console.log('documents:', await tp.documentsText());
  console.log('Save enabled:', await tp.saveButton.isEnabled());
  await page.screenshot({ path: `${OUT}/2-filled.png`, fullPage: true });
  console.log('--- form aria snapshot ---');
  console.log(await tp.form.ariaSnapshot());
});
