import { Browser, Page, TestInfo, expect } from '@playwright/test';
import { DirectIssuePage } from '../pages/DirectIssuePage';
import { ReplacementPage, LEGACY_REPLACEMENT_NO } from '../pages/ReplacementPage';
import { apiGet, certificatesOf } from './certificateRecords';
import type { TxData } from './transactionData';

// Source certificates for the Replacement specs (STS-173, STS-29, STS-30).
// The automation can only pick a source certificate among the suggestions drawn on screen (the first ~7-9 of the list,
// sorted as text: 10, 100, 104, ...; see ReplacementPage.offeredSources), so a new posted direct issue (number 300+)
// cannot be chosen on the reusable company. Instead:
// - spareSources: certificates on screen for the company that no replacement uses yet (oldest at the top). A posted
//   replacement retires its source, which then leaves the list, so the top moves on run by run.
// - spareWithIssuer: the same, plus the transaction that issued the certificate (found through the API), for the cases
//   that read the source certificate's own record (tag).
// - postedSource: a new posted direct issue, used on a fresh company (TC-713, TC-717) where it is the only certificate.

const taken = new Set<string>();

/** count certificates of the stock type shown in the Source certificate list and not used by a replacement yet. */
export async function spareSources(rp: ReplacementPage, company: string, stockType: string, count = 1): Promise<string[]> {
  const mine = (await rp.replacements()).filter((r) => r.companyCode === company && r.status !== 'Rejected');
  const used = new Set(mine.map((r) => r.sourceCertificateNumber));
  // Replacement certificates are plain numbers since STS-283 (2026-11-26) and can share a number with an original of the
  // same stock type, so a number that a replacement of the stock type was given is skipped (either certificate could be picked).
  const replacementNos = new Set(mine.filter((r) => r.stockType === stockType).map((r) => r.newCertificateNumber ?? ''));
  const ofType = new Set((await rp.sourceCertificates(company)).filter((c) => c.stockType === stockType).map((c) => c.certificateNumber));
  const shown = await rp.visibleSources(company);
  const free = shown.filter((c) => ofType.has(c) && !LEGACY_REPLACEMENT_NO.test(c) && !replacementNos.has(c) && !used.has(c) && !taken.has(`${company}/${c}`));
  expect(free.length, `${count} unused ${stockType} certificate(s) of ${company} among the Source certificate suggestions on screen (${shown.join(', ')}; used: ${[...used].join(', ') || 'none'})`).toBeGreaterThanOrEqual(count);
  const picked = free.slice(0, count);
  picked.forEach((c) => taken.add(`${company}/${c}`));
  return picked;
}

export interface PostedSource { issuedBy: string; certificate: string }

/** The transaction that issued a certificate of the company (direct issues and transfers, newest first). */
export async function issuerOf(page: Page, company: string, certificate: string): Promise<string> {
  const all = await apiGet<Array<{ id: string; companyCode: string }>>(page, 'transactions');
  const ids = all.filter((t) => t.companyCode === company && /^(DIR|TRF|SUB|RED|RPL)-/.test(t.id)).map((t) => t.id).sort().reverse();
  for (let i = 0; i < ids.length; i += 10) {
    const found = await Promise.all(ids.slice(i, i + 10).map(async (id) => ((await certificatesOf(page, id).catch(() => [])).some((c) => c.number === certificate) ? id : '')));
    const hit = found.find(Boolean);
    if (hit) return hit;
  }
  throw new Error(`no transaction of ${company} issued certificate ${certificate}`);
}

/** A spare certificate on screen with the transaction that issued it. */
export async function spareWithIssuer(rp: ReplacementPage, page: Page, company: string, stockType: string): Promise<PostedSource> {
  const [certificate] = await spareSources(rp, company, stockType);
  return { certificate, issuedBy: await issuerOf(page, company, certificate) };
}

/**
 * Prints a new original (direct issue) certificate and returns its number. Since STS-376 (2026-12-15) replacements take the
 * next number of the company and stock type sequence shared with the originals, and neither Settings > Certificate
 * Numbering nor the share record's nextCertificateNumber follows it (both stay at 1), so the cases print an original first:
 * the next certificate of the stock type, original or replacement, is that number + 1.
 */
export async function printOriginal(page: Page, testInfo: TestInfo, d: TxData, stockType = d.stockType) {
  const { ref, certificate } = await new DirectIssuePage(page).create(testInfo, { ...d, stockType }, { stockType });
  expect(certificate, `${ref} printed a certificate`).toBeTruthy();
  return Number(certificate);
}

/** A new posted certificate of the company (direct issue: save, print, approve, post). */
export async function postedSource(page: Page, browser: Browser, testInfo: TestInfo, d: TxData, shares = 1000, stockType = d.stockType): Promise<PostedSource> {
  const { ref, certificate } = await DirectIssuePage.posted(page, browser, testInfo, { ...d, stockType }, { shares, stockType });
  expect(certificate, `${ref} printed a certificate`).toBeTruthy();
  return { issuedBy: ref, certificate: String(certificate) };
}
