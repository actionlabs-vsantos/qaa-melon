import { test, expect, runAsUser } from './fixtures';
import type { Browser, Page, TestInfo } from '@playwright/test';
import { DirectIssuePage, PENDING } from './pages/DirectIssuePage';
import { TransferPage } from './pages/TransferPage';
import { TransactionPage } from './pages/TransactionPage';
import { ReplacementPage } from './pages/ReplacementPage';
import { RedemptionPage, markUsed, needData, partialOf, redemptionData, spareCertificate } from './pages/RedemptionPage';
import { SubscriptionPage } from './pages/SubscriptionPage';
import { AmendmentPage, amendedName } from './pages/AmendmentPage';
import { VoidPage } from './pages/VoidPage';
import { CompanyPage, newCompanyData } from './pages/CompanyPage';
import { StockholdersPage, newStockholderData } from './pages/MaintenancePage';
import { TxData, needTx, txData as envTxData } from './helpers/transactionData';
import { ownTxData, prepareTxData } from './helpers/reusableTxData';
import { MadeTransfer, approveTransfer, printTransfer, savedTransfer } from './helpers/batchData';
import { spareSources } from './helpers/replacementData';
import { approverAccount } from './helpers/approverRoles';
import { certificatesOf } from './helpers/certificateRecords';
import { openAsRole } from './helpers/roles';
import type { Role } from './helpers/roles';
import { blocked } from './helpers/blocked';
import { pickMenuItem } from './helpers/flutter';
import { ListName, Rgb, columnHeaders, findRow, isLightBlue, listStatus, openList, pillColour, rgbText, sameColour, statusIn } from './helpers/statusPill';
import { anyDialog } from './helpers/dialogs';

// Test titles must start with the test case ID from the dashboard so it can map results.
// Approval status update (user story STS-36 "[TR-012] Approval Status Update", cases TC-854..TC-873). The approval process
// is the one of STS-40 / STS-42 (tester 2026-11-10; the ticket's own table is out of date): a standard transaction (Direct
// issue, Transfer, Redemption, Replacement) is printed on submission, which sends it to the Team Leader (First Level
// Approver, mrap_test2); that approval alone makes it Approved; a user with the posting right posts it. Amendments, voids and
// undo / corrections need the Team Leader's endorsement and the Attorney's (Second Level Approver, mrap_test3) approval.
// Subscriptions have no approval: once fully paid, the User makes a direct issue of the fully paid subscription.
// Dev as probed on 2026-11-10 (tests/data-setup/approval-status-probe.ts, helpers/statusPill.ts):
// - Every list has a TRANSACTION STATUS pill ("Status: Approved", light blue).
// - The View dialog shows CERTIFICATE STATUS per certificate: Issued from printing on, Posted after posting; a posted
//   transfer's source is Transferred, a posted replacement's source Replaced.
// - Reports > Stockholding (Consolidated By Company) shows "0 results" and calls no API.
// The STO is the User role (mrap_test1, the saved User session).

runAsUser();
test.describe.configure({ timeout: 1_800_000 });
test.beforeAll(async ({ browser }) => {
  test.setTimeout(600_000);
  await prepareTxData(browser);
});

const APPROVED_NOTE = 'Approved for testing';
const CERT_STATUS = /^(Issued|Posted|Printed|Pending|Transferred|Cancelled|Replaced|Voided)$/;

function data(): TxData {
  const d = ownTxData();
  needTx(d, { company: true, stockholders: 2 });
  return d;
}

/** Runs body signed in as a role. */
async function as<T>(browser: Browser, role: Role, body: (page: Page) => Promise<T>): Promise<T> {
  const { page, close } = await openAsRole(browser, role);
  try { return await body(page); } finally { await close(); }
}

/** Status and pill colour of a reference no. on a list. */
async function seen(page: Page, list: ListName, ref: string) {
  const { row, text, status } = await listStatus(page, list, ref);
  return { text, status, colour: status === 'Approved' ? await pillColour(page, row) : null };
}

/** Checks the list shows the light-blue Approved pill for ref; returns the pill colour. */
async function expectApproved(page: Page, list: ListName, ref: string, who: string) {
  const s = await seen(page, list, ref);
  expect(s.status, `${who}: ${ref} on the ${list} list (${s.text.slice(0, 200)})`).toBe('Approved');
  expect.soft(isLightBlue(s.colour), `${who}: the Approved pill of ${ref} is light blue (${rgbText(s.colour)})`).toBe(true);
  return s.colour;
}

/** The status written after each certificate no. in a details text (the first certificate status word after it). */
function certStatuses(text: string, certificates: string[]) {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const out: Record<string, string> = {};
  for (const c of certificates) {
    const i = lines.findIndex((l) => l === c);
    out[c] = i < 0 ? '(not shown)' : lines.slice(i + 1, i + 8).find((l) => CERT_STATUS.test(l)) ?? '(no status)';
  }
  return out;
}
const all = (certs: string[], status: string) => Object.fromEntries(certs.map((c) => [c, status]));

/** The View dialog text of a listed transaction. */
async function viewText(page: Page, list: ListName, ref: string) {
  const row = await findRow(page, list, ref);
  await row.getByRole('button', { name: 'Actions' }).click();
  const view = page.getByRole('menuitem', { name: 'View' });
  await view.waitFor({ timeout: 8000 }).catch(() => undefined);
  if (!(await view.isVisible().catch(() => false))) {
    await page.keyboard.press('Escape');
    return '';
  }
  await view.click();
  await page.waitForTimeout(3000);
  const dialog = page.getByRole('dialog').or(anyDialog(page)).last();
  const text = await dialog.innerText().catch(() => '');
  await page.keyboard.press('Escape');
  return text;
}

/** The Actions menu items of a listed transaction. */
async function rowActions(page: Page, list: ListName, ref: string) {
  const row = await findRow(page, list, ref);
  await row.getByRole('button', { name: 'Actions' }).click();
  await page.getByRole('menuitem').first().waitFor({ timeout: 8000 }).catch(() => undefined);
  await page.waitForTimeout(800);
  const items = await page.getByRole('menuitem').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()));
  await page.keyboard.press('Escape');
  return items.filter(Boolean);
}

// ------------------------------------------------------------ Shared data (made once per run, in case order)

interface MadeDirectIssue { ref: string; certificates: string[] }
let approvedDi: Promise<MadeDirectIssue> | undefined;
/** A two-line direct issue printed by the User and approved by the Team Leader (TC-854 checks the steps on the way). */
function approvedDirectIssue(page: Page, browser: Browser, testInfo: TestInfo, check?: (step: 'pending', ref: string) => Promise<void>) {
  approvedDi ??= (async () => {
    const d = data();
    const dp = new DirectIssuePage(page);
    await dp.openForm();
    await dp.chooseCompany(d.company);
    await dp.type(dp.remarks, 'TR-012 approval status');
    await dp.chooseKind('New');
    await dp.fillLine(0, { stockholder: d.stockholders[0], stockType: d.stockType, shares: 100 });
    await dp.fillLine(1, { stockholder: d.stockholders[1], stockType: d.stockType, shares: 100 });
    // Dev 2026-11-10: choosing line 2's stock type empties line 1's stockholder (defect candidate, TR-002): pick it again.
    await dp.pickStockholder(0, d.stockholders[0]);
    await dp.fillIssuanceDates();
    await dp.attachDocument(testInfo);
    const { ref } = await dp.save();
    const certificates = await dp.printCertificates(ref);
    if (check) await check('pending', ref);
    await DirectIssuePage.reviewAs(browser, 'firstApprover', ref, 'Approve', APPROVED_NOTE);
    return { ref, certificates };
  })().catch((e) => { approvedDi = undefined; throw e; });
  return approvedDi;
}

let approvedTrf: Promise<MadeTransfer> | undefined;
/** A transfer of half a fresh posted certificate, printed and approved by the Team Leader. */
function approvedTransfer(page: Page, browser: Browser, testInfo: TestInfo) {
  approvedTrf ??= (async () => {
    const made = await printTransfer(await savedTransfer(page, browser, testInfo, data()));
    await approveTransfer(browser, made.ref);
    return made;
  })().catch((e) => { approvedTrf = undefined; throw e; });
  return approvedTrf;
}

interface MadeReplacement { ref: string; source: string; number: string }
let approvedRpl: Promise<MadeReplacement> | undefined;
/** A replacement of a spare certificate, printed (replacement no. assigned) and approved by the Team Leader. */
function approvedReplacement(page: Page, browser: Browser, testInfo: TestInfo) {
  approvedRpl ??= (async () => {
    const d = data();
    const rp = new ReplacementPage(page);
    await rp.ensureAvailable();
    const [source] = await spareSources(rp, d.company, d.stockType);
    const r = await rp.replaceAndPrint(d.company, source, testInfo);
    await ReplacementPage.asRole(browser, 'firstApprover', (t1) => t1.decideOn(r.id, 'Approve', APPROVED_NOTE));
    return { ref: r.id, source, number: r.newCertificateNumber! };
  })().catch((e) => { approvedRpl = undefined; throw e; });
  return approvedRpl;
}

/** The replacement View shows "Certificate status" twice: the source's, then the replacement certificate's. */
function replacementStatuses(text: string) {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const out: string[] = [];
  lines.forEach((l, i) => { if (/^Certificate status$/i.test(l)) { const v = lines.slice(i + 1, i + 4).find((x) => CERT_STATUS.test(x)); if (v) out.push(v); } });
  // The two columns may be read side by side (label, label, value, value).
  if (out.length < 2) out.push(...lines.filter((l) => CERT_STATUS.test(l)).slice(out.length, 2));
  return { source: out[0] ?? '(not shown)', replacement: out[1] ?? '(not shown)' };
}

// ------------------------------------------------------------ AC1

test.describe('Approved status on every list', () => {
  test('TC-854 Verify an approved direct issue shows the Approved status on the Direct issue list', async ({ page, browser }, testInfo) => {
    const { ref } = await approvedDirectIssue(page, browser, testInfo, async (_step, r) => {
      const s = await listStatus(page, 'Direct issue', r);
      expect.soft(s.status, `${r} before the approval`).toMatch(PENDING);
    });
    const t1 = await as(browser, 'firstApprover', (p) => expectApproved(p, 'Direct issue', ref, 'First Level Approver'));
    const user = await expectApproved(page, 'Direct issue', ref, 'User');
    expect.soft(sameColour(t1, user), `the same pill for both (${rgbText(t1)} / ${rgbText(user)})`).toBe(true);
  });

  test('TC-855 Verify an approved transfer shows the Approved status on the Transfer list', async ({ page, browser }, testInfo) => {
    const { ref } = await approvedTransfer(page, browser, testInfo);
    await as(browser, 'firstApprover', (p) => expectApproved(p, 'Transfer', ref, 'First Level Approver'));
    await expectApproved(page, 'Transfer', ref, 'User');
  });

  test('TC-856 Verify an approved redemption shows the Approved status on the Redemption list', async ({ page, browser }, testInfo) => {
    const d = redemptionData();
    needData(d, { company: true, certificates: 1 });
    const certificate = spareCertificate(d);
    const rp = new RedemptionPage(page);
    await rp.prepare(d.company, d.stockType, 'Reissuable');
    await rp.addCertificateToRedeem(0, certificate, partialOf);
    await rp.attachBoardResolution(testInfo);
    const { ref } = await rp.submitRedemption();
    markUsed(d.company, d.stockType, certificate, ref, 'approved (not posted) by approval-status.spec.ts TC-856');
    await rp.submitForApproval(ref);
    await TransactionPage.reviewAs(browser, 'firstApprover', ref, 'Approve', APPROVED_NOTE);
    await as(browser, 'firstApprover', (p) => expectApproved(p, 'Redemption', ref, 'First Level Approver'));
    await expectApproved(page, 'Redemption', ref, 'User');
  });

  test('TC-857 Verify an approved replacement shows the Approved status on the Replacement list', async ({ page, browser }, testInfo) => {
    const { ref } = await approvedReplacement(page, browser, testInfo);
    await as(browser, 'firstApprover', (p) => expectApproved(p, 'Replacement', ref, 'First Level Approver'));
    await expectApproved(page, 'Replacement', ref, 'User');
  });

  test('TC-858 Verify every transaction list shows the transaction status with the same Approved pill', async ({ browser }) => {
    const colours: Array<[ListName, string, Rgb | null]> = [];
    const without: string[] = [];
    await as(browser, 'firstApprover', async (p) => {
      for (const list of ['Direct issue', 'Transfer', 'Redemption', 'Amendment', 'Replacement', 'Voiding'] as ListName[]) {
        await openList(p, list);
        const headers = await columnHeaders(p);
        expect.soft(headers.some((h) => /STATUS/i.test(h)), `${list}: a status column (${headers.join(', ')})`).toBe(true);
        const row = p.getByRole('row', { name: /Status: Approved/ }).first();
        if (!(await row.count())) { without.push(list); continue; }
        const ref = ((await row.getAttribute('aria-label')) ?? '').match(/[A-Z]{3,4}-\d{6}/)?.[0] ?? '?';
        colours.push([list, ref, await pillColour(p, row)]);
      }
    });
    if (without.length) test.info().annotations.push({ type: 'not covered', description: `No Approved transaction on the first page of: ${without.join(', ')} (amendments are posted on approval, void requests end Voided)` });
    expect(colours.length, 'Approved transactions found on the lists').toBeGreaterThan(0);
    for (const [list, ref, c] of colours) expect.soft(isLightBlue(c), `${list} ${ref}: light-blue Approved pill (${rgbText(c)})`).toBe(true);
    const [first] = colours;
    for (const [list, ref, c] of colours.slice(1)) expect.soft(sameColour(first[2], c), `${list} ${ref} has the same pill as ${first[0]} ${first[1]} (${rgbText(c)} / ${rgbText(first[2])})`).toBe(true);
  });
});

// ------------------------------------------------------------ AC2

test.describe('Approved status in the details', () => {
  test('TC-859 Verify the details of an approved direct issue show the Approved status and each certificate\'s status', async ({ page, browser }, testInfo) => {
    const { ref, certificates } = await approvedDirectIssue(page, browser, testInfo);
    const text = await viewText(page, 'Direct issue', ref);
    expect(statusIn(text), `${ref} details: status`).toBe('Approved');
    expect.soft(text, 'CERTIFICATE NO. and CERTIFICATE STATUS columns').toMatch(/CERTIFICATE NO\.[\s\S]*CERTIFICATE STATUS/);
    expect(certStatuses(text, certificates), 'each line\'s certificate status').toEqual(all(certificates, 'Issued'));
  });

  test('TC-860 Verify the details of an approved transfer show the Approved status and the source and destination certificate statuses', async ({ page, browser }, testInfo) => {
    const t = await approvedTransfer(page, browser, testInfo);
    const text = await viewText(page, 'Transfer', t.ref);
    expect(statusIn(text), `${t.ref} details: status`).toBe('Approved');
    expect.soft(text, 'Source certificates and Destination certificates').toMatch(/Source certificates[\s\S]*Destination certificates/);
    expect.soft(certStatuses(text, [t.source]), 'the source certificate is still active').toEqual(all([t.source], 'Issued'));
    expect(certStatuses(text, t.certificates), 'the destination certificates').toEqual(all(t.certificates, 'Issued'));
  });

  test('TC-861 Verify the details of an approved replacement show the Approved status and the source and replacement certificate statuses', async ({ page, browser }, testInfo) => {
    const r = await approvedReplacement(page, browser, testInfo);
    const text = await viewText(page, 'Replacement', r.ref);
    expect(statusIn(text), `${r.ref} details: status`).toBe('Approved');
    expect.soft(text, `source #${r.source} and replacement ${r.number} shown`).toMatch(new RegExp(`\\b${r.number}\\b`));
    expect(replacementStatuses(text), 'source still active, replacement Issued').toEqual({ source: 'Issued', replacement: 'Issued' });
  });
});

// ------------------------------------------------------------ AC3

test.describe('Certificates after approval', () => {
  test('TC-862 Verify the certificates of an approved transaction stay unposted until the transaction is posted', async ({ page, browser }, testInfo) => {
    const d = data();
    const dp = new DirectIssuePage(page);
    const { ref } = await dp.create(testInfo, d, { shares: 100, remarks: 'TR-012 TC-862', draft: true });
    expect((await listStatus(page, 'Direct issue', ref)).status, `${ref} saved`).toBe('Submitted');
    expect.soft(await viewText(page, 'Direct issue', ref), 'no certificate number before printing').not.toMatch(/CERTIFICATE STATUS[\s\S]*\b(Issued|Posted)\b/);
    const certificate = await dp.printCertificate(ref);
    expect((await listStatus(page, 'Direct issue', ref)).status, `${ref} printed`).toMatch(PENDING);
    expect.soft(certStatuses(await viewText(page, 'Direct issue', ref), [certificate]), 'printed: certificate Issued').toEqual(all([certificate], 'Issued'));
    await DirectIssuePage.reviewAs(browser, 'firstApprover', ref, 'Approve', APPROVED_NOTE);
    expect((await listStatus(page, 'Direct issue', ref)).status, `${ref} approved`).toBe('Approved');
    expect(certStatuses(await viewText(page, 'Direct issue', ref), [certificate]), 'approved: the certificate is still Issued, not Posted').toEqual(all([certificate], 'Issued'));
    expect.soft((await certificatesOf(page, ref)).map((c) => c.status), 'certificate record not posted').not.toContain('Posted');
    const t1 = await as(browser, 'firstApprover', (p) => rowActions(p, 'Direct issue', ref));
    expect(t1, 'the Team Leader is offered Post transaction').toContain('Post transaction');
  });
});

// ------------------------------------------------------------ AC4

test.describe('Certificates and stockholdings after posting', () => {
  test('TC-863 Verify posting an approved direct issue updates the transaction and certificate status to Posted', async ({ page, browser }, testInfo) => {
    const { ref, certificates } = await approvedDirectIssue(page, browser, testInfo);
    const t1 = await DirectIssuePage.asRole(browser, 'firstApprover', async (dp) => {
      await dp.postTransaction(ref);
      return (await listStatus(dp.page, 'Direct issue', ref)).status;
    });
    expect.soft(t1, `${ref} on the Team Leader's list after posting`).toBe('Posted');
    const text = await viewText(page, 'Direct issue', ref);
    expect(statusIn(text), `${ref} details after posting`).toBe('Posted');
    expect(certStatuses(text, certificates), 'its certificates are Posted').toEqual(all(certificates, 'Posted'));
  });

  test('TC-864 Verify posting an approved transfer marks the source certificate Transferred and the new certificates Posted', async ({ page, browser }, testInfo) => {
    const t = await approvedTransfer(page, browser, testInfo);
    await TransactionPage.asRole(browser, 'firstApprover', (tp) => new TransferPage(tp.page).post(t.ref));
    expect.soft((await listStatus(page, 'Transfer', t.ref)).status, `${t.ref} on the list`).toBe('Posted');
    const text = await viewText(page, 'Transfer', t.ref);
    expect(statusIn(text), `${t.ref} details after posting`).toBe('Posted');
    expect.soft(certStatuses(text, [t.source]), 'the source certificate is Transferred').toEqual(all([t.source], 'Transferred'));
    expect(certStatuses(text, t.certificates), 'the destination certificates are Posted').toEqual(all(t.certificates, 'Posted'));
  });

  test('TC-865 Verify posting an approved replacement marks the source certificate Replaced and the replacement certificate Posted', async ({ page, browser }, testInfo) => {
    const r = await approvedReplacement(page, browser, testInfo);
    await ReplacementPage.asRole(browser, 'firstApprover', (t1) => t1.post(r.ref));
    expect.soft((await listStatus(page, 'Replacement', r.ref)).status, `${r.ref} on the list`).toBe('Posted');
    const text = await viewText(page, 'Replacement', r.ref);
    expect(statusIn(text), `${r.ref} details after posting`).toBe('Posted');
    expect(replacementStatuses(text), 'source Replaced, replacement Posted').toEqual({ source: 'Replaced', replacement: 'Posted' });
    const rec = (await certificatesOf(page, r.ref)).find((c) => c.number === r.number);
    expect.soft(rec?.status, `the certificate record of ${r.number} says the same as the screen`).toBe('Posted');
  });

  test('TC-866 Verify the stockholdings of the stockholders involved are updated when an approved transaction is posted', async ({ page }) => {
    const d = data();
    const tp = new TransactionPage(page);
    await tp.openTransactions();
    let called = '';
    page.on('request', (r) => { if (/\/api\/.*(stockholding|holding|report)/i.test(r.url())) called = r.url(); });
    await page.getByRole('group', { name: 'Reports' }).getByRole('button').first().click();
    await page.waitForTimeout(1200);
    await page.getByRole('button', { name: 'Stockholding (Consolidated By Company)', exact: true }).click();
    await page.waitForTimeout(3000);
    await page.getByRole('button', { name: /^Company/ }).first().click({ position: { x: 60, y: 20 } });
    await pickMenuItem(page, new RegExp(`\\(${d.company}\\)`));
    await page.waitForTimeout(4000);
    const results = (await page.getByRole('group', { name: /\d+ results?/ }).first().getAttribute('aria-label').catch(() => '')) ?? '';
    if (/^0 results/.test(results) && !called) blocked(`The stockholdings cannot be checked in Dev: Reports > Stockholding (Consolidated By Company) shows "0 results" for ${d.company}, which holds posted certificates, and loads no data (no API call).`);
    throw new Error(`Reports > Stockholding (Consolidated By Company) shows data now ("${results}", ${called || 'no API call'}): automate the before / after comparison of a posted transfer.`);
  });
});

// ------------------------------------------------------------ AC5

test.describe('No Approved status without approval', () => {
  test('TC-867 Verify pending, returned and rejected transactions do not show the Approved status', async ({ page, browser }, testInfo) => {
    test.setTimeout(2_400_000);
    const d = data();
    const dp = new DirectIssuePage(page);
    const made: Array<{ ref: string; certificate: string; want: RegExp }> = [];
    for (const [action, want] of [[null, PENDING], ['Return', /^Returned$/], ['Reject', /^Rejected$/]] as const) {
      const { ref, certificate } = await dp.create(testInfo, d, { shares: 100, remarks: `TR-012 TC-867 ${action ?? 'pending'}` });
      if (action) await DirectIssuePage.reviewAs(browser, 'firstApprover', ref, action, `${action}ed for testing`);
      made.push({ ref, certificate, want });
    }
    for (const m of made) {
      expect.soft((await listStatus(page, 'Direct issue', m.ref)).status, `${m.ref} status (not Approved)`).toMatch(m.want);
      const statuses = certStatuses(await viewText(page, 'Direct issue', m.ref), [m.certificate]);
      expect.soft(statuses[m.certificate], `${m.ref}: certificate #${m.certificate} is not Posted`).not.toBe('Posted');
    }
    await as(browser, 'firstApprover', async (p) => {
      for (const m of made) expect.soft(await rowActions(p, 'Direct issue', m.ref), `${m.ref}: no Post transaction for the Team Leader`).not.toContain('Post transaction');
    });
  });
});

// ------------------------------------------------------------ AC6 (subscriptions issued through a direct issue)
// Dev / tester 2026-11-26: a fully paid subscription is submitted for approval (1st level) before it can be issued; a not
// fully paid one has no Submit for Approval.

const SUB_COMPANY = '1026260850';
const SUB_STOCKHOLDER = '1019165647';
function subData(): TxData {
  return { ...envTxData(), company: SUB_COMPANY, singleTypeCompany: SUB_COMPANY, stockholders: [SUB_STOCKHOLDER], stockType: 'Common' };
}
async function subscription(page: Page, testInfo: TestInfo, paid: number) {
  const saved = page.waitForResponse((r) => r.request().method() === 'POST' && /\/api\/subscriptions$/.test(r.url()), { timeout: 120_000 });
  const { ref } = await new SubscriptionPage(page).create(testInfo, subData(), { shares: 1000, price: '1.00', paid });
  const body = await (await saved).json();
  return { ref, no: String(body.subscriptionNumber) };
}
const optionNos = (options: string[]) => options.map((o) => o.split('·')[0].trim());

test.describe('Subscriptions: approval before issuance', () => {
  test('TC-868 Verify a subscription that is not fully paid has no certificate and cannot be issued', async ({ page }, testInfo) => {
    const s = await subscription(page, testInfo, 400);
    const { text } = await listStatus(page, 'Subscription', s.ref);
    expect.soft(text, 'payment status Not fully paid').toMatch(/NOT FULLY PAID/i);
    const actions = await rowActions(page, 'Subscription', s.ref);
    expect.soft(actions.filter((a) => /print|issue|certificate|approv/i.test(a)), `no print / issue / approval action (${actions.join(', ')})`).toEqual([]);
    const details = await viewText(page, 'Subscription', s.ref);
    expect.soft(details, 'no certificate number or status in the details').not.toMatch(/CERT(IFICATE)? (NO\.|STATUS)\s*\n\s*(?!—)\S+/i);
    const di = new DirectIssuePage(page);
    await di.openForm();
    await di.chooseCompany(SUB_COMPANY);
    await di.chooseKind('Fully Paid Subscription');
    expect(optionNos(await di.openSourceOptions()), `subscription no. ${s.no} is not offered as a source`).not.toContain(s.no);
  });

  test('TC-869 Verify a fully paid subscription is issued through a direct issue that shows Approved after its approval', async ({ page, browser }, testInfo) => {
    const s = await subscription(page, testInfo, 1000);
    const { text } = await listStatus(page, 'Subscription', s.ref);
    expect.soft(text, 'payment status Fully paid').toMatch(/Status: FULLY PAID/i);
    // Tester 2026-11-26: a fully paid subscription is submitted for approval and approved by the Team Leader before
    // Direct issue offers it (Draft is not offered).
    const sp = new SubscriptionPage(page);
    const actions = await sp.rowActions(s.ref);
    expect.soft(actions, 'the fully paid Draft subscription offers Submit for Approval').toContainEqual(expect.stringMatching(/^Submit for approval$/i));
    expect.soft(await new DirectIssuePage(page).offersSource(SUB_COMPANY, s.ref), 'not offered in Direct issue before its approval').toBe(false);
    await sp.submitAndApprove(browser, s.ref);
    expect.soft((await listStatus(page, 'Subscription', s.ref)).text, 'the subscription is Approved').toMatch(/Approved/);
    const dp = new DirectIssuePage(page);
    await dp.prepare(testInfo, subData(), { kind: 'Fully Paid Subscription', source: s.no, remarks: `TR-012 TC-869 ${s.ref}` });
    const { ref } = await dp.save();
    await dp.printCertificate(ref);
    expect((await listStatus(page, 'Direct issue', ref)).status, `${ref} printed`).toMatch(PENDING);
    await DirectIssuePage.reviewAs(browser, 'firstApprover', ref, 'Approve', APPROVED_NOTE);
    await expectApproved(page, 'Direct issue', ref, 'User');
  });
});

// ------------------------------------------------------------ AC7 (two-level items)

test.describe('Two-level items update only after final approval', () => {
  test('TC-870 Verify an amendment is posted only after its final approval, without printing', async ({ page, browser }, testInfo) => {
    const ap = new AmendmentPage(page);
    await ap.openTransactions();
    const before = await ap.company();
    const name = amendedName(before.name);
    const a = await ap.create(testInfo, { types: ['Company name'], name, remarks: 'SEC approval of the amendment (automation)' });
    const ref = a.transactionId;
    expect.soft((await listStatus(page, 'Amendment', ref)).status, `${ref} submitted`).toMatch(PENDING);
    expect.soft(await rowActions(page, 'Amendment', ref), 'no Print certificate(s)').not.toContain('Print certificate(s)');
    const t1 = await AmendmentPage.asRole(browser, await approverAccount(browser, 'firstApprover'), (x) => x.decideOn(ref, 'Approve', 'Endorsed for testing'));
    const afterFirst = (await listStatus(page, 'Amendment', ref)).status;
    const companyAfterFirst = (await ap.company()).name;
    let final = afterFirst;
    if (afterFirst !== 'Posted') {
      await AmendmentPage.asRole(browser, await approverAccount(browser, 'secondApprover'), (x) => x.decideOn(ref, 'Approve', APPROVED_NOTE));
      final = (await listStatus(page, 'Amendment', ref)).status;
    }
    expect.soft(afterFirst, `${ref} after the Team Leader's endorsement waits for the final approval (reply status ${t1.status})`).toMatch(/Pending (Final Approval|2nd-Level Review)/);
    expect.soft(companyAfterFirst, 'the company record is unchanged before the final approval').toBe(before.name);
    expect(final, `${ref} after the final approval`).toBe('Posted');
    expect((await ap.company()).name, 'the company record shows the amended name').toBe(name);
  });

  test('TC-871 Verify a void request and its certificate are updated only after the final approval', async ({ page, browser }, testInfo) => {
    const d = data();
    const { ref: issuer, certificate } = await DirectIssuePage.posted(page, browser, testInfo, d, { shares: 100 });
    const vp = new VoidPage(page);
    const ref = await vp.requestAndSend({ company: d.company, certificate, stockType: d.stockType, remarks: 'Pre-printed error' });
    const certStatus = async () => (await certificatesOf(page, issuer)).find((c) => c.number === certificate)?.status ?? '(no record)';
    await VoidPage.asRole(browser, 'firstApprover', (t1) => t1.review(ref, 'Approve', 'Endorsed for final approval'));
    expect.soft(statusIn(await vp.voidRowText(ref)), `${ref} after the endorsement`).toMatch(/Pending - Attorney|Pending (Final Approval|2nd-Level Review)/);
    expect.soft(await certStatus(), `certificate #${certificate} is still Posted before the final approval`).toBe('Posted');
    await VoidPage.asRole(browser, 'secondApprover', (t2) => t2.review(ref, 'Approve', APPROVED_NOTE));
    expect(statusIn(await vp.voidRowText(ref)), `${ref} after the final approval`).toBe('Voided');
    expect(await certStatus(), `certificate #${certificate} after the final approval`).toBe('Voided');
  });
});

// ------------------------------------------------------------ AC8 (master data codes)

/** Every Approvals row text of the Team Leader (all pages). */
async function approvalsText(browser: Browser) {
  return as(browser, 'firstApprover', async (p) => {
    const tp = new TransactionPage(p);
    await tp.openTransactions();
    await tp.approvalsMenu.click();
    await p.waitForTimeout(3000);
    let text = '';
    for (let n = 0; n < 20; n++) {
      text += (await p.getByRole('row').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '')).join('\n'))) + '\n';
      const next = p.getByRole('button', { name: /^Next/ });
      if (!(await next.isEnabled().catch(() => false))) break;
      await next.click();
      await p.waitForTimeout(2500);
    }
    return text;
  });
}

test.describe('Master data codes without approval', () => {
  test('TC-872 Verify a company saved with a manually assigned company code needs no approval', async ({ page, browser, companyCleanup }) => {
    const co = new CompanyPage(page);
    const d = newCompanyData();
    await co.openCompanies();
    await co.create(d);
    await co.search(d.code);
    const row = co.row(new RegExp(d.code));
    await expect(row, `${d.code} listed with the typed code`).toHaveCount(1);
    await expect(row, 'saved Active at once').toContainText('Status: Active');
    expect(await approvalsText(browser), `no approval request for ${d.code}`).not.toContain(d.code);
  });

  test('TC-873 Verify a stockholder saved with a manually assigned stockholder code needs no approval', async ({ page, browser, stockholderCleanup }) => {
    const sp = new StockholdersPage(page);
    const d = newStockholderData();
    await sp.openTab();
    const saved = await sp.create(d);
    expect(saved.stockholderCode, 'saved with the typed code').toBe(d.code);
    await sp.search(d.code);
    const row = sp.row(d.code);
    await expect(row, `${d.code} listed`).toHaveCount(1);
    await expect(row, 'saved Active at once').toContainText('Status: Active');
    expect(await approvalsText(browser), `no approval request for ${d.code}`).not.toContain(d.code);
  });
});

