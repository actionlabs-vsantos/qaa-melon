import fs from 'node:fs';
import type { Browser, Page, TestInfo } from '@playwright/test';
import { test, expect } from './fixtures';
import { openAsRole } from './helpers/roles';
import type { Role } from './helpers/testUsers';
import { openSignedIn } from './helpers/devSessions';
import { ReplacementPage, ReplacementAuditLog } from './pages/ReplacementPage';
import { AuditTrailPage } from './pages/AuditTrailPage';
import { CompanyPage, newCompanyData } from './pages/CompanyPage';
import { ShareClassesPage, StockholdersPage, newStockholderData } from './pages/MaintenancePage';
import { TxData, txData } from './helpers/transactionData';
import { postedSource } from './helpers/replacementData';
import { apiGet, certificatesOf } from './helpers/certificateRecords';
import { anyDialog } from './helpers/dialogs';

// Test titles must start with the test case ID from the dashboard so it can map results.
// Replacement Audit Log (user story STS-31 / TR-006, cases TC-888..TC-895). How Dev works (probed 2026-11-21,
// tests/data-setup/sts31-audit-log-probe.ts):
// - Transactions > Certificates > Replacement, row Actions > "View audit log" opens the dialog "Audit log · REP-n" (badge
//   "Read only", footer "No role can edit or delete entries."): Certificates (Original certificate with its status
//   Replaced / "Cancelled · Replaced (<reason>)" and Replaced on, Replacement certificate with Issued on) and Activity
//   (oldest first; DATE AND TIME, ACTION, BY, DETAILS, DOCUMENTS; documents download when clicked). Same data from
//   GET /api/transactions/replacements/<ref>/audit-log; PUT / PATCH / DELETE / POST on it answer 405 for every role.
// - Activity rows: Request created, Documents attached, Printed, Approved · 1st level, Posted.
// - Direct issues (issuance) have no audit log of their own: they are logged in Reports > Activity Audit Trail (STS-167,
//   GET /api/audit) as transaction.* entries on transaction/DIR-n and certificate.* entries on certificate/<share class>/<no>.
// Data: every run makes its own company, stockholder, posted direct issue and a replacement of that certificate
// (Lost/Destroyed + affidavit), printed by the User and approved + posted by the First Level Approver (migrated data is
// unreliable). Every role signs in on its own (no shared saved sessions), so the spec can run with --no-deps.

test.describe.configure({ timeout: 1_500_000 });

const OUT = 'test-results/replacement-audit-log';

interface Scenario {
  company: string; stockType: string; holderName: string;
  diRef: string; source: string; ref: string; newNo: string;
  t: { created: number; printed: number; posted: number };
}

/** admin = the .env admin account, other roles = their test users. Each gets a fresh browser context. */
async function signIn(browser: Browser, role: Role | 'admin') {
  if (role !== 'admin') return openAsRole(browser, role);
  const { page, close } = await openSignedIn(browser, 'admin');
  return { page, close };
}

async function asRole<T>(browser: Browser, role: Role | 'admin', body: (p: Page) => Promise<T>): Promise<T> {
  const s = await signIn(browser, role);
  try { return await body(s.page); } finally { await s.close(); }
}

/** Print certificate on the list row (Preview, then Print certificate); returns the new certificate no. */
async function print(rp: ReplacementPage, ref: string) {
  const page = rp.page;
  await rp.openList();
  await rp.listRow(ref).getByRole('button', { name: 'Actions' }).click();
  await page.getByRole('menuitem', { name: /^Print certificate/ }).click();
  await anyDialog(page).last().getByRole('button', { name: 'Preview', exact: true }).click();
  const printed = page.waitForResponse((r) => r.request().method() === 'POST' && new RegExp(`/transactions/replacements/${ref}/print$`).test(r.url()), { timeout: 45_000 });
  const closePopup = (p: Page) => { p.close().catch(() => undefined); };
  page.on('popup', closePopup);
  await page.getByRole('button', { name: /^Print certificate$/i }).last().click({ timeout: 30_000 });
  const res = await printed.finally(() => page.off('popup', closePopup));
  expect(res.status(), `printing ${ref}`).toBeLessThan(300);
  await page.keyboard.press('Escape');
  return String((await res.json()).newCertificateNumber ?? '');
}

let made: Promise<Scenario> | undefined;
/** The replacement the cases read, kept between workers (a failed case restarts the worker) and runs. */
const SCENARIO_FILE = '.auth/sts31-replacement.json';
const SCENARIO_MAX_AGE = 24 * 3600_000;

/** The run's own posted replacement: reused for a day (STS31_FRESH=1 makes a new one), otherwise made once. */
function scenario(browser: Browser, testInfo: TestInfo): Promise<Scenario> {
  if (!made && !process.env.STS31_FRESH) {
    try {
      const saved = JSON.parse(fs.readFileSync(SCENARIO_FILE, 'utf8')) as Scenario;
      if (saved.ref && Date.now() - saved.t.posted < SCENARIO_MAX_AGE) made = Promise.resolve(saved);
    } catch { /* none yet */ }
  }
  made ??= asRole(browser, 'user', async (page) => {
    const base = txData();
    const co = newCompanyData();
    await new CompanyPage(page).openCompanies();
    await new CompanyPage(page).create(co);
    await new ShareClassesPage(page).openList();
    await new ShareClassesPage(page).create(co.code, { stockType: base.stockType, authorized: '1000000', par: '1' });
    const sp = new StockholdersPage(page);
    await sp.openTab();
    const holder = newStockholderData();
    const { stockholderCode } = await sp.create(holder);
    const d = { ...base, company: co.code, stockholders: [stockholderCode || holder.code] } as TxData;
    const src = await postedSource(page, browser, testInfo, d, 1000);
    const rp = new ReplacementPage(page);
    const created = Date.now();
    const saved = await rp.replace(co.code, src.certificate, testInfo, { remarks: 'STS-31 audit log' });
    const printed = Date.now();
    const newNo = await print(rp, saved.id);
    await ReplacementPage.approveAndPost(browser, saved.id);
    const s: Scenario = {
      company: co.code, stockType: base.stockType, holderName: holder.name, diRef: src.issuedBy, source: src.certificate,
      ref: saved.id, newNo, t: { created, printed, posted: Date.now() },
    };
    fs.mkdirSync('.auth', { recursive: true });
    fs.writeFileSync(SCENARIO_FILE, JSON.stringify(s, null, 2));
    return s;
  });
  made.catch(() => { made = undefined; });
  return made;
}

const actions = (log: ReplacementAuditLog) => log.activity.map((a) => a.action);
const ms = (iso: string) => new Date(iso).getTime();
/** "21 Nov 2026, 01:24" in the browser's (local) time, as the dialog shows it. */
const shown = (iso: string) => {
  const d = new Date(iso);
  const mon = d.toLocaleString('en-GB', { month: 'short' });
  return `${d.getDate()} ${mon} ${d.getFullYear()}, ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

test.describe('Automatic Log', () => {
  test('TC-888 Verify a replacement is logged automatically in the replacement audit log', async ({ browser }, testInfo) => {
    const s = await scenario(browser, testInfo);
    await asRole(browser, 'user', async (page) => {
      const rp = new ReplacementPage(page);
      const log = await rp.auditLog(s.ref);
      expect(actions(log), `${s.ref}: creation logged`).toContain('Request created');
      expect(actions(log), `${s.ref}: print (submission) logged`).toContain('Printed');
      const dialog = await rp.openAuditLog(s.ref);
      for (const a of ['Request created', 'Printed']) await expect(dialog, `"${a}" row in the dialog`).toContainText(a);
    });
  });

  test('TC-889 Verify each action on a replacement is logged as its own audit log entry', async ({ browser }, testInfo) => {
    const s = await scenario(browser, testInfo);
    const log = await asRole(browser, 'user', (page) => new ReplacementPage(page).auditLog(s.ref));
    const order = ['Request created', 'Printed', 'Approved · 1st level', 'Posted'];
    const idx = order.map((a) => actions(log).indexOf(a));
    expect(idx.every((i) => i >= 0), `one entry per action (${order.join(', ')}); logged: ${actions(log).join(', ')}`).toBe(true);
    expect([...idx].sort((a, b) => a - b), 'entries in the order the actions were done (oldest first)').toEqual(idx);
    for (const a of order) expect(actions(log).filter((x) => x === a), `"${a}" logged once`).toHaveLength(1);
    const times = log.activity.map((a) => ms(a.timestamp));
    expect(times.every((t) => !Number.isNaN(t)), 'each entry has its own date and time').toBe(true);
    expect([...times].sort((a, b) => a - b), 'times ascending').toEqual(times);
  });

  test('TC-890 Verify a new certificate issuance is logged automatically in the audit log', async ({ browser }, testInfo) => {
    // Dev 2026-11-21: issuances have no audit log screen of their own; the direct issue is logged in Reports > Activity
    // Audit Trail (transaction.* on transaction/DIR-n, certificate.* on certificate/<share class>/<no>).
    const s = await scenario(browser, testInfo);
    await asRole(browser, 'user', async (page) => {
      const at = new AuditTrailPage(page);
      await at.open();
      const tx = (await at.entries(s.diRef, 'Entity', 100)).items.filter((e) => e.entityRef === `transaction/${s.diRef}`).map((e) => e.action);
      for (const a of ['transaction.create', 'certificate.print', 'transaction.approve', 'transaction.post']) expect(tx, `${s.diRef}: ${a} logged (${tx.join(', ')})`).toContain(a);
      const [rec] = (await certificatesOf(page, s.diRef)).filter((c) => c.number === s.source);
      const entity = `certificate/${rec.shareClassId}/${s.source}`;
      const cert = (await at.entries(entity, 'Entity', 50)).items.filter((e) => e.entityRef === entity).map((e) => e.action);
      expect(cert, `the new certificate ${s.source} itself is logged (${entity}: ${cert.join(', ')})`).toContain('certificate.number-assigned');
      expect(cert, `certificate ${s.source} logged as posted`).toContain('certificate.posted');
    });
  });
});

test.describe('Logged Details', () => {
  test('TC-891 Verify the replacement audit log entry shows the date, time and user of the action', async ({ browser }, testInfo) => {
    const s = await scenario(browser, testInfo);
    await asRole(browser, 'user', async (page) => {
      const rp = new ReplacementPage(page);
      const log = await rp.auditLog(s.ref);
      const tx = await apiGet<{ submittedByName: string; approvals: Array<{ level: number; actorName: string; decidedAt: string }> }>(page, `transactions/${s.ref}`);
      const row = (a: string) => log.activity.find((x) => x.action === a)!;
      const slack = 60_000; // clock difference between this laptop and Dev
      const within = (a: string, from: number, to: number) => {
        const t = ms(row(a).timestamp);
        expect(t, `${a} at ${row(a).timestamp}: between ${new Date(from).toISOString()} and ${new Date(to).toISOString()}`).toBeGreaterThanOrEqual(from - slack);
        expect(t, `${a} time`).toBeLessThanOrEqual(to + slack);
      };
      within('Request created', s.t.created, s.t.printed);
      within('Printed', s.t.printed, s.t.posted);
      within('Posted', s.t.printed, s.t.posted);
      expect(row('Request created').actorName, 'creation by the requester').toBe(tx.submittedByName);
      expect(row('Printed').actorName, 'print by the requester').toBe(tx.submittedByName);
      const l1 = tx.approvals.find((a) => a.level === 1)!;
      expect(row('Approved · 1st level').actorName, 'approval by the approver').toBe(l1.actorName);
      expect(row('Approved · 1st level').actorRole, 'approver role').toBe('1st Level Approver');
      // The dialog shows each entry's date, time and user.
      const dialog = await rp.openAuditLog(s.ref);
      const text = (await dialog.innerText()).replace(/\s+/g, ' ');
      expect(text, 'DATE AND TIME / BY columns').toMatch(/DATE AND TIME.*ACTION.*BY.*DETAILS.*DOCUMENTS/i);
      for (const a of log.activity) expect(text, `${a.action}: ${shown(a.timestamp)} by ${a.actorName}`).toContain(`${shown(a.timestamp)} ${a.action} ${a.actorName}`);
    });
  });

  test('TC-892 Verify the replacement audit log entry shows the original, new and cancelled certificate details', async ({ browser }, testInfo) => {
    const s = await scenario(browser, testInfo);
    await asRole(browser, 'user', async (page) => {
      const rp = new ReplacementPage(page);
      const log = await rp.auditLog(s.ref);
      const o = log.originalCertificate; const n = log.replacementCertificate;
      expect(o.certificateNumber, 'original certificate no.').toBe(s.source);
      expect(n.certificateNumber, 'new certificate no.').toBe(s.newNo);
      expect(o.shares, 'original shares').toBe(1000);
      expect(n.shares, 'new shares').toBe(1000);
      expect(o.stockholderName, 'original stockholder').toBe(s.holderName);
      expect(n.stockholderName, 'new stockholder').toBe(s.holderName);
      expect(o.status, 'original is cancelled (Replaced)').toBe('Replaced');
      expect(o.statusDetail, 'cancellation detail').toMatch(/Cancelled · Replaced \(Lost\/Destroyed\)/);
      expect(log.activity.find((a) => a.action === 'Posted')?.details, 'posting details').toMatch(new RegExp(`Certificate ${s.source} cancelled .*Certificate ${s.newNo} issued`));
      const dialog = await rp.openAuditLog(s.ref);
      const text = (await dialog.innerText()).replace(/\s+/g, ' ');
      for (const t of ['Original certificate', 'Replacement certificate', 'Cancelled · Replaced (Lost/Destroyed)', s.newNo, s.holderName, '1,000']) expect(text, `dialog shows "${t}"`).toContain(t);
      // Defect (Dev 2026-11-21): the log has no stock type, though certificate numbers restart per stock type. (The
      // replacement certificate's badge stays "Issued" after posting while its record is Posted: open question, not checked.)
      expect(text, `stock type ${s.stockType} shown`).toContain(s.stockType);
    });
  });

  test('TC-893 Verify the replacement audit log entry lists the linked documents', async ({ browser }, testInfo) => {
    const s = await scenario(browser, testInfo);
    await asRole(browser, 'user', async (page) => {
      const rp = new ReplacementPage(page);
      const log = await rp.auditLog(s.ref);
      const attached = log.activity.find((a) => a.action === 'Documents attached');
      expect(attached?.documents.map((d) => d.name), 'the affidavit is linked').toContain('affidavit-of-loss.pdf');
      const dialog = await rp.openAuditLog(s.ref);
      const doc = dialog.getByRole('button', { name: 'affidavit-of-loss.pdf' }).first();
      await expect(doc, 'document listed in the dialog').toBeVisible();
      // Design (Figma, tester 2026-11-21): the document opens in a new tab. Dev 2026-11-21 downloads it instead (defect).
      const tab = page.context().waitForEvent('page', { timeout: 20_000 }).catch(() => null);
      const download = page.waitForEvent('download', { timeout: 20_000 }).then((d) => d.suggestedFilename()).catch(() => '');
      await doc.click();
      const [opened, downloaded] = await Promise.all([tab, download]);
      expect(opened, `the document opens in a new tab (Dev ${downloaded ? `downloaded ${downloaded}` : 'did neither'})`).toBeTruthy();
      await opened!.close();
    });
  });
});

const ROLES: Array<Role | 'admin'> = ['admin', 'user', 'firstApprover', 'secondApprover'];

/** Per role: the dialog (where the role can open the Replacement list) offers no edit / delete, and the API refuses methods. */
async function readOnlyFor(browser: Browser, s: Scenario, methods: Array<'PUT' | 'PATCH' | 'DELETE' | 'POST'>) {
  for (const role of ROLES) {
    await asRole(browser, role, async (page) => {
      const at = new AuditTrailPage(page); // picks up the session the app sends with its next API call
      const rp = new ReplacementPage(page);
      const before = JSON.stringify(await rp.auditLog(s.ref));
      const hasTransactions = await page.getByRole('button', { name: 'Transactions', exact: true }).first().isVisible().catch(() => false);
      if (hasTransactions) {
        // The "Read only" badge is not in the semantics tree; read-only = no field and no button but the document and Close.
        const dialog = await rp.openAuditLog(s.ref);
        expect.soft(await dialog.getByRole('textbox').count(), `${role}: no editable field`).toBe(0);
        const buttons = (await dialog.getByRole('button').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()))).filter(Boolean);
        expect.soft(buttons.filter((b) => b !== 'Close' && !/\.pdf$/i.test(b)), `${role}: no edit / delete button (${buttons.join(', ')})`).toEqual([]);
        expect.soft(await page.getByRole('menuitem').count(), `${role}: no row menu in the dialog`).toBe(0);
        await page.keyboard.press('Escape');
      } else {
        testInfoNote(`${role}: no Transactions menu, checked through the API only`);
      }
      const { base, headers } = await at.ensureApi();
      for (const m of methods) {
        const res = await page.request.fetch(`${base}/transactions/replacements/${s.ref}/audit-log`, {
          method: m, headers: { ...headers, 'content-type': 'application/json' }, data: m === 'DELETE' ? undefined : { activity: [], initiatedBy: 'tampered' },
        });
        expect.soft(res.status(), `${role}: ${m} audit-log is refused`).toBeGreaterThanOrEqual(400);
      }
      expect(JSON.stringify(await rp.auditLog(s.ref)), `${role}: the audit log is unchanged`).toBe(before);
    });
  }
}

function testInfoNote(text: string) { test.info().annotations.push({ type: 'note', description: text }); }

test.describe('Non-editable', () => {
  test('TC-894 Verify a replacement audit log entry cannot be edited by any role including Admin', async ({ browser }, testInfo) => {
    await readOnlyFor(browser, await scenario(browser, testInfo), ['PUT', 'PATCH', 'POST']);
  });

  test('TC-895 Verify a replacement audit log entry cannot be deleted by any role including Admin', async ({ browser }, testInfo) => {
    await readOnlyFor(browser, await scenario(browser, testInfo), ['DELETE']);
  });
});
