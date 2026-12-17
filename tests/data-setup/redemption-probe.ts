import { test } from '@playwright/test';
import { SubscriptionPage } from '../pages/SubscriptionPage';
import { USER_STATE, openAsRole } from '../helpers/roles';
import { escapeRe } from '../pages/TransactionPage';
import { scrollIntoView } from '../helpers/flutter';
import { DirectIssuePage } from '../pages/DirectIssuePage';
import { StockholdersPage, keepStockholder, newStockholderData } from '../pages/MaintenancePage';

// TEMPORARY probe: maps the Dev Redemption form with the redemption test data (delete once RedemptionPage matches Dev).
// It fills the form but never clicks Add, so the certificates stay unredeemed.

test.use({ storageState: process.env.PROBE_STATE || USER_STATE });

test('map the rebuilt Redemption form', async ({ page }) => {
  // Read-only: fills the common details step by step and dumps the form; never submits.
  test.setTimeout(300_000);
  const dir = 'C:/Users/v.santos/AppData/Local/Temp/redemption-map';
  let n = 0;
  page.on('response', async (r) => {
    if (/\/api\//.test(r.url()) && !/notifications|auth\/session/.test(r.url())) console.log(`API ${r.request().method()} ${r.url()} ${r.status()} ${(await r.text().catch(() => '')).slice(0, 600)}`);
  });
  const sp = new SubscriptionPage(page);
  const dump = async (name: string) => {
    await page.screenshot({ path: `${dir}/${++n}-${name}.png`, fullPage: true });
    console.log(`----- ${n}-${name}\n${await page.locator('body').ariaSnapshot().catch((e) => String(e))}`);
  };
  const step = async (name: string, fn: () => Promise<unknown>) => {
    try { const r = await fn(); if (r !== undefined) console.log(`RESULT ${name}: ${JSON.stringify(r)}`); } catch (e) { console.log(`STEP FAILED ${name}: ${String(e).slice(0, 300)}`); }
    await page.waitForTimeout(1500);
    await dump(name);
  };
  await sp.openCompanyTransaction();
  await dump('company-transaction');
  await step('redemption', () => sp.typeOption('Redemption').click());
  for (let i = 0; i < 4; i++) await step(`scroll-${i}`, async () => {
    const b = await sp.form.boundingBox();
    if (b) await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.wheel(0, 500);
  });
  await step('company', () => sp.chooseCompany(process.env.PROBE_COMPANY || 'TESTCO1028143328'));
  await step('stock type options', () => sp.optionsOf(sp.form.getByRole('button', { name: /stock type/i }).first()));
  await step('stock type', () => sp.chooseStockType(process.env.PROBE_STOCK_TYPE || 'Redeemable Preferred'));
});

test('submit a redemption with the new page object', async ({ page }, testInfo) => {
  // Submits ONE redemption (PROBE_NO_TREASURY=1: on the no-treasury company) and dumps what follows.
  test.setTimeout(400_000);
  const dir = 'C:/Users/v.santos/AppData/Local/Temp/redemption-map';
  const { RedemptionPage, redemptionData, spareCertificate, markUsed, partialOf } = await import('../pages/RedemptionPage');
  page.on('response', async (r) => {
    if (/\/api\//.test(r.url()) && r.request().method() !== 'GET') console.log(`API ${r.request().method()} ${r.url()} ${r.status()} ${(await r.text().catch(() => '')).slice(0, 2500)}`);
  });
  const d = redemptionData();
  console.log(`DATA ${JSON.stringify(d)}`);
  const noTreasury = !!process.env.PROBE_NO_TREASURY;
  const company = noTreasury ? d.noTreasuryCompany : d.company;
  const cert = noTreasury ? d.noTreasuryCertificate : spareCertificate(d);
  const rp = new RedemptionPage(page);
  await rp.prepare(company, d.stockType, 'Reissuable');
  console.log(`COMPANY ${await rp.companyText()} PAR ${await rp.parValueText()} DATE ${await rp.transactionDateText()}`);
  const r = await rp.addCertificateToRedeem(0, cert, partialOf);
  console.log(`ROW ${JSON.stringify(r)} stockholder=${await rp.cell(0, 'Stockholder')} amount=${await rp.cell(0, 'Amount')} summary=${await rp.certificateSummary()}`);
  console.log(`AFTER POSTING\n${await rp.afterPostingText()}`);
  console.log(`TOTALS ${JSON.stringify(await rp.shareTotals())}`);
  await rp.attachBoardResolution(testInfo);
  console.log(`DOCS ${await rp.documentsText()}`);
  console.log(`LINES\n${(await rp.formLines()).join('\n')}`);
  await page.screenshot({ path: `${dir}/50-before-submit.png` });
  const res = await rp.submitAndCapture(20_000);
  const body = res ? await res.text() : 'no request';
  console.log(`SUBMIT ${res?.status()} ${body.slice(0, 3000)}`);
  const ref = body.match(/RED-\d+/)?.[0];
  if (ref) markUsed(company, d.stockType, cert, ref, `probe submit (${noTreasury ? 'no-treasury company' : 'Reissuable partial'})`);
  await page.waitForTimeout(4000);
  await page.screenshot({ path: `${dir}/51-after-submit.png` });
  console.log(`URL ${page.url()}\nSCREEN\n${(await page.locator('body').ariaSnapshot()).slice(0, 4000)}`);
  if (!ref) return;
  const sp = new SubscriptionPage(page);
  await sp.openList();
  const tab = page.getByRole('button', { name: /^Redemption/ }).first();
  if (await tab.isVisible().catch(() => false)) { await tab.click(); await page.waitForTimeout(2500); }
  await page.screenshot({ path: `${dir}/52-list.png` });
  const row = page.getByRole('row', { name: new RegExp(ref) });
  console.log(`LIST row: ${await row.first().getAttribute('aria-label').catch(() => 'not found')} ${await row.first().innerText().catch(() => '')}`);
  console.log(`LIST\n${(await page.locator('body').ariaSnapshot()).slice(0, 3000)}`);
  if (await row.count()) {
    await row.first().getByRole('button', { name: 'Actions' }).click();
    await page.getByRole('menuitem', { name: 'View' }).waitFor({ timeout: 8000 }).catch(() => undefined);
    await page.waitForTimeout(800);
    console.log(`ACTIONS ${JSON.stringify(await page.getByRole('menuitem').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') || e.textContent)))}`);
    await page.keyboard.press('Escape');
  }
  await page.goto(`${process.env.BASE_URL?.replace(/\/$/, '')}/transactions/${ref}`).catch(() => undefined);
  const { enableFlutterSemantics } = await import('../helpers/flutter');
  await enableFlutterSemantics(page);
  await page.waitForTimeout(5000);
  await page.screenshot({ path: `${dir}/53-transaction-page.png` });
  console.log(`TX PAGE\n${(await page.locator('body').ariaSnapshot()).slice(0, 4000)}`);
});

test('restore the treasury stockholder name', async ({ page }) => {
  // TC-488 (certificate-printing.spec.ts) renamed 1028175541 on 2026-10-30; Dev finds the treasury stockholder by name.
  test.setTimeout(300_000);
  const code = process.env.TREASURY_CODE || '1028175541';
  const name = process.env.TREASURY_NAME || 'Bayside Trading Corp 28143328 (TREASURY)';
  const sp = new StockholdersPage(page);
  await sp.openTab();
  await sp.search(code);
  await page.waitForTimeout(2500);
  await sp.rowAction(code, 'Edit');
  await sp.fillForm({ name });
  await sp.save();
  await sp.search(code);
  await page.waitForTimeout(2500);
  console.log(`ROW NOW: ${await sp.row(code).first().innerText().catch((e) => String(e))}`);
});

test('second certificate row suggestions', async ({ page }) => {
  test.setTimeout(300_000);
  const dir = 'C:/Users/v.santos/AppData/Local/Temp/redemption-map';
  const { RedemptionPage, partialOf } = await import('../pages/RedemptionPage');
  page.on('response', async (r) => { if (/redemptions\/certificates/.test(r.url())) console.log(`API ${r.url()} ${r.status()} ${(await r.text().catch(() => '')).slice(0, 200)}`); });
  const rp = new RedemptionPage(page);
  await rp.prepare('TESTCO1028143328', 'Redeemable Preferred');
  await rp.addCertificateToRedeem(0, '1', partialOf);
  await rp.addCertificate();
  await rp.type(rp.certificateInput(1), '2', false);
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${dir}/90-row2-typed.png` });
  console.log(`BUTTONS typed: ${JSON.stringify(await page.getByRole('button').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') || e.textContent)))}`);
  await rp.blur();
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${dir}/91-row2-blur.png` });
  console.log(`BUTTONS blur: ${JSON.stringify(await page.getByRole('button').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') || e.textContent)))}`);
});

test('look at the results of a posted redemption', async ({ page }) => {
  test.setTimeout(300_000);
  const dir = 'C:/Users/v.santos/AppData/Local/Temp/redemption-map';
  const company = process.env.PROBE_COMPANY || 'TESTCO1028143328';
  const { ShareClassesPage } = await import('../pages/MaintenancePage');
  const sc = new ShareClassesPage(page);
  await sc.openList();
  console.log(`SHARE RECORDS ${JSON.stringify((await sc.records()).filter((r) => r.companyCode === company))}`);
  page.on('response', async (r) => { if (/\/api\//.test(r.url()) && !/notifications|auth\/session|stocktypes$/.test(r.url())) console.log(`API ${r.request().method()} ${r.url()} ${r.status()} ${(await r.text().catch(() => '')).slice(0, 3000)}`); });
  const sp = new SubscriptionPage(page);
  await sp.openTransactions();
  await page.getByRole('button', { name: 'Certificates', exact: true }).first().click();
  await page.waitForTimeout(2500);
  console.log(`CERT TAB\n${(await page.locator('body').ariaSnapshot()).slice(0, 2500)}`);
  const box = page.getByRole('textbox').first();
  await sp.type(box, company, false);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(1500);
  const search = page.getByRole('button', { name: 'Search', exact: true });
  if (await search.isVisible().catch(() => false)) await search.click();
  await page.waitForTimeout(4000);
  await page.screenshot({ path: `${dir}/80-certificates.png`, fullPage: true });
  console.log(`CERTS\n${(await page.locator('body').ariaSnapshot()).slice(0, 8000)}`);
});

test('take a submitted redemption through approval', async ({ page, browser }) => {
  test.setTimeout(600_000);
  const dir = 'C:/Users/v.santos/AppData/Local/Temp/redemption-map';
  const ref = process.env.PROBE_REF || 'RED-000006';
  const { gotoWithRetry, enableFlutterSemantics } = await import('../helpers/flutter');
  const { TransactionPage } = await import('../pages/TransactionPage');
  const strip = (s: string) => s.split('\n').filter((l) => !/button "(Collapse sidebar|Sign out|Transactions|Maintenance|Notifications.*)"|group "(Inquiry|Reports|Settings)"|text: AP AP/.test(l)).join('\n').slice(0, 3500);
  const log = (p: typeof page, who: string) => p.on('response', async (r) => {
    if (/\/api\//.test(r.url()) && r.request().method() !== 'GET') console.log(`API ${who} ${r.request().method()} ${r.url()} ${r.status()} ${(await r.text().catch(() => '')).slice(0, 1500)}`);
  });
  const txPage = async (p: typeof page, who: string, step: string) => {
    await gotoWithRetry(p, `/transactions/${ref}`);
    await enableFlutterSemantics(p);
    await p.waitForTimeout(6000);
    await p.screenshot({ path: `${dir}/70-${step}-${who}.png`, fullPage: true });
    console.log(`----- ${step} ${who}\n${strip(await p.locator('body').ariaSnapshot())}`);
  };
  log(page, 'sto');
  await txPage(page, 'sto', 'a');
  const submit = page.getByRole('button', { name: 'Submit for approval' });
  if (await submit.isVisible().catch(() => false)) {
    await submit.click();
    await page.waitForTimeout(1500);
    const dlg = page.getByRole('alertdialog').or(page.getByRole('dialog')).last();
    if (await dlg.isVisible().catch(() => false)) {
      console.log(`SUBMIT DIALOG ${await dlg.ariaSnapshot()}`);
      await dlg.getByRole('button', { name: /^(Submit|Confirm|Yes)/ }).last().click();
    }
    await page.waitForTimeout(4000);
    await txPage(page, 'sto', 'b');
  }
  for (const [role, step] of [['firstApprover', 'c'], ['secondApprover', 'd']] as const) {
    const { page: ap, close } = await openAsRole(browser, role);
    try {
      log(ap, role);
      const tp = new TransactionPage(ap);
      await tp.openTransactions();
      await tp.review(ref, 'Approve', `${role} approval for testing`).catch((e) => console.log(`REVIEW ${role} FAILED ${String(e).slice(0, 500)}`));
      await txPage(ap, role, step);
    } finally {
      await close();
    }
  }
  const { page: ap, close } = await openAsRole(browser, 'firstApprover');
  try {
    log(ap, 'firstApprover');
    await txPage(ap, 'firstApprover', 'e');
    const post = ap.getByRole('button', { name: /^(Mark printed|Post)/ }).first();
    if (await post.isVisible().catch(() => false)) {
      console.log(`POST BUTTON ${await post.getAttribute('aria-label')}`);
      await post.click();
      const confirm = ap.getByRole('alertdialog').getByRole('button', { name: /^(Post|Confirm|Yes)/i }).last();
      if (await confirm.isVisible({ timeout: 2000 }).catch(() => false)) await confirm.click();
      await ap.waitForTimeout(5000);
      await txPage(ap, 'firstApprover', 'f');
    } else console.log('NO POST BUTTON');
  } finally {
    await close();
  }
});

test('look at a submitted redemption', async ({ page, browser }) => {
  // Read-only: the transaction page as the STO and the Approvals queue / notifications of the approvers.
  test.setTimeout(400_000);
  const dir = 'C:/Users/v.santos/AppData/Local/Temp/redemption-map';
  const ref = process.env.PROBE_REF || 'RED-000006';
  const { gotoWithRetry, enableFlutterSemantics } = await import('../helpers/flutter');
  const { TransactionPage } = await import('../pages/TransactionPage');
  const strip = (s: string) => s.split('\n').filter((l) => !/button "(Collapse sidebar|Sign out|Transactions|Maintenance)"|group "(Inquiry|Reports|Settings)"/.test(l)).join('\n').slice(0, 5000);
  const look = async (p: typeof page, who: string) => {
    p.on('response', async (r) => { if (/\/api\//.test(r.url()) && r.url().includes(ref)) console.log(`API ${who} ${r.request().method()} ${r.url()} ${r.status()} ${(await r.text().catch(() => '')).slice(0, 1500)}`); });
    await gotoWithRetry(p, `/transactions/${ref}`);
    await enableFlutterSemantics(p);
    await p.waitForTimeout(6000);
    await p.screenshot({ path: `${dir}/60-${who}-tx-page.png`, fullPage: true });
    console.log(`----- ${who} TX PAGE ${p.url()}\n${strip(await p.locator('body').ariaSnapshot())}`);
  };
  await look(page, 'sto');
  for (const role of ['firstApprover', 'secondApprover'] as const) {
    const { page: ap, close } = await openAsRole(browser, role);
    try {
      const tp = new TransactionPage(ap);
      await tp.openTransactions();
      console.log(`${role} NOTIFICATIONS: ${(await tp.notificationsText().catch((e) => String(e))).slice(0, 1500)}`);
      if (await tp.approvalsMenu.isVisible().catch(() => false)) {
        await tp.approvalsMenu.click();
        await ap.waitForTimeout(3000);
        await ap.screenshot({ path: `${dir}/61-${role}-approvals.png` });
        console.log(`----- ${role} APPROVALS\n${strip(await ap.locator('body').ariaSnapshot())}`);
      } else console.log(`${role}: no Approvals menu`);
      await look(ap, role);
    } finally {
      await close();
    }
  }
});

test('probe the rebuilt Redemption company picker', async ({ page }) => {
  test.setTimeout(300_000);
  const dir = 'C:/Users/v.santos/AppData/Local/Temp/redemption-map';
  const company = process.env.PROBE_COMPANY || 'TESTCO1028143328';
  page.on('response', async (r) => {
    if (/\/api\/companies/.test(r.url())) {
      const b = await r.json().catch(() => null) as { content?: Array<{ companyCode: string; name: string }>; totalElements?: number } | null;
      console.log(`COMPANIES ${r.url()} ${r.status()} total=${b?.totalElements} loaded=${b?.content?.length}: ${b?.content?.map((c) => `${c.companyCode}|${c.name}`).join('; ')}`);
    } else if (/\/api\//.test(r.url()) && !/notifications|auth\/session|subscriptions|stocktypes$/.test(r.url())) console.log(`API ${r.request().method()} ${r.url()} ${r.status()} ${(await r.text().catch(() => '')).slice(0, 800)}`);
  });
  const sp = new SubscriptionPage(page);
  const f = sp.form;
  await sp.openCompanyTransaction();
  await sp.typeOption('Redemption').click();
  await page.waitForTimeout(2500);
  const field = f.getByRole('textbox', { name: /Search company/ });
  const listed = () => f.getByRole('group').first().getByRole('button').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
  for (const text of ['ABOVANT', company]) {
    await sp.type(field, text, false);
    await page.waitForTimeout(2500);
    console.log(`TYPED "${text}": field=${JSON.stringify(await field.ariaSnapshot())} list=${JSON.stringify(await listed())}`);
    await page.screenshot({ path: `${dir}/40-typed-${text}.png` });
    await sp.blur();
    await page.waitForTimeout(1500);
    console.log(`AFTER BLUR "${text}": field=${JSON.stringify(await field.ariaSnapshot())} list=${JSON.stringify(await listed())}`);
    await page.screenshot({ path: `${dir}/41-blur-${text}.png` });
  }
  // Open the whole list and scroll it to the company.
  const option = page.getByRole('button', { name: new RegExp(escapeRe(company)) });
  const fb = await field.boundingBox();
  if (fb) await page.mouse.click(fb.x + fb.width / 3, fb.y + fb.height / 2);
  await page.waitForTimeout(1500);
  const first = page.getByRole('button', { name: /^aasd 1131$/ });
  const b = await first.boundingBox().catch(() => null);
  for (let i = 0; i < 80 && !(await option.count()); i++) {
    if (b) await page.mouse.move(b.x + 40, b.y + 60);
    await page.mouse.wheel(0, 150);
    await page.waitForTimeout(150);
  }
  console.log(`FOUND by scrolling: ${await option.count()} (last visible: ${JSON.stringify((await listed()).slice(-5))})`);
  await page.screenshot({ path: `${dir}/42-scrolled.png` });
});

test('fill the rebuilt Redemption form', async ({ page }, testInfo) => {
  // Read-only: fills the form and dumps each state; never clicks Submit transaction.
  test.setTimeout(480_000);
  const dir = 'C:/Users/v.santos/AppData/Local/Temp/redemption-map';
  const company = process.env.PROBE_COMPANY || 'TESTCO1028143328';
  const cert = process.env.PROBE_CERT || '1';
  let n = 20;
  page.on('response', async (r) => {
    if (/\/api\//.test(r.url()) && !/notifications|auth\/session|subscriptions|stocktypes$/.test(r.url())) console.log(`API ${r.request().method()} ${r.url()} ${r.status()} ${(await r.text().catch(() => '')).slice(0, 1200)}`);
  });
  page.on('console', (m) => { if (m.type() === 'error') console.log(`CONSOLE ${m.text().slice(0, 300)}`); });
  const sp = new SubscriptionPage(page);
  const f = sp.form;
  const dump = async (name: string) => {
    await page.screenshot({ path: `${dir}/${++n}-${name.replace(/\W+/g, '-')}.png` });
    const snap = await f.ariaSnapshot().catch((e) => String(e));
    console.log(`----- ${n}-${name}\n${snap.split('\n').filter((l) => !/button "(Subscription|Direct issue|Transfer|Replacement|Amendment) /.test(l)).join('\n')}`);
  };
  const step = async (name: string, fn: () => Promise<unknown>) => {
    try { const r = await fn(); if (r !== undefined) console.log(`RESULT ${name}: ${JSON.stringify(r)}`); } catch (e) { console.log(`STEP FAILED ${name}: ${String(e).slice(0, 400)}`); }
    await page.waitForTimeout(1500);
    await dump(name);
  };
  const typeAhead = async (field: ReturnType<typeof f.getByRole>, text: string, match: RegExp) => {
    await sp.type(field, text, false);
    const option = page.getByRole('button', { name: match }).last();
    for (let i = 0; i < 4 && !(await option.isVisible().catch(() => false)); i++) { await page.waitForTimeout(1200); if (i >= 1) await sp.blur(); }
    const offered = await page.getByRole('button', { name: match }).evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
    await option.click();
    await page.waitForTimeout(1500);
    await sp.blur();
    return offered;
  };
  const stockType = () => f.getByRole('button', { name: /^(Select stock type|Common|Redeemable Preferred)/ }).first();

  await sp.openCompanyTransaction();
  await sp.typeOption('Redemption').click();
  await page.waitForTimeout(2500);
  await step('company', async () => {
    const field = f.getByRole('textbox', { name: /Search company/ });
    const option = page.getByRole('button', { name: new RegExp(escapeRe(company)) });
    const fb = await field.boundingBox();
    for (let i = 0; i < 3 && !(await page.getByRole('button', { name: /^aasd 1131$/ }).isVisible().catch(() => false)); i++) {
      await sp.blur(); // the field only takes the focus after Escape + a click on the dialog title
      if (fb) await page.mouse.click(fb.x + fb.width / 3, fb.y + fb.height / 2);
      await page.waitForTimeout(1500);
    }
    await page.keyboard.type('Bayside', { delay: 120 });
    await page.waitForTimeout(2500);
    await page.screenshot({ path: `${dir}/20-company-typed-keyboard.png` });
    const filtered = await option.count();
    if (!filtered) {
      for (let i = 0; i < 6; i++) await page.keyboard.press('Backspace'); // leave the field empty so the whole list shows
      await page.keyboard.press('Backspace');
      await page.waitForTimeout(1000);
      const first = page.getByRole('button', { name: /^aasd 1131$/ });
      const b = await first.boundingBox().catch(() => null);
      for (let i = 0; i < 80 && !(await option.count()); i++) {
        if (b) await page.mouse.move(b.x + 40, b.y + 60);
        await page.mouse.wheel(0, 150);
        await page.waitForTimeout(150);
      }
    }
    await option.last().click();
    await page.waitForTimeout(2000);
    await sp.blur();
    return { filteredByTyping: filtered > 0 };
  });
  await step('stock type options', () => sp.optionsOf(stockType()));
  await step('stock type', () => sp.choose(stockType(), /^Redeemable Preferred$/));
  await step('certificate', () => typeAhead(f.getByRole('textbox', { name: /Cert no/ }).first(), cert, new RegExp(`^(Cert )?#?${cert}\\b`)));
  const redeemed = f.getByRole('row').nth(1).getByRole('textbox').nth(1);
  const price = f.getByRole('row').nth(1).getByRole('textbox').nth(2);
  await step('shares 2000 price 50', async () => { await sp.type(redeemed, '2000'); await sp.type(price, '50'); });
  await step('shares 5001', () => sp.type(redeemed, '5001'));
  await step('shares 5000', () => sp.type(redeemed, '5000'));
  await step('shares 0', () => sp.type(redeemed, '0'));
  await step('shares 2000 again', () => sp.type(redeemed, '2000'));
  await step('decrease in capital stock', () => f.getByRole('button', { name: /^Decrease in capital stock/ }).click());
  await step('reissuable again', () => f.getByRole('button', { name: /^Reissuable/ }).click());
  await step('add certificate', async () => { await scrollIntoView(page, f.getByRole('button', { name: 'Add certificate' })); await f.getByRole('button', { name: 'Add certificate' }).click(); });
  await step('upload board resolution', async () => {
    const { sampleFile } = await import('../helpers/sampleFiles');
    const file = await sampleFile(page, testInfo, 'pdf', 'board-resolution-redemption.pdf');
    const chooser = page.waitForEvent('filechooser', { timeout: 10_000 });
    await scrollIntoView(page, f.getByRole('button', { name: 'Upload' }));
    await f.getByRole('button', { name: 'Upload' }).click();
    await (await chooser).setFiles(file);
  });
  console.log(`SUBMIT enabled (with an empty 2nd row): ${await f.getByRole('button', { name: 'Submit transaction' }).isEnabled()}`);
  await step('remove empty row', () => f.getByRole('button', { name: 'Remove certificate' }).last().click());
  console.log(`SUBMIT enabled (1 row + file): ${await f.getByRole('button', { name: 'Submit transaction' }).isEnabled()}`);
  await step('remove board resolution', () => f.getByRole('button', { name: 'Remove', exact: true }).click());
  console.log(`SUBMIT enabled (no file): ${await f.getByRole('button', { name: 'Submit transaction' }).isEnabled()}`);
  await step('remove last certificate', () => f.getByRole('button', { name: 'Remove certificate' }).last().click().catch(() => 'no Remove certificate button on a single row'));
});

test('create the treasury stockholder of the test company', async ({ page }) => {
  test.setTimeout(300_000);
  const sp = new StockholdersPage(page);
  await sp.openTab();
  const data = newStockholderData({ name: process.env.TREASURY_NAME || 'Bayside Trading Corp 28143328 (TREASURY)', type: 'Corporate', remarks: 'Treasury stockholder for redemption testing (tests/data-setup)' });
  const { stockholderCode } = await sp.create(data);
  keepStockholder(data.code);
  if (stockholderCode) keepStockholder(stockholderCode);
  console.log(`TREASURY STOCKHOLDER created: ${stockholderCode || data.code} "${data.name}"`);
});

test('look for treasury stockholders', async ({ page }) => {
  test.setTimeout(300_000);
  page.on('response', async (r) => {
    if (/\/api\/stockholders/.test(r.url())) console.log(`API ${r.url()} ${r.status()} ${(await r.text().catch(() => '')).slice(0, 2500)}`);
  });
  const sp = new StockholdersPage(page);
  await sp.openTab();
  await sp.filterStatus('All');
  for (const q of ['TREASURY', 'Treasury']) {
    await sp.search(q);
    await page.waitForTimeout(2500);
    const rows = await page.getByRole('row').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') || e.textContent || '').filter(Boolean));
    console.log(`ROWS for "${q}" (${rows.length}):\n${rows.slice(0, 30).join('\n')}`);
  }
});

test('post a printed direct issue as the 1st Level Approver', async ({ browser }) => {
  test.setTimeout(300_000);
  const ref = process.env.POST_REF || 'DIR-000081';
  const { page, close } = await openAsRole(browser, 'firstApprover');
  page.on('response', async (r) => {
    if (/\/api\//.test(r.url()) && r.request().method() !== 'GET') console.log(`API ${r.request().method()} ${r.url()} ${r.status()} ${(await r.text().catch(() => '')).slice(0, 800)}`);
  });
  const shot = async (name: string) => {
    await page.screenshot({ path: `C:/Users/v.santos/AppData/Local/Temp/redemption-probe/post-${name}.png` });
    console.log(`----- ${name}\n${(await page.locator('body').ariaSnapshot().catch(() => '')).slice(0, 3000)}`);
  };
  try {
    const dp = new DirectIssuePage(page);
    await dp.openList();
    for (let p = 0; p < 15 && !(await dp.listRow(ref).count()); p++) {
      await page.getByRole('button', { name: 'Next', exact: true }).click();
      await page.waitForTimeout(2000);
    }
    await shot('0-found');
    await dp.listRow(ref).getByRole('button', { name: 'Actions' }).click();
    await page.getByRole('menuitem', { name: 'View' }).waitFor({ timeout: 5000 }).catch(() => undefined);
    await page.waitForTimeout(800);
    await shot('1-actions');
    const post = page.getByRole('menuitem', { name: /post|mark printed/i }).first();
    if (await post.isVisible().catch(() => false)) {
      await post.click();
    } else {
      await page.getByRole('menuitem', { name: 'View' }).click();
      await page.waitForTimeout(2500);
      await shot('2-details');
      const mark = page.getByRole('button', { name: /Mark printed|post/i }).first();
      if (!(await mark.isVisible().catch(() => false))) { console.log('NO POST ACTION FOUND'); return; }
      await mark.click();
    }
    await page.waitForTimeout(2000);
    await shot('3-after-click');
    const confirm = page.getByRole('alertdialog').getByRole('button', { name: /^(Post|Confirm|Yes|Mark)/i }).last();
    if (await confirm.isVisible().catch(() => false)) { await confirm.click(); await page.waitForTimeout(3000); await shot('4-after-confirm'); }
    console.log(`ROW NOW: ${await dp.rowText(ref).catch((e) => String(e))}`);
  } finally {
    await close();
  }
});

for (const [company, certificate] of [['TESTCO1028143328', process.env.PROBE_CERT || '1'], ['TESTCO1028143444', '1'], ['AESI', '1']]) {
  test(`probe the Redemption form: ${company} certificate ${certificate}`, async ({ page }, testInfo) => {
    test.setTimeout(300_000);
    let n = 0;
    const sp = new SubscriptionPage(page);
    const dialog = sp.form;
    const shot = async (name: string) => {
      await page.screenshot({ path: `C:/Users/v.santos/AppData/Local/Temp/redemption-probe/${company}-${++n}-${name.replace(/\W+/g, '-')}.png` });
      console.log(`----- ${n}-${name}\n${await dialog.ariaSnapshot().catch(() => '')}`);
    };
    const step = async (name: string, fn: () => Promise<unknown>) => {
      try { const r = await fn(); if (r !== undefined) console.log(`RESULT ${name}: ${JSON.stringify(r)}`); } catch (e) { console.log(`STEP FAILED ${name}: ${String(e).slice(0, 300)}`); }
      await page.waitForTimeout(1500);
      await shot(name);
    };
    page.on('response', async (r) => {
      if (/\/api\/companies\?/.test(r.url())) {
        const b = await r.json().catch(() => null) as { content?: Array<{ companyCode: string; name: string }>; totalElements?: number } | null;
        console.log(`COMPANIES ${r.url()} total=${b?.totalElements} loaded=${b?.content?.length}: ${b?.content?.map((c) => `${c.companyCode}|${c.name}`).join('; ')}`);
      }
      if (/\/api\//.test(r.url()) && !/notifications|auth\/session|subscriptions|stocktypes/.test(r.url())) console.log(`API ${r.request().method()} ${r.url()} ${r.status()} ${(await r.text().catch(() => '')).slice(0, 800)}`);
    });

    await sp.openCompanyTransaction();
    await sp.typeOption('Redemption').click();
    await page.waitForTimeout(2500);
    const box = (name: RegExp) => dialog.getByRole('textbox', { name }).first();

    await step('company', async () => {
      const option = page.getByRole('button', { name: new RegExp(escapeRe(company)) });
      // As on the Direct issue form: the filtered list appears once the field loses the focus.
      // Tapping the field opens the whole list (the field never takes the text focus): scroll the list to the company.
      const first = page.getByRole('button', { name: /^1131\b/ });
      for (let i = 0; i < 3 && !(await first.isVisible().catch(() => false)); i++) {
        const fb = await box(/company code/i).boundingBox();
        console.log(`FIELD box: ${JSON.stringify(fb)}`);
        await page.keyboard.press('Escape');
        await page.mouse.click(640, 52); // the dialog title, as SubscriptionPage.type does
        await page.waitForTimeout(800);
        if (fb) await page.mouse.click(fb.x + fb.width / 3, fb.y + 20);
        await page.waitForTimeout(1000);
        if (i === 1) await page.keyboard.type(company, { delay: 80 });
        await first.or(option).first().waitFor({ timeout: 6000 }).catch(() => undefined);
        console.log(`TAP ${i}: list open=${await first.isVisible().catch(() => false)} focused=${await page.evaluate(() => document.activeElement?.tagName + ' ' + (document.activeElement as HTMLInputElement | null)?.value)}`);
        await page.screenshot({ path: `C:/Users/v.santos/AppData/Local/Temp/redemption-probe/${company}-tap${i}.png` });
      }
      const b = await first.boundingBox();
      console.log(`LIST first item box: ${JSON.stringify(b)}`);
      for (let i = 0; i < 60 && !(await option.count()); i++) {
        if (b) await page.mouse.move(b.x + 40, b.y + 60);
        await page.mouse.wheel(0, 150);
        await page.waitForTimeout(200);
      }
      console.log(`FOUND in list: ${await option.count()}`);
      await page.screenshot({ path: `C:/Users/v.santos/AppData/Local/Temp/redemption-probe/${company}-0-list.png` });
      await option.last().click();
      await page.waitForTimeout(1500);
      await sp.blur();
    });
    await step('stock type options', () => sp.optionsOf(dialog.getByRole('button', { name: /^(Select stock type|Common|Redeemable Preferred)/ }).first()));
    await step('stock type', () => sp.choose(dialog.getByRole('button', { name: /^(Select stock type|Common|Redeemable Preferred)/ }).first(), /^Redeemable Preferred$/));
    await step('certificate', async () => {
      const cb = await box(/certificate no/i).boundingBox();
      await page.keyboard.press('Escape');
      await page.mouse.click(640, 52);
      await page.waitForTimeout(800);
      if (cb) await page.mouse.click(cb.x + cb.width / 3, cb.y + 20);
      await page.waitForTimeout(1000);
      console.log(`CERT focus: ${await page.evaluate(() => document.activeElement?.tagName)}`);
      await page.keyboard.type(certificate, { delay: 120 });
      await page.waitForTimeout(3000);
      const snap = await page.locator('body').ariaSnapshot();
      console.log(`SUGGESTIONS:\n${snap.split('\n').filter((l) => /Dela Rosa|10281008|1028100735/.test(l)).slice(0, 10).join('\n')}`);
      const suggestion = page.getByRole('button', { name: new RegExp(`^${certificate}\\b.*Dela Rosa`) }).first();
      const listed = () => page.getByRole('button', { name: /Dela Rosa/ }).evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
      console.log(`LIST after typing: ${JSON.stringify(await listed())}`);
      if (!(await suggestion.isVisible().catch(() => false))) {
        await page.keyboard.press('ArrowDown');
        await page.waitForTimeout(1500);
        console.log(`LIST after ArrowDown: ${JSON.stringify(await listed())}`);
        await page.screenshot({ path: `C:/Users/v.santos/AppData/Local/Temp/redemption-probe/${company}-0-cert-arrow.png` });
      }
      if (!(await suggestion.isVisible().catch(() => false))) {
        await page.mouse.click(640, 52);
        await page.waitForTimeout(2000);
        const items = page.getByRole('button', { name: /Dela Rosa/ });
        console.log(`LIST after blur: ${JSON.stringify(await items.allInnerTexts().catch(() => []))} ${await items.first().ariaSnapshot().catch(() => '')}`);
        if (await items.count()) {
          await page.getByRole('button', { name: new RegExp(`^Cert #${certificate} \\(`) }).first().click();
          await page.waitForTimeout(2000);
          console.log('CERT picked (first suggestion)');
        }
        await page.screenshot({ path: `C:/Users/v.santos/AppData/Local/Temp/redemption-probe/${company}-0-cert-blur.png` });
      }
      if (await suggestion.isVisible().catch(() => false)) {
        await suggestion.click();
        await page.waitForTimeout(2000);
        console.log('CERT picked');
      }
      const labels = await page.getByRole('button').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') || '').filter(Boolean));
      console.log(`BUTTONS after certificate tap: ${labels.join(' | ')}`);
      await page.screenshot({ path: `C:/Users/v.santos/AppData/Local/Temp/redemption-probe/${company}-0-cert-list.png` });
      const opt = page.getByRole('button', { name: new RegExp(`^${certificate}\\b`) }).or(page.getByRole('menuitem', { name: new RegExp(`^${certificate}\\b`) })).last();
      if (await opt.isVisible().catch(() => false)) await opt.click();
      await sp.blur();
    });
    await step('redemption type options', () => sp.optionsOf(dialog.getByRole('button', { name: /redemption type/i }).first()));
    await step('redemption type Reissuable', async () => {
      const options = await sp.optionsOf(dialog.getByRole('button', { name: /redemption type/i }).first());
      const reissuable = options.find((o) => /reissu|treasury/i.test(o)) ?? options[0];
      await sp.choose(dialog.getByRole('button', { name: /redemption type/i }).first(), new RegExp(`^${escapeRe(reissuable)}$`));
      return reissuable;
    });
    await step('redeemed shares + amount', async () => {
      const boxes = dialog.getByRole('textbox');
      const count = await boxes.count();
      const enabled: number[] = [];
      for (let i = 0; i < count; i++) if (await boxes.nth(i).isEnabled()) enabled.push(i);
      // Enabled fields in order: company search, certificate search, Redeemed Shares, Amount, Remarks.
      const plain = [];
      for (const i of enabled) if (!/search/i.test((await boxes.nth(i).getAttribute('aria-label')) ?? '')) plain.push(i);
      const labels: string[] = [];
      for (const i of enabled) labels.push(`${i}:${(await boxes.nth(i).getAttribute('aria-label')) ?? ''}`);
      console.log(`ENABLED boxes: ${labels.join(' | ')}`);
      // Redeemed Shares and Amount are the enabled boxes right after the certificate search (positions 7 and 10 here).
      for (const [i, v] of [[7, '2000'], [10, '100000']] as const) {
        const bb = await boxes.nth(i).boundingBox().catch(() => null);
        if (!bb) continue;
        await page.keyboard.press('Escape');
        await page.mouse.click(640, 52);
        await page.waitForTimeout(600);
        await scrollIntoView(page, boxes.nth(i));
        const b2 = await boxes.nth(i).boundingBox();
        if (b2) await page.mouse.click(b2.x + 40, b2.y + b2.height / 2);
        await page.waitForTimeout(600);
        await page.keyboard.type(v, { delay: 60 });
        await page.waitForTimeout(600);
      }
      await page.mouse.click(640, 52);
      await page.waitForTimeout(1000);
      const add = dialog.getByRole('button', { name: 'Add' });
      const addEnabled = await add.isEnabled();
      if (addEnabled && process.env.CLICK_ADD) {
        const saved = page.waitForResponse((r) => r.request().method() === 'POST' && /redemption/i.test(r.url()), { timeout: 15_000 }).catch(() => null);
        await add.click();
        const res = await saved;
        console.log(`ADD reply: ${res ? `${res.status()} ${(await res.text().catch(() => '')).slice(0, 1500)}` : 'no POST'}`);
        await page.waitForTimeout(2500);
        await page.screenshot({ path: `C:/Users/v.santos/AppData/Local/Temp/redemption-probe/${company}-after-add.png` });
        const toasts = await page.getByRole('button', { name: /dismiss|success|error|treasury/i }).evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') || e.textContent));
        console.log(`AFTER ADD messages: ${JSON.stringify(toasts)}`);
        console.log(`AFTER ADD screen:\n${(await page.locator('body').ariaSnapshot()).split('\n').filter((l) => /text:|treasur|error/i.test(l)).join('\n').slice(0, 2000)}`);
      }
      return { enabled, addEnabled };
    });
  });
}
