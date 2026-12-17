import fs from 'node:fs';
import { Browser, Page, TestInfo, expect } from '@playwright/test';
import { BatchPostingPage, TransferRow, eligible } from '../pages/BatchPostingPage';
import { TransactionPage } from '../pages/TransactionPage';
import { TransferPage } from '../pages/TransferPage';
import { freshCertificate } from './transferData';
import { TxData } from './transactionData';

// Transfers for the batch posting cases (TR-011). A batchable transfer is Approved with its certificates printed: made
// from a fresh posted certificate (direct issue), then saved, printed (= submitted) and approved (about 5 minutes each).
// Rows already on the first list page are reused when they fit:
// - pair: two batchable transfers of the automation company dated today (posted by TC-706, so made again next run);
// - otherDate: a batchable transfer of the same company with another date; otherCompany: one of another company
//   (TX_OTHER_COMPANY, else the void data company of tests/data-setup/void-data.ts);
// TC-699 makes its own transfer step by step (savedTransfer, printTransfer, approveTransfer).
// Flow confirmed by the tester 2026-11-07: Save (Submitted) -> print (sends it to the T1 Approver) -> T1 approval ->
// Approved. One approval level only and no separate printed status.
// What is made is remembered in .auth/batch-test-data.json (source and printed certificates are only known when made).

const FILE = '.auth/batch-test-data.json';
export interface MadeTransfer { ref: string; source: string; certificates: string[]; shares: number }
type Saved = Record<string, MadeTransfer>;
const load = (): Saved => { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')) as Saved; } catch { return {}; } };
const remember = (t: MadeTransfer) => {
  fs.mkdirSync('.auth', { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify({ ...load(), [t.ref]: t }, null, 2));
};
export const madeTransfer = (ref: string) => load()[ref];

export const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
/** Another day of this month for the other-date transfer (the date picker opens on the current month). */
export function otherDay(now = new Date()) {
  const d = new Date(now);
  d.setDate(now.getDate() > 1 ? now.getDate() - 1 : now.getDate() + 1);
  return d;
}

/** The company of the other-company transfer. */
export function otherCompanyOf(d: TxData) {
  if (d.otherCompany) return d.otherCompany;
  try { return (JSON.parse(fs.readFileSync('.auth/void-test-data.json', 'utf8')) as { company?: string }).company ?? ''; } catch { return ''; }
}

/** Saves a transfer of half of a fresh certificate to d.stockholders[1] and returns it with its source certificate. */
export async function savedTransfer(page: Page, browser: Browser, testInfo: TestInfo, d: TxData, date?: Date) {
  const source = await freshCertificate(page, browser, testInfo, d);
  const tp = new TransferPage(page);
  await tp.prepare(d.company, d.stockType);
  if (date) await tp.setTransactionDate(date);
  const { transfer } = await tp.addSourceCertificate(0, source, (n) => Math.floor(n / 2));
  await tp.addTransferee(0, d.stockholders[1], transfer);
  await tp.attachDocument(testInfo);
  const { ref } = await tp.save();
  return { tp, ref, source, shares: transfer };
}

/** The one approval of a printed transfer: the T1 Approver (tester 2026-11-07: no final approval, then Approved). */
export async function approveTransfer(browser: Browser, ref: string) {
  await TransactionPage.reviewAs(browser, 'firstApprover', ref, 'Approve', 'Approved for batch posting test');
}

/** The User prints a saved transfer's certificates (this sends it to the T1 Approver) and the transfer is remembered. */
export async function printTransfer(saved: Awaited<ReturnType<typeof savedTransfer>>): Promise<MadeTransfer> {
  const printed = await saved.tp.printCertificates(saved.ref);
  const made = { ref: saved.ref, source: saved.source, certificates: printed.map((c) => String(c.number)), shares: printed.reduce((n, c) => n + Number(c.shares), 0) };
  remember(made);
  return made;
}

/** A batchable transfer: saved, printed (sends it for approval) and approved by the T1 Approver. */
export async function batchableTransfer(page: Page, browser: Browser, testInfo: TestInfo, d: TxData, date?: Date): Promise<MadeTransfer> {
  const made = await printTransfer(await savedTransfer(page, browser, testInfo, d, date));
  await approveTransfer(browser, made.ref);
  return made;
}

/** The T1 Approver's first list page (rows of the app's list reply). */
export async function firstPageRows(browser: Browser) {
  return BatchPostingPage.asRole(browser, 'firstApprover', async (bp) => bp.rows);
}

/**
 * Two batchable transfers of d.company dated today on the first list page (made when fewer exist). Returns the newest
 * two, so a header click picks them first.
 */
export async function batchPair(page: Page, browser: Browser, testInfo: TestInfo, d: TxData) {
  const today = iso(new Date());
  const fit = (rows: TransferRow[]) => rows.filter((r) => eligible(r) && r.companyCode === d.company && r.transactionDate === today);
  const found = fit(await firstPageRows(browser)).map((r) => r.reference);
  while (found.length < 2) found.push((await batchableTransfer(page, browser, testInfo, d)).ref);
  return found.slice(0, 2);
}

/** A batchable transfer on the first list page that differs from the pair by date (same company) or by company. */
export async function batchMismatch(page: Page, browser: Browser, testInfo: TestInfo, d: TxData, kind: 'date' | 'company') {
  const today = iso(new Date());
  const rows = (await firstPageRows(browser)).filter(eligible);
  const hit = kind === 'date'
    ? rows.find((r) => r.companyCode === d.company && r.transactionDate !== today)
    : rows.find((r) => r.companyCode !== d.company);
  if (hit) return hit.reference;
  if (kind === 'date') return (await batchableTransfer(page, browser, testInfo, d, otherDay())).ref;
  const other = otherCompanyOf(d);
  expect(other, 'another company for the different-company transfer (TX_OTHER_COMPANY or the void data company)').toBeTruthy();
  return (await batchableTransfer(page, browser, testInfo, { ...d, company: other })).ref;
}
