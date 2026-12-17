import { expect } from '@playwright/test';
import { DirectIssuePage } from '../../pages/DirectIssuePage';
import { TransactionPage, notificationsFor } from '../../pages/TransactionPage';
import { TransferPage } from '../../pages/TransferPage';
import { ReportsPage } from '../../pages/ReportsPage';
import { AuditTrailPage, AuditEntry } from '../../pages/AuditTrailPage';
import { CertificateHistoryPage, CertificateHistory } from '../../pages/CertificateHistoryPage';
import { certificatesOf, CertificateRecord } from '../../helpers/certificateRecords';
import { E2e } from './world';
import { Stage } from './journey';

// Business steps shared by the journeys, built on the suite's page objects (the same calls the feature specs use, so a fix
// in a page object fixes the journeys too), and the cross-module reads the journeys reconcile at the end of a step.

const today = () => new Date().toLocaleDateString('en-CA'); // yyyy-mm-dd in local (Philippine) time

// ------------------------------------------------------------ issuance

/** Saves a one-line direct issue and prints it (printing submits it for approval). Returns its ref and certificate no. */
export async function issue(e: E2e, opts: { holder?: number; shares?: number; stockType?: string; remarks: string }) {
  const stockType = opts.stockType ?? e.data.mainStockType;
  const dp = new DirectIssuePage(e.page);
  const { ref, certificate } = await dp.create(e.testInfo, e.tx(stockType), {
    shares: opts.shares ?? e.data.issuanceShares, stockholder: e.need().holders[opts.holder ?? 0], stockType, remarks: opts.remarks,
  });
  return { ref, certificate: String(certificate) };
}

/** The 1st Level Approver approves (a direct issue is Approved after one level). Returns the decision reply. */
export async function approveFirst(e: E2e, ref: string, remarks = 'Approved in the E2E journey') {
  const { firstApprover } = await e.approverAccounts();
  return TransactionPage.reviewAs(e.browser, firstApprover, ref, 'Approve', remarks);
}

/** 1st and, when the transaction still waits for it, 2nd level approval. */
export async function approveAll(e: E2e, ref: string) {
  await TransactionPage.approveAllLevels(e.browser, await e.approverAccounts(), ref);
}

/** The 1st Level Approver posts an approved direct issue (Actions > Post transaction). */
export async function postIssue(e: E2e, ref: string) {
  const { firstApprover } = await e.approverAccounts();
  await DirectIssuePage.asRole(e.browser, firstApprover, (dp) => dp.postTransaction(ref));
}

/** A posted certificate in one go (save, print, approve, post), for journeys that only need it as a starting point. */
export async function postedCertificate(e: E2e, opts: Parameters<typeof issue>[1]) {
  const made = await issue(e, opts);
  await approveFirst(e, made.ref);
  await postIssue(e, made.ref);
  return made;
}

/** Status shown in the Direct issue list row. */
export const issueStatus = async (e: E2e, ref: string) => (await new DirectIssuePage(e.page).rowText(ref)).match(/Status:\s*([A-Za-z0-9 -]+?)(?:\s+Actions|$)/)?.[1] ?? (await new DirectIssuePage(e.page).rowText(ref));

// ------------------------------------------------------------ transfer

/** Saves a transfer of `shares` of certificate `from` to holder `to` (with the deed); returns its TRF- ref. */
export async function saveTransfer(e: E2e, from: string, shares: number, to: number, stockType = e.data.mainStockType) {
  const tp = new TransferPage(e.page);
  await tp.prepare(e.need().company.code, stockType);
  await tp.addSourceCertificate(0, from, () => shares);
  await tp.addTransferee(0, e.need().holders[to], shares);
  await tp.attachDocument(e.testInfo);
  return (await tp.save()).ref;
}

/** Prints a saved transfer (submits it), approves it on every level and posts it. Returns the printed certificates. */
export async function completeTransfer(e: E2e, ref: string) {
  return new TransferPage(e.page).printApproveAndPost(e.browser, ref, await e.approverAccounts());
}

// ------------------------------------------------------------ reads used for reconciliation

export const certs = (e: E2e, ref: string) => certificatesOf(e.page, ref);
export const certOf = async (e: E2e, ref: string, no: string): Promise<CertificateRecord | undefined> => (await certificatesOf(e.page, ref)).find((c) => c.number === String(no));

/** Report rows of the journey's company (GET /api/reports/<report>, what the preview shows). */
export async function report<T = Record<string, unknown>>(e: E2e, name: string, query: Record<string, string> = {}): Promise<T[]> {
  const rp = new ReportsPage(e.page);
  await rp.open(name);
  const params = { companyCode: e.need().company.code, fromDate: '1900-01-01', toDate: today(), page: '0', size: '2000', ...query };
  // An empty value leaves the parameter out (e.g. companyCode '' for a per-stockholder report).
  return rp.data<T>(name, Object.fromEntries(Object.entries(params).filter(([, v]) => v !== '')));
}

/** Activity Audit Trail entries whose entity is ref (polls: entries are written asynchronously). */
export async function auditOf(e: E2e, ref: string, match: (a: AuditEntry) => boolean = () => true): Promise<AuditEntry[]> {
  const at = new AuditTrailPage(e.page);
  await at.open();
  return at.waitForEntries(ref, 'Entity', match, 45_000);
}

/** Inquiry > Stock Certificate History of one certificate. */
export async function history(e: E2e, certificate: string, stockType?: string): Promise<CertificateHistory> {
  return (await new CertificateHistoryPage(e.page).find(e.need().company.code, certificate, stockType)).history;
}

/** The notifications of a role (fresh sign-in) or of the encoder, as the lines that mention ref. */
export async function notificationsAbout(e: E2e, ref: string, role?: 'firstApprover' | 'secondApprover') {
  const text = role
    ? await TransactionPage.notificationsOf(e.browser, (await e.approverAccounts())[role])
    : await (async () => { const tp = new TransactionPage(e.page); await tp.openTransactions(); return tp.notificationsText(); })();
  return notificationsFor(text, ref);
}

/** Checks that the share record moved by exactly the expected amounts (keys of the record, e.g. totalIssuedShares: +1000). */
export async function checkShareDelta<R extends object>(s: Stage, name: string, before: R, after: R, delta: Partial<Record<keyof R & string, number>>, opts: Parameters<Stage['check']>[2] = {}) {
  const b = before as Record<string, unknown>;
  const a = after as Record<string, unknown>;
  await s.check(name, () => {
    const wrong = (Object.entries(delta) as Array<[string, number]>).filter(([k, d]) => Number(a[k]) - Number(b[k]) !== d)
      .map(([k, d]) => `${k}: ${b[k]} -> ${a[k]} (expected ${d >= 0 ? '+' : ''}${d})`);
    // A plain message (not expect's diff) so the summary line names the field and both values.
    if (wrong.length) throw new Error(`share record changes: ${wrong.join('; ')}`);
  }, opts);
}

/** Certificate status field of a report row (the API names it either way). */
export const statusOfRow = (r: Record<string, unknown>) => String(r.certificateStatus ?? r.status ?? '');
export const certNoOfRow = (r: Record<string, unknown>) => String(r.certificateNumber ?? r.certificateNo ?? r.stockCertNo ?? '');
export const sharesOfRow = (r: Record<string, unknown>) => Number(r.shares ?? r.sharesSubscribed ?? r.noOfShares ?? 0);
