import { test, expect, runAsUser } from './fixtures';
import { CertificateHistoryPage, CertificateHistory, screenDate } from './pages/CertificateHistoryPage';
import { ownTxData as txData, prepareTxData } from './helpers/reusableTxData';
import { HistoryData, historyData } from './helpers/certificateHistoryData';
import { needTx } from './helpers/transactionData';
import { apiGet } from './helpers/certificateRecords';
import { USER_STATE, userSessionReady } from './helpers/roles';
import { routeGstatic } from './helpers/gstatic';

// Test titles must start with the test case ID from the dashboard so it can map results.
// Inquiry > Stock Certificate History (user story STS-51 / IR-002, cases TC-896..905, plus TC-569 of TR-013).
// Runs as the User role (mrap_test1) on the automation's own data (helpers/certificateHistoryData.ts): a posted direct
// issue of 1,000 Common shares, two posted transfers (300 from it, then 200 from the balance certificate), a posted
// replacement and a posted certificate of the other stock type, all on the reusable company. No migrated data.
// The screen as seen in Dev 2026-11-21: see pages/CertificateHistoryPage.ts.

runAsUser();

let h: HistoryData;
test.beforeAll(async ({ browser }, testInfo) => {
  test.setTimeout(2_400_000); // the first run makes the certificates (direct issues, transfers, replacement: ~15 min)
  if (!userSessionReady()) return; // the cases are skipped by runAsUser
  await prepareTxData(browser);
  const d = txData();
  needTx(d, { company: true, stockholders: 2 });
  const context = await browser.newContext({ storageState: USER_STATE });
  await routeGstatic(context);
  try {
    h = await historyData(await context.newPage(), browser, testInfo, d);
  } finally {
    await context.close();
  }
});

/** The table rows of the result as text, one line per row. */
const lines = async (ch: CertificateHistoryPage) => (await ch.rowCells()).map((c) => c.join(' | '));
const found = (r: CertificateHistory) => r.outcome === 'FOUND';

test.describe('Search parameters', () => {
  test('TC-896 Verify Search stays disabled until the company code and certificate no. are entered', async ({ page }) => {
    const ch = new CertificateHistoryPage(page);
    await ch.open();
    await expect(ch.searchButton, 'Search with no parameters').toBeDisabled();
    await ch.pickCompany(h.company);
    await expect(ch.searchButton, 'Search with only the Company code').toBeDisabled();
    await ch.enterCertificate(h.source!.certificate);
    await expect(ch.searchButton, 'Search with Company code and Certificate no.').toBeEnabled();
  });

  test('TC-897 Verify the company name fills in from the company code', async ({ page }) => {
    // The registered name first: apiGet opens Transactions to pick up the session.
    const list = await apiGet<{ content?: Array<Record<string, string>> } | Array<Record<string, string>>>(page, `companies?status=ACTIVE&page=0&size=10&q=${h.company}`);
    const company = (Array.isArray(list) ? list : list.content ?? []).find((c) => Object.values(c).includes(h.company));
    expect(company, `${h.company} in the company list`).toBeTruthy();
    const registered = company!.name ?? company!.companyName ?? company!.registeredName;
    const ch = new CertificateHistoryPage(page);
    await ch.open();
    await expect(ch.companyName, 'Company name is empty (placeholder) before a company is picked').toBeVisible();
    await ch.pickCompany(h.company);
    await expect(ch.companyName, 'the placeholder is replaced by the company name').toHaveCount(0);
    const shown = await ch.companyNameValue();
    // The read-only field does not always expose its text: then the name the search reports for the company is used.
    if (shown) expect(shown, 'Company name = the registered name of the company').toContain(registered);
    else {
      await ch.enterCertificate(h.source!.certificate);
      expect((await ch.search()).history.company?.name, 'Company name = the registered name of the company').toBe(registered);
    }
    expect(await ch.companyNameEditable(), 'Company name cannot be typed over').toBe(false);
  });

  test('TC-898 Verify the stock type filter offers All types and the company\'s stock types', async ({ page }) => {
    const d = txData();
    const ch = new CertificateHistoryPage(page);
    await ch.open();
    await ch.pickCompany(h.company);
    await expect(ch.stockType('All types'), 'Stock type defaults to All types').toBeVisible();
    const wanted = [d.stockType, d.otherStockType];
    const { first, offered, all } = await ch.stockTypeOptions(wanted);
    expect(first, 'first option').toBe('All types');
    expect(offered, `the company's stock types (menu: ${all.join(', ')})`).toEqual(wanted);
  });

  test('TC-899 Verify a certificate no. that does not exist returns no history', async ({ page }) => {
    const ch = new CertificateHistoryPage(page);
    const { history } = await ch.find(h.company, '999999');
    expect(found(history), `reply outcome ${history.outcome}`).toBe(false);
    expect(await ch.screenText(), 'not found message').toMatch(/No certificate 999999 in .*Check the number, or change the company/);
    await expect(ch.historyTable, 'no history').toHaveCount(0);
    await expect(ch.generatePdf, 'no Generate PDF').toHaveCount(0);
  });
});

test.describe('Certificate history', () => {
  test('TC-900 Verify the history of an issued certificate shows its certificate no., shares and date issued', async ({ page }) => {
    const o = h.other!;
    const ch = new CertificateHistoryPage(page);
    const { history } = await ch.find(h.company, o.certificate, o.stockType);
    expect(found(history), `${o.certificate} (${o.stockType}) found`).toBe(true);
    const summary = await ch.summaryText();
    expect.soft(summary, 'certificate no.').toContain(`Certificate no. ${o.certificate} `);
    expect.soft(summary, 'shares').toContain('Original shares 100 ');
    expect.soft(summary, 'date issued').toContain(`Date issued ${screenDate(o.date!)}`);
    const rows = await lines(ch);
    expect(rows.length, `only the issue line, no transfer lines (${rows.join(' / ')})`).toBe(1);
    expect(rows[0], 'the issue line').toMatch(new RegExp(`Direct issue \\| ${o.ref} \\| New issue .*${o.certificate} .*100`));
  });

  test('TC-901 Verify the history shows the breakdown and date of each transfer of a certificate', async ({ page }) => {
    const { source, t1, t2 } = h;
    const ch = new CertificateHistoryPage(page);
    const { history } = await ch.find(h.company, source!.certificate);
    expect(found(history)).toBe(true);
    expect.soft(await ch.summaryText(), 'certificate no. and its shares').toMatch(new RegExp(`Certificate no. ${source!.certificate} .*Original shares 1,000 `));
    // Dev issues the untransferred remainder as a new (balance) certificate, so the second transfer is made from that
    // balance certificate and is shown in its history: each certificate is searched for its own transfer.
    for (const t of [t1!, t2!]) {
      if (t !== t1) await ch.find(h.company, t.from);
      const rows = await lines(ch);
      const row = rows.find((r) => r.includes(t.ref));
      expect.soft(row, `${t.from}: a line for ${t.ref} (${t.shares} shares); rows: ${rows.join(' / ')}`).toBeTruthy();
      if (!row) continue;
      expect.soft(row, `${t.ref}: date of transfer = its transaction date`).toContain(screenDate(t.date!));
      const to = t.certs!.find((c) => c.shares === t.shares)!;
      expect.soft(row, `${t.ref}: breakdown to certificate ${to.number} (${t.shares} shares)`).toMatch(new RegExp(`${to.number} · .*${t.shares} shares`));
      expect.soft(row, `${t.ref}: balance certificate ${t.balance}`).toMatch(new RegExp(`${t.balance} · .*Balance`));
    }
    // "oldest first": the issue of the source certificate comes before its transfer.
    await ch.find(h.company, source!.certificate);
    const refs = (await lines(ch)).map((r) => r.split(' | ')[2]);
    expect.soft(refs, 'oldest first: direct issue, then the transfer').toEqual([source!.ref, t1!.ref]);
  });

  test('TC-902 Verify the history of a replaced certificate shows the replacement', async ({ page }) => {
    const r = h.replacement!;
    const ch = new CertificateHistoryPage(page);
    const { history } = await ch.find(h.company, r.source);
    expect(history.outcome, `${r.source}: the search finds a replaced certificate`).toBe('REPLACED');
    const text = await ch.screenText();
    expect.soft(history.replacedByCertificateNumber ?? '', 'reply: replaced by').toBe(r.newCertificate);
    expect.soft(text, `the replacement ${r.ref} is shown`).toContain(r.ref);
    expect.soft(text, `the new certificate no. ${r.newCertificate}`).toContain(r.newCertificate!);
    // "Certificate 189 was replaced It was replaced by R-46 on 20 Nov 2026 (REP-000013, Lost/Destroyed) ..." (Dev 2026-11-21)
    expect.soft(text, 'the replacement date = its transaction date').toContain(screenDate(r.date!).replace(/-/g, ' '));
    // The message has no shares: "Open R-46" should show the new certificate (its summary with the shares). In Dev
    // 2026-11-21 the button does nothing (no request, screen unchanged).
    await page.getByRole('button', { name: `Open ${r.newCertificate}` }).click();
    await page.waitForTimeout(4000);
    expect.soft(await ch.summaryText(), `Open ${r.newCertificate} shows the new certificate with its shares`).toMatch(new RegExp(`Certificate no. ${r.newCertificate} .*Original shares \\d`));
  });

  test('TC-903 Verify the stock type filter limits the search to certificates of that type', async ({ page }) => {
    const d = txData();
    const o = h.other!;
    const ch = new CertificateHistoryPage(page);
    // The certificate of the other stock type, searched with its own type: found.
    const own = await ch.find(h.company, o.certificate, o.stockType);
    expect(found(own.history), `${o.certificate} with Stock type ${o.stockType}`).toBe(true);
    expect(own.url, 'the search sends the stock type').toMatch(/stockType=/i);
    // The same no. with Stock type Common: not that certificate (none, or a Common certificate with the same no.).
    const other = await ch.find(h.company, o.certificate, d.stockType);
    if (found(other.history)) {
      expect(other.history.stockType, 'a certificate of the chosen type').toBe(d.stockType);
      expect((other.history.transactions ?? []).map((t) => t.referenceNo), `not ${o.ref}`).not.toContain(o.ref);
    } else {
      await expect(ch.historyTable, 'no history').toHaveCount(0);
    }
  });
});

test.describe('PDF report', () => {
  test('TC-904 Verify a PDF of the certificate history can be generated and downloaded', async ({ page }) => {
    const ch = new CertificateHistoryPage(page);
    await ch.find(h.company, h.source!.certificate);
    const pdf = await ch.pdf();
    expect(pdf.status, pdf.url).toBe(200);
    expect(pdf.type, 'a PDF file').toContain('application/pdf');
    expect(pdf.size, 'not empty').toBeGreaterThan(500);
    expect(pdf.lines.length, 'the PDF has readable text').toBeGreaterThan(0);
    expect(pdf.tabUrl || pdf.downloaded, 'the PDF is downloaded, or opens in a new tab (save / download from the viewer)').toMatch(/^blob:|\.pdf|application\/pdf/);
  });

  test('TC-905 Verify the certificate history PDF contains the same details as the inquiry', async ({ page }) => {
    const ch = new CertificateHistoryPage(page);
    const { history } = await ch.find(h.company, h.source!.certificate);
    const text = (await ch.pdf()).lines.join('\n');
    expect.soft(text, 'company name').toContain(history.company!.name);
    expect.soft(text, 'company code').toContain(h.company);
    expect.soft(text, 'certificate no.').toContain(h.source!.certificate);
    expect.soft(text, 'original shares').toContain('1,000');
    for (const t of history.transactions ?? []) {
      expect.soft(text, `${t.referenceNo}: listed`).toContain(t.referenceNo);
      expect.soft(text, `${t.referenceNo}: date ${screenDate(t.dateOfTransfer)}`).toContain(screenDate(t.dateOfTransfer));
      // The breakdown cells wrap over several lines ("447 · Dela\nRosa, ...\n(balance) (700)").
      for (const b of t.toBreakdown) expect.soft(text, `${t.referenceNo}: breakdown certificate ${b.certificateNumber} (${b.shares})`).toMatch(new RegExp(`\\b${b.certificateNumber} ·[^]*?\\(?${b.shares.toLocaleString('en-US')}\\)?`));
    }
  });
});

test.describe('Posting (TR-013)', () => {
  test('TC-569 Verify a posted certificate is shown in the stock certificate history inquiry', async ({ page }) => {
    const t1 = h.t1!;
    const ch = new CertificateHistoryPage(page);
    const { history } = await ch.find(h.company, t1.from);
    expect(found(history), `source certificate ${t1.from} found`).toBe(true);
    const row = (await lines(ch)).find((r) => r.includes(t1.ref));
    expect(row, `the posted transfer ${t1.ref} in the history of ${t1.from}`).toBeTruthy();
    expect.soft(row, 'date of transfer').toContain(screenDate(t1.date!));
    expect.soft(row, 'shares transferred').toMatch(new RegExp(`${t1.shares} shares`));
  });
});
