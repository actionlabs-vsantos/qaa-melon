import fs from 'node:fs';
import { Browser, Page, TestInfo } from '@playwright/test';
import { DirectIssuePage } from '../pages/DirectIssuePage';
import { TransferPage } from '../pages/TransferPage';
import { ReplacementPage } from '../pages/ReplacementPage';
import { spareSources } from './replacementData';
import type { TxData } from './transactionData';

// The automation's own certificates for the Stock Certificate History cases (STS-51), on the reusable company
// (helpers/reusableTxData.ts), never migrated data. Made once (about 15 minutes), remembered in
// .auth/certificate-history-test-data.json and reused: posted data does not change, so later runs only read it.
// Each step is saved as soon as it is done, so a run that stops continues where it left off.
// - source: posted direct issue of 1,000 Common shares (d.stockholders[0]);
// - t1 / t2: posted transfers of 300 then 200 shares to d.stockholders[1]: t1 from the source (balance certificate
//   issued to the transferor), t2 from that balance certificate (Dev cancels a transferred certificate and issues the
//   remainder as a new one, so a certificate can only be transferred once);
// - replacement: posted replacement of a spare Common certificate of the company;
// - other: posted direct issue of 100 shares of d.otherStockType, never transferred.

const FILE = '.auth/certificate-history-test-data.json';

interface Cert { number: string; holderStockholderCode: string; shares: number }
export interface HistoryData {
  company: string;
  source?: { ref: string; certificate: string; date: string };
  t1?: { ref: string; from: string; shares: number; certs?: Cert[]; balance?: string; date?: string };
  t2?: { ref: string; from: string; shares: number; certs?: Cert[]; balance?: string; date?: string };
  replacement?: { ref: string; source: string; newCertificate?: string; posted?: boolean; date?: string };
  other?: { ref: string; certificate: string; stockType: string; date?: string };
}

export function loadHistoryData(): HistoryData | null {
  try { return JSON.parse(fs.readFileSync(FILE, 'utf8')) as HistoryData; } catch { return null; }
}
function save(d: HistoryData) {
  fs.mkdirSync('.auth', { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(d, null, 2));
}
/** Today's local date (yyyy-mm-dd; the app's dates are Philippine time, toISOString would give the UTC date). */
const today = () => new Date().toLocaleDateString('en-CA');

/** Posted transfer of `shares` of certificate `from` to the second stockholder (continues a saved, unposted one). */
async function transfer(page: Page, browser: Browser, testInfo: TestInfo, d: TxData, from: string, shares: number, saved?: { ref: string }) {
  const tp = new TransferPage(page);
  let ref = saved?.ref;
  if (!ref) {
    await tp.prepare(d.company, d.stockType);
    await tp.addSourceCertificate(0, from, () => shares);
    await tp.addTransferee(0, d.stockholders[1], shares);
    await tp.attachDocument(testInfo);
    ({ ref } = await tp.save());
  }
  return { ref: ref!, tp };
}

let ready: Promise<HistoryData> | undefined;

/** The history test data, made where missing (once per worker; run as the User role on `page`). */
export function historyData(page: Page, browser: Browser, testInfo: TestInfo, d: TxData): Promise<HistoryData> {
  ready ??= (async () => {
    const loaded = loadHistoryData();
    const h: HistoryData = loaded?.company === d.company ? loaded : { company: d.company };
    if (!h.source) {
      const { ref, certificate } = await DirectIssuePage.posted(page, browser, testInfo, d, { shares: 1000, remarks: 'STS-51 certificate history test data' });
      h.source = { ref, certificate: String(certificate), date: today() };
      save(h);
    }
    for (const [key, from, shares] of [['t1', () => h.source!.certificate, 300], ['t2', () => h.t1!.balance!, 200]] as const) {
      if (h[key]?.certs) continue;
      const { ref, tp } = await transfer(page, browser, testInfo, d, from(), shares, h[key]);
      h[key] = { ref, from: from(), shares };
      save(h);
      const certs = await tp.printApproveAndPost(browser, ref);
      const balance = certs.find((c) => c.holderStockholderCode !== d.stockholders[1]);
      h[key] = { ...h[key]!, certs: certs.map((c) => ({ number: String(c.number), holderStockholderCode: c.holderStockholderCode, shares: c.shares })), balance: balance && String(balance.number), date: today() };
      save(h);
    }
    if (!h.replacement?.posted) {
      const rp = new ReplacementPage(page);
      await rp.openList();
      if (!h.replacement) {
        const [source] = await spareSources(rp, d.company, d.stockType);
        const saved = await rp.replace(d.company, source, testInfo, { remarks: 'STS-51 certificate history test data' });
        h.replacement = { ref: saved.id, source };
        save(h);
      }
      if (!h.replacement.newCertificate) {
        h.replacement.newCertificate = String((await rp.print(h.replacement.ref)).newCertificateNumber);
        save(h);
      }
      await ReplacementPage.approveAndPost(browser, h.replacement.ref);
      h.replacement = { ...h.replacement, posted: true, date: today() };
      save(h);
    }
    if (!h.other) {
      const { ref, certificate } = await DirectIssuePage.posted(page, browser, testInfo, { ...d, stockType: d.otherStockType }, { shares: 100, stockType: d.otherStockType, remarks: 'STS-51 certificate history test data' });
      h.other = { ref, certificate: String(certificate), stockType: d.otherStockType, date: today() };
      save(h);
    }
    return h;
  })().catch((e) => { ready = undefined; throw e; });
  return ready;
}
