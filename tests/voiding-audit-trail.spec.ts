import fs from 'node:fs';
import type { Browser, Page, TestInfo } from '@playwright/test';
import { test, expect, runAsUser } from './fixtures';
import { STORAGE_STATE } from '../playwright.config';
import { openAsRole } from './helpers/roles';
import type { Role } from './helpers/testUsers';
import { DirectIssuePage } from './pages/DirectIssuePage';
import { VoidPage } from './pages/VoidPage';
import { AuditTrailPage, AuditEntry } from './pages/AuditTrailPage';
import { TransactionPage, textOf } from './pages/TransactionPage';
import { TxData, needTx } from './helpers/transactionData';
import { ownTxData as txData, prepareTxData } from './helpers/reusableTxData';
import { pdfLines } from './helpers/pdfText';
import { blocked } from './helpers/blocked';

// Test titles must start with the test case ID from the dashboard so it can map results.
// Voiding Audit Trail (user story STS-54 / TR-015, cases TC-633..TC-646). The voiding itself is TR-014 (void.spec.ts).
// How Dev works (probed 2026-11-10, tests/data-setup/voiding-audit-probe.ts): there is no separate voiding audit trail
// screen. A completed void is logged in Reports > Activity Audit Trail (/reports/audit-trail, STS-167):
// - on the void request (entity transaction/VOID-n): transaction.create (after = the request: company, certificate no.,
//   stockholder code, share class, shares, reason, remarks), transaction.submit, transaction.approve (T1: before
//   PendingFirstApproval, T2: before PendingSecondApproval) and certificate.void (before Approved, after Posted);
// - on the voided certificate's transaction (entity transaction/DIR-n): transaction.void (before Posted, after Voided,
//   voidedBy VOID-n, reason).
// Entries carry the user id / e-mail, timestamp and outcome; no role, no approver remarks. Row actions: View only; PUT /
// PATCH / DELETE /api/audit/<id> answer 405. The audit trail has no export: the PDF is the void's own Download PDF
// (Transactions > Certificates > Voiding > row View > Download PDF, Transaction_VOID-n.pdf: void details, voided
// certificates, approval trail). The Reports menu no longer lists Activity Audit Trail; the URL opens for every role.
// The requester is the User role (mrap_test1, saved session); Team Leader = First Level Approver (mrap_test2), Attorney /
// Head = Second Level Approver (mrap_test3). Other sessions share these accounts: entries are scoped by reference no.

runAsUser();
test.describe.configure({ timeout: 900_000 });
test.beforeAll(async ({ browser }) => {
  test.setTimeout(600_000);
  await prepareTxData(browser);
});

const VOIDED_FILE = '.auth/voiding-audit-cert.json';
const pad = (n: number) => String(n).padStart(2, '0');
const stamp = (d = new Date()) => `${pad(d.getMonth() + 1)}${pad(d.getDate())}${pad(d.getHours())}${pad(d.getMinutes())}`;

/** A certificate voided through the full flow (request, Team Leader endorsement, Attorney approval). */
interface Voided {
  company: string; diRef: string; certificate: string; stockType: string; shares: number;
  voidRef: string; remarks: string; tlRemarks: string; attyRemarks: string;
}

function data(): TxData {
  const d = txData();
  needTx(d, { company: true, stockholders: 1 });
  return d;
}

/** A new posted certificate voided by the requester, endorsed by the Team Leader and approved by the Attorney / Head. */
async function voidNew(page: Page, browser: Browser, testInfo: TestInfo): Promise<Voided> {
  const d = data();
  const s = stamp();
  const { ref: diRef, certificate } = await DirectIssuePage.posted(page, browser, testInfo, d, { shares: 100 });
  const v: Voided = {
    company: d.company, diRef, certificate, stockType: d.stockType, shares: 100, voidRef: '',
    remarks: `Pre-printed error void${s}`, tlRemarks: `TL ok void${s}`, attyRemarks: `Atty ok void${s}`,
  };
  v.voidRef = await new VoidPage(page).requestAndSend({ company: d.company, certificate, stockType: d.stockType, remarks: v.remarks });
  await TransactionPage.reviewAs(browser, 'firstApprover', v.voidRef, 'Approve', v.tlRemarks);
  await TransactionPage.reviewAs(browser, 'secondApprover', v.voidRef, 'Approve', v.attyRemarks);
  fs.mkdirSync('.auth', { recursive: true });
  fs.writeFileSync(VOIDED_FILE, JSON.stringify(v, null, 2));
  return v;
}

/** The voided certificate most cases read (made by TC-633, reused while it belongs to the reusable company). */
async function voided(page: Page, browser: Browser, testInfo: TestInfo): Promise<Voided> {
  try {
    const saved = JSON.parse(fs.readFileSync(VOIDED_FILE, 'utf8')) as Voided;
    if (saved.company === data().company && saved.voidRef) return saved;
  } catch { /* none yet */ }
  return voidNew(page, browser, testInfo);
}

interface Approval { level: number; requiredRole: string; decision: string; actor: string; actorName: string; reason: string; decidedAt: string }
interface VoidTx { submittedBy: string; companyCode: string; approvals: Approval[]; lines: Array<{ fromStockholderCode: string; shareClassId: string; shares: number; sourceCertificateNumber: string }> }

/** The void request as the backend returns it (GET /api/transactions/<ref>), with the session of at. */
async function voidTx(at: AuditTrailPage, ref: string): Promise<VoidTx> {
  const { base, headers } = await at.ensureApi();
  const res = await at.page.request.get(`${base}/transactions/${ref}`, { headers });
  expect(res.status(), `GET /api/transactions/${ref}`).toBe(200);
  return res.json();
}

/** Every audit entry of a completed void: the request's entries, the voided certificate's transaction.void and the request. */
async function trail(page: Page, v: Voided) {
  const at = new AuditTrailPage(page);
  await at.open();
  await at.waitForEntries(v.voidRef, 'Entity', (e) => e.entityRef === `transaction/${v.voidRef}` && e.action === 'certificate.void', 60_000);
  const all = (await at.entries(v.voidRef, 'Entity', 100)).items.filter((e) => e.entityRef === `transaction/${v.voidRef}`);
  const source = (await at.entries(v.diRef, 'Entity', 100)).items
    .filter((e) => e.entityRef === `transaction/${v.diRef}` && e.action === 'transaction.void');
  const status = (x: unknown) => (x as { status?: string } | null)?.status ?? '';
  const of = (action: string) => all.filter((e) => e.action === action);
  return {
    at, all, status,
    tx: await voidTx(at, v.voidRef),
    create: of('transaction.create')[0],
    submit: of('transaction.submit')[0],
    endorse: of('transaction.approve').find((e) => status(e.before) === 'PendingFirstApproval'),
    approve: of('transaction.approve').find((e) => status(e.before) === 'PendingSecondApproval'),
    certVoid: of('certificate.void')[0],
    sourceVoid: source.find((e) => (e.after as { voidedBy?: string } | null)?.voidedBy === v.voidRef),
    summary: all.map((e) => `${e.action} ${status(e.before)} -> ${status(e.after)}`).join(' | '),
  };
}

const json = (e: AuditEntry | undefined) => JSON.stringify(e ?? {});

/** Signs in as role (admin = the main session) and runs body. */
async function asRole<T>(browser: Browser, role: Role | 'admin', page: Page, body: (p: Page) => Promise<T>): Promise<T> {
  if (role === 'user') return body(page);
  if (role === 'admin') {
    const ctx = await browser.newContext({ storageState: STORAGE_STATE });
    try { return await body(await ctx.newPage()); } finally { await ctx.close(); }
  }
  const s = await openAsRole(browser, role);
  try { return await body(s.page); } finally { await s.close(); }
}

/** The void's Download PDF (void list row View > Download PDF): file name and text lines. */
async function voidPdf(page: Page, ref: string) {
  const vp = new VoidPage(page);
  await vp.voidRowText(ref);
  await vp.listRow(ref).getByRole('button', { name: 'View' }).click();
  const item = page.getByRole('menuitem', { name: 'Download PDF', exact: true });
  await expect(item, `${ref}: the row menu offers Download PDF`).toBeVisible({ timeout: 10_000 });
  const download = page.waitForEvent('download', { timeout: 30_000 });
  await item.click();
  const d = await download;
  const bytes = fs.readFileSync(await d.path());
  return { name: d.suggestedFilename(), bytes, lines: pdfLines(bytes) };
}

/** Opens the Activity Audit Trail as the signed-in user and returns the certificate.void row of ref (searched by Entity). */
async function voidRow(at: AuditTrailPage, ref: string) {
  await at.open();
  await at.search(ref, 'Entity');
  const row = at.rows.filter({ hasText: 'certificate.void' }).first();
  await expect(row, `the certificate.void entry of ${ref} is listed`).toBeVisible({ timeout: 20_000 });
  return row;
}

/** Is Activity Audit Trail in the sidebar (Reports or Settings group)? */
async function inMenu(page: Page) {
  const item = page.getByRole('button', { name: 'Activity Audit Trail', exact: true });
  for (const group of ['Reports', 'Settings']) {
    if (await item.isVisible().catch(() => false)) return true;
    const g = page.getByRole('group', { name: group, exact: true }).getByRole('button').first();
    if (await g.isVisible().catch(() => false)) { await g.click(); await page.waitForTimeout(1200); }
  }
  return item.isVisible().catch(() => false);
}

test.describe('Automatic Log', () => {
  test('TC-633 Verify an audit trail entry is created automatically when a certificate voiding is completed', async ({ page, browser }, testInfo) => {
    const v = await voidNew(page, browser, testInfo);
    const vp = new VoidPage(page);
    expect(await vp.voidRowText(v.voidRef), `${v.voidRef} is Voided after the Attorney's approval`).toMatch(/Status: Voided/);
    const t = await trail(page, v);
    expect(t.certVoid, `voiding logged on ${v.voidRef} (certificate.void): ${t.summary}`).toBeTruthy();
    expect(t.certVoid!.outcome, 'certificate.void outcome').toBe('SUCCESS');
    // No manual step: the entry is made by the Attorney's approval itself (same user, same request as the approval).
    expect(t.certVoid!.actor, 'logged by the Attorney\'s approval').toBe(t.approve?.actor);
    expect(t.certVoid!.requestId, 'logged in the same request as the final approval').toBe(t.approve?.requestId);
    expect(t.sourceVoid, `the certificate's transaction ${v.diRef} logs transaction.void by ${v.voidRef}`).toBeTruthy();
  });

  test('TC-634 Verify each voided certificate has its own audit trail entry', async ({ page, browser }, testInfo) => {
    const first = await voided(page, browser, testInfo);
    const second = await voidNew(page, browser, testInfo);
    expect(second.certificate, 'two different certificates').not.toBe(first.certificate);
    for (const v of [first, second]) {
      const t = await trail(page, v);
      expect(t.all.filter((e) => e.action === 'certificate.void'), `${v.voidRef} (certificate ${v.certificate}) has one voiding entry: ${t.summary}`).toHaveLength(1);
      expect(t.sourceVoid, `${v.diRef} (certificate ${v.certificate}) logs its own transaction.void by ${v.voidRef}`).toBeTruthy();
      expect(json(t.create), `${v.voidRef}'s entries name certificate ${v.certificate}`).toContain(`"sourceCertificateNumber":"${v.certificate}"`);
    }
  });
});

test.describe('Logged Details', () => {
  test('TC-635 Verify the audit trail entry shows the details of the voided certificate', async ({ page, browser }, testInfo) => {
    const v = await voided(page, browser, testInfo);
    const t = await trail(page, v);
    const line = t.tx.lines[0];
    const created = json(t.create);
    expect(created, 'certificate no.').toContain(`"sourceCertificateNumber":"${v.certificate}"`);
    expect(created, 'company').toContain(`"companyCode":"${v.company}"`);
    expect(created, 'stockholder').toContain(`"fromStockholderCode":"${line.fromStockholderCode}"`);
    expect(created, 'number of shares').toContain(`"shares":${v.shares}`);
    expect(created, 'share class').toContain(`"shareClassId":"${line.shareClassId}"`);
    expect(t.sourceVoid, `related transaction reference ${v.diRef} (transaction.void by ${v.voidRef})`).toBeTruthy();
    // Defect candidates: the voided certificate's own entry (certificate.void) holds only the status, the type of shares is
    // logged as a share class id, not its name.
    const entry = json(t.certVoid);
    expect.soft(entry, 'the certificate.void entry names the certificate no.').toContain(`"${v.certificate}"`);
    expect.soft(entry, 'the certificate.void entry names the company').toContain(v.company);
    expect.soft(entry, 'the certificate.void entry names the related transaction').toContain(v.diRef);
    expect.soft(JSON.stringify(t.all) + json(t.sourceVoid), `the type of shares (${v.stockType}) is logged`).toContain(v.stockType);
  });

  test('TC-636 Verify the audit trail entry shows the status change from Posted to Voided', async ({ page, browser }, testInfo) => {
    const v = await voided(page, browser, testInfo);
    const t = await trail(page, v);
    expect(t.sourceVoid, `transaction.void on ${v.diRef}`).toBeTruthy();
    expect(t.status(t.sourceVoid!.before), 'status before').toBe('Posted');
    expect(t.status(t.sourceVoid!.after), 'status after').toBe('Voided');
    // Defect candidate: the certificate.void entry logs the request's status (Approved -> Posted), not the certificate's.
    expect.soft(`${t.status(t.certVoid?.before)} -> ${t.status(t.certVoid?.after)}`, 'certificate.void logs Posted -> Voided').toBe('Posted -> Voided');
  });

  test('TC-637 Verify the audit trail entry shows the requester, reason and remarks of the void', async ({ page, browser }, testInfo) => {
    const v = await voided(page, browser, testInfo);
    const t = await trail(page, v);
    expect(t.create, `request logged (transaction.create): ${t.summary}`).toBeTruthy();
    expect(t.create!.actor, 'the requester').toBe(t.tx.submittedBy);
    expect(t.create!.timestamp, 'request date and time').toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/);
    const after = t.create!.after as { voidReason?: string; remarks?: string };
    expect(after.voidReason, 'reason').toContain(v.remarks);
    expect(after.remarks, 'remarks').toContain(v.remarks);
    expect.soft(t.create!.actor, 'the requester is shown by name, not an id').not.toMatch(/^\d+$/);
  });

  test('TC-638 Verify the audit trail entry shows each approval with the approver, date and time', async ({ page, browser }, testInfo) => {
    const v = await voided(page, browser, testInfo);
    const t = await trail(page, v);
    const levels = [
      { e: t.endorse, a: t.tx.approvals.find((x) => x.level === 1), who: 'Team Leader', role: /T1_APPROVER|Team Leader|First Level/i, remarks: v.tlRemarks },
      { e: t.approve, a: t.tx.approvals.find((x) => x.level === 2), who: 'Attorney / Head', role: /T2_APPROVER|Attorney|Second Level/i, remarks: v.attyRemarks },
    ];
    for (const { e, a, who, role, remarks } of levels) {
      expect(e, `${who} approval logged (transaction.approve): ${t.summary}`).toBeTruthy();
      expect(e!.actor, `${who}: approver`).toBe(a?.actor);
      expect(e!.timestamp, `${who}: date and time`).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/);
      expect(e!.outcome, `${who}: action outcome`).toBe('SUCCESS');
      // Defect candidates: no role, no remarks, user as an id.
      expect.soft(json(e), `${who}: role logged`).toMatch(role);
      expect.soft(json(e), `${who}: remarks logged`).toContain(remarks);
      expect.soft(e!.actor, `${who}: approver shown by name, not an id`).not.toMatch(/^\d+$/);
    }
  });
});

const ROLES: Array<Role | 'admin'> = ['admin', 'user', 'firstApprover', 'secondApprover'];

/** Per role: the certificate.void row offers no edit / delete, View shows read-only details, and the API refuses methods. */
async function readOnlyFor(browser: Browser, page: Page, v: Voided, methods: Array<'PUT' | 'PATCH' | 'DELETE'>) {
  for (const role of ROLES) {
    await asRole(browser, role, page, async (p) => {
      const at = new AuditTrailPage(p);
      const row = await voidRow(at, v.voidRef);
      const id = (await at.entries(v.voidRef, 'Entity', 100)).items.find((e) => e.action === 'certificate.void' && e.entityRef === `transaction/${v.voidRef}`)!.id;
      const before = await (await at.entry(id)).text();
      const actions = await at.rowActionNames(row);
      expect.soft(actions.filter((a) => /edit|delete|remove|update/i.test(a)), `${role}: no edit / delete action in the row menu (${actions.join(', ')})`).toEqual([]);
      await p.getByRole('menuitem', { name: 'View', exact: true }).click();
      await expect(p.getByText('Audit Log Details'), `${role}: View opens the details`).toBeVisible();
      const dialog = p.getByRole('alertdialog').or(p.getByRole('dialog')).first();
      expect.soft(await dialog.getByRole('textbox').count(), `${role}: no editable field in the details`).toBe(0);
      const buttons = await dialog.getByRole('button').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()));
      expect.soft(buttons.filter((b) => /edit|delete|remove|save/i.test(b)), `${role}: no edit / delete button in the details (${buttons.join(', ')})`).toEqual([]);
      await p.keyboard.press('Escape');
      for (const m of methods) {
        const status = await at.tryChange(m, id);
        expect.soft(status, `${role}: ${m} /api/audit/${id} is refused`).toBeGreaterThanOrEqual(400);
      }
      expect(await (await at.entry(id)).text(), `${role}: entry ${id} unchanged and still there`).toBe(before);
    });
  }
}

test.describe('Non-editable', () => {
  test('TC-639 Verify a voiding audit trail entry cannot be edited by any role including Admin', async ({ page, browser }, testInfo) => {
    const v = await voided(page, browser, testInfo);
    await readOnlyFor(browser, page, v, ['PUT', 'PATCH']);
  });

  test('TC-640 Verify a voiding audit trail entry cannot be deleted by any role including Admin', async ({ page, browser }, testInfo) => {
    const v = await voided(page, browser, testInfo);
    await readOnlyFor(browser, page, v, ['DELETE']);
  });

  test('TC-641 Verify assigning a certificate number for reissuance does not change the voiding entry', async ({ page }, testInfo) => {
    // The reissuance needs a printing that takes the voided number (TR-014 TC-620). Dev 2026-11-10: the Print dialog's
    // Certificate no. is read-only, so there is no manual assignment to log.
    const dp = new DirectIssuePage(page);
    const { ref } = await dp.create(testInfo, data(), { shares: 100, draft: true });
    await dp.openPrint(ref);
    const editable = await dp.printDialog.getByRole('textbox').nth(1).isEditable().catch(() => false);
    await dp.printDialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    if (!editable) blocked('Dev offers no manual assignment of a certificate number for reissuance (Print dialog Certificate no. is read-only, TR-014 TC-620)');
    throw new Error('The Print dialog now lets the certificate no. be assigned: automate the reissuance steps of TC-641');
  });
});

test.describe('PDF Export', () => {
  test('TC-642 Verify the voiding audit trail can be exported to a downloadable PDF', async ({ page, browser }, testInfo) => {
    const v = await voided(page, browser, testInfo);
    const pdf = await asRole(browser, 'firstApprover', page, (p) => voidPdf(p, v.voidRef));
    expect(pdf.name, 'file name').toMatch(new RegExp(`${v.voidRef}.*\\.pdf$`, 'i'));
    expect(pdf.bytes.subarray(0, 5).toString(), 'a PDF file').toBe('%PDF-');
    expect(pdf.lines.length, `the PDF opens and has text: ${pdf.lines.join(' / ')}`).toBeGreaterThan(3);
  });

  test('TC-643 Verify the exported PDF contains the same details as the audit trail entry', async ({ page, browser }, testInfo) => {
    const v = await voided(page, browser, testInfo);
    const t = await trail(page, v);
    const pdf = await asRole(browser, 'firstApprover', page, (p) => voidPdf(p, v.voidRef));
    const text = pdf.lines.join('\n');
    const line = t.tx.lines[0];
    expect(text, 'void request no.').toContain(v.voidRef);
    expect(text, 'company').toContain(v.company);
    expect(text, `voided certificate ${v.certificate} with its shares`).toMatch(new RegExp(`^${v.certificate} · .+ ${v.shares}$`, 'm'));
    expect(text, 'stockholder code').toContain(line.fromStockholderCode.slice(0, 8));
    expect(text, 'reason and remarks').toContain(v.remarks);
    // Approval trail: Submitted, 1st and 2nd Level Approver, each with a date and time, matching the audit entries (UTC).
    const hhmm = (e?: AuditEntry) => e?.timestamp.slice(11, 16) ?? '?';
    for (const [label, e] of [['Submitted', t.create], ['1st Level Approver', t.endorse], ['2nd Level Approver', t.approve]] as const) {
      const row = pdf.lines.find((l) => l.startsWith(`${label} · `)) ?? '';
      expect(row, `approval trail: ${label} with a date and time`).toMatch(/\d{2}-[A-Z][a-z]{2}-\d{4} \d{2}:\d{2}$/);
      expect.soft(row, `${label}: same time as the audit entry (${e?.timestamp})`).toContain(hhmm(e));
    }
    // Defect candidates: the PDF's Status says Posted, no type of shares, no related transaction, no approver remarks.
    expect.soft(text, 'status Voided (status change)').toMatch(/Status Voided/);
    expect.soft(text, `type of shares ${v.stockType}`).toContain(v.stockType);
    expect.soft(text, `related transaction reference ${v.diRef}`).toContain(v.diRef);
    expect.soft(text, 'Team Leader remarks').toContain(v.tlRemarks);
    expect.soft(text, 'Attorney / Head remarks').toContain(v.attyRemarks);
  });
});

test.describe('Access', () => {
  for (const [id, role, who] of [['TC-644', 'firstApprover', 'Team Leader'], ['TC-645', 'secondApprover', 'Attorney / Head']] as const) {
    test(`${id} Verify the ${who} can view and export the voiding audit trail`, async ({ page, browser }, testInfo) => {
      const v = await voided(page, browser, testInfo);
      await asRole(browser, role, page, async (p) => {
        const at = new AuditTrailPage(p);
        await voidRow(at, v.voidRef);
        const pdf = await voidPdf(p, v.voidRef);
        expect(pdf.bytes.subarray(0, 5).toString(), `${who} downloads the PDF`).toBe('%PDF-');
        expect(pdf.lines.join('\n'), 'the PDF shows the voided certificate').toContain(v.voidRef);
        // Dev 2026-11-10: the sidebar no longer lists Activity Audit Trail (reachable by its URL only).
        expect.soft(await inMenu(p), `${who}: the sidebar offers Activity Audit Trail`).toBe(true);
      });
    });
  }
});

test.describe('Completed Voids Only', () => {
  test('TC-646 Verify no voided certificate entry is created while the void waits for the second level approval', async ({ page, browser }, testInfo) => {
    const d = data();
    const s = stamp();
    const { ref: diRef, certificate } = await DirectIssuePage.posted(page, browser, testInfo, d, { shares: 100 });
    const vp = new VoidPage(page);
    const ref = await vp.requestAndSend({ company: d.company, certificate, stockType: d.stockType, remarks: `Pre-printed error void${s}` });
    const at = new AuditTrailPage(page);
    const check = async (when: string, status: RegExp) => {
      expect(await vp.voidRowText(ref), `${when}: ${ref} pending`).toMatch(status);
      await at.open();
      const own = (await at.entries(ref, 'Entity', 100)).items.filter((e) => e.entityRef === `transaction/${ref}`);
      expect(own.filter((e) => e.action === 'certificate.void'), `${when}: no certificate.void entry for ${ref}`).toEqual([]);
      const voids = (await at.entries(diRef, 'Entity', 100)).items.filter((e) => e.entityRef === `transaction/${diRef}` && e.action === 'transaction.void');
      expect(voids, `${when}: no transaction.void on ${diRef}`).toEqual([]);
      const dp = new DirectIssuePage(page);
      await dp.findInList(diRef);
      expect(await textOf(dp.listRow(diRef)), `${when}: ${diRef} stays Posted`).toMatch(/Posted/);
      return own;
    };
    const afterRequest = await check('after the request', /Pending - Team Leader|Pending 1st-Level Review/i);
    expect(afterRequest.map((e) => e.action), 'the workflow action is logged (SL-007 AC7)').toContain('transaction.submit');
    await TransactionPage.reviewAs(browser, 'firstApprover', ref, 'Approve', `TL ok void${s}`);
    const afterEndorse = await check('after the Team Leader endorsement', /Pending - Attorney|Pending 2nd-Level Review/i);
    expect(afterEndorse.map((e) => e.action), 'the endorsement is logged (SL-007 AC7)').toContain('transaction.approve');
  });
});
