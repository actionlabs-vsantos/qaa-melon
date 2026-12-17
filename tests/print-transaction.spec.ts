import { test, expect, runAsUser } from './fixtures';
import type { Browser, Page, TestInfo } from '@playwright/test';
import { PRINTED_BY, PrintTransactionPage, appDate, field, section, withoutFooter } from './pages/PrintTransactionPage';
import { escapeRe, shares } from './pages/TransactionPage';
import { needTx } from './helpers/transactionData';
import { ownTxData, prepareTxData } from './helpers/reusableTxData';
import { PrintCase, printTransfer } from './helpers/printTransactionData';
import { DEED_FILE } from './pages/TransferPage';
import { shareRecordOf } from './helpers/shareRecords';

// Test titles must start with the test case ID from the dashboard so it can map results.
// Share Transfer - Print transaction (Jira STS-212, TR-003 AC12, TC-757..767) on Transactions > Companies > Transfer, as
// Dev works on 2026-11-05 (tests/data-setup/print-transaction-probe.ts, notes in tests/pages/PrintTransactionPage.ts).
// The STO is the User role (mrap_test1). Transfers (tests/helpers/printTransactionData.ts): a Sale of half of a fresh
// certificate of the first stockholder to the second one (so it has a balance certificate), Submitted / Pending
// 1st-Level Review / Approved, made once and reused while they keep their status.
// Known Dev defects these cases report (memory of 2026-11-05): the PDF Status is the raw "PendingFirstApproval", the
// pending approver reads "null", the PDF's source shares differ from the Transaction detail, "Encoded by -".

runAsUser();
test.describe.configure({ timeout: 1_800_000 });
test.beforeAll(async ({ browser }) => {
  test.setTimeout(600_000);
  await prepareTxData(browser);
});

function data() {
  const d = ownTxData();
  needTx(d, { company: true, stockholders: 2 });
  return d;
}

async function transfer(page: Page, browser: Browser, testInfo: TestInfo, kind: PrintCase) {
  return printTransfer(page, browser, testInfo, data(), kind);
}

/** "Submitted · Virgelio Santos 29-Oct-2026 14:21" -> name and date time (or "-"). */
const trailEntry = (lines: string[], step: string) => lines.find((l) => l.startsWith(`${step} · `));
const DATE_TIME = /\d{2}-[A-Z][a-z]{2}-\d{4} \d{2}:\d{2}$/;

test.describe('Actions menu and Transaction detail', () => {
  test('TC-757 Verify the Actions menu of a transfer offers Print transaction', async ({ page, browser }, testInfo) => {
    const tp = new PrintTransactionPage(page);
    const statuses = ['Submitted', 'Pending 1st-Level Review', 'Approved', 'Posted', 'Voided'];
    const found = await tp.refsByStatus(statuses);
    const make: Record<string, PrintCase> = { Submitted: 'submitted', 'Pending 1st-Level Review': 'pending', Approved: 'approved', Posted: 'posted' };
    for (const status of statuses) {
      if (!found.has(status) && make[status]) found.set(status, (await transfer(page, browser, testInfo, make[status])).ref);
    }
    expect.soft(found.has('Voided'), 'a Voided transfer in the Transfer list (none found on the first pages; void one with TR-014 to cover it)').toBe(true);
    for (const [status, ref] of found) {
      const items = await tp.rowActions(ref);
      for (const item of ['View', 'Print transaction', 'Download PDF']) expect.soft(items, `${ref} (${status}): Actions offers ${item}`).toContain(item);
      await page.keyboard.press('Escape');
    }
  });

  test('TC-758 Verify Print transaction opens the Transaction detail', async ({ page, browser }, testInfo) => {
    const d = data();
    const t = await transfer(page, browser, testInfo, 'approved');
    const tp = new PrintTransactionPage(page);
    const text = await tp.openDetail(t.ref, 'Print transaction');
    // Title, "Reference no. <ref> · Transfer · <kind>" and the note are drawn only in Dev (not in the accessibility tree):
    // checked when readable, else left to the attached screenshot (the source certificate below ties the pop-up to ref).
    const drawnOnly: string[] = [];
    for (const shown of ['Transaction detail', `Reference no. ${t.ref} · Transfer · Sale`, 'Print opens in a new tab']) {
      if (await tp.readable(shown)) expect.soft(text + (await tp.screenText()), shown).toContain(shown);
      else drawnOnly.push(`"${shown}"`);
    }
    if (drawnOnly.length) {
      testInfo.annotations.push({ type: 'note', description: `${drawnOnly.join(', ')} cannot be read by the automation (drawn only, not in the accessibility tree): check them on the attached screenshot.` });
      await testInfo.attach('Transaction detail', { body: await tp.detail.screenshot(), contentType: 'image/png' });
    }
    for (const label of ['Company', 'Transaction date', 'Stock type', 'Transaction status', 'Source certificates', 'Destination certificates']) {
      expect.soft(text, `the pop-up shows ${label}`).toMatch(new RegExp(escapeRe(label), 'i'));
    }
    expect.soft(text, 'Company').toContain(t.company);
    expect.soft(text, 'Transaction date (dd-Mon-yyyy)').toMatch(/\d{2}-[A-Z][a-z]{2}-\d{4}/);
    expect.soft(text, 'Stock type').toContain(d.stockType);
    expect.soft(text, 'status badge').toMatch(/\bApproved\b/);
    for (const label of ['Cert no', 'Transferor', 'New cert', 'Transferee', 'Shares', 'Par value']) expect.soft(text, `column ${label}`).toMatch(new RegExp(escapeRe(label), 'i'));
    // Source: the certificate (cert no., transferor, shares, par value); destination: the transferee's new certificate
    // and the transferor's balance certificate (new cert, holder, shares, par value).
    const { source, destination } = await tp.detailRows();
    expect.soft(source.map((r) => r.cert), 'source certificate no.').toEqual([t.certificate]);
    expect.soft(source[0]?.shares, 'source certificate shares').toBe(shares(t.onCert));
    expect.soft(source[0]?.par, 'source certificate par value').toMatch(/^\d[\d,]*\.\d{2}$/);
    const transferor = source[0]?.holder ?? '?';
    expect.soft(destination.map((r) => [r.holder === transferor ? 'transferor (balance)' : 'transferee', r.shares]).sort(), 'destination certificates').toEqual([
      ['transferee', shares(t.transfer)], ['transferor (balance)', shares(t.onCert - t.transfer)],
    ].sort());
    for (const r of destination) expect.soft(r.cert, `new certificate no. of ${r.holder}`).toMatch(/^\d+$/);
    expect.soft(text, 'the documents').toContain(DEED_FILE);
    const buttons = await tp.detailButtons();
    for (const b of ['Download PDF', 'Close', 'Print']) expect.soft(buttons, `button ${b}`).toContain(b);
  });

  test('TC-766 Verify Close closes the Transaction detail without printing', async ({ page, browser }, testInfo) => {
    const t = await transfer(page, browser, testInfo, 'approved');
    const tp = new PrintTransactionPage(page);
    await tp.openDetail(t.ref);
    let opened = 0;
    page.context().on('page', () => { opened++; });
    let downloads = 0;
    page.on('download', () => { downloads++; });
    await tp.closeDetail();
    await page.waitForTimeout(3000);
    expect(opened, 'no PDF tab opens').toBe(0);
    expect(downloads, 'nothing is downloaded').toBe(0);
    await expect(tp.listRow(t.ref), 'the Transfer list is shown').toBeVisible();
  });
});

test.describe('Transaction PDF', () => {
  test('TC-759 Verify Print opens the transaction PDF in a new tab', async ({ page, browser }, testInfo) => {
    const t = await transfer(page, browser, testInfo, 'approved');
    const tp = new PrintTransactionPage(page);
    await tp.openDetail(t.ref);
    const pdf = await tp.printFromDetail(t.ref);
    expect.soft(pdf.title, 'the tab shows the transaction PDF').toContain(`Transfer Transaction - ${t.ref}`);
    expect(pdf.lines, 'the "Transfer transaction" PDF').toContain('Transfer transaction');
    expect(pdf.lines[0] ?? '', 'the PDF is for the reference no.').toContain(t.ref);
    testInfo.annotations.push({ type: 'note', description: 'Step 3 (the viewer\'s Print / Ctrl+P opens the browser\'s print dialog) cannot be checked in a headless browser: the PDF tab was opened and its PDF read instead.' });
  });

  test('TC-760 Verify the transaction PDF shows the transfer details and certificates', async ({ page, browser }, testInfo) => {
    const d = data();
    const t = await transfer(page, browser, testInfo, 'approved');
    const tp = new PrintTransactionPage(page);
    const par = (await shareRecordOf(page, t.company, d.stockType)).parValue.toFixed(2);
    const user = await tp.userName();
    const detail = await tp.openDetail(t.ref);
    const rows = await tp.detailRows();
    const { lines } = await tp.printFromDetail(t.ref);
    const date = detail.match(/\d{2}-[A-Z][a-z]{2}-\d{4}/)?.[0] ?? '?';
    expect.soft(lines[0], 'header: <company> · STOCK TRANSFER <ref> · <transaction date>').toBe(`${t.company} · STOCK TRANSFER ${t.ref} · ${date}`);
    expect.soft(field(lines, 'Company', ['Transfer kind']), 'Company').toBe(t.company);
    expect.soft(field(lines, 'Transfer kind'), 'Transfer kind').toBe('Sale');
    expect.soft(field(lines, 'Stock type', ['Status']), 'Stock type · par value').toBe(`${d.stockType} · par ${par}`);
    expect.soft(field(lines, 'SRF no.', ['Encoded by']), 'SRF no.').toBeTruthy();
    expect.soft(field(lines, 'Status'), 'Status as the Transfer list shows it').toBe('Approved');
    expect.soft(field(lines, 'Encoded by'), 'Encoded by: the STO who saved the transfer').toBe(user);
    const source = section(lines, 'Source certificates');
    // Certificates: "<cert no.> · <holder>[ · balance] <shares>", the same values as the Transaction detail's rows.
    const pdfRow = (r: { cert: string; holder: string; shares: string }, balance: boolean) => `${r.cert} · ${r.holder}${balance ? ' · balance' : ''} ${r.shares}`;
    const transferor = rows.source[0]?.holder;
    expect.soft(source, 'source certificates as in the Transaction detail (cert no. · transferor, shares)').toEqual(rows.source.map((r) => pdfRow(r, false)));
    expect.soft(section(lines, 'Destination certificates').sort(), 'destination certificates as in the Transaction detail, the transferor\'s one marked "balance"')
      .toEqual(rows.destination.map((r) => pdfRow(r, r.holder === transferor)).sort());
    expect.soft(rows.destination.some((r) => r.holder === transferor && r.shares === shares(t.onCert - t.transfer)), `the transferor's balance certificate of ${shares(t.onCert - t.transfer)} shares`).toBe(true);
  });

  test('TC-761 Verify the transaction PDF shows the approval trail', async ({ page, browser }, testInfo) => {
    const approved = await transfer(page, browser, testInfo, 'approved');
    const pending = await transfer(page, browser, testInfo, 'pending');
    const tp = new PrintTransactionPage(page);
    await tp.openDetail(approved.ref);
    const a = section((await tp.printFromDetail(approved.ref)).lines, 'Approval trail');
    for (const step of ['Submitted', '1st Level Approver']) {
      expect.soft(trailEntry(a, step) ?? a.join(' | '), `${approved.ref}: ${step} shows the name and the date and time`).toMatch(new RegExp(`^${step} · (?!null)\\S.* ${DATE_TIME.source}`));
    }
    expect.soft(trailEntry(a, '2nd Level Approver') ?? a.join(' | '), `${approved.ref}: 2nd Level Approver shows the name and the date and time (Dev may approve a transfer at the 1st level alone, seen 2026-11-07)`).toMatch(new RegExp(`^2nd Level Approver · (?!null)\\S.* ${DATE_TIME.source}`));
    await page.keyboard.press('Escape');
    await tp.openDetail(pending.ref);
    const lines = (await tp.printFromDetail(pending.ref)).lines;
    expect.soft(field(lines, 'Status'), `${pending.ref}: Status as the list shows it`).toBe('Pending 1st-Level Review');
    const p = section(lines, 'Approval trail');
    expect.soft(trailEntry(p, 'Submitted') ?? p.join(' | '), `${pending.ref}: Submitted shows the name and the date and time`).toMatch(new RegExp(`^Submitted · \\S.* ${DATE_TIME.source}`));
    const first = trailEntry(p, '1st Level Approver') ?? p.join(' | ');
    expect.soft(first, `${pending.ref}: 1st Level Approver shows no approver yet ("-"), never "null"`).not.toMatch(/\bnull\b/);
    expect.soft(first, `${pending.ref}: 1st Level Approver has no date yet`).toMatch(/ -$/);
  });

  test('TC-762 Verify the transaction PDF footer shows who printed it and when', async ({ page, browser }, testInfo) => {
    const t = await transfer(page, browser, testInfo, 'approved');
    const tp = new PrintTransactionPage(page);
    const user = await tp.userName();
    await tp.openDetail(t.ref);
    const { lines } = await tp.printFromDetail(t.ref);
    const now = new Date(); // the laptop's (Philippine) time, as the app shows its dates
    const footer = lines.find((l) => l.startsWith('Printed by')) ?? '';
    const m = footer.match(PRINTED_BY);
    expect(m, `footer "Printed by <user> · <date time> Page 1 of 1" (got "${footer}")`).toBeTruthy();
    expect.soft(m![1], 'Printed by the logged-in user').toBe(user);
    expect.soft(m![2], 'printed today').toBe(appDate(now));
    const minutes = Math.abs(Number(m![3]) * 60 + Number(m![4]) - (now.getHours() * 60 + now.getMinutes()));
    expect.soft(Math.min(minutes, 1440 - minutes), `print time ${m![3]}:${m![4]} is the current time (${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}); 8 hours off means the PDF is in UTC`).toBeLessThanOrEqual(5);
    expect.soft(m![5], 'page number').toBe('Page 1 of 1');
  });

  test('TC-763 Verify Download PDF saves the transaction PDF', async ({ page, browser }, testInfo) => {
    const t = await transfer(page, browser, testInfo, 'approved');
    const tp = new PrintTransactionPage(page);
    const fromMenu = await tp.downloadFromMenu(t.ref);
    expect.soft(fromMenu.name, 'Actions > Download PDF: file named after the reference no.').toBe(`Transfer_${t.ref}.pdf`);
    await tp.openDetail(t.ref);
    const fromDetail = await tp.downloadFromDetail();
    expect.soft(fromDetail.name, 'Transaction detail > Download PDF: file named after the reference no.').toBe(`Transfer_${t.ref}.pdf`);
    const printed = await tp.printFromDetail(t.ref);
    expect(withoutFooter(fromMenu.lines), 'the menu download has the content of the printed PDF').toEqual(withoutFooter(printed.lines));
    expect(withoutFooter(fromDetail.lines), 'the pop-up download has the content of the printed PDF').toEqual(withoutFooter(printed.lines));
  });

  test('TC-764 Verify the transaction PDF of a transfer whose certificates are not printed yet', async ({ page, browser }, testInfo) => {
    const t = await transfer(page, browser, testInfo, 'submitted');
    const tp = new PrintTransactionPage(page);
    const user = await tp.userName();
    await tp.openDetail(t.ref);
    const { source } = await tp.detailRows();
    const { lines } = await tp.printFromDetail(t.ref);
    expect.soft(field(lines, 'Status'), 'Status').toBe('Submitted');
    expect.soft(field(lines, 'Encoded by'), 'Encoded by: the STO who saved the transfer').toBe(user);
    const transferor = source[0]?.holder ?? '?';
    const destination = section(lines, 'Destination certificates');
    expect.soft(destination.filter((l) => !l.includes('· balance')), 'transferee certificate "(pending)", with its shares').toEqual([expect.stringMatching(new RegExp(`^\\(pending\\) · .+ ${escapeRe(shares(t.transfer))}$`))]);
    expect.soft(destination.filter((l) => l.includes('· balance')), 'transferor\'s balance certificate "(pending)", with its shares').toEqual([`(pending) · ${transferor} · balance ${shares(t.onCert - t.transfer)}`]);
    expect.soft(section(lines, 'Approval trail'), 'approval trail').toEqual(['No approval history']);
  });

  test('TC-765 Verify printing the transaction does not change its status', async ({ page, browser }, testInfo) => {
    const cases = [
      { t: await transfer(page, browser, testInfo, 'submitted'), status: 'Submitted' },
      { t: await transfer(page, browser, testInfo, 'pending'), status: 'Pending 1st-Level Review' },
    ];
    const tp = new PrintTransactionPage(page);
    for (const { t, status } of cases) {
      expect(await tp.statusOf(t.ref), `${t.ref} before printing`).toBe(status);
      await tp.openDetail(t.ref);
      await tp.printFromDetail(t.ref);
      await tp.downloadFromDetail();
      await tp.closeDetail();
      await tp.downloadFromMenu(t.ref);
      expect.soft(await tp.statusOf(t.ref), `${t.ref} keeps its status after print and download`).toBe(status);
      const items = await tp.rowActions(t.ref);
      await page.keyboard.press('Escape');
      if (status === 'Submitted') expect.soft(items.some((i) => /^Print certificate/.test(i)), `${t.ref} still offers Print certificate(s) (${items.join(', ')})`).toBe(true);
    }
  });

  test('TC-767 Verify Print transaction is not offered for other transaction types', async ({ page }) => {
    const tp = new PrintTransactionPage(page);
    for (const type of ['Subscription', 'Direct issue', 'Redemption'] as const) {
      const { ref, items } = await tp.firstRowActions(type);
      if (items === null) continue; // no Actions menu at all
      expect.soft(items, `${type} ${ref}: no Print transaction`).not.toContain('Print transaction');
      expect.soft(items, `${type} ${ref}: no Download PDF`).not.toContain('Download PDF');
    }
  });
});
