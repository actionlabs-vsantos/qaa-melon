import fs from 'node:fs';
import { test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { USER_STATE, openAsRole } from '../helpers/roles';
import type { Role } from '../helpers/testUsers';
import { TransferPage } from '../pages/TransferPage';
import { BatchPostingPage } from '../pages/BatchPostingPage';
import { DirectIssuePage } from '../pages/DirectIssuePage';
import { scrollIntoView } from '../helpers/flutter';

// TEMPORARY discovery probe for TR-011 (batch posting, Jira STS-35 "For QA Testing" 2026-11-06): looks at the Transfer
// and Direct issue lists per role for row checkboxes, the selection bar and the Post Batch dialog; logs API replies.
// Run: npx playwright test -c playwright.batch-probe.config.ts -g "<title>"

const OUT = 'C:/Users/v.santos/AppData/Local/Temp/batch-probe';
fs.mkdirSync(OUT, { recursive: true });

function logApi(page: Page, tag: string) {
  page.on('response', async (r) => {
    const u = r.url();
    if (!/\/api\//.test(u) || /notifications|auth\/session|\.js$/.test(u)) return;
    const body = r.request().method() !== 'GET' ? ` REQ=${(r.request().postData() ?? '').slice(0, 800)}` : '';
    console.log(`[${tag}] API ${r.request().method()} ${u} ${r.status()}${body} RES=${(await r.text().catch(() => '')).slice(0, /transfers\?|batch|post/i.test(u) ? 12000 : 1500)}`);
  });
}

function shooter(page: Page, prefix: string) {
  let n = 0;
  return async (name: string) => {
    const file = `${OUT}/${prefix}-${String(++n).padStart(2, '0')}-${name.replace(/\W+/g, '-')}.png`;
    await page.screenshot({ path: file, fullPage: true });
    const snap = (await page.locator('body').ariaSnapshot().catch(() => '')).split('\n')
      .filter((l) => !/button "(Collapse sidebar|Sign out|Notifications.*)"|text: AP AP/.test(l)).join('\n');
    console.log(`----- ${prefix} ${n} ${name} (${file})\n${snap.slice(0, 9000)}`);
  };
}

async function lists(page: Page, tag: string) {
  const shot = shooter(page, tag);
  await new TransferPage(page).openList();
  await page.waitForTimeout(3000);
  await shot('transfer-list');
  console.log(`CHECKBOXES ${tag} transfer: ${await page.getByRole('checkbox').count()}`);
  await new DirectIssuePage(page).openList();
  await page.waitForTimeout(3000);
  await shot('direct-issue-list');
  console.log(`CHECKBOXES ${tag} direct issue: ${await page.getByRole('checkbox').count()}`);
}

test.use({ storageState: USER_STATE });

/** Scrolls the list's own scroll area (the wheel over the table) until the element is inside the table's visible box. */
async function tableScroll(page: Page, el: Locator) {
  await scrollIntoView(page, page.getByRole('table').first());
  for (let i = 0; i < 40; i++) {
    const t = await page.getByRole('table').first().boundingBox();
    const view = await page.getByRole('group', { name: /Showing \d/ }).last().boundingBox();
    const b = await el.boundingBox();
    const top = (t?.y ?? 0) + 56; // below the header row
    const bottom = Math.min((view?.y ?? 0) + (view?.height ?? 720) - 60, (page.viewportSize()?.height ?? 720) - 20);
    if (b && b.y >= top && b.y + b.height <= bottom) return;
    await page.mouse.move((t?.x ?? 400) + 200, top + 30);
    await page.mouse.wheel(0, !b || b.y > bottom ? 60 : -60);
    await page.waitForTimeout(150);
  }
}
const rowOf =(page: Page, ref: string) => page.getByRole('row').filter({ has: page.getByRole('cell', { name: ref, exact: true }) });
async function tick(page: Page, ref: string) {
  const cell = rowOf(page, ref).getByRole('cell').first();
  await tableScroll(page, cell);
  const b = (await cell.boundingBox())!;
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  await page.waitForTimeout(1200);
}
async function firstCells(page: Page) {
  return page.getByRole('row').evaluateAll((rows) => rows.map((r) => {
    const cells = [...r.querySelectorAll('[role=cell],[role=columnheader]')];
    return `${(cells[1]?.textContent || cells[1]?.getAttribute('aria-label') || '').trim()} | first="${(cells[0]?.getAttribute('aria-label') || cells[0]?.textContent || '').trim()}" checked=${cells[0]?.querySelector('[aria-checked]')?.getAttribute('aria-checked') ?? cells[0]?.getAttribute('aria-checked') ?? '-'}`;
  }));
}

test('T1: select, bar, header, clear, dialog (cancel)', async ({ browser }) => {
  test.setTimeout(900_000);
  const refs = (process.env.REFS ?? 'TRF-000015,TRF-000013').split(',');
  const { page, close } = await openAsRole(browser, 'firstApprover');
  logApi(page, 'T1');
  const shot = shooter(page, 'sel');
  try {
    await page.setViewportSize({ width: 1400, height: 1900 });
    await new TransferPage(page).openList();
    if (process.env.COMPANY) await new DirectIssuePage(page).filterList(process.env.COMPANY, 'Common');
    await shot('filtered');
    console.log(`ROWS before:\n${(await firstCells(page)).join('\n')}`);
    await tick(page, refs[0]);
    await shot(`one-${refs[0]}`);
    console.log(`ROWS after one:\n${(await firstCells(page)).join('\n')}`);
    console.log(`BUTTONS: ${JSON.stringify(await page.getByRole('button').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()).filter(Boolean)))}`);
    await tick(page, refs[1]);
    await shot(`two-${refs[1]}`);
    console.log(`ROWS after two:\n${(await firstCells(page)).join('\n')}`);
    console.log(`BUTTONS: ${JSON.stringify(await page.getByRole('button').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()).filter(Boolean)))}`);
    if (process.env.STOP) return;
    const clear = page.getByRole('button', { name: 'Clear', exact: true }).nth(1);
    await clear.click();
    await page.waitForTimeout(1200);
    await shot('cleared');
    console.log(`BUTTONS after clear: ${JSON.stringify(await page.getByRole('button').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()).filter(Boolean)))}`);
    // Header checkbox
    const head = page.getByRole('columnheader').first();
    const hb = (await head.boundingBox())!;
    await page.mouse.click(hb.x + hb.width / 2, hb.y + hb.height / 2);
    await page.waitForTimeout(1500);
    await shot('header-on');
    console.log(`BUTTONS after header: ${JSON.stringify(await page.getByRole('button').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()).filter(Boolean)))}`);
    const hb2 = (await page.getByRole('columnheader').first().boundingBox())!;
    await page.mouse.click(hb2.x + hb2.width / 2, hb2.y + hb2.height / 2);
    await page.waitForTimeout(1500);
    await shot('header-off');
    // Dialog
    await tick(page, refs[0]);
    if (refs[1]) await tick(page, refs[1]);
    await page.getByRole('button', { name: /^Post Batch/ }).first().click();
    await page.waitForTimeout(2500);
    await shot('dialog');
    console.log(`DIALOG TEXT: ${(await page.getByRole('dialog').or(page.getByRole('alertdialog')).last().innerText().catch(() => ''))}`);
    const confirm = page.getByRole('checkbox').last();
    console.log(`CONFIRM checkbox count ${await page.getByRole('checkbox').count()}`);
    const postBtn = page.getByRole('button', { name: /^Post Batch/ }).last();
    console.log(`POST BUTTON enabled before tick: ${await postBtn.isEnabled().catch(() => 'n/a')}`);
    await confirm.click().catch(async () => {
      await page.getByText(/I confirm that all certificate numbers/).click();
    });
    await page.waitForTimeout(1000);
    await shot('dialog-ticked');
    console.log(`POST BUTTON enabled after tick: ${await postBtn.isEnabled().catch(() => 'n/a')}`);
    await page.getByRole('button', { name: 'Cancel', exact: true }).last().click();
    await page.waitForTimeout(1500);
    await shot('dialog-cancelled');
    console.log(`ROWS after cancel:\n${(await firstCells(page)).join('\n')}`);
  } finally {
    await close();
  }
});

// 2026-11-25 (E2E-010): the confirm dialog was redesigned to the Figma "Post <n> transactions?" (STS-249). Read-only:
// opens the dialog for REFS, dumps it, ticks the confirmation and cancels.
test('T1: redesigned confirm dialog (REFS, cancel)', async ({ browser }) => {
  test.setTimeout(400_000);
  const refs = (process.env.REFS ?? '').split(',').filter(Boolean);
  await BatchPostingPage.asRole(browser, 'firstApprover', async (bp) => {
    const page = bp.page;
    bp.page.on('request', (r) => { if (r.method() === 'POST' && /post|batch/i.test(r.url())) console.log(`!!! POST SENT ${r.url()}`); });
    await bp.select(refs);
    console.log(`SELECTED ${await bp.selectedCount()}`);
    console.log(`BUTTONS: ${JSON.stringify(await page.getByRole('button').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()).filter(Boolean)))}`);
    await bp.postBatchButton.click();
    await page.waitForTimeout(2500);
    await shooter(page, 'dlg')('dialog');
    const dlg = page.getByRole('dialog').or(page.getByRole('alertdialog')).last();
    console.log(`DIALOG COUNT ${await page.getByRole('dialog').count()} / alert ${await page.getByRole('alertdialog').count()}`);
    console.log(`DIALOG ARIA\n${await dlg.ariaSnapshot().catch((e) => String(e))}`);
    console.log(`DIALOG TEXT\n${await dlg.innerText().catch((e) => String(e))}`);
    console.log(`CHECKBOXES ${JSON.stringify(await page.getByRole('checkbox').evaluateAll((els) => els.map((e) => [(e.getAttribute('aria-label') || e.textContent || '').trim(), e.getAttribute('aria-checked')])))}`);
    const post = page.getByRole('button', { name: /^Post \d+ transactions?$/i }).last();
    console.log(`POST BUTTON visible ${await post.isVisible().catch(() => false)} enabled ${await post.isEnabled().catch(() => 'n/a')}`);
    await page.getByRole('checkbox', { name: /I confirm/i }).last().click().catch((e) => console.log(`tick failed ${e}`));
    await page.waitForTimeout(1000);
    console.log(`POST BUTTON enabled after tick ${await post.isEnabled().catch(() => 'n/a')}`);
    console.log(`CHECKBOXES after ${JSON.stringify(await page.getByRole('checkbox').evaluateAll((els) => els.map((e) => [(e.getAttribute('aria-label') || e.textContent || '').trim(), e.getAttribute('aria-checked')])))}`);
    await shooter(page, 'dlg')('ticked');
    await page.getByRole('button', { name: 'Cancel', exact: true }).last().click();
    await page.waitForTimeout(1500);
    console.log(`DIALOG after cancel ${await page.getByRole('dialog').count()}; SELECTED ${await bp.selectedCount()}`);
  });
});

for (const role of ['user', 'firstApprover', 'secondApprover'] as const) {
  test(`lists as ${role}`, async ({ page, browser }) => {
    test.setTimeout(600_000);
    if (role === 'user') {
      logApi(page, role);
      await lists(page, role);
      return;
    }
    const { page: p, close } = await openAsRole(browser, role as Role);
    logApi(p, role);
    try { await lists(p, role); } finally { await close(); }
  });
}

test('transfer form: certificate search (CERT=<no>)', async ({ page }) => {
  test.setTimeout(300_000);
  logApi(page, 'user');
  const shot = shooter(page, 'cert');
  const tp = new TransferPage(page);
  await tp.prepare(process.env.COMPANY ?? 'TESTCO1028100626', 'Common');
  const input = tp.certificateInput(0);
  await scrollIntoView(page, input);
  const b = (await input.boundingBox())!;
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  await page.waitForTimeout(500);
  await page.keyboard.type(process.env.CERT ?? '267', { delay: 60 });
  for (const wait of [1000, 2000, 3000]) {
    await page.waitForTimeout(wait);
    await shot(`typed-${wait}`);
  }
  await page.keyboard.press('Tab');
  await page.waitForTimeout(3000);
  await shot('after-tab');
  await tp.cancel();
});

test('state of the newest transfers and their pages (REFS)', async ({ browser }) => {
  test.setTimeout(300_000);
  await BatchPostingPage.asRole(browser, 'firstApprover', async (bp) => {
    console.log(`ROWS ${JSON.stringify(bp.rows.slice(0, 6).map((r) => [r.reference, r.transactionDate, r.companyCode, r.status, r.printed, r.totalShares, r.certificateNumbers]))}`);
    logApi(bp.page, 'T1');
    for (const ref of (process.env.REFS ?? '').split(',').filter(Boolean)) {
      await bp.openTransaction(ref);
      await bp.page.waitForTimeout(2500);
      await shooter(bp.page, 'state')(ref);
    }
  });
});

test('post a batch and log the request (REFS)', async ({ browser }) => {
  test.setTimeout(300_000);
  const refs = (process.env.REFS ?? '').split(',').filter(Boolean);
  await BatchPostingPage.asRole(browser, 'firstApprover', async (bp) => {
    const shot = shooter(bp.page, 'post');
    bp.page.on('request', (r) => { if (r.method() === 'POST' && !/audit/.test(r.url())) console.log(`REQUEST ${r.url()} ${(r.postData() ?? '').slice(0, 1000)}`); });
    bp.page.on('response', async (r) => { if (r.request().method() === 'POST' && !/audit/.test(r.url())) console.log(`RESPONSE ${r.status()} ${r.url()} ${(await r.text().catch(() => '')).slice(0, 2000)}`); });
    console.log(`BEFORE ${JSON.stringify(refs.map((ref) => [ref, bp.rowData(ref)?.status, bp.rowData(ref)?.printed, bp.rowData(ref)?.transactionDate]))}`);
    await bp.select(refs);
    await bp.openConfirm();
    console.log(`CONTENTS ${JSON.stringify(await bp.confirmContents())}`);
    await bp.tickConfirmation();
    await bp.dialogPostButton.click();
    for (const ms of [800, 1500, 3000]) {
      await bp.page.waitForTimeout(ms);
      await shot(`after-${ms}`);
    }
    await bp.reloadRows();
    console.log(`AFTER ${JSON.stringify(refs.map((ref) => [ref, bp.rowData(ref)?.status]))}`);
  });
});
