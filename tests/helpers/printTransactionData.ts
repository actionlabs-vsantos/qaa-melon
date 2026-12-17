import fs from 'node:fs';
import { Browser, Page, TestInfo } from '@playwright/test';
import { TransactionPage } from '../pages/TransactionPage';
import { TRANSFER_STATUS, TransferPage } from '../pages/TransferPage';
import { requireApproverRoles } from './approverRoles';
import { openAsRole } from './roles';
import { freshCertificate } from './transferData';
import { TxData } from './transactionData';

// Transfers for the Print transaction cases (STS-212, TC-757..767), made by the automation's User role (the STO) so the
// PDF's "Encoded by" is known. Each is a Sale of half of a fresh posted certificate (direct issue) of d.stockholders[0]
// to d.stockholders[1], so it has a balance certificate:
// - submitted: saved, certificates not printed yet (status Submitted);
// - pending: saved and printed, which sends it for approval (Pending 1st-Level Review);
// - approved: printed and approved (the T2 approval only while it still waits for one);
// - posted: approved and posted (only made for TC-757 when the list has no Posted transfer).
// Made ones are remembered in .auth/print-transaction-test-data.json and reused while they keep their status (batch
// posting, TR-011, may post an Approved one; then a new one is made).

const FILE = '.auth/print-transaction-test-data.json';
export type PrintCase = 'submitted' | 'pending' | 'approved' | 'posted';
const STATUS: Record<PrintCase, RegExp> = {
  submitted: TRANSFER_STATUS.saved,
  pending: TRANSFER_STATUS.pending,
  approved: /\bApproved\b/,
  posted: TRANSFER_STATUS.posted,
};
export interface PrintTransfer { ref: string; company: string; certificate: string; onCert: number; transfer: number }

const load = (): Partial<Record<PrintCase, PrintTransfer>> => { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return {}; } };
const remember = (kind: PrintCase, t: PrintTransfer) => {
  fs.mkdirSync('.auth', { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify({ ...load(), [kind]: t }, null, 2));
};

async function make(page: Page, browser: Browser, testInfo: TestInfo, d: TxData, kind: PrintCase): Promise<PrintTransfer> {
  const certificate = await freshCertificate(page, browser, testInfo, d);
  const tp = new TransferPage(page);
  await tp.prepare(d.company, d.stockType);
  const { onCert, transfer } = await tp.addSourceCertificate(0, certificate, (n) => Math.floor(n / 2));
  await tp.addTransferee(0, d.stockholders[1], transfer);
  await tp.attachDocument(testInfo);
  const { ref } = await tp.save();
  if (kind !== 'submitted') await tp.printCertificates(ref);
  if (kind === 'approved' || kind === 'posted') {
    const approvers = await requireApproverRoles(browser, ['firstApprover', 'secondApprover']);
    await TransactionPage.approveAllLevels(browser, approvers, ref);
    if (kind === 'posted') {
      const { page: p, close } = await openAsRole(browser, approvers.firstApprover);
      try { await new TransferPage(p).post(ref); } finally { await close(); }
    }
  }
  return { ref, company: d.company, certificate, onCert, transfer };
}

const ready = new Map<PrintCase, Promise<PrintTransfer>>();

/** A transfer in the status of kind (the remembered one while it keeps that status, else a new one; once per worker). */
export function printTransfer(page: Page, browser: Browser, testInfo: TestInfo, d: TxData, kind: PrintCase) {
  if (!ready.has(kind)) {
    ready.set(kind, (async () => {
      const saved = load()[kind];
      if (saved && saved.company === d.company && STATUS[kind].test(await new TransferPage(page).rowText(saved.ref).catch(() => ''))) return saved;
      const made = await make(page, browser, testInfo, d, kind);
      remember(kind, made);
      return made;
    })().catch((e) => { ready.delete(kind); throw e; }));
  }
  return ready.get(kind)!;
}
