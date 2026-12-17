import fs from 'node:fs';
import { test, runAsUser } from '../fixtures';
import type { Page } from '@playwright/test';
import { CertificatePrintingPage } from '../pages/CertificatePrintingPage';
import { VoidPage } from '../pages/VoidPage';
import { ownTxData as txData, prepareTxData } from '../helpers/reusableTxData';
import { needTx } from '../helpers/transactionData';

// TEMPORARY discovery probe for TR-018 (certificate number auto-assignment): where can a printed certificate's number be
// read back now that Settings > Certificate Numbering does not update? Logs the void / redemption certificate searches.
// Run: npx playwright test -c playwright.numbering-probe.config.ts -g "<title>"

const OUT = 'C:/Users/v.santos/AppData/Local/Temp/numbering-probe';
fs.mkdirSync(OUT, { recursive: true });

runAsUser();
test.describe.configure({ timeout: 1_200_000 });
test.beforeAll(async ({ browser }) => {
  test.setTimeout(600_000);
  await prepareTxData(browser);
});

function logApi(page: Page) {
  page.on('response', async (r) => {
    const u = r.url();
    if (!/\/api\//.test(u) || /notifications|auth\/session/.test(u)) return;
    if (!/certificates|numbering|voids|redemptions/.test(u)) return;
    const req = r.request().method() !== 'GET' ? ` REQ=${(r.request().postData() ?? '').slice(0, 400)}` : '';
    console.log(`API ${r.request().method()} ${u} ${r.status()}${req} RES=${(await r.text().catch(() => '')).slice(0, 2500)}`);
  });
}

test('N1 printed numbers and where they show', async ({ page, shareEnv }, testInfo) => {
  logApi(page);
  const base = txData();
  await shareEnv.shares.create(shareEnv.data.code, { stockType: base.stockType, authorized: '1000000', par: '1' });
  await shareEnv.shares.create(shareEnv.data.code, { stockType: base.otherStockType, authorized: '1000000', par: '1' });
  const d = { ...base, company: shareEnv.data.code };
  needTx(d, { stockholders: 1 });
  console.log(`COMPANY ${d.company} ${d.stockType} / ${d.otherStockType}`);
  const cp = new CertificatePrintingPage(page);
  const c1 = (await cp.create(testInfo, d, { draft: true })).ref;
  const p1 = (await cp.create(testInfo, { ...d, stockType: d.otherStockType }, { draft: true })).ref;
  const c2 = (await cp.create(testInfo, d, { draft: true })).ref;
  const vp = new VoidPage(page);
  const voidList = async (tag: string) => {
    await vp.openForm();
    await vp.chooseCompany(d.company);
    const { names, text } = await vp.certificateList();
    console.log(`VOID LIST ${tag}: ${JSON.stringify(names)} | ${text.slice(0, 300)}`);
    await vp.cancelButton.click().catch(() => page.keyboard.press('Escape'));
    await page.waitForTimeout(1000);
  };
  await voidList('before printing');
  for (const ref of [c1, p1, c2]) {
    await cp.openPrinting();
    const { number } = await cp.print(ref);
    console.log(`PRINTED ${ref}: ${number}`);
    await voidList(`after ${ref}`);
  }
  await page.screenshot({ path: `${OUT}/N1-end.png` });
});
