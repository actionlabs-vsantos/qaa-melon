import { test, expect, runAsUser } from './fixtures';
import { TransactionHistoryPage, TYPES, API_TYPE, HistoryRow, HistoryReply, TxType } from './pages/TransactionHistoryPage';
import { ownTxData as txData, prepareTxData } from './helpers/reusableTxData';
import { HistoryData, historyData } from './helpers/certificateHistoryData';
import { needTx } from './helpers/transactionData';
import { USER_STATE, userSessionReady } from './helpers/roles';
import { routeGstatic } from './helpers/gstatic';

// Test titles must start with the test case ID from the dashboard so it can map results.
// Inquiry > Transaction History (user story STS-50 / IR-001, cases TC-972..986, plus TC-567 / TC-568 of TR-013).
// Runs as the User role (mrap_test1) on the automation's own transactions of the reusable company, made for the
// certificate history cases (helpers/certificateHistoryData.ts): posted direct issue of certificate 445 and the posted
// transfers TRF from 445 and from its balance certificate. The type filters check every result of the company.
// The screen as seen in Dev 2026-11-23: see pages/TransactionHistoryPage.ts.

runAsUser();

let h: HistoryData;
test.beforeAll(async ({ browser }, testInfo) => {
  test.setTimeout(2_400_000); // only long when the certificate history data does not exist yet (~15 min)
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

const refs = (rows: HistoryRow[]) => rows.map((r) => r.id);
const types = (rows: HistoryRow[]) => [...new Set(rows.map((r) => r.type))];
/** The number of results of one type, read from the inquiry API. */
const countOf = async (th: TransactionHistoryPage, company: string, type: TxType) =>
  (await th.api<HistoryReply>(`inquiry/transaction-history?companyCode=${company}&types=${API_TYPE[type]}&page=0&size=1`)).totalElements;

test.describe('Search parameters', () => {
  test('TC-972 Verify Search stays disabled until a company is selected', async ({ page }) => {
    const th = new TransactionHistoryPage(page);
    await th.open();
    expect(await th.screenText(), 'no results before a company is picked').toContain('No company selected');
    await expect(th.searchButton, 'Search with no company').toBeDisabled();
    await th.pickCompany(h.company);
    await expect(th.searchButton, 'Search once a company is selected').toBeEnabled();
  });

  test('TC-973 Verify searching by company returns the company\'s transactions of all types', async ({ page }) => {
    const th = new TransactionHistoryPage(page);
    const { url, reply } = await th.find(h.company);
    expect(url, 'no type filter sent').not.toMatch(/types=/);
    const title = await th.resultsTitle();
    expect.soft(title, 'results title').toMatch(new RegExp(`^All types · ${reply.totalElements} results`));
    expect.soft(title, 'record count under the table').toContain(`of ${reply.totalElements} record(s)`);
    const all = await th.all(url);
    expect(all.length, 'every result of the reply').toBe(reply.totalElements);
    for (const ref of [h.source!.ref, h.t1!.ref, h.t2!.ref]) expect.soft(refs(all), `own transaction ${ref}`).toContain(ref);
    expect.soft(types(all).length, `several transaction types (${types(all).join(', ')})`).toBeGreaterThan(1);
  });

  test('TC-974 Verify searching by stockholder returns only that stockholder\'s transactions', async ({ page }) => {
    const sh = txData().stockholders[1]; // the transferee of t1 / t2
    const th = new TransactionHistoryPage(page);
    const { url, reply } = await th.find(h.company, { stockholder: sh });
    expect(url, 'the search sends the stockholder').toContain(`stockholder=${sh}`);
    const all = await th.all(url);
    expect(all.length, 'results').toBe(reply.totalElements);
    const name = all.find((r) => r.stockholderCode === sh)?.stockholderName;
    expect(name, `a result of ${sh}`).toBeTruthy();
    for (const r of all) expect.soft(r.stockholderCode === sh || r.stockholderNames.includes(name!), `${r.id} names the stockholder (${r.stockholderNames.join(' / ')})`).toBe(true);
    expect.soft(refs(all), `transfers to ${sh}`).toEqual(expect.arrayContaining([h.t1!.ref, h.t2!.ref]));
    expect.soft(refs(all), `${h.source!.ref} (issued to another stockholder) is not listed`).not.toContain(h.source!.ref);
    const shown = (await th.rowCells()).map((c) => c[4]);
    for (const s of shown) expect.soft(s, 'the Stockholder column names the stockholder').toContain(name!);
  });

  test('TC-975 Verify searching by certificate no. returns only the transactions of that certificate', async ({ page }) => {
    const cert = h.source!.certificate;
    const th = new TransactionHistoryPage(page);
    const { url } = await th.find(h.company, { certificate: cert });
    expect(url, 'the search sends the certificate no.').toContain(`certificateNo=${cert}`);
    const all = await th.all(url);
    expect(refs(all).sort(), `the issue and the transfer of ${cert}`).toEqual([h.source!.ref, h.t1!.ref].sort());
    for (const r of all) expect.soft(r.certificateNumbers, `${r.id} certificate no.`).toContain(cert);
    for (const c of await th.rowCells()) expect.soft(c[3].split(/,\s*/), `${c[1]}: Certificate no. column`).toContain(cert);
  });

  test('TC-976 Verify a search with no matching transactions shows no results', async ({ page }) => {
    const th = new TransactionHistoryPage(page);
    const { reply } = await th.find(h.company, { certificate: '999999' });
    expect(reply.totalElements, 'no results').toBe(0);
    expect.soft(await th.resultsTitle(), 'results title').toMatch(/ · 0 results/);
    expect.soft(await th.screenText(), 'message').toContain('No transactions match your filters.');
    await expect(th.rows, 'no rows').toHaveCount(0);
  });

  test('TC-977 Verify Clear resets the search parameters and results', async ({ page }) => {
    const th = new TransactionHistoryPage(page);
    await th.find(h.company, { certificate: h.source!.certificate, types: ['Transfer'] });
    await expect(th.rows.first(), 'results before Clear').toBeVisible();
    await th.clearButton.click();
    await page.waitForTimeout(2500);
    // Flutter keeps hidden editing inputs with the old text: read the fields from the parameter group only.
    const form = (await th.form.ariaSnapshot()).replace(/\s+/g, ' ');
    expect.soft(form, 'Company emptied').not.toContain(h.company);
    expect.soft(form, 'Certificate no. emptied').not.toMatch(/textbox "Search certificate no\.": /);
    expect.soft(form, 'Stockholder empty').not.toMatch(/textbox "Search code or name": /);
    for (const t of TYPES) expect.soft(await th.typeBox(t).isChecked(), `${t} unticked`).toBe(false);
    expect.soft(await th.screenText(), 'results removed').toContain('No company selected');
    await expect.soft(th.rows, 'no rows').toHaveCount(0);
    await expect.soft(th.searchButton, 'Search disabled').toBeDisabled();
  });
});

test.describe('Filter by transaction type', () => {
  test('TC-978 Verify filtering by Transfer returns only share transfers', async ({ page }) => {
    const th = new TransactionHistoryPage(page);
    const { url, reply } = await th.find(h.company, { types: ['Transfer'] });
    expect(url, 'the search sends the type').toContain('types=Transfer');
    expect.soft(await th.resultsTitle(), 'results title').toMatch(new RegExp(`^Transfer · ${reply.totalElements} results?`));
    const all = await th.all(url);
    expect(all.length, 'every result').toBe(reply.totalElements);
    expect(types(all), 'transfers only, on every page').toEqual(['Transfer']);
    expect.soft(refs(all), 'own transfers').toEqual(expect.arrayContaining([h.t1!.ref, h.t2!.ref]));
    for (const c of await th.rowCells()) expect.soft(c[2], `${c[1]}: Type column`).toBe('Transfer');
  });

  test('TC-979 Verify each transaction type filter returns only transactions of that type', async ({ page }) => {
    const th = new TransactionHistoryPage(page);
    await th.open();
    await th.pickCompany(h.company);
    for (const type of TYPES.filter((t) => t !== 'Transfer')) {
      await th.tick(type);
      const { url, reply } = await th.search();
      await th.untick(type);
      expect.soft(url, `${type}: the search sends types=${API_TYPE[type]}`).toContain(`types=${API_TYPE[type]}`);
      expect.soft(await th.resultsTitle(), `${type}: results title`).toMatch(new RegExp(`^${type} · ${reply.totalElements} results?`));
      const all = await th.all(url);
      expect.soft(all.filter((r) => r.type !== API_TYPE[type]).map((r) => `${r.id} ${r.type}`), `${type}: no other type among ${all.length} results`).toEqual([]);
      for (const c of await th.rowCells()) expect.soft(c[2], `${type}: ${c[1]} Type column`).toBe(type);
      if (reply.totalElements === 0) expect.soft(await th.screenText(), `${type}: no-match message`).toContain('No transactions match your filters.');
    }
  });

  test('TC-980 Verify filtering by several transaction types returns only those types', async ({ page }) => {
    const th = new TransactionHistoryPage(page);
    const { url, reply } = await th.find(h.company, { types: ['Transfer', 'Direct issue'] });
    expect(url, 'both types sent').toMatch(/types=Transfer/);
    expect(url, 'both types sent').toMatch(/types=DirectIssue/);
    const expected = (await countOf(th, h.company, 'Transfer')) + (await countOf(th, h.company, 'Direct issue'));
    expect.soft(reply.totalElements, 'number of transfers + number of direct issues').toBe(expected);
    expect.soft(await th.resultsTitle(), 'results title').toMatch(new RegExp(`^Direct issue and Transfer · ${expected} results`));
    const all = await th.all(url);
    expect(types(all).sort(), 'only those two types').toEqual(['DirectIssue', 'Transfer']);
  });

  test('TC-981 Verify the transaction type filter applies together with the certificate no.', async ({ page }) => {
    const th = new TransactionHistoryPage(page);
    const { url } = await th.find(h.company, { certificate: h.source!.certificate, types: ['Transfer'] });
    expect(url, 'certificate no. and type sent').toMatch(new RegExp(`certificateNo=${h.source!.certificate}.*types=Transfer|types=Transfer.*certificateNo=${h.source!.certificate}`));
    const all = await th.all(url);
    expect(refs(all), `only the transfer of ${h.source!.certificate}, not ${h.source!.ref}`).toEqual([h.t1!.ref]);
  });
});

test.describe('Report generation', () => {
  test('TC-982 Verify the PDF report is generated for the selected transaction types', async ({ page }) => {
    const th = new TransactionHistoryPage(page);
    const { reply } = await th.find(h.company, { types: ['Transfer'] });
    await expect(th.generateReport, 'button names the selected type').toHaveAccessibleName('Generate report (PDF) · Transfer');
    const pdf = await th.pdf();
    expect(pdf.status, pdf.url).toBe(200);
    expect(pdf.url, 'the report asks for the selected type').toContain('types=Transfer');
    expect(pdf.type, 'a PDF file').toContain('application/pdf');
    expect.soft(pdf.tabUrl || pdf.downloaded, 'the PDF opens in a new tab or downloads').toMatch(/^blob:|\.pdf/);
    const text = pdf.lines.join('\n');
    expect.soft(text, 'title').toContain('Transaction History');
    expect.soft(text, 'company and number of transactions = number of results').toMatch(new RegExp(`${h.company}\\W+${reply.totalElements} transaction\\(s\\)`));
    const listed = [...new Set(text.match(/\b[A-Z]{3,4}-\d{6}\b/g) ?? [])];
    expect.soft(listed.filter((r) => !r.startsWith('TRF-')), 'transfers only').toEqual([]);
    expect.soft(listed, 'own transfers').toEqual(expect.arrayContaining([h.t1!.ref, h.t2!.ref]));
  });

  test('TC-983 Verify the transaction history PDF report shows the same details as the results', async ({ page }) => {
    const th = new TransactionHistoryPage(page);
    const { reply } = await th.find(h.company);
    const rows = await th.rowCells();
    const text = (await th.pdf()).lines.join('\n');
    expect.soft(text, 'number of transactions').toContain(`${reply.totalElements} transaction(s)`);
    for (const [date, ref, type, , , shares, status] of rows) {
      expect.soft(text, `${ref}: listed`).toContain(ref);
      const d = new Date(`${date}T00:00:00`);
      const pdfDate = `${String(d.getDate()).padStart(2, '0')}-${d.toLocaleString('en-US', { month: 'short' })}-${d.getFullYear()}`;
      expect.soft(text.includes(date) || text.includes(pdfDate), `${ref}: date ${date}`).toBe(true);
      expect.soft(text, `${ref}: shares ${shares}`).toContain(Number(shares.replace(/,/g, '')).toLocaleString('en-US'));
      expect.soft(text, `${ref}: type as on screen "${type}"`).toContain(type);
      expect.soft(text.replace(/\s+/g, ' '), `${ref}: status as on screen "${status.replace('Status: ', '')}"`).toContain(status.replace('Status: ', ''));
    }
    // Dev 2026-11-23: the PDF prints the API values (DirectIssue, Void, PendingFirstApproval) instead of the screen names.
    expect.soft(text.replace(/\s+/g, ''), 'no raw API status names').not.toMatch(/PendingFirstApproval|PendingSecondApproval/);
    expect.soft(text, 'no raw API type names').not.toMatch(/\bDirectIssue\b|\bVoid\b/);
  });
});

test.describe('Search results', () => {
  test('TC-984 Verify each result shows the transaction\'s status and key details', async ({ page }) => {
    const t1 = h.t1!;
    const th = new TransactionHistoryPage(page);
    const { reply } = await th.find(h.company, { certificate: t1.from });
    expect(await th.headers(), 'columns').toEqual(['DATE', 'REF NO.', 'TYPE', 'CERTIFICATE NO.', 'STOCKHOLDER', 'SHARES', 'STATUS', 'ACTIONS']);
    const row = (await th.rowCells()).find((c) => c[1] === t1.ref);
    expect(row, `${t1.ref} row`).toBeTruthy();
    const [date, , type, certs, holders, shares, status] = row!;
    const api = reply.content.find((r) => r.id === t1.ref)!;
    expect.soft(date, 'date').toBe(t1.date);
    expect.soft(type, 'type').toBe('Transfer');
    expect.soft(certs.split(/,\s*/).sort(), 'certificates: source and new ones').toEqual([t1.from, ...t1.certs!.map((c) => c.number)].sort());
    for (const n of api.stockholderNames) expect.soft(holders, `stockholder ${n}`).toContain(n);
    expect.soft(api.stockholderNames.length, 'transferor and transferee').toBe(2);
    expect.soft(Number(shares.replace(/,/g, '')), 'shares').toBe(api.shares);
    expect.soft(status, 'current status').toBe('Status: Posted');
  });

  test('TC-985 Verify View details shows the details of a transaction', async ({ page }) => {
    const t1 = h.t1!;
    const th = new TransactionHistoryPage(page);
    await th.find(h.company, { certificate: t1.from });
    const text = await th.viewDetails(t1.ref);
    // The dialog title "Transaction detail" is drawn but not in the accessibility tree (Dev 2026-11-23): the screenshot shows it.
    await test.info().attach('transaction-detail', { body: await page.screenshot(), contentType: 'image/png' });
    for (const [label, value] of [['Reference no.', t1.ref], ['Type', 'Transfer'], ['Date', t1.date!], ['Status', 'Posted'], ['Stock type', txData().stockType], ['Source certificate', t1.from], ['New certificate', t1.certs!.map((c) => c.number).join(', ')]]) {
      expect.soft(text, `${label}`).toContain(label);
      expect.soft(text, `${label}: ${value}`).toContain(value);
    }
    for (const label of ['Company', 'Shares', 'From', 'To', 'Approval trail', 'Posted']) expect.soft(text, label).toContain(label);
  });
});

test.describe('Read-only', () => {
  test('TC-986 Verify transactions cannot be edited from the transaction history inquiry', async ({ page }) => {
    const t1 = h.t1!;
    const th = new TransactionHistoryPage(page);
    await th.find(h.company, { certificate: t1.from });
    expect(await th.actionsOf(t1.ref), 'Actions offers View details only').toEqual(['View details']);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(800);
    const text = await th.viewDetails(t1.ref);
    // The "Read only" badge next to the title is drawn but not in the accessibility tree (Dev 2026-11-23): see the screenshot.
    await test.info().attach('transaction-detail-read-only', { body: await page.screenshot(), contentType: 'image/png' });
    expect.soft(text, 'the details are shown').toContain(t1.ref);
    await expect.soft(th.detail.getByRole('textbox'), 'no editable fields').toHaveCount(0);
    const buttons = await th.detail.getByRole('button').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()).filter(Boolean));
    expect.soft(buttons, 'only Close').toEqual(['Close']);
    await th.detail.getByRole('button', { name: 'Close' }).click();
    await expect(th.detail, 'closed').toHaveCount(0);
  });
});

test.describe('Posting (TR-013)', () => {
  // Moved from posting.spec.ts (2026-11-23): the transaction history inquiry exists now.
  test('TC-567 Verify a transaction that is not posted is shown in the transaction history inquiry with its current status', async ({ page }) => {
    // The inquiry lists every status so the user can monitor a transaction (STS-50, tester 2026-11-23).
    const th = new TransactionHistoryPage(page);
    const { url } = await th.find(h.company, { types: ['Direct issue'] });
    const pending = (await th.all(url)).find((r) => r.status === 'PendingFirstApproval');
    expect(pending, 'a printed direct issue pending approval is listed').toBeTruthy();
    // Show it on screen and check the status it is listed with.
    await th.enterCertificate(pending!.certificateNumbers[0]);
    await th.search();
    const row = (await th.rowCells()).find((c) => c[1] === pending!.id);
    expect(row, `${pending!.id} on screen`).toBeTruthy();
    expect.soft(row![6], `${pending!.id} current status`).toBe('Status: Pending 1st-Level Review');
  });

  test('TC-568 Verify a posted transaction is shown in the transaction history inquiry', async ({ page }) => {
    const th = new TransactionHistoryPage(page);
    const { url } = await th.find(h.company, { types: ['Direct issue'] });
    const row = (await th.all(url)).find((r) => r.id === h.source!.ref);
    expect(row, `the posted direct issue ${h.source!.ref}`).toBeTruthy();
    expect.soft(row!.status, 'status').toBe('Posted');
    expect.soft(row!.certificateNumbers, 'its certificate').toContain(h.source!.certificate);
  });
});
