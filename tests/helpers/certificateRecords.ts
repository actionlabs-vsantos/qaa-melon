import { Page, expect } from '@playwright/test';
import { TransactionPage } from '../pages/TransactionPage';

// The certificate records behind the Dev screens. Dev (2026-11-06) shows a certificate's status and retirement reason
// (TR-005 tags Replaced / Cancelled / Transferred) on no screen: Transactions > Certificates and Inquiry are gone and the
// transaction page only lists the transaction lines. The app's API keeps them per issuing transaction:
// GET /api/certificates?transactionId=<ref> -> [{ number, shareClassId, holderStockholderCode, shares, status ("Issued",
// "Posted", "Cancelled", "Transferred", "Voided"), indicator ("Treasury" / ""), origin ("original" / "replacement"),
// replacementReason ("Buy-back", "Transferred", null) }]. It is read with the signed-in page's own session token.

export interface CertificateRecord {
  number: string;
  shareClassId: string;
  holderStockholderCode: string;
  shares: number;
  status: string;
  indicator: string;
  origin: string;
  replacementReason: string | null;
}

interface ApiSession { base: string; headers: Record<string, string> }
const sessions = new WeakMap<Page, Promise<ApiSession>>();

/** The API base URL and the Authorization header the app sends (opens Transactions when the page has not called the API yet). */
function apiSession(page: Page): Promise<ApiSession> {
  let s = sessions.get(page);
  if (!s) {
    s = (async () => {
      const seen = page.waitForRequest((r) => /\/api\//.test(r.url()) && !!r.headers().authorization, { timeout: 60_000 });
      await new TransactionPage(page).openTransactions();
      const r = await seen;
      return { base: r.url().replace(/\/api\/.*/, '/api'), headers: { authorization: r.headers().authorization } };
    })();
    sessions.set(page, s);
    s.catch(() => sessions.delete(page));
  }
  return s;
}

/** GET <api>/<path> with the signed-in page's session; returns the parsed JSON (fails on a non-200 reply). */
export async function apiGet<T>(page: Page, path: string): Promise<T> {
  const { base, headers } = await apiSession(page);
  const res = await page.request.get(`${base}/${path.replace(/^\//, '')}`, { headers });
  expect(res.status(), `GET ${path}: ${(await res.text().catch(() => '')).slice(0, 200)}`).toBe(200);
  return (await res.json()) as T;
}

/** GET <api>/<path> with the signed-in page's session; returns the raw reply (any status, e.g. a PDF). */
export async function apiFetch(page: Page, path: string) {
  const { base, headers } = await apiSession(page);
  return page.request.get(`${base}/${path.replace(/^\//, '')}`, { headers });
}

/** Every certificate a transaction issued (its certificate records). */
export async function certificatesOf(page: Page, ref: string): Promise<CertificateRecord[]> {
  const { base, headers } = await apiSession(page);
  const res = await page.request.get(`${base}/certificates?transactionId=${encodeURIComponent(ref)}`, { headers });
  expect(res.status(), `certificate records of ${ref}: ${(await res.text().catch(() => '')).slice(0, 200)}`).toBe(200);
  return (await res.json()) as CertificateRecord[];
}

/** The record of one certificate issued by ref. */
export async function certificateRecord(page: Page, ref: string, certificateNo: string): Promise<CertificateRecord> {
  const all = await certificatesOf(page, ref);
  const found = all.find((c) => c.number === certificateNo);
  expect(found, `certificate ${certificateNo} among the certificates of ${ref} (${all.map((c) => c.number).join(', ') || 'none'})`).toBeTruthy();
  return found!;
}

/** "Cancelled (Buy-back)" for messages. */
export const tagOf = (c: CertificateRecord) => `${c.status}${c.replacementReason ? ` (${c.replacementReason})` : ''}`;
