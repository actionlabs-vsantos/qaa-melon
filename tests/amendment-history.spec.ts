import fs from 'node:fs';
import type { Browser, Page, TestInfo } from '@playwright/test';
import { test, expect, runAsUser } from './fixtures';
import { Amendment, AmendmentInput, AmendmentPage, DOCUMENTS, amendedAddress } from './pages/AmendmentPage';
import { AmendmentHistoryPage, NO_HISTORY } from './pages/AmendmentHistoryPage';
import { CompanyPage, keepCompany, newCompanyData } from './pages/CompanyPage';
import { ShareClassesPage } from './pages/MaintenancePage';
import { approverAccount, requireApproverRoles } from './helpers/approverRoles';
import { USER_STATE } from './helpers/roles';
import { routeGstatic } from './helpers/gstatic';
import { pdfLines } from './helpers/pdfText';
import { dateStamp } from './helpers/testData';
import { txData } from './helpers/transactionData';

// Test titles must start with the test case ID from the dashboard so it can map results.
// Amendment History (user story STS-286 "[TR-009, TR-010] Amendment History", cases TC-874..TC-887): the History table of
// the Amendment form, an amendment's details (Actions > View details) with its uploaded documents, and the amendment PDF
// (Actions > Download PDF). Screen facts seen in Dev on 2026-11-21 are in pages/AmendmentHistoryPage.ts.
// Data: the run makes its own companies (migrated data has known gaps): company A with a Common share record and four
// posted amendments (name with remarks, address, shares, name + address), one rejected and one pending; company B with one
// posted amendment; company C without amendments. It is kept in .auth/amendment-history-data.json and reused by later runs
// (AH_FRESH=1 makes new data). The STL is the User role (mrap_test1); approvers are the accounts holding the approver roles.

runAsUser();
// Not serial: one failing case must not skip the others. After a failure the new worker reloads the saved data (FILE).
test.describe.configure({ timeout: 600_000 });

const FILE = '.auth/amendment-history-data.json';
type Kind = 'name' | 'address' | 'shares' | 'both' | 'rejected' | 'pending' | 'other';
interface Data { a: string; b: string; c: string; stockType: string; amendments: Record<Kind, Amendment> }
let data: Data;

const isPosted = (s: string) => /^Posted$/i.test(s);
const fmt = (n: number) => n.toLocaleString('en-US');
const fmtPar = (n: number) => n.toFixed(2);
/** "2026-11-21" -> "11/21/2026" (the History and details date format). */
const usDate = (iso: string) => `${iso.slice(5, 7)}/${iso.slice(8, 10)}/${iso.slice(0, 4)}`;

async function approve(browser: Browser, ref: string) {
  await requireApproverRoles(browser, ['firstApprover']);
  const t1 = await AmendmentPage.asRole(browser, await approverAccount(browser, 'firstApprover'), (ap) => ap.decideOn(ref, 'Approve', 'Endorsed for testing'));
  if (isPosted(t1.status)) return t1.status;
  const t2 = await AmendmentPage.asRole(browser, await approverAccount(browser, 'secondApprover'), (ap) => ap.decideOn(ref, 'Approve', 'Approved for testing'));
  return t2.status;
}

async function newCompany(page: Page, label: string, withShares: boolean) {
  const d = newCompanyData({ remarks: `STS-286 Amendment History test company ${label} (automation)` });
  const co = new CompanyPage(page);
  await co.openCompanies();
  await co.create(d);
  keepCompany(d.code);
  if (withShares) {
    const shares = new ShareClassesPage(page);
    await shares.openList();
    await shares.create(d.code, { stockType: txData().stockType, authorized: '10000000', par: '1' });
  }
  return d.code;
}

async function amend(page: Page, testInfo: TestInfo, company: string, input: AmendmentInput) {
  const ap = new AmendmentPage(page);
  await ap.openTransactions();
  return ap.create(testInfo, input, company);
}

/** Makes (or reloads) the companies and amendments the cases read. */
async function makeData(page: Page, browser: Browser, testInfo: TestInfo): Promise<Data> {
  if (!process.env.AH_FRESH && fs.existsSync(FILE)) return JSON.parse(fs.readFileSync(FILE, 'utf8')) as Data;
  const a = await newCompany(page, 'A', true);
  const b = await newCompany(page, 'B', false);
  const c = await newCompany(page, 'C', false);
  const ap = new AmendmentPage(page);
  await ap.openTransactions();
  const aName = (await ap.company(a)).name;
  const stockType = txData().stockType;
  const am = {} as Record<Kind, Amendment>;
  const stamp = dateStamp();
  am.name = await amend(page, testInfo, a, { types: ['Company name'], name: `${aName} AMD${stamp}N`, remarks: `Amendment history ${stamp}` });
  expect(await approve(browser, am.name.transactionId), `${am.name.transactionId} posted`).toMatch(/Posted/i);
  am.address = await amend(page, testInfo, a, { types: ['Company Address'], address: amendedAddress(), remarks: `Address change ${stamp}` });
  expect(await approve(browser, am.address.transactionId), `${am.address.transactionId} posted`).toMatch(/Posted/i);
  am.shares = await amend(page, testInfo, a, { types: ['Company Shares'], stockType, authorized: 12_000_000, parValue: 2, remarks: `Authorized stock and par value change ${stamp}` });
  expect(await approve(browser, am.shares.transactionId), `${am.shares.transactionId} posted`).toMatch(/Posted/i);
  am.both = await amend(page, testInfo, a, { types: ['Company name', 'Company Address'], name: `${aName} AMD${dateStamp()}B`, address: `Unit ${dateStamp()}, Ayala Ave, Makati City`, remarks: `Name and address change ${stamp}` });
  expect(await approve(browser, am.both.transactionId), `${am.both.transactionId} posted`).toMatch(/Posted/i);
  am.rejected = await amend(page, testInfo, a, { types: ['Company Address'], address: `Unit ${dateStamp()}R, Rejected Tower, Pasig City`, remarks: `To be rejected ${stamp}` });
  const rej = await AmendmentPage.asRole(browser, await approverAccount(browser, 'firstApprover'), (x) => x.decideOn(am.rejected.transactionId, 'Reject', 'SEC document does not match'));
  expect(rej.status, `${am.rejected.transactionId} rejected`).toMatch(/Reject/i);
  am.pending = await amend(page, testInfo, a, { types: ['Company name'], name: `${aName} AMD${dateStamp()}P`, remarks: `Left pending ${stamp}` });
  const bName = (await ap.company(b)).name;
  am.other = await amend(page, testInfo, b, { types: ['Company name'], name: `${bName} AMD${dateStamp()}`, remarks: `Company B change ${stamp}` });
  expect(await approve(browser, am.other.transactionId), `${am.other.transactionId} posted`).toMatch(/Posted/i);
  const out: Data = { a, b, c, stockType, amendments: am };
  fs.mkdirSync('.auth', { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(out, null, 2));
  return out;
}

test.beforeAll(async ({ browser }, testInfo) => {
  test.setTimeout(3_000_000);
  const context = await browser.newContext({ storageState: USER_STATE });
  await routeGstatic(context);
  const page = await context.newPage();
  try {
    data = await makeData(page, browser, testInfo);
    console.log(`Amendment History data: ${JSON.stringify({ a: data.a, b: data.b, c: data.c, refs: Object.fromEntries(Object.entries(data.amendments).map(([k, v]) => [k, v.transactionId])) })}`);
  } finally {
    await context.close();
  }
});

const ref = (k: Kind) => data.amendments[k].transactionId;

test.describe('History list', () => {
  test('TC-874 Verify the Amendment History lists the posted amendments of the selected company', async ({ page }) => {
    const hp = new AmendmentHistoryPage(page);
    await hp.openHistory(data.a);
    const rows = await hp.historyTable();
    test.info().attach('history rows', { body: JSON.stringify(rows, null, 1), contentType: 'application/json' });
    for (const [k, type] of [['name', 'Company name'], ['address', 'Company address']] as const) {
      const a = data.amendments[k];
      const row = rows.find((r) => r.ref === a.transactionId);
      expect.soft(row, `${a.transactionId} (${type}) is listed`).toBeTruthy();
      if (!row) continue;
      expect.soft(row.type, `${a.transactionId} type`).toBe(type);
      expect.soft(row.date, `${a.transactionId} amendment date`).toBe(usDate(a.transactionDate));
    }
    for (const k of ['shares', 'both'] as const) expect.soft(rows.some((r) => r.ref === ref(k)), `${ref(k)} is listed`).toBe(true);
  });

  test('TC-875 Verify the Amendment History shows only the amendments of the selected company', async ({ page }) => {
    const hp = new AmendmentHistoryPage(page);
    await hp.openHistory(data.a);
    const aRefs = new Set((await hp.historyTable()).map((r) => r.ref));
    await hp.openHistory(data.b);
    const bRefs = new Set((await hp.historyTable()).map((r) => r.ref));
    test.info().attach('refs', { body: JSON.stringify({ a: [...aRefs], b: [...bRefs] }, null, 1), contentType: 'application/json' });
    expect.soft(aRefs.has(ref('other')), `company A does not list company B's ${ref('other')}`).toBe(false);
    expect.soft([...bRefs], `company B lists only its own ${ref('other')}`).toEqual([ref('other')]);
  });

  test('TC-876 Verify amendments that are not posted are not listed in the Amendment History', async ({ page }) => {
    const hp = new AmendmentHistoryPage(page);
    await hp.openHistory(data.a);
    const rows = await hp.historyTable();
    test.info().attach('history rows', { body: JSON.stringify(rows, null, 1), contentType: 'application/json' });
    expect.soft(rows.some((r) => r.ref === ref('name')), `the posted ${ref('name')} is listed`).toBe(true);
    expect.soft(rows.filter((r) => r.ref === ref('pending')), `the pending ${ref('pending')} is not listed`).toEqual([]);
    expect.soft(rows.filter((r) => r.ref === ref('rejected')), `the rejected ${ref('rejected')} is not listed`).toEqual([]);
  });

  test('TC-877 Verify the Amendment History of a company without amendments is empty', async ({ page }) => {
    const hp = new AmendmentHistoryPage(page);
    await hp.openHistory(data.c);
    expect.soft(await hp.historyTable(), 'no amendment is listed').toEqual([]);
    expect.soft(await hp.formText(), 'the empty state message').toContain(NO_HISTORY);
    await expect.soft(page.getByText(/error|failed|something went wrong/i), 'no error').toHaveCount(0);
  });

  test('TC-878 Verify Amendment History entries cannot be edited or deleted', async ({ page }) => {
    const hp = new AmendmentHistoryPage(page);
    await hp.openHistory(data.a);
    await hp.viewDetails(ref('name'));
    // The dialog subtitle "… · read-only" is drawn without a semantics node, so it cannot be read here (see the screenshot).
    await expect.soft(hp.details.getByRole('textbox'), 'no editable field in the details').toHaveCount(0);
    await expect.soft(hp.details.getByRole('button', { name: /edit|delete|remove|save|submit|upload|replace/i }), 'no edit or delete option').toHaveCount(0);
    await hp.closeDetails();
    const items = await hp.openActions(ref('name'));
    expect.soft(items, 'the Actions menu offers only viewing and the PDF').toEqual(['View details', 'Download PDF']);
  });
});

test.describe('Amendment details', () => {
  test('TC-879 Verify opening a company name amendment shows its details', async ({ page }) => {
    const a = data.amendments.name;
    const hp = new AmendmentHistoryPage(page);
    await hp.openHistory(data.a);
    const text = await hp.viewDetails(a.transactionId);
    test.info().attach('details', { body: text, contentType: 'text/plain' });
    for (const [what, value] of [['Amendment No.', a.transactionId], ['Amendment date', usDate(a.transactionDate)], ['Company code', data.a],
      ['Amendment type', 'Company name'], ['former company name', a.oldCompanyName!], ['new company name', a.newCompanyName!], ['Remarks', a.remarks!], ['status', 'Posted']] as const) {
      expect.soft(text, `${what} ${value}`).toContain(value);
    }
  });

  test('TC-880 Verify the details of a Company Shares amendment show the before and after values', async ({ page }) => {
    const a = data.amendments.shares;
    const hp = new AmendmentHistoryPage(page);
    await hp.openHistory(data.a);
    const text = await hp.viewDetails(a.transactionId);
    test.info().attach('details', { body: text, contentType: 'text/plain' });
    expect.soft(text, 'Amendment type Company shares').toMatch(/Company shares/i);
    expect.soft(text, `Stock type ${data.stockType}`).toContain(data.stockType);
    for (const [what, value] of [['former authorized stock', fmt(a.oldAuthorizedCapital!)], ['new authorized stock', fmt(a.newAuthorizedCapital!)],
      ['former par value', fmtPar(a.oldParValue!)], ['new par value', fmtPar(a.newParValue!)]] as const) {
      expect.soft(text, `${what} ${value}`).toContain(value);
    }
    expect.soft(a.newParValue, 'the amendment changed the par value (2.00)').toBe(2);
  });

  test('TC-881 Verify the details of an amendment with several types show every changed field', async ({ page }) => {
    const a = data.amendments.both;
    const hp = new AmendmentHistoryPage(page);
    await hp.openHistory(data.a);
    const text = await hp.viewDetails(a.transactionId);
    test.info().attach('details', { body: text, contentType: 'text/plain' });
    expect.soft(text, 'type Company name').toMatch(/Company name/i);
    expect.soft(text, 'type Company address').toMatch(/Company address/i);
    for (const [what, value] of [['former company name', a.oldCompanyName!], ['new company name', a.newCompanyName!], ['former address', a.oldAddress!], ['new address', a.newAddress!]] as const) {
      expect.soft(text, `${what} ${value}`).toContain(value);
    }
  });
});

test.describe('Uploaded documents', () => {
  test('TC-882 Verify the uploaded documents of an amendment are listed in its details', async ({ page }) => {
    const hp = new AmendmentHistoryPage(page);
    await hp.openHistory(data.a);
    const text = await hp.viewDetails(ref('name'));
    const docs = text.slice(text.indexOf('Documents'), text.indexOf('Remarks') > 0 ? text.indexOf('Remarks') : undefined);
    test.info().attach('documents', { body: docs, contentType: 'text/plain' });
    for (const d of DOCUMENTS) {
      expect.soft(docs, `document type ${d.label}`).toContain(d.label);
      expect.soft(docs, `file name ${d.file}`).toContain(d.file);
    }
    await expect.soft(hp.details.getByRole('button', { name: 'View', exact: true }), 'a View action per document').toHaveCount(DOCUMENTS.length);
  });

  test('TC-883 Verify an uploaded document can be opened from the Amendment History', async ({ page }, testInfo) => {
    const hp = new AmendmentHistoryPage(page);
    await hp.openHistory(data.a);
    await hp.viewDetails(ref('name'));
    const sec = DOCUMENTS.length - 1; // SEC-approved amendment document, last row
    const file = await hp.viewDocument(sec);
    const uploaded = fs.readFileSync(await hp.documentFile(testInfo, sec));
    expect.soft(file.status, 'the document is served').toBe(200);
    expect.soft(file.type, 'as a PDF').toContain('application/pdf');
    expect.soft(file.opened, 'it opens in a new tab').toBe(true);
    expect.soft(file.body.equals(uploaded), 'it is the same file that was uploaded').toBe(true);
    const listed = data.amendments.name.documents.find((d) => /SEC/i.test(d.purpose));
    expect.soft(listed?.fileName, 'the SEC document keeps its uploaded file name').toBe(DOCUMENTS[sec].file);
  });

  test('TC-884 Verify the uploaded documents cannot be replaced or removed from the Amendment History', async ({ page }) => {
    const hp = new AmendmentHistoryPage(page);
    await hp.openHistory(data.a);
    await hp.viewDetails(ref('name'));
    const buttons = await hp.details.getByRole('button').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()));
    test.info().attach('detail buttons', { body: buttons.join('\n'), contentType: 'text/plain' });
    expect.soft(buttons.filter((b) => /upload|replace|remove|delete/i.test(b)), 'no upload, replace or remove option').toEqual([]);
    expect.soft(buttons.filter((b) => b === 'View').length, 'each document can only be viewed').toBe(DOCUMENTS.length);
  });
});

test.describe('PDF report', () => {
  test('TC-885 Verify a PDF report of the Amendment History can be generated', async ({ page }) => {
    const hp = new AmendmentHistoryPage(page);
    await hp.openHistory(data.a);
    const pdf = await hp.downloadPdf(ref('name'));
    test.info().attach(pdf.name, { body: pdf.body, contentType: 'application/pdf' });
    expect.soft(pdf.name, 'the file is the amendment PDF').toMatch(new RegExp(`${ref('name')}.*\\.pdf$`));
    expect.soft(pdf.body.subarray(0, 5).toString(), 'it is a PDF').toBe('%PDF-');
    expect.soft(pdfLines(pdf.body).length, 'it has content').toBeGreaterThan(3);
  });

  test('TC-886 Verify the Amendment History PDF report shows the amendment details like the Amendment report template', async ({ page }) => {
    const hp = new AmendmentHistoryPage(page);
    // The PDF names the company by its current name (seen 2026-11-21), so a later name change shows there.
    await hp.openTransactions();
    const current = (await hp.company(data.a)).name;
    await hp.openHistory(data.a);
    for (const k of ['name', 'shares'] as const) {
      const a = data.amendments[k];
      const pdf = await hp.downloadPdf(a.transactionId);
      const text = pdfLines(pdf.body).join('\n');
      test.info().attach(`${a.transactionId} pdf text`, { body: text, contentType: 'text/plain' });
      const names = [data.a, current, a.oldCompanyName!].map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
      expect.soft(text.replace(/\s+/g, ' '), `${a.transactionId}: the company (code or name)`).toMatch(new RegExp(names.join('|')));
      expect.soft(text, `${a.transactionId}: amendment type`).toMatch(k === 'name' ? /Company name/i : /Company shares/i);
      expect.soft(text, `${a.transactionId}: remarks`).toContain(a.remarks!);
      if (k === 'name') {
        expect.soft(text, 'former company name').toContain(a.oldCompanyName!);
        expect.soft(text, 'new company name').toContain(a.newCompanyName!);
      } else {
        expect.soft(text, 'stock type').toContain(data.stockType);
        expect.soft(text, 'former authorized stock').toContain(fmt(a.oldAuthorizedCapital!));
        expect.soft(text, 'new authorized stock').toContain(fmt(a.newAuthorizedCapital!));
      }
    }
  });

  test('TC-887 Verify the Amendment History PDF report contains only the posted amendments of the selected company', async ({ page }) => {
    const hp = new AmendmentHistoryPage(page);
    await hp.openHistory(data.a);
    const pdf = await hp.downloadPdf(ref('name'));
    const text = pdfLines(pdf.body).join('\n');
    test.info().attach('pdf text', { body: text, contentType: 'text/plain' });
    expect.soft(text, `the PDF is about ${ref('name')}`).toContain(ref('name'));
    for (const k of ['pending', 'rejected', 'other'] as const) expect.soft(text, `${ref(k)} (${k}) is not in the PDF`).not.toContain(ref(k));
    expect.soft(text, "company B's code is not in the PDF").not.toContain(data.b);
  });
});
