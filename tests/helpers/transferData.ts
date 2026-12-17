import fs from 'node:fs';
import { Browser, Page, TestInfo } from '@playwright/test';
import { DirectIssuePage } from '../pages/DirectIssuePage';
import { StockholdersPage, keepStockholder, newStockholderData } from '../pages/MaintenancePage';
import { TransferPage } from '../pages/TransferPage';
import { TxData } from './transactionData';

// Source certificates for the Transfer cases (TR-003). A transfer needs posted certificates of the transferor
// (d.stockholders[0]) in the company / stock type; they are made with a direct issue (save, print, approve, post: a few
// minutes each, DirectIssuePage.posted).
// - Form-only cases share two certificates that are never submitted, so they stay posted: made once, remembered in
//   .auth/transfer-test-data.json and checked on the Transfer form at the start of each run (replaced when gone).
// - Cases that submit or post a transfer use a fresh certificate each (submitting locks it, posting uses it up).

const FILE = '.auth/transfer-test-data.json';
export const SOURCE_SHARES = 1000;

interface Saved { company: string; stockType: string; holder: string; certificates: string[] }

function load(): Saved | null {
  try { return JSON.parse(fs.readFileSync(FILE, 'utf8')) as Saved; } catch { return null; }
}

/** A new posted certificate of SOURCE_SHARES shares held by d.stockholders[0] (or holder). */
export async function freshCertificate(page: Page, browser: Browser, testInfo: TestInfo, d: TxData, holder = d.stockholders[0]) {
  const { certificate } = await DirectIssuePage.posted(page, browser, testInfo, d, { stockholder: holder, shares: SOURCE_SHARES });
  return certificate;
}

/** A certificate that is printed but not posted (its direct issue waits for approval). */
export async function notPostedCertificate(page: Page, testInfo: TestInfo, d: TxData) {
  const { certificate } = await new DirectIssuePage(page).create(testInfo, d, { shares: 100 });
  return certificate;
}

/** Are the certificates still posted certificates of the company / stock type (looked up on the Transfer form)? */
async function stillPosted(page: Page, d: TxData, certificates: string[]) {
  const tp = new TransferPage(page);
  await tp.prepare(d.company, d.stockType);
  for (const [i, c] of certificates.entries()) {
    await tp.enterCertificate(i, c);
    if (!((await tp.sharesOnCert(i).catch(() => 0)) > 0)) return false;
  }
  await tp.cancel();
  return true;
}

/**
 * A second transferee for the split cases (the reusable test data has two stockholders and the first is the transferor):
 * made once with the User role and remembered in the same file.
 */
export async function secondTransferee(page: Page) {
  const saved = (load() ?? {}) as Partial<Saved> & { secondTransferee?: string };
  if (saved.secondTransferee) return saved.secondTransferee;
  const sp = new StockholdersPage(page);
  await sp.openTab();
  const data = newStockholderData({ remarks: 'Reusable automation test data (tests/helpers/transferData.ts): please keep active' });
  const code = (await sp.create(data)).stockholderCode || data.code;
  keepStockholder(data.code);
  keepStockholder(code);
  fs.mkdirSync('.auth', { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify({ ...(load() ?? {}), secondTransferee: code }, null, 2));
  return code;
}

let ready: Promise<string[]> | undefined;

/** The two posted certificates of d.stockholders[0] the form-only cases use (made when missing, once per worker). */
export function formCertificates(page: Page, browser: Browser, testInfo: TestInfo, d: TxData) {
  ready ??= (async () => {
    const saved = load();
    const same = saved && saved.company === d.company && saved.stockType === d.stockType && saved.holder === d.stockholders[0];
    if (same && (saved.certificates?.length ?? 0) >= 2 && (await stillPosted(page, d, saved.certificates))) return saved.certificates;
    const certificates = [await freshCertificate(page, browser, testInfo, d), await freshCertificate(page, browser, testInfo, d)];
    fs.mkdirSync('.auth', { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify({ ...(load() ?? {}), company: d.company, stockType: d.stockType, holder: d.stockholders[0], certificates }, null, 2));
    return certificates;
  })().catch((e) => { ready = undefined; throw e; });
  return ready;
}
