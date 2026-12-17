import type { Browser, Page, Request, TestInfo } from '@playwright/test';
import { test, expect, runAsUser } from './fixtures';
import { STORAGE_STATE } from '../playwright.config';
import { DirectIssuePage } from './pages/DirectIssuePage';
import { VoidPage } from './pages/VoidPage';
import { UndoPage } from './pages/UndoPage';
import { TransactionPage, ReviewAction, escapeRe, textOf } from './pages/TransactionPage';
import { TxData, needTx } from './helpers/transactionData';
import { ownTxData as txData, prepareTxData } from './helpers/reusableTxData';
import { openAsRole } from './helpers/roles';
import type { Role } from './helpers/roles';
import { blocked } from './helpers/blocked';
import { typeInto } from './helpers/flutter';

// Test titles must start with the test case ID from the dashboard so it can map results.
// Final transaction approval by the 2nd Level Approver (user story SL-008, Jira STS-42, cases TC-678..TC-694). The
// exception under approval is a void request of a posted certificate (TR-014, tests/pages/VoidPage.ts): the requester is
// the User role (mrap_test1, the saved User session), the Team Leader the First Level Approver (mrap_test2), the Attorney /
// Head the Second Level Approver (mrap_test3). Segregation of duties uses the tester's admin account (STS_USERNAME,
// .auth/user.json), which holds all five system roles: T1 + T2 cannot be combined on the shared test users (STS-53).
// API checks resend the app's own decision call (method, URL and body recorded from the Team Leader's endorsement).

runAsUser();
test.describe.configure({ timeout: 900_000 });
test.beforeAll(async ({ browser }) => {
  test.setTimeout(600_000);
  await prepareTxData(browser);
});

const REMARKS = 'Pre-printed error';
const ENDORSED = 'Endorsed for final approval';
const APPROVED = 'Approved for testing';
const RETURNED = 'Please verify certificate serial number';
const REJECTED = 'Rejected for testing';
const DECIDE = /^(Approve|Endorse|Return|Reject)/i;
// The void list labels since 2026-11-10: Pending - Team Leader, Pending - Attorney, Voided.
const PENDING_1 = /Pending 1st-Level Review|Pending First|Pending - Team Leader/i;
const PENDING_2 = /Pending (2nd-Level Review|Final Approval|Second|- Attorney)/i;
const certItem = (no: string, stockType: string) => new RegExp(`^Cert #${no} .*· ${stockType} `);
const statusOf = (row: string) => row.match(/Status: ([^"']+?)(?= View|["']|$)/)?.[1]?.trim() ?? row;

type Who = Role | 'admin';
interface Cert { company: string; ref: string; certificate: string; stockType: string }
interface Call { method: string; url: string; body: string; headers: Record<string, string> }

function data(): TxData {
  const d = txData();
  needTx(d, { company: true, stockholders: 1 });
  return d;
}

/** Signs in as a role, or opens the tester's admin session (all five system roles). */
async function openAs(browser: Browser, who: Who): Promise<{ page: Page; close: () => Promise<void> }> {
  if (who !== 'admin') return openAsRole(browser, who);
  const context = await browser.newContext({ storageState: STORAGE_STATE });
  return { page: await context.newPage(), close: () => context.close() };
}

async function asWho<T>(browser: Browser, who: Who, body: (vp: VoidPage) => Promise<T>): Promise<T> {
  const { page, close } = await openAs(browser, who);
  try {
    const vp = new VoidPage(page);
    await vp.openTransactions();
    return await body(vp);
  } finally {
    await close();
  }
}

/** Records the non-GET calls the app sends about a reference no. (the decision call). */
function recordCalls(page: Page, ref: string) {
  const calls: Call[] = [];
  page.on('request', (r: Request) => {
    if (r.method() !== 'GET' && r.url().includes(ref)) calls.push({ method: r.method(), url: r.url(), body: r.postData() ?? '', headers: r.headers() });
  });
  return calls;
}

/** Approve / endorse, return or reject as a role (or the admin account); returns the decision call the app sent. */
async function decide(browser: Browser, who: Who, ref: string, action: ReviewAction, remarks: string) {
  return asWho(browser, who, async (vp) => {
    const calls = recordCalls(vp.page, ref);
    await vp.review(ref, action, remarks);
    return calls[calls.length - 1];
  });
}

const endorse = (browser: Browser, ref: string, who: Who = 'firstApprover') => decide(browser, who, ref, 'Approve', ENDORSED);

/** A new posted certificate of the reusable company (direct issue printed, approved, posted). */
async function postedCert(page: Page, browser: Browser, testInfo: TestInfo): Promise<Cert> {
  const d = data();
  const { ref, certificate } = await DirectIssuePage.posted(page, browser, testInfo, d, { shares: 100 });
  return { company: d.company, ref, certificate, stockType: d.stockType };
}

/** A void request on a new posted certificate, raised and sent for approval on the given page (Pending 1st-Level Review). */
async function pendingVoid(page: Page, browser: Browser, testInfo: TestInfo, requester?: Page) {
  const cert = await postedCert(page, browser, testInfo);
  const vp = new VoidPage(requester ?? page);
  const ref = await vp.requestAndSend({ company: cert.company, certificate: cert.certificate, stockType: cert.stockType, remarks: REMARKS });
  return { vp, cert, ref };
}

/** A void request endorsed by the Team Leader (Pending 2nd-Level Review), with the recorded endorsement call. */
async function endorsedVoid(page: Page, browser: Browser, testInfo: TestInfo) {
  const v = await pendingVoid(page, browser, testInfo);
  const call = await endorse(browser, v.ref);
  return { ...v, call };
}

/** Is the certificate still a posted, not voided certificate of the company (Search Certificate of a voiding request)? */
async function stillVoidable(vp: VoidPage, cert: Cert) {
  await vp.openForm();
  await vp.chooseCompany(cert.company);
  const { names } = await vp.certificateList(cert.certificate);
  await vp.cancelButton.click();
  return names.some((n) => certItem(cert.certificate, cert.stockType).test(n));
}

/** The Approvals row of a reference no. as text ('' when it is not listed). */
async function approvalsRow(vp: TransactionPage, ref: string) {
  await vp.approvalsMenu.click();
  await vp.page.waitForTimeout(3000);
  const row = vp.page.getByRole('row', { name: new RegExp(escapeRe(ref)) }).first();
  for (let p = 0; p < 15 && !(await row.isVisible().catch(() => false)); p++) {
    const next = vp.page.getByRole('button', { name: /^Next/ });
    if (!(await next.isEnabled().catch(() => false))) break;
    await next.click();
    await vp.page.waitForTimeout(2000);
  }
  if (!(await row.isVisible().catch(() => false))) return '';
  return `${await textOf(row)} ${(await row.ariaSnapshot().catch(() => '')).replace(/\s+/g, ' ')}`;
}

const inApprovals = (browser: Browser, who: Who, ref: string) => asWho(browser, who, async (vp) => {
  if (!(await vp.approvalsMenu.isVisible().catch(() => false))) return '';
  return approvalsRow(vp, ref);
});

/** Approve / Endorse / Return / Reject buttons on the request's page (/transactions/<ref>). */
async function decisionsOnPage(page: Page, ref: string) {
  const up = new UndoPage(page);
  await up.openTransaction(ref);
  return (await page.getByRole('button').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()))).filter((n) => DECIDE.test(n));
}
const decisionsAs = (browser: Browser, who: Who, ref: string) => asWho(browser, who, (vp) => decisionsOnPage(vp.page, ref));

/**
 * Opens the request from Approvals, clicks the action and tries to confirm it with the given remarks ('' or spaces).
 * Returns whether the confirm button was enabled and whether a decision call succeeded; the dialog is closed again.
 */
async function tryWithout(tp: TransactionPage, ref: string, action: ReviewAction, remarks: string) {
  await tp.openApproval(ref);
  let decided = false;
  tp.page.on('response', (r) => { if (r.request().method() !== 'GET' && r.url().includes(ref) && r.ok()) decided = true; });
  await tp.page.getByRole('button', { name: action === 'Approve' ? /^(Approve|Endorse)/i : new RegExp(`^${action}`, 'i') }).last().click();
  const dialog = tp.page.getByRole('alertdialog').or(tp.page.getByRole('dialog')).last();
  const hasDialog = await dialog.isVisible({ timeout: 3000 }).catch(() => false);
  let enabled = false;
  if (hasDialog) {
    const box = dialog.getByRole('textbox').first();
    if (remarks && (await box.waitFor({ timeout: 3000 }).then(() => true, () => false))) await typeInto(tp.page, box, remarks);
    const confirm = dialog.getByRole('button', { name: new RegExp(`^(${action === 'Approve' ? 'Approve|Endorse' : action}|Confirm|Yes|Submit)`, 'i') }).last();
    enabled = await confirm.isEnabled().catch(() => false);
    if (enabled) await confirm.click();
    await tp.page.waitForTimeout(2000);
    await tp.page.keyboard.press('Escape');
    await tp.page.waitForTimeout(800);
  } else {
    await tp.page.waitForTimeout(2000); // no remarks dialog: the click itself decides
  }
  return { hasDialog, enabled, decided, screen: await tp.screenText() };
}

/** Sends a recorded decision call again from a page's session, with the remarks replaced; returns status and reply. */
async function resend(page: Page, call: Call, remarks: string | null) {
  let auth: Record<string, string> = {};
  page.on('request', (r) => { const h = r.headers(); if (/\/api\//.test(r.url()) && h.authorization) auth = { authorization: h.authorization }; });
  await new TransactionPage(page).openTransactions();
  await page.waitForTimeout(2000);
  let body: unknown = call.body;
  if (remarks !== null) {
    const json = (() => { try { return JSON.parse(call.body || '{}'); } catch { return {}; } })() as Record<string, unknown>;
    const keys = Object.keys(json).filter((k) => /remark|reason|comment|note/i.test(k));
    for (const k of keys.length ? keys : ['remarks']) json[k] = remarks;
    body = json;
  }
  const res = await page.request.fetch(call.url, { method: call.method, headers: { 'content-type': 'application/json', ...auth }, data: body });
  return { status: res.status(), text: (await res.text().catch(() => '')).slice(0, 400) };
}

test.describe('Final Approval Queue', () => {
  test('TC-678 Verify a void request endorsed by the Team Leader is listed for final approval with the endorsement remarks', async ({ page, browser }, testInfo) => {
    const { vp, cert, ref } = await endorsedVoid(page, browser, testInfo);
    expect(statusOf(await vp.voidRowText(ref)), 'Pending 2nd-Level Review').toMatch(PENDING_2);
    const row = await inApprovals(browser, 'secondApprover', ref);
    expect(row, `${ref} in the Attorney / Head's Approvals`).toContain(ref);
    // Dev's Approvals row (2026-11-05): reference no., company, stockholder, shares, date, status; no requester column.
    expect.soft(row, 'company').toMatch(new RegExp(escapeRe(cert.company), 'i'));
    const page2 = await asWho(browser, 'secondApprover', async (a) => { await a.openApproval(ref); return a.screenText(); });
    expect(page2, 'the Team Leader\'s endorsement remarks are shown to the Attorney / Head').toContain(ENDORSED);
  });

  test('TC-679 Verify the final approval queue does not list standard or not yet endorsed transactions', async ({ page, browser }, testInfo) => {
    const d = data();
    const { ref: standard } = await new DirectIssuePage(page).create(testInfo, d); // saved and printed: sent for approval
    await endorse(browser, standard);
    const { ref: notEndorsed } = await pendingVoid(page, browser, testInfo);
    expect.soft(await inApprovals(browser, 'secondApprover', standard), `endorsed direct issue ${standard} not listed`).toBe('');
    expect(await inApprovals(browser, 'secondApprover', notEndorsed), `void request ${notEndorsed} (Pending 1st-Level Review) not listed`).toBe('');
  });
});

test.describe('Final Approval Rights', () => {
  test('TC-680 Verify the Team Leader, User and Viewer have no final approval actions', async ({ page, browser }, testInfo) => {
    const { ref } = await endorsedVoid(page, browser, testInfo);
    expect.soft(await inApprovals(browser, 'firstApprover', ref), 'not in the Team Leader\'s Approvals any more').toBe('');
    expect.soft(await decisionsAs(browser, 'firstApprover', ref), 'Team Leader: no Approve / Return / Reject').toEqual([]);
    expect.soft(await decisionsOnPage(page, ref), 'requester (User): no Approve / Return / Reject').toEqual([]);
    const viewer = await decisionsAs(browser, 'viewer', ref).catch(() => [] as string[]); // a Viewer who cannot open the page has no actions either
    expect.soft(viewer, 'Viewer: no Approve / Return / Reject').toEqual([]);
    expect(await decisionsAs(browser, 'secondApprover', ref), 'the Attorney / Head does have the decisions').not.toEqual([]);
  });
});

test.describe('Final Approval', () => {
  let approved: { vp: VoidPage; cert: Cert; ref: string } | undefined;

  test('TC-682 Verify the Attorney / Head can give final approval to a void request with remarks', async ({ page, browser }, testInfo) => {
    const v = await endorsedVoid(page, browser, testInfo);
    await decide(browser, 'secondApprover', v.ref, 'Approve', APPROVED);
    approved = v;
    expect(statusOf(await v.vp.voidRowText(v.ref)), 'the void request is Voided (Posted before 2026-11-10)').toMatch(/Voided|Posted/);
    await v.vp.openVoid(v.ref);
    expect.soft(await v.vp.voidPageText(), 'second level approval in the Approval history').toMatch(/row "2 T2_APPROVER Approved/);
    expect(await stillVoidable(v.vp, v.cert), 'the certificate is voided (no longer voidable)').toBe(false);
  });

  test('TC-681 Verify a transaction cannot be decided again after its final approval', async ({ page, browser }, testInfo) => {
    if (!approved) {
      approved = await endorsedVoid(page, browser, testInfo);
      await decide(browser, 'secondApprover', approved.ref, 'Approve', APPROVED);
    }
    const ref = approved.ref;
    expect(await inApprovals(browser, 'secondApprover', ref), `${ref} no longer in Approvals`).toBe('');
    expect(await decisionsAs(browser, 'secondApprover', ref), 'no Approve / Return / Reject on the approved request').toEqual([]);
  });

  test('TC-683 Verify a manual edit of a certificate number needs the final approval', async ({ page }, testInfo) => {
    const dp = new DirectIssuePage(page);
    const { ref } = await dp.create(testInfo, data(), { shares: 100, draft: true });
    await dp.openPrint(ref);
    // Print dialog "Certificate information" (Dev 2026-10-29): Company name, Certificate no., Stockholder name, shares.
    const numberBox = dp.printDialog.getByRole('textbox').nth(1);
    const editable = await numberBox.isEditable().catch(() => false);
    await dp.printDialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    if (!editable) blocked('Dev offers no manual edit of the certificate number (the Print dialog shows it read-only; TR-018 / STS-29 left it out), so its 1st + 2nd level approval cannot be exercised (SL-008 open question)');
    blocked('A certificate number field is editable in the Print dialog now: automate the override approval (edit, T1 endorse, T2 approve) once its flow is known');
  });
});

test.describe('Return for Correction', () => {
  let returned: { vp: VoidPage; cert: Cert; ref: string } | undefined;

  test('TC-684 Verify the Attorney / Head can return a void request for correction with remarks', async ({ page, browser }, testInfo) => {
    const v = await endorsedVoid(page, browser, testInfo);
    await decide(browser, 'secondApprover', v.ref, 'Return', RETURNED);
    returned = v;
    expect(statusOf(await v.vp.voidRowText(v.ref)), 'the void request is Returned').toMatch(/Returned/);
    await v.vp.openVoid(v.ref);
    expect(await v.vp.voidPageText(), 'return remarks shown to the requester').toContain(RETURNED);
    await expect(page.getByRole('button', { name: /^Submit for approval/ }), 'the requester can resubmit it').toBeVisible();
    expect(await stillVoidable(v.vp, v.cert), 'the certificate is not voided').toBe(true);
  });

  test('TC-685 Verify a request returned by the Attorney / Head goes through the first level review again when resubmitted', async ({ page, browser }, testInfo) => {
    if (!returned) {
      returned = await endorsedVoid(page, browser, testInfo);
      await decide(browser, 'secondApprover', returned.ref, 'Return', RETURNED);
    }
    const { ref } = returned;
    const vp = new VoidPage(page); // TC-684's page is closed by now
    await vp.sendForApproval(ref);
    expect(statusOf(await vp.voidRowText(ref)), 'Pending 1st-Level Review again').toMatch(PENDING_1);
    expect.soft(await inApprovals(browser, 'secondApprover', ref), 'not listed for the Attorney / Head').toBe('');
    expect(await inApprovals(browser, 'firstApprover', ref), 'listed for the Team Leader').toContain(ref);
  });
});

test.describe('Reject', () => {
  test('TC-686 Verify the Attorney / Head can reject a void request with remarks and the workflow ends', async ({ page, browser }, testInfo) => {
    const v = await endorsedVoid(page, browser, testInfo);
    await decide(browser, 'secondApprover', v.ref, 'Reject', REJECTED);
    expect(statusOf(await v.vp.voidRowText(v.ref)), 'the void request is Rejected').toMatch(/Rejected/);
    await v.vp.openVoid(v.ref);
    expect(await v.vp.voidPageText(), 'reject remarks shown').toContain(REJECTED);
    await expect(page.getByRole('button', { name: /^Submit for approval/ }), 'a rejected request cannot be resubmitted').toHaveCount(0);
    expect.soft(await decisionsAs(browser, 'secondApprover', v.ref), 'no decision left for the Attorney / Head').toEqual([]);
    expect.soft(await decisionsAs(browser, 'firstApprover', v.ref), 'no decision left for the Team Leader').toEqual([]);
    expect(await stillVoidable(v.vp, v.cert), 'the certificate is not voided').toBe(true);
  });
});

test.describe('Mandatory Remarks', () => {
  // TC-688 and TC-690 share one request that stays Pending 2nd-Level Review (unless Dev wrongly accepts the decision).
  let shared: Promise<Awaited<ReturnType<typeof endorsedVoid>>> | undefined;
  const sharedVoid = (page: Page, browser: Browser, testInfo: TestInfo) => {
    shared ??= endorsedVoid(page, browser, testInfo).catch((e) => { shared = undefined; throw e; });
    return shared;
  };

  test('TC-687 Verify the final approval cannot be confirmed without remarks', async ({ page, browser }, testInfo) => {
    const { vp, ref } = await endorsedVoid(page, browser, testInfo);
    for (const remarks of ['', '   ']) {
      const r = await asWho(browser, 'secondApprover', (a) => tryWithout(a, ref, 'Approve', remarks));
      const what = remarks ? 'spaces-only remarks' : 'empty remarks';
      expect.soft(r.hasDialog, `${what}: Approve asks for remarks`).toBe(true);
      expect(r.decided, `${what}: the approval is not saved`).toBe(false);
      if (r.enabled) expect.soft(r.screen, `${what}: a message says the remarks are required`).toMatch(/remarks?.*required|required/i);
    }
    expect(statusOf(await vp.voidRowText(ref)), 'still Pending 2nd-Level Review').toMatch(PENDING_2);
  });

  test('TC-688 Verify the Attorney / Head cannot return or reject without remarks', async ({ page, browser }, testInfo) => {
    const { vp, ref } = await sharedVoid(page, browser, testInfo);
    for (const action of ['Return', 'Reject'] as const) {
      const r = await asWho(browser, 'secondApprover', (a) => tryWithout(a, ref, action, ''));
      expect(r.decided, `${action} without remarks is not saved`).toBe(false);
    }
    expect(statusOf(await vp.voidRowText(ref)), 'still Pending 2nd-Level Review').toMatch(PENDING_2);
  });

  test('TC-689 Verify the Team Leader cannot endorse an exception without remarks', async ({ page, browser }, testInfo) => {
    const { vp, ref } = await pendingVoid(page, browser, testInfo);
    for (const remarks of ['', '   ']) {
      const r = await asWho(browser, 'firstApprover', (a) => tryWithout(a, ref, 'Approve', remarks));
      const what = remarks ? 'spaces-only remarks' : 'empty remarks';
      expect.soft(r.hasDialog, `${what}: Endorse asks for remarks`).toBe(true);
      expect(r.decided, `${what}: the endorsement is not saved`).toBe(false);
    }
    expect(statusOf(await vp.voidRowText(ref)), 'still Pending 1st-Level Review').toMatch(PENDING_1);
  });

  test('TC-690 Verify the API refuses a final decision without remarks', async ({ page, browser }, testInfo) => {
    const { ref, call } = await sharedVoid(page, browser, testInfo);
    expect(call, 'the endorsement call was recorded').toBeTruthy();
    const reply = await asWho(browser, 'secondApprover', (a) => resend(a.page, call, ''));
    expect(reply.status, `API reply to an approval with empty remarks: ${reply.text}`).toBe(400);
    // The shared request may come from TC-688, whose page is closed by now.
    expect(statusOf(await new VoidPage(page).voidRowText(ref)), 'still Pending 2nd-Level Review').toMatch(PENDING_2);
  });
});

test.describe('Segregation of Duties', () => {
  // The admin account endorses at the first level in TC-692; TC-693 resends its approval on the same request.
  let adminEndorsed: { ref: string; call: Call } | undefined;

  /**
   * The admin account must not be able to give the final approval: Approve hidden / disabled, or (Dev 2026-11-04: the
   * button is shown) the approval is refused and nothing is decided.
   */
  async function expectRefused(browser: Browser, ref: string, testInfo: TestInfo, what: string) {
    const shown = (await decisionsAs(browser, 'admin', ref)).filter((n) => /^Approve/i.test(n));
    if (!shown.length) return;
    testInfo.annotations.push({ type: 'note', description: `Approve is shown to the admin account on ${what} (${ref}); checked that it is refused` });
    const r = await asWho(browser, 'admin', async (a) => {
      await new UndoPage(a.page).openTransaction(ref);
      let decided = false;
      let reply = '';
      a.page.on('response', async (res) => {
        if (res.request().method() !== 'GET' && res.url().includes(ref)) { decided ||= res.ok(); reply ||= `${res.status()} ${(await res.text().catch(() => '')).slice(0, 200)}`; }
      });
      await a.page.getByRole('button', { name: /^Approve/i }).last().click();
      const dialog = a.page.getByRole('alertdialog').or(a.page.getByRole('dialog')).last();
      if (await dialog.isVisible({ timeout: 3000 }).catch(() => false)) {
        const box = dialog.getByRole('textbox').first();
        if (await box.isVisible().catch(() => false)) await typeInto(a.page, box, APPROVED);
        const confirm = dialog.getByRole('button', { name: /^(Approve|Confirm|Yes|Submit)/i }).last();
        if (await confirm.isEnabled().catch(() => false)) await confirm.click();
      }
      await a.page.waitForTimeout(3000);
      return { decided, reply, screen: await a.screenText() };
    });
    expect(r.decided, `the admin account's final approval of ${what} is refused (${r.reply})`).toBe(false);
  }

  /** Blocks the case when the admin account cannot reach Approvals (needed to act as T1 / T2). */
  async function adminApprovals(browser: Browser) {
    const ok = await asWho(browser, 'admin', async (vp) => vp.approvalsMenu.isVisible().catch(() => false));
    if (!ok) blocked('The admin account (all five system roles) has no Approvals menu, so it cannot act as an approver for the segregation of duties check');
  }

  test('TC-691 Verify the requester cannot give final approval to their own request', async ({ page, browser }, testInfo) => {
    await adminApprovals(browser);
    const admin = await openAs(browser, 'admin');
    try {
      const cert = await postedCert(page, browser, testInfo);
      const vp = new VoidPage(admin.page);
      if (!(await vp.offersVoid())) blocked('The admin account is not offered Voiding request (needs the User role), so it cannot raise its own request');
      const ref = await vp.requestAndSend({ company: cert.company, certificate: cert.certificate, stockType: cert.stockType, remarks: REMARKS });
      await endorse(browser, ref);
      await expectRefused(browser, ref, testInfo, 'the own request');
      expect(statusOf(await new VoidPage(page).voidRowText(ref)), 'still Pending 2nd-Level Review').toMatch(PENDING_2);
    } finally {
      await admin.close();
    }
  });

  test('TC-692 Verify the Team Leader who endorsed a request cannot give its final approval', async ({ page, browser }, testInfo) => {
    await adminApprovals(browser);
    const { vp, ref } = await pendingVoid(page, browser, testInfo);
    const call = await endorse(browser, ref, 'admin');
    adminEndorsed = { ref, call };
    expect(statusOf(await vp.voidRowText(ref)), 'endorsed: Pending 2nd-Level Review').toMatch(PENDING_2);
    await expectRefused(browser, ref, testInfo, 'the request it endorsed');
    expect(statusOf(await vp.voidRowText(ref)), 'still Pending 2nd-Level Review for another Attorney / Head').toMatch(PENDING_2);
    expect(await inApprovals(browser, 'secondApprover', ref), 'listed for the other Attorney / Head').toContain(ref);
  });

  test('TC-693 Verify the API refuses a decision that breaks segregation of duties', async ({ page, browser }, testInfo) => {
    await adminApprovals(browser);
    if (!adminEndorsed) {
      const { ref } = await pendingVoid(page, browser, testInfo);
      adminEndorsed = { ref, call: await endorse(browser, ref, 'admin') };
    }
    const { ref, call } = adminEndorsed;
    const vp = new VoidPage(page); // TC-692's page is closed by now
    expect(call, 'the admin endorsement call was recorded').toBeTruthy();
    const reply = await asWho(browser, 'admin', (a) => resend(a.page, call, APPROVED));
    expect(reply.status, `API reply to the endorser's final approval: ${reply.text}`).toBeGreaterThanOrEqual(400);
    // Dev 2026-11-04: 403 {"code":"forbidden","message":"Access denied: one person may not act at both approval levels ..."}
    expect.soft(reply.text, 'segregation of duties error').toMatch(/SOD_VIOLATION|both approval levels|segregation/i);
    expect(statusOf(await vp.voidRowText(ref)), 'still Pending 2nd-Level Review').toMatch(PENDING_2);
  });
});

test.describe('Audit Trail', () => {
  test('TC-694 Verify the endorsement and the final decision are logged in the audit trail', async ({ page, browser }, testInfo) => {
    const { vp, ref } = await endorsedVoid(page, browser, testInfo);
    await decide(browser, 'secondApprover', ref, 'Approve', APPROVED);
    await vp.openVoid(ref);
    const text = await vp.voidPageText();
    // Dev's Approval history (2026-10-29): Level | Required role | Decision | Actor | Reason. Its layout (actor as user id,
    // no date / time, no submission row) is followed as Dev built it (SL-008 notes, 2026-11-05); the remarks must be logged.
    expect(text, 'first level endorsement logged').toMatch(/row "1 T1_APPROVER Approved/);
    expect(text, 'second level approval logged').toMatch(/row "2 T2_APPROVER Approved/);
    expect.soft(text, 'endorsement remarks logged').toContain(ENDORSED);
    expect.soft(text, 'approval remarks logged').toContain(APPROVED);
  });
});
