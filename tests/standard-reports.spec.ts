import { test, expect, runAsUser } from './fixtures';
import { ReportsPage, num, isTotal } from './pages/ReportsPage';
import { blocked } from './helpers/blocked';
import { pdfItems, pdfRules } from './helpers/pdfText';
import { AMENDMENT_COMPANY, AmendmentPage, amendedAddress, amendedName } from './pages/AmendmentPage';
import { approverAccount, requireApproverRoles } from './helpers/approverRoles';
import { dateStamp } from './helpers/testData';

// STS-52 [IR-003] Standard Reporting Generation (Reports menu). Cases TC-906..948, one AC per report sub-task.
// Runs as the User role. Layout (title, subtext, parameters, columns, Print) is checked on the screen; the rows of a
// company are read from the backend the preview uses (GET /api/reports/<report>?companyCode=...). The "Search by
// company code / stockholder" type-ahead only keeps its suggestion list open with Flutter semantics off, so
// ReportsPage.searchAndSelect selects the record that way (works by hand; not an app defect).
// Test data (Dev): TESTCO1028100626 "Bayside Trading Corp 28100626" (stockholders Dela Rosa, Marco, 10281007 = code
// 1028100735 and 10281008; certificate 109 replaced by R-1; a 1,000-share subscription with 250.00 paid),
// TESTCO1029013120 (transfers TRF-000022 posted, TRF-000004 stuck before posting), APDE (Common + Redeemable Preferred).

runAsUser();

const CO = 'TESTCO1028100626';
const CO_NAME = 'Bayside Trading Corp 28100626';
const TR_CO = 'TESTCO1029013120';
const SH_CODE = '1028100735';
const SH_NAME = 'Dela Rosa, Marco, 10281007';
// STS-232 data (2026-11-21, tests/data-setup/sts232-replacement-report-probe.ts): new company, Common par 1, certificates
// 1-3 replaced by REP-000011 / 014 / 015 (one per reason), all approved and posted. Report rows, FROM then TO then reason.
const REP_CO = 'TESTCO1121004249';
const REP_HOLDER = 'Dela Rosa, Marco, 11210043';
const REP_ROWS = ([['1', 'R-1', '1,000', 'Lost/Destroyed'], ['2', 'R-2', '500', 'Buy-back'], ['3', 'R-3', '250', 'Transferred']] as const)
  .map(([from, to, shares, reason]) => [REP_CO, REP_HOLDER, from, '11/21/2026', shares, REP_HOLDER, to, '11/21/2026', shares, reason]);
/** Preview cells repeat their text ("X X", label + text): keep it once. */
const once = (s: string) => { const h = s.slice(0, (s.length - 1) / 2); return s === `${h} ${h}` ? h : s; };
const today = () => new Date().toLocaleDateString('en-US', { month: '2-digit', day: '2-digit', year: 'numeric' });

/** Selects a record on the screen; if the preview does not reload for it, that is a soft failure and the case goes on. */
async function select(rp: ReportsPage, kind: 'company' | 'stockholder', code: string) {
  const ok = kind === 'company' ? await rp.pickCompany(code) : await rp.searchAndSelect(kind, code);
  expect.soft(ok, `${kind} "${code}" can be searched and selected (the preview reloads for it)`).toBe(true);
  return ok;
}

test.describe('AC1 Report selection', () => {
  test('TC-906 Verify the Reports menu lists the standard reports and excludes obsolete reports', async ({ page }) => {
    const items = await new ReportsPage(page).menuItems();
    for (const name of ['Company Listing', 'Stockholder Listing', 'Certificate Listing', 'Stockholding Per Stockholder', 'Consolidated Stockholdings',
      'Stockholdings Per Stock Certificate', 'Subscription Payment Report', 'Not Fully Paid Subscription Report', 'Direct Issue Report',
      'Stock Transfer Report', 'Stock Certificate Replacement Report', 'Amendment Report']) {
      expect.soft(items.map((i) => i.toLowerCase()), `menu item "${name}"`).toContain(name.toLowerCase());
    }
    for (const obsolete of [/agent listing/i, /^subscription report$/i, /percent ownership/i]) {
      expect(items.filter((i) => obsolete.test(i)), `no ${obsolete} in the menu`).toEqual([]);
    }
  });

  test('TC-907 Verify the report date range starts in 1900 by default', async ({ page }) => {
    const rp = new ReportsPage(page);
    for (const path of ['certificate-listing', 'replacement', 'amendment']) {
      await rp.open(path);
      await expect(page.getByRole('button', { name: `01/01/1900 – ${today()}` }), `${path}: default date range`).toBeVisible();
    }
  });
});

test.describe('AC2 Company Listing', () => {
  test('TC-908 Verify the Company Listing shows the required columns with totals per company', async ({ page }) => {
    const rp = new ReportsPage(page);
    await rp.open('company-listing');
    expect(await rp.headers()).toEqual(['COMPANY CODE', 'COMPANY NAME', 'STOCK TYPE', 'AUTH. CAPITAL STOCK', 'SUBSCRIBED SHARES']);
    expect(await rp.pickCompany('APDE'), 'company APDE selected').toBe(true);
    const rows = await rp.rowCells();
    const types = rows.filter((r) => !isTotal(r));
    const total = rows.find((r) => r[2] === 'Total');
    expect(types.length, 'one row per stock type of APDE').toBeGreaterThan(1);
    expect(total, 'a Total row for the company').toBeTruthy();
    expect(num(total![3]), 'grand total of Auth. capital stock').toBeCloseTo(types.reduce((s, r) => s + num(r[3]), 0), 2);
    expect(num(total![4]), 'grand total of Subscribed shares').toBe(types.reduce((s, r) => s + num(r[4]), 0));
    // Subscribed shares is the "Subscribed shares" of the Company Share records (separate from Issued shares, BRD Company
    // Share fields), not what the stockholders hold: in Dev APDE has 0 subscribed and 150,000,000 issued shares.
    expect(num(total![4]), 'Subscribed shares of APDE = its Company Share records').toBe(await rp.subscribedShares('APDE'));
  });

  test('TC-909 Verify the Company Listing company search fills in the company name', async ({ page }) => {
    const rp = new ReportsPage(page);
    await rp.open('company-listing');
    // Dev: Company is one search-and-select field (no separate Company name field); after selection it shows the name.
    expect(await rp.pickCompany(CO), `company ${CO} selected`).toBe(true);
    await expect(page.getByRole('textbox').first(), 'the Company field shows the company name').toHaveValue(new RegExp(CO_NAME));
    const rows = await rp.rowCells();
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows.filter((c) => !isTotal(c))) expect(r.slice(0, 2), 'only the chosen company').toEqual([CO, CO_NAME]);
    // Subscribed shares of the company = the "Subscribed shares" of its Company Share records.
    expect.soft(num(rows.find((r) => r[2] === 'Total')![4]), `Subscribed shares of ${CO}`).toBe(await rp.subscribedShares(CO));
  });

  test('TC-910 Verify the Company Listing stock type filter limits the rows to that type', async ({ page }) => {
    const rp = new ReportsPage(page);
    await rp.open('company-listing');
    expect(await rp.pickCompany('APDE'), 'company APDE selected').toBe(true);
    const all = (await rp.rowCells()).filter((r) => !isTotal(r)).map((r) => r[2]);
    expect(new Set(all).size, 'All lists every stock type of APDE').toBeGreaterThan(1);
    await rp.choose('All stock types', 'Common');
    const common = (await rp.rowCells()).filter((r) => !isTotal(r));
    expect(common.length).toBeGreaterThan(0);
    for (const r of common) expect(r[2]).toBe('Common');
  });
});

test.describe('AC3 Stockholder Listing', () => {
  test('TC-911 Verify the Stockholder Listing shows the required columns including Email and Status', async ({ page }) => {
    const rp = new ReportsPage(page);
    await rp.open('stockholder-listing');
    await expect(page.getByRole('button', { name: 'Both', exact: true })).toBeVisible();
    const headers = await rp.headers();
    expect([...headers].sort()).toEqual(['ADDRESS', 'EMAIL', 'NATIONALITY', 'STATUS', 'STOCKHOLDER CODE', 'STOCKHOLDER NAME', 'TELEPHONE NO.', 'TIN']);
    const rows = await rp.rowCells();
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) expect(r[headers.indexOf('STATUS')]).toMatch(/^(Active|Deactivated|Inactive)$/);
  });

  test('TC-912 Verify the Stockholder Listing status filter lists Active, Inactive or Both', async ({ page }) => {
    const rp = new ReportsPage(page);
    await rp.open('stockholder-listing');
    const options = await rp.menuOptions('Both');
    expect(options, `status options: ${options.join(' | ')}`).toEqual(expect.arrayContaining(['Both', 'Active', 'Inactive (Deactivated)']));
    expect(options).toHaveLength(3);
    const both = await rp.total();
    const status = (await rp.headers()).indexOf('STATUS');
    expect(await rp.choose('Both', 'Active')).toContain('status=ACTIVE');
    const active = await rp.total();
    for (const r of await rp.rowCells()) expect(r[status]).toBe('Active');
    await rp.choose('Active', 'Inactive (Deactivated)');
    const inactive = await rp.total();
    for (const r of await rp.rowCells()) expect(r[status]).not.toBe('Active');
    expect(active + inactive, 'Active + Inactive = Both').toBe(both);
  });

  test('TC-913 Verify the Stockholder Listing stockholder search lists the selected stockholder', async ({ page }) => {
    const rp = new ReportsPage(page);
    await rp.open('stockholder-listing');
    await select(rp, 'stockholder', SH_CODE);
    const rows = await rp.rowCells();
    expect(rows.map((r) => r[0]), `only stockholder ${SH_CODE} is listed`).toEqual([SH_CODE]);
    expect(rows[0][1]).toBe(SH_NAME);
  });
});

test.describe('AC4 Certificate Listing', () => {
  test('TC-914 Verify the Certificate Listing shows the required columns, subtext and total shares', async ({ page }) => {
    const rp = new ReportsPage(page);
    await rp.open('certificate-listing');
    expect(await rp.subtext()).toBe('This report shows the history of all stock transfers of the company, such as replaced, transferred, issued, or cancelled shares.');
    expect(await rp.headers()).toEqual(['COMPANY CODE', 'STOCK TYPE', 'STOCK CERT NO.', 'DATE ISSUED', 'STOCKHOLDER NAME', 'NO. OF SHARES', 'CERTIFICATE STATUS']);
    await select(rp, 'company', CO);
    const rows = await rp.rowCells();
    const certs = rows.filter((r) => !isTotal(r));
    expect(certs.length, `certificates of ${CO}`).toBeGreaterThan(0);
    for (const r of certs) expect(r[0], 'only the chosen company').toBe(CO);
    await rp.lastPage();
    const grand = (await rp.rowCells()).find((r) => /grand total/i.test(r.join(' ')));
    expect(grand, 'a GRAND TOTAL row on the last page').toBeTruthy();
    // Compare with the shares of every certificate of the company (all pages).
    const data = await rp.data<{ shares: number }>('certificate-listing', { companyCode: CO, fromDate: '1900-01-01', toDate: new Date().toISOString().slice(0, 10), page: '0', size: '2000' });
    expect(data.length, 'every certificate of the company in one page of report data').toBe(await rp.total());
    expect(num(grand![5]), `grand total of No. of shares (${data.length} certificates)`).toBe(data.reduce((s, r) => s + Number(r.shares), 0));
    const { lines } = await rp.printPdf();
    expect(lines.some((l) => /total/i.test(l)), `the printed report has a grand total of No. of shares\n${lines.slice(-8).join('\n')}`).toBe(true);
  });

  test('TC-915 Verify the Certificate Listing date range limits the certificates by date issued', async ({ page }) => {
    const rp = new ReportsPage(page);
    await rp.open('certificate-listing');
    await select(rp, 'company', CO);
    type Cert = Record<string, string>;
    const all = await rp.data<Cert>('certificate-listing', { companyCode: CO, fromDate: '1900-01-01', toDate: new Date().toISOString().slice(0, 10) });
    const key = Object.keys(all[0] ?? {}).find((k) => /date|issuedOn/i.test(k))!;
    expect(key, `a date field in ${JSON.stringify(all[0])}`).toBeTruthy();
    const day = all.map((c) => String(c[key]).slice(0, 10)).filter((d) => /^\d{4}-/.test(d)).sort()[0]!;
    const oneDay = await rp.data<Cert>('certificate-listing', { companyCode: CO, fromDate: day, toDate: day });
    expect(oneDay.length).toBeGreaterThan(0);
    expect(oneDay.length).toBeLessThan(all.length);
    for (const c of oneDay) expect(String(c[key]).slice(0, 10)).toBe(day);
  });

  test('TC-916 Verify the Certificate Listing shows the status of issued, replaced and voided certificates', async ({ page }) => {
    const rp = new ReportsPage(page);
    await rp.open('certificate-listing');
    type Cert = { certificateNumber: string; certificateStatus?: string; status?: string };
    const certs = await rp.data<Cert>('certificate-listing', { companyCode: CO, fromDate: '1900-01-01', toDate: new Date().toISOString().slice(0, 10) });
    const status = (no: string) => { const c = certs.find((x) => x.certificateNumber === no); return c?.certificateStatus ?? c?.status; };
    expect(status('R-1'), 'replacement certificate R-1').toBe('Issued');
    expect.soft(status('109'), 'certificate 109 was replaced by R-1').toMatch(/Replaced|Cancelled/);
    expect(new Set(certs.map((c) => c.certificateStatus ?? c.status)).size, 'the company shows more than one status').toBeGreaterThan(1);
  });

  test('TC-964 Verify the Certificate Listing stock type filter limits the certificates to that type', async ({ page }) => {
    // TESTCO1120135906: 7 certificates (Common and Redeemable Preferred), one preview page.
    const STCO = 'TESTCO1120135906';
    const rp = new ReportsPage(page);
    await rp.open('certificate-listing');
    await select(rp, 'company', STCO);
    const options = await rp.menuOptions('All stock types');
    // The menu only builds the items on screen; the types further down are reached by choose() (it scrolls).
    expect(options[0], `stock type options: ${options.join(' | ')}`).toBe('All stock types');
    const certs = async () => (await rp.rowCells()).filter((r) => !isTotal(r));
    const grandTotal = async () => num((await rp.rowCells()).find((r) => /grand total/i.test(r.join(' ')))?.[5] ?? '');
    const all = await certs();
    expect(new Set(all.map((r) => r[1])), 'All lists every stock type of the company').toEqual(new Set(['Common', 'Redeemable Preferred']));
    let current = 'All stock types';
    for (const type of ['Common', 'Redeemable Preferred']) {
      await rp.choose(current, type);
      current = type;
      const rows = await certs();
      expect(rows.length, `${type} certificates`).toBe(all.filter((r) => r[1] === type).length);
      for (const r of rows) expect(r[0], 'only the chosen company').toBe(STCO);
      for (const r of rows) expect(r[1], `only ${type}`).toBe(type);
      expect(await grandTotal(), `${type}: grand total of No. of shares`).toBe(rows.reduce((s, r) => s + num(r[5]), 0));
    }
  });
});

test.describe('AC5 Stockholding per Stockholder', () => {
  test('TC-917 Verify the Stockholding per Stockholder shows the required columns, subtext and total amount', async ({ page }) => {
    const rp = new ReportsPage(page);
    await rp.open('stockholding-per-stockholder');
    expect(await rp.subtext()).toBe('This report shows all shares currently held by a stockholder across the AboitizPower group.');
    if (!(await select(rp, 'stockholder', SH_CODE))) return;
    // Dev 2026-11-20 also shows STOCKHOLDER CODE and DATE POSTED, which STS-225 does not list.
    expect.soft(await rp.headers()).toEqual(['STOCKHOLDER NAME', 'COMPANY CODE', 'CERTIFICATE NO.', 'STOCK TYPE', 'PAR VALUE', 'SHARES SUBSCRIBED', 'AMOUNT PAID']);
    const paid = (await rp.headers()).indexOf('AMOUNT PAID');
    // The preview pages 20 rows; the total is expected on the last page (as in the Certificate Listing).
    await rp.lastPage();
    const total = (await rp.rowCells()).find((r) => /total/i.test(r.join(' ')));
    expect(total, 'a total of Amount paid on the last page').toBeTruthy();
    const data = await rp.data<{ amountPaid: number }>('stockholding-per-stockholder', { stockholderCode: SH_CODE, page: '0', size: '2000' });
    expect(num(total![paid]), `total Amount paid (${data.length} certificates)`).toBeCloseTo(data.reduce((s, r) => s + r.amountPaid, 0), 2);
  });

  test('TC-918 Verify the Stockholding per Stockholder lists the holdings in every company of the stockholder', async ({ page }) => {
    const rp = new ReportsPage(page);
    await rp.open('stockholding-per-stockholder');
    await select(rp, 'stockholder', SH_CODE);
    const rows = await rp.data<{ companyCode: string }>('stockholding-per-stockholder', { stockholderCode: SH_CODE });
    const companies = new Set(rows.map((r) => r.companyCode));
    expect([...companies], `${SH_NAME} holds certificates in ${CO} and ${TR_CO}`).toEqual(expect.arrayContaining([CO, TR_CO]));
  });

  test('TC-919 Verify Print stays disabled until a stockholder is selected', async ({ page }) => {
    const rp = new ReportsPage(page);
    await rp.open('stockholding-per-stockholder');
    await expect(rp.print).toBeDisabled();
    await expect(page.getByText(/Select a stockholder to view their stockholding/)).toBeVisible();
    expect(await rp.rows.count(), 'no data before a stockholder is chosen').toBe(0);
  });
});

test.describe('AC6 Consolidated Stockholdings', () => {
  test('TC-920 Verify the Consolidated Stockholdings title, subtext and columns', async ({ page }) => {
    const rp = new ReportsPage(page);
    await rp.open('consolidated-stockholding');
    expect(await rp.title()).toBe('Consolidated Stockholdings');
    expect(await rp.subtext()).toBe('This report shows the current shareholdings (Subscribed Shares) of the company.');
    const headers = await rp.headers();
    expect(headers).not.toContain('STOCKHOLDER CODE');
    // Stock type, not the ticket's "Stockholder type" (tester 2026-11-20: the STS-226 note only removes Stockholder code).
    expect(headers).toEqual(['COMPANY CODE', 'STOCKHOLDER NAME', 'STOCK TYPE', 'SHARES SUBSCRIBED', 'AMOUNT SUBSCRIBED', 'PERCENT HOLDINGS']);
  });

  test('TC-921 Verify the Consolidated Stockholdings grand totals of amount subscribed and percent holdings', async ({ page }) => {
    const rp = new ReportsPage(page);
    await rp.open('consolidated-stockholding');
    if (await select(rp, 'company', CO)) {
      const rows = await rp.rowCells();
      expect(rows.some((r) => /total/i.test(r.join(' '))), 'a grand total row').toBe(true);
    }
    const data = await rp.data<{ percentHoldings: number }>('consolidated-stockholding', { companyCode: CO });
    expect(data.reduce((s, r) => s + r.percentHoldings, 0), 'Percent holdings add up to 100%').toBeCloseTo(100, 2);
  });

  test('TC-922 Verify the Consolidated Stockholdings shows one row per stockholder', async ({ page }) => {
    const rp = new ReportsPage(page);
    await rp.open('consolidated-stockholding');
    await select(rp, 'company', CO);
    type Row = { stockholderName: string; stockType: string; sharesSubscribed: number };
    const cons = await rp.data<Row>('consolidated-stockholding', { companyCode: CO });
    const det = await rp.data<Row>('detailed-stockholding', { companyCode: CO });
    const mine = cons.filter((r) => r.stockholderName === SH_NAME);
    expect(mine.length, `${SH_NAME} has one row per stock type`).toBe(new Set(mine.map((r) => r.stockType)).size);
    const certs = det.filter((r) => r.stockholderName === SH_NAME);
    expect(certs.length, 'the stockholder has several certificates').toBeGreaterThan(1);
    expect(mine.reduce((s, r) => s + r.sharesSubscribed, 0), 'Shares subscribed = sum of the certificates').toBe(certs.reduce((s, r) => s + r.sharesSubscribed, 0));
  });
});

test.describe('AC7 Stockholdings per Stock Certificate', () => {
  test('TC-923 Verify the Stockholdings per Stock Certificate title and subtext', async ({ page }) => {
    const rp = new ReportsPage(page);
    await rp.open('detailed-stockholding');
    expect(await rp.title()).toMatch(/^Stockholdings per Stock Certificate$/i);
    expect(await rp.subtext()).toBe('This report shows the current shareholdings of the company broken down per stock certificate, and includes issue date.');
  });

  test('TC-924 Verify the Stockholdings per Stock Certificate column order and totals', async ({ page }) => {
    const rp = new ReportsPage(page);
    await rp.open('detailed-stockholding');
    expect(await rp.headers()).toEqual(['COMPANY CODE', 'STOCKHOLDER NAME', 'CERTIFICATE NO.', 'DATE ISSUED', 'SHARES SUBSCRIBED', 'AMOUNT SUBSCRIBED', 'PERCENT HOLDINGS', 'STOCK TYPE']);
    if (await select(rp, 'company', CO)) {
      expect((await rp.rowCells()).some((r) => /total/i.test(r.join(' '))), 'grand totals').toBe(true);
    }
  });

  test('TC-925 Verify the Stockholdings per Stock Certificate lists one row per certificate', async ({ page }) => {
    const rp = new ReportsPage(page);
    await rp.open('detailed-stockholding');
    await select(rp, 'company', CO);
    const rows = await rp.data<{ stockholderName: string; certificateNumber: string; dateIssued: string; sharesSubscribed: number }>('detailed-stockholding', { companyCode: CO });
    const mine = rows.filter((r) => r.stockholderName === SH_NAME);
    expect(mine.length).toBeGreaterThan(1);
    expect(new Set(mine.map((r) => r.certificateNumber)).size, 'one row per certificate').toBe(mine.length);
    for (const r of mine) {
      expect(r.dateIssued).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(r.sharesSubscribed).toBeGreaterThan(0);
    }
    // Current shareholdings: a certificate that was replaced (109 -> R-1) is no longer held.
    expect.soft(mine.map((r) => r.certificateNumber), 'replaced certificate 109 is not a current holding').not.toContain('109');
  });
});

test.describe('AC8 Subscription Payment Report', () => {
  test('TC-926 Verify the Subscription Payment Report columns with Amount Paid-up and total subscribed amount', async ({ page }) => {
    const rp = new ReportsPage(page);
    await rp.open('subscription-payment');
    const headers = await rp.headers();
    expect(headers).toEqual(['REFERENCE NO.', 'STOCKHOLDER NAME', 'COMPANY CODE', 'SUBSCRIBED SHARES', 'AMOUNT PAID-UP', 'SUBSCRIBED AMOUNT']);
    expect(headers).not.toContain('UNIT PRICE');
    // Dev: this report's button is "Export to PDF" (Print in TC-947).
    const { lines } = await rp.printPdf(/^(Print|Export to PDF)$/);
    expect(lines.some((l) => /total/i.test(l)), `the report has a grand total of Subscribed amount\n${lines.slice(-8).join('\n')}`).toBe(true);
  });

  test('TC-927 Verify the Subscription Payment Report company from / to range', async ({ page }) => {
    const rp = new ReportsPage(page);
    await rp.open('subscription-payment');
    const labels = await rp.parameterLabels();
    expect(labels, 'parameters Company from and Company to').toMatch(/Company from.*Company to/i);
  });

  test('TC-928 Verify the Subscription Payment Report stock type filter', async ({ page }) => {
    const rp = new ReportsPage(page);
    await rp.open('subscription-payment');
    const all = await rp.total();
    const url = await rp.choose('All stock types', 'Preferred');
    expect(url).toContain('stockType=Preferred');
    const pref = await rp.total();
    expect(pref, 'Preferred lists fewer subscriptions than All').toBeLessThan(all);
  });
});

test.describe('AC9 Direct Issue Report', () => {
  test('TC-929 Verify the Direct Issue Report subtext and columns', async ({ page }) => {
    const rp = new ReportsPage(page);
    await rp.open('direct-issue');
    expect(await rp.subtext()).toBe('This report shows all original and additional issuances of shares.');
    const headers = await rp.headers();
    expect(headers).toEqual(['COMPANY CODE', 'STOCKHOLDER NAME', 'STOCK TYPE', 'CERTIFICATE NO.', 'PAR VALUE', 'SUBSCRIBED SHARES', 'PAID-UP CAPITAL']);
    expect(headers).not.toContain('PAID SHARES');
  });

  test('TC-930 Verify the Direct Issue Report lists only direct issuances', async ({ page }) => {
    const rp = new ReportsPage(page);
    await rp.open('direct-issue');
    expect(await rp.pickCompany(CO), `company ${CO} selected`).toBe(true);
    const certs = (await rp.rowCells()).map((r) => r[3]);
    expect(certs.length).toBeGreaterThan(0);
    expect(certs.filter((c) => /^R-/.test(c)), 'no replacement certificates').toEqual([]);
    const transfers = await rp.data<{ toCertificateNo: string }>('transfer', { companyCode: CO });
    const transferCerts = transfers.map((t) => t.toCertificateNo).filter(Boolean);
    expect(certs.filter((c) => transferCerts.includes(c)), 'no certificates issued by a transfer').toEqual([]);
  });

  test('TC-931 Verify the Direct Issue Report Paid-up Capital equals the paid amount of the issuance', async ({ page }) => {
    const rp = new ReportsPage(page);
    await rp.open('direct-issue');
    expect(await rp.pickCompany(CO), `company ${CO} selected`).toBe(true);
    const rows = await rp.rowCells();
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) expect(num(r[6]), `certificate ${r[3]}: Paid-up Capital = shares x par value`).toBeCloseTo(num(r[5]) * num(r[4]), 2);
  });
});

test.describe('AC10 Stock Transfer Report', () => {
  test('TC-932 Verify the Stock Transfer Report page and report title and subtext', async ({ page }) => {
    const rp = new ReportsPage(page);
    await rp.open('transfer');
    expect(await rp.subtext()).toBe('This report shows all stock transfers of the company, excluding direct issuances, replacement, and redemption of shares.');
    expect(await rp.title()).toBe('Stock Transfer Report');
  });

  test('TC-933 Verify the Stock Transfer Report FROM / TO columns and Transfer Reason column', async ({ page }) => {
    const rp = new ReportsPage(page);
    await rp.open('transfer');
    await select(rp, 'company', TR_CO);
    const headers = await rp.headers();
    expect(headers.slice(0, 9).map((h) => h.replace(/^(FROM|TO)\s+/, ''))).toEqual(['COMPANY CODE', 'STOCKHOLDER NAME', 'CERTIFICATE NO.', 'DATE ISSUED', 'NO. OF SHARES', 'STOCKHOLDER NAME', 'CERTIFICATE NO.', 'DATE ISSUED', 'NO. OF SHARES']);
    expect(headers.at(-1), 'Transfer Reason is the last column').toBe('TRANSFER REASON');
  });

  test('TC-934 Verify the printed Stock Transfer Report has lines between FROM / TO and between transactions', async () => {
    blocked('Lines drawn in the printed PDF are a visual check, not automated; Print also needs a company, which cannot be selected in Dev (2026-11-20)');
  });

  test('TC-935 Verify the Stock Transfer Report excludes direct issuances, replacements and redemptions', async ({ page }) => {
    const rp = new ReportsPage(page);
    await rp.open('transfer');
    await select(rp, 'company', TR_CO);
    const rows = await rp.data<{ transactionRef: string }>('transfer', { companyCode: TR_CO });
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.map((r) => r.transactionRef).filter((r) => !/^TRF-/.test(r)), 'only transfers').toEqual([]);
  });
});

test.describe('AC11 Stock Certificate Replacement Report', () => {
  test('TC-936 Verify the Stock Certificate Replacement Report title and subtext', async ({ page }) => {
    const rp = new ReportsPage(page);
    await rp.open('replacement');
    expect(await rp.title()).toBe('Stock Certificate Replacement Report');
    expect(await rp.subtext()).toBe('This report shows all stock certificate replacements of the company, by reason of lost certificate, change of name, and others.');
    const { lines } = await rp.printPdf();
    expect(lines.slice(0, 6).join(' '), 'title of the printed report').toContain('Stock Certificate Replacement Report');
  });

  test('TC-937 Verify the Stock Certificate Replacement Report FROM / TO columns and Replacement Reason', async ({ page }) => {
    const rp = new ReportsPage(page);
    await rp.open('replacement');
    expect(await rp.parameterLabels(), 'parameters').toMatch(/Company[^]*Stock type/);
    await expect(rp.companySearch, 'Company is a search and select field').toBeVisible();
    expect((await rp.menuOptions('All stock types'))[0], 'Stock type has an "All" option').toBe('All stock types');
    const headers = await rp.headers();
    expect(headers.map((h) => h.replace(/^(FROM|TO)\s+/, ''))).toEqual(['COMPANY CODE', 'STOCKHOLDER NAME', 'CERTIFICATE NO.', 'DATE ISSUED', 'NO. OF SHARES', 'STOCKHOLDER NAME', 'CERTIFICATE NO.', 'DATE ISSUED', 'NO. OF SHARES', 'REPLACEMENT REASON']);
    await select(rp, 'company', REP_CO);
    const rows = (await rp.rowCells()).map((r) => r.map(once)).filter((r) => !isTotal(r));
    expect(rows, 'one row per posted replacement of the company').toEqual(REP_ROWS);
  });

  test('TC-938 Verify the printed Stock Certificate Replacement Report has lines between FROM / TO and between transactions', async ({ page }) => {
    const rp = new ReportsPage(page);
    await rp.open('replacement');
    await select(rp, 'company', REP_CO);
    const { body } = await rp.printPdf();
    const items = pdfItems(body);
    const rules = pdfRules(body);
    const xOf = (text: string, nth = 0) => items.filter((i) => i.text === text)[nth]?.x ?? NaN;
    // Vertical line between the last FROM column (No. of shares) and the first TO column (Stockholder name), on every row.
    const fromEnd = xOf('No. of shares', 0);
    const toStart = xOf('Stockholder name', 1);
    const vertical = rules.filter((r) => r.x1 === r.x2 && r.x1 > fromEnd && r.x1 < toStart);
    const certX = xOf('Certificate no.', 0);
    const rowYs = REP_ROWS.map(([, , cert]) => items.find((i) => i.text === cert && Math.abs(i.x - certX) < 1)?.y ?? NaN);
    expect(rowYs.every((y) => !Number.isNaN(y)), 'the three replacements are in the PDF').toBe(true);
    for (const y of rowYs) {
      expect(vertical.some((r) => Math.min(r.y1, r.y2) < y && Math.max(r.y1, r.y2) > y), `vertical FROM / TO line at the row y=${y}`).toBe(true);
    }
    // Horizontal line across the table between consecutive replacements.
    const horizontal = rules.filter((r) => r.y1 === r.y2 && r.x2 - r.x1 > 500);
    for (let i = 0; i + 1 < rowYs.length; i++) {
      expect(horizontal.some((r) => r.y1 < rowYs[i] && r.y1 > rowYs[i + 1]), `horizontal line between replacement ${i + 1} and ${i + 2}`).toBe(true);
    }
  });
});

test.describe('AC12-AC14 Amendment Report', () => {
  const expectHeaders = async (rp: ReportsPage, type: RegExp, headers: string[]) => {
    await rp.open('amendment');
    await rp.choose('All amendment types', type);
    expect(await rp.headers()).toEqual(headers);
    const rows = await rp.rowCells();
    expect(rows.length, 'a posted amendment of the type').toBeGreaterThan(0);
  };

  test('TC-939 Verify the Amendment Report for Company Address shows the former and new values', async ({ page, browser }, testInfo) => {
    // STS-235. Own data: posts a fresh Company Address amendment on the automation company AMENDMENT_COMPANY (not
    // migrated data), then finds that amendment's row by its unique remarks. Dev 2026-11-21 adds a STOCK TYPE column
    // ("-" for addresses) that STS-235 does not list: soft, so the row values are still checked.
    test.setTimeout(900_000);
    const ap = new AmendmentPage(page);
    await ap.openTransactions();
    const company = await ap.company();
    const remarks = `STS-235 change of principal office address ${dateStamp()}`;
    const address = amendedAddress();
    const a = await ap.create(testInfo, { types: ['Company Address'], address, remarks });
    await requireApproverRoles(browser, ['firstApprover']);
    let status = (await AmendmentPage.asRole(browser, await approverAccount(browser, 'firstApprover'), (p) => p.decideOn(a.transactionId, 'Approve', 'Endorsed for testing'))).status;
    if (!/^Posted$/i.test(status)) {
      status = (await AmendmentPage.asRole(browser, await approverAccount(browser, 'secondApprover'), (p) => p.decideOn(a.transactionId, 'Approve', 'Approved for testing'))).status;
    }
    expect(status, `${a.transactionId} is posted`).toMatch(/Posted/i);

    const rp = new ReportsPage(page);
    await rp.open('amendment');
    await select(rp, 'company', AMENDMENT_COMPANY);
    await rp.choose('All amendment types', /^Company address$/i);
    const headers = await rp.headers();
    expect.soft(headers, 'the STS-235 columns').toEqual(['COMPANY NAME', 'AMENDMENT TYPE', 'FORMER COMPANY ADDRESS', 'NEW COMPANY ADDRESS', 'REMARKS']);
    const rows = (await rp.rowCells()).map((r) => r.map((c) => once(c.replace(/\n/g, ' '))));
    testInfo.attach('amendment-rows.json', { body: JSON.stringify(rows, null, 2), contentType: 'application/json' });
    const row = rows.find((r) => r[headers.indexOf('REMARKS')] === remarks);
    expect(row, `the row of ${a.transactionId} (remarks "${remarks}")`).toBeTruthy();
    const cell = (h: string) => row![headers.indexOf(h)];
    expect.soft(cell('COMPANY NAME'), 'Company name').toBe(company.name);
    expect.soft(cell('AMENDMENT TYPE'), 'Amendment type').toBe('Company address');
    expect.soft(cell('FORMER COMPANY ADDRESS'), 'Former company address = the address before the amendment').toBe(company.principalAddress);
    expect.soft(cell('NEW COMPANY ADDRESS'), 'New company address = the amended address').toBe(address);
    for (const r of rows) expect.soft(r[0], 'only the selected company').toBe(company.name);

    // The printed report follows the STS-235 template (Amendment Report - Company Address.pdf).
    const text = (await rp.printPdf()).lines.join('\n');
    testInfo.attach('amendment-pdf.txt', { body: text, contentType: 'text/plain' });
    expect.soft(text, 'PDF title').toContain('Amendment Report (Company Address)');
    expect.soft(text.replace(/\s+/g, ' ').toUpperCase(), 'PDF columns').toContain('COMPANY NAME AMENDMENT TYPE FORMER COMPANY ADDRESS NEW COMPANY ADDRESS REMARKS');
    // Long cells wrap over several PDF lines, interleaved with the other columns: check the words, not one string.
    for (const word of `${remarks} ${address}`.split(' ')) expect.soft(text, `PDF row of the amendment ("${word}")`).toContain(word);
  });

  test('TC-940 Verify the Amendment Report for Company Name shows the former and new values', async ({ page, browser }, testInfo) => {
    // STS-236. Own data: a Company name amendment of AMENDMENT_COMPANY posted in this run (older rows of that company and
    // the migrated rows are not used). Dev 2026-11-21: the preview adds a STOCK TYPE column ("-") that the ticket and
    // the printed report do not have.
    test.setTimeout(900_000);
    const ap = new AmendmentPage(page);
    await ap.openTransactions();
    const before = (await ap.company()).name;
    const name = amendedName(before);
    const remarks = `SEC approval of change of corporate name ${dateStamp()}`;
    const a = await ap.create(testInfo, { types: ['Company name'], name, remarks });
    await requireApproverRoles(browser, ['firstApprover']);
    let status = (await AmendmentPage.asRole(browser, await approverAccount(browser, 'firstApprover'), (p) => p.decideOn(a.transactionId, 'Approve', 'Endorsed for testing'))).status;
    if (!/^Posted$/i.test(status)) {
      status = (await AmendmentPage.asRole(browser, await approverAccount(browser, 'secondApprover'), (p) => p.decideOn(a.transactionId, 'Approve', 'Approved for testing'))).status;
    }
    expect(status, `${a.transactionId} is posted`).toMatch(/Posted/i);

    const columns = ['COMPANY NAME', 'AMENDMENT TYPE', 'FORMER COMPANY NAME', 'NEW COMPANY NAME', 'REMARKS'];
    const rp = new ReportsPage(page);
    await rp.open('amendment');
    await select(rp, 'company', AMENDMENT_COMPANY);
    await rp.choose('All amendment types', /^Company name$/i);
    const headers = await rp.headers();
    expect.soft(headers, 'preview columns (STS-236)').toEqual(columns);
    const col = (h: string) => headers.indexOf(h);
    const rows = (await rp.rowCells()).map((r) => r.map((c) => once(c.replace(/\n/g, ' '))));
    testInfo.attach('amendment-rows.json', { body: JSON.stringify(rows, null, 2), contentType: 'application/json' });
    const row = rows.find((r) => r[col('REMARKS')] === remarks);
    expect(row, `the row of ${a.transactionId} (${before} -> ${name}, remarks "${remarks}")`).toBeTruthy();
    expect.soft(row![col('NEW COMPANY NAME')], 'new company name').toBe(name);
    expect(row![col('AMENDMENT TYPE')]).toBe('Company name');
    expect(row![col('FORMER COMPANY NAME')], 'former company name').toBe(before);
    expect(row![col('REMARKS')], 'remarks of the amendment').toBe(remarks);
    expect.soft(row![col('COMPANY NAME')], 'company name = the current (new) name').toBe(name);

    const text = (await rp.printPdf()).lines.join('\n');
    expect.soft(text, 'PDF title').toContain('Amendment Report (Company Name)');
    expect.soft(text, 'PDF columns').toContain(columns.join(' '));
    // Long names and remarks wrap onto a second PDF line, so the row is found by its remarks with the line breaks ignored.
    expect.soft(text.replace(/\s+/g, ' '), 'PDF row of the amendment').toContain(remarks);
  });

  test('TC-941 Verify the Amendment Report for Company Shares shows the former and new values', async ({ page, browser }, testInfo) => {
    // STS-237. Own data: posts a fresh Company Shares amendment (authorized stock + 500,000) on the automation company
    // AMENDMENT_COMPANY (not migrated data), then finds that amendment's row by its unique remarks.
    test.setTimeout(900_000);
    const ap = new AmendmentPage(page);
    await ap.openTransactions();
    const company = await ap.company();
    const [sc] = await ap.shareClasses();
    if (!sc) blocked(`${AMENDMENT_COMPANY} has no company share record to amend`);
    const remarks = `STS-237 increase of authorized stock ${dateStamp()}`;
    const authorized = sc.authorizedShares + 500_000;
    const a = await ap.create(testInfo, { types: ['Company Shares'], stockType: sc.stockType, authorized, remarks });
    await requireApproverRoles(browser, ['firstApprover']);
    let status = (await AmendmentPage.asRole(browser, await approverAccount(browser, 'firstApprover'), (p) => p.decideOn(a.transactionId, 'Approve', 'Endorsed for testing'))).status;
    if (!/^Posted$/i.test(status)) {
      status = (await AmendmentPage.asRole(browser, await approverAccount(browser, 'secondApprover'), (p) => p.decideOn(a.transactionId, 'Approve', 'Approved for testing'))).status;
    }
    expect(status, `${a.transactionId} is posted`).toMatch(/Posted/i);

    const rp = new ReportsPage(page);
    await rp.open('amendment');
    await select(rp, 'company', AMENDMENT_COMPANY);
    await rp.choose('All amendment types', /^Company shares$/i);
    expect(await rp.headers()).toEqual(['COMPANY NAME', 'AMENDMENT TYPE', 'BEFORE AMENDMENT', 'AFTER AMENDMENT', 'STOCK TYPE', 'REMARKS']);
    const rows = (await rp.rowCells()).map((r) => r.map((c) => once(c.replace(/\s+/g, ' '))));
    testInfo.attach('amendment-rows.json', { body: JSON.stringify(rows, null, 2), contentType: 'application/json' });
    const row = rows.find((r) => r[5] === remarks);
    expect(row, `the row of ${a.transactionId} (remarks "${remarks}")`).toBeTruthy();
    expect(row).toEqual([company.name, 'Company shares', sc.authorizedShares.toLocaleString('en-US'), authorized.toLocaleString('en-US'), sc.stockType, remarks]);
    for (const r of rows) expect.soft(r[0], 'only the selected company').toBe(company.name);
  });

  test('TC-942 Verify the Amendment Report amendment type filter lists only that type', async ({ page }) => {
    const rp = new ReportsPage(page);
    await rp.open('amendment');
    // STS-235/236/237: Amendment type is a dropdown with Company name, Company address and Company shares.
    expect(await rp.menuOptions('All amendment types')).toEqual(expect.arrayContaining(['Company name', 'Company address', 'Company shares']));
    let current: string | RegExp = 'All amendment types';
    for (const option of [/^Company name$/i, /^Company address$/i, /^Company shares$/i]) {
      await rp.choose(current, option);
      current = option;
      const rows = await rp.rowCells();
      for (const r of rows) expect(r[1], `rows of ${option}`).toMatch(option);
    }
  });
});

test.describe('AC15 Not Fully Paid Subscription Report', () => {
  test('TC-943 Verify the Not Fully Paid Subscription Report columns with Paid-up capital last', async ({ page }) => {
    const rp = new ReportsPage(page);
    await rp.open('not-fully-paid-subscription');
    expect(await rp.headers()).toEqual(['COMPANY CODE', 'STOCKHOLDER NAME', 'NO. OF SHARES SUBSCRIBED', 'PAR VALUE', 'TOTAL AMOUNT PAID', 'BALANCE', 'PAID-UP CAPITAL']);
  });

  test('TC-944 Verify the Not Fully Paid Subscription Report lists only subscriptions with a balance', async ({ page }) => {
    const rp = new ReportsPage(page);
    await rp.open('not-fully-paid-subscription');
    const rows = await rp.rowCells();
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) expect(num(r[5]), `${r[0]} ${r[1]}: balance`).toBeGreaterThan(0);
  });

  test('TC-945 Verify the Not Fully Paid Subscription Report balance and paid-up capital values', async ({ page }) => {
    const rp = new ReportsPage(page);
    await rp.open('not-fully-paid-subscription');
    const row = (await rp.rowCells()).find((r) => r[0] === CO && r[2] === '1,000' && r[4] === '250.00');
    expect(row, `${CO}: 1,000 shares at 1.00 with 250.00 paid`).toBeTruthy();
    expect(row!.slice(3)).toEqual(['1.00', '250.00', '750.00', '250.00']);
    for (const r of await rp.rowCells()) {
      expect(num(r[5]), `${r[0]} ${r[1]}: Balance = shares x par - paid`).toBeCloseTo(num(r[2]) * num(r[3]) - num(r[4]), 2);
    }
  });
});

test.describe('AC16 Redemption Report', () => {
  // Own data made for this report on 2026-11-21 (tests/data-setup/redemption-report-data.ts): Redeemable Preferred
  // certificates 1 (5,000; RED-000050 Reissuable 2,000, posted), 2 (3,000; RED-000051 Decrease, posted) and 3 (1,000;
  // RED-000052 Reissuable 500, pending approval), Common certificate 1 (4,000, never redeemed: Dev only offers
  // Redeemable Preferred on the Redemption form).
  const RCO = 'TESTCO1121002726';
  const HOLDER = 'Dela Rosa, Marco, 11210029';
  const TREASURY = 'Bayside Trading Corp 21002726 (TREASURY)';
  const RP = 'Redeemable Preferred';
  const COLUMNS = ['COMPANY CODE', 'STOCKHOLDER NAME', 'DATE ISSUED', 'STOCK TYPE', 'CERTIFICATE STATUS', 'CERTIFICATE NO.', 'NUMBER OF SHARES'];
  /** The preview rows of the company: [code, name, date, type, status, cert no., shares]. */
  const opened = async (rp: ReportsPage) => {
    await rp.open('redemption');
    expect(await select(rp, 'company', RCO), `company ${RCO} selected`).toBe(true);
    return (await rp.rowCells()).filter((r) => !isTotal(r));
  };

  test('TC-965 Verify the Redemption Report is listed in the Reports menu with its parameters', async ({ page }) => {
    const rp = new ReportsPage(page);
    expect(await rp.menuItems()).toContain('Redemption Report');
    await rp.open('redemption');
    expect(await rp.title()).toBe('Redemption Report');
    // Dev also has a Date range (01/01/1900 - today) that STS-234 does not list.
    expect(await rp.parameterLabels(), 'Company (required) and Stock type').toMatch(/^Company \*\s+Stock type\b/);
    await expect(rp.companySearch, 'Company is a search and select').toBeVisible();
    await expect(rp.print, 'Print before a company is chosen').toBeDisabled();
    // The stock type list holds every stock type of the system and only builds the items on screen (TC-970 picks them).
    const options = await rp.menuOptions('All stock types');
    expect(options[0], `stock type options: ${options.join(' | ')}`).toBe('All stock types');
    await select(rp, 'company', RCO);
    await expect(rp.print, 'Print once the preview loads').toBeEnabled();
  });

  test('TC-966 Verify the Redemption Report shows the required columns', async ({ page }) => {
    const rp = new ReportsPage(page);
    await rp.open('redemption');
    expect(await rp.headers()).toEqual(COLUMNS);
  });

  test('TC-967 Verify a posted Reissuable redemption is listed with the redeemed and treasury certificates', async ({ page }) => {
    const rows = await opened(new ReportsPage(page));
    const redeemed = rows.find((r) => r[1] === HOLDER && r[5] === '1');
    expect(redeemed, `certificate 1 of ${HOLDER}\n${rows.join('\n')}`).toBeTruthy();
    expect([redeemed![0], redeemed![3], redeemed![4], num(redeemed![6])]).toEqual([RCO, RP, 'Redeemed', 2000]);
    expect(redeemed![2], 'date issued').toMatch(/\d/);
    const treasury = rows.find((r) => r[1] === TREASURY);
    expect(treasury, `treasury certificate\n${rows.join('\n')}`).toBeTruthy();
    expect([treasury![0], treasury![3], treasury![4], num(treasury![6])]).toEqual([RCO, RP, 'Treasury', 2000]);
    expect(treasury![5], 'treasury certificate no.').toBeTruthy();
  });

  test('TC-968 Verify a posted Decrease in capital stock redemption is listed as cancelled', async ({ page }) => {
    const rows = await opened(new ReportsPage(page));
    const cancelled = rows.find((r) => r[1] === HOLDER && r[5] === '2');
    expect(cancelled, `certificate 2 of ${HOLDER}\n${rows.join('\n')}`).toBeTruthy();
    expect([cancelled![0], cancelled![3], cancelled![4], num(cancelled![6])]).toEqual([RCO, RP, 'Cancelled', 3000]);
    expect(rows.filter((r) => r[1] === TREASURY), 'only the treasury certificate of RED-000050 (2,000 shares)').toHaveLength(1);
  });

  test('TC-969 Verify a redemption that is not posted and certificates never redeemed are not listed', async ({ page }) => {
    const rows = await opened(new ReportsPage(page));
    expect(rows.filter((r) => r[3] === RP && r[5] === '3'), 'certificate 3 (RED-000052 not posted)').toEqual([]);
    expect(rows.filter((r) => r[3] === 'Common'), 'Common certificate 1 (never redeemed)').toEqual([]);
    expect(rows, 'only the 3 certificates of the posted redemptions').toHaveLength(3);
  });

  test('TC-970 Verify the Redemption Report stock type filter limits the rows to that type', async ({ page }) => {
    const rp = new ReportsPage(page);
    const all = await opened(rp);
    expect(all).toHaveLength(3);
    // The list is alphabetical and choose() only scrolls down: Common first, then Redeemable Preferred.
    await rp.choose('All stock types', 'Common');
    expect((await rp.rowCells()).filter((r) => !isTotal(r)), 'no Common rows').toEqual([]);
    expect(await rp.total()).toBe(0);
    expect(decodeURIComponent((await rp.choose('Common', RP)).replace(/\+/g, ' '))).toContain(`stockType=${RP}`);
    const pref = (await rp.rowCells()).filter((r) => !isTotal(r));
    expect(pref).toEqual(all);
  });

  test('TC-971 Verify Print produces the Redemption Report as a PDF with the same content as the preview', async ({ page }) => {
    const rp = new ReportsPage(page);
    const rows = await opened(rp);
    const { lines } = await rp.printPdf();
    const text = lines.join('\n');
    expect.soft(text, 'PDF title').toContain('Redemption Report');
    for (const h of COLUMNS) expect.soft(text.toUpperCase().replace(/\s+/g, ' '), `PDF column ${h}`).toContain(h);
    for (const r of rows) {
      for (const c of [r[1], r[4], r[6]]) expect.soft(text, `PDF row of certificate ${r[5]} (${r[1]}): ${c}`).toContain(c);
    }
  });
});

test.describe('AC17 Print', () => {
  test('TC-946 Verify Print produces the report as a PDF with the same content as the preview', async ({ page }) => {
    const rp = new ReportsPage(page);
    for (const [path, pick] of [['company-listing', CO], ['direct-issue', CO], ['certificate-listing', '']] as const) {
      await rp.open(path);
      if (pick) expect(await rp.pickCompany(pick), `${path}: company ${pick} selected`).toBe(true);
      const title = await rp.title();
      const sub = await rp.subtext();
      const headers = await rp.headers();
      const firstRow = (await rp.rowCells())[0] ?? [];
      const { lines } = await rp.printPdf();
      const text = lines.join('\n');
      expect.soft(text, `${path}: PDF title`).toContain(title);
      expect.soft(text.replace(/\s+/g, ' '), `${path}: PDF subtext`).toContain(sub);
      for (const h of headers) expect.soft(text.toUpperCase(), `${path}: PDF column ${h}`).toContain(h);
      // The PDF font has no peso sign: amounts are compared without it.
      for (const c of firstRow.filter((v) => v && v !== '-')) expect.soft(text, `${path}: PDF has the first preview row (${c})`).toContain(c.replace(/^₱/, ''));
    }
  });

  test('TC-947 Verify every report uses Print instead of Export', async ({ page }) => {
    const rp = new ReportsPage(page);
    for (const path of ['company-listing', 'stockholder-listing', 'certificate-listing', 'stockholding-per-stockholder', 'consolidated-stockholding',
      'detailed-stockholding', 'subscription-payment', 'not-fully-paid-subscription', 'direct-issue', 'transfer', 'replacement', 'amendment']) {
      await rp.open(path);
      await expect.soft(rp.print, `${path}: Print button`).toBeVisible();
      await expect.soft(page.getByRole('button', { name: /^Export/ }), `${path}: no Export button`).toHaveCount(0);
    }
  });

  test('TC-948 Verify Print stays disabled until the required parameters are chosen', async ({ page }) => {
    const rp = new ReportsPage(page);
    for (const path of ['consolidated-stockholding', 'detailed-stockholding', 'transfer']) {
      await rp.open(path);
      await expect(rp.print, `${path}: Print before a company is chosen`).toBeDisabled();
      await expect(rp.blockedBanner).toBeVisible();
      if (await select(rp, 'company', path === 'transfer' ? TR_CO : CO)) {
        await expect.soft(rp.print, `${path}: Print once the preview loads`).toBeEnabled();
      }
    }
  });
});
