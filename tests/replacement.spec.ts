import { test, expect, runAsUser } from './fixtures';
import type { Page, TestInfo } from '@playwright/test';
import { ReplacementPage, REPLACEMENT_NO, replacementSeq } from './pages/ReplacementPage';
import { CompanyPage, newCompanyData } from './pages/CompanyPage';
import { ShareClassesPage } from './pages/MaintenancePage';
import { TxData, needTx } from './helpers/transactionData';
import { ownTxData as txData, prepareTxData } from './helpers/reusableTxData';
import { requireApproverRoles } from './helpers/approverRoles';
import { certificateRecord } from './helpers/certificateRecords';
import { postedSource, printOriginal, spareSources, spareWithIssuer } from './helpers/replacementData';

// Test titles must start with the test case ID from the dashboard so it can map results.
// Replacement sequencing (Jira STS-29 "[TR-004] Replacement Sequencing" as changed by STS-376, TC-709..TC-717; the backend
// of the STS-173 Replacement transaction): a replacement certificate takes the next number of its company and stock type's
// certificate sequence, the same sequence as the original issuances (no separate replacement counter, no prefix),
// strictly ascending; it is 'Issued'; replaced / cancelled numbers are never reused.
// Dev 2026-11-09: the number is assigned when the replacement is printed (Actions > Print certificate). STS-283
// (2026-11-26) had given replacements their own series; STS-376 (Hypercare, tester 2026-12-15) removed it again.
// Settings > Certificate Numbering and the share record's nextCertificateNumber stay at 1, so "the next number" is an
// original printed just before + 1 (helpers/replacementData.printOriginal).
// Source certificates: unused certificates among the suggestions on screen (helpers/replacementData.ts); the cases that
// need a known sequence start (TC-712, TC-713, TC-717) use a fresh company with new posted direct issues.

runAsUser();
test.describe.configure({ timeout: 1_200_000 });
test.beforeAll(async ({ browser }) => {
  test.setTimeout(600_000);
  await prepareTxData(browser);
});

/** The form is checked first so a case is Blocked without creating data; returns the page object and the company data. */
async function ready(page: Page) {
  const rp = new ReplacementPage(page);
  await rp.ensureAvailable();
  const d = txData();
  needTx(d, { company: true, stockholders: 1 });
  return { rp, d };
}

/** Saves and prints a replacement of a certificate; returns its number in the stock type's certificate sequence. */
async function replaceNo(rp: ReplacementPage, company: string, certificate: string, testInfo: TestInfo) {
  const r = await rp.replaceAndPrint(company, certificate, testInfo);
  expect(r.newCertificateNumber, `${r.id}: replacement certificate no. is a plain number (no "R-" prefix)`).toMatch(REPLACEMENT_NO);
  return { ref: r.id, no: r.newCertificateNumber!, seq: replacementSeq(r.newCertificateNumber) };
}

/**
 * A fresh company with company share records for the stock types (deactivated by cleanup). Its few certificates all fit
 * in the Source certificate suggestions on screen, which the reusable company's long list does not (see replacementData).
 */
async function freshCompany(page: Page, d: TxData, stockTypes: string[]) {
  const co = new CompanyPage(page);
  const data = newCompanyData();
  await co.openCompanies();
  await co.create(data);
  const shares = new ShareClassesPage(page);
  await shares.openList();
  for (const stockType of stockTypes) await shares.create(data.code, { stockType, authorized: '1000000', par: '1' });
  return { co, a: { ...d, company: data.code } as TxData };
}

test.describe('Replacement sequence', () => {
  test('TC-709 Verify a replacement certificate gets the next certificate number of the company and stock type', async ({ page }, testInfo) => {
    const { rp, d } = await ready(page);
    const [cert] = await spareSources(rp, d.company, d.stockType);
    const n = await printOriginal(page, testInfo, d);
    const r = await replaceNo(rp, d.company, cert, testInfo);
    expect(r.no, `the ${d.stockType} certificate sequence continues at ${n + 1} (no separate replacement counter)`).toBe(`${n + 1}`);
    await rp.openList();
    expect.soft(await rp.rowText(r.ref), 'the list shows the new certificate no.').toContain(` ${r.no} `);
  });

  test('TC-710 Verify an original issuance after a replacement continues the same certificate sequence', async ({ page }, testInfo) => {
    const { rp, d } = await ready(page);
    const [cert] = await spareSources(rp, d.company, d.stockType);
    const o = await printOriginal(page, testInfo, d);
    const r = await replaceNo(rp, d.company, cert, testInfo);
    const after = await printOriginal(page, testInfo, d);
    expect(r.seq, `the replacement takes ${o + 1}, right after the original ${o}`).toBe(o + 1);
    expect(after, `the next original ${d.stockType} certificate continues after the replacement ${r.no}`).toBe(o + 2);
  });

  test('TC-711 Verify consecutive replacement certificates of the same share class get consecutive numbers', async ({ page }, testInfo) => {
    const { rp, d } = await ready(page);
    const certs = await spareSources(rp, d.company, d.stockType, 3);
    const n = await printOriginal(page, testInfo, d);
    const seqs: number[] = [];
    for (const c of certs) seqs.push((await replaceNo(rp, d.company, c, testInfo)).seq);
    expect(seqs, 'replacements numbered in the order they were printed, no gap or repeat').toEqual([n + 1, n + 2, n + 3]);
  });

  test('TC-712 Verify a replacement only moves the certificate sequence of its own stock type', async ({ page, browser }, testInfo) => {
    const { rp, d } = await ready(page);
    const other = d.otherStockType;
    const { co, a } = await freshCompany(page, d, [d.stockType, other]);
    try {
      const c1 = (await postedSource(page, browser, testInfo, a)).certificate;
      const c2 = (await postedSource(page, browser, testInfo, a)).certificate;
      const p = (await postedSource(page, browser, testInfo, a, 1000, other)).certificate;
      expect([c1, c2, p], 'the fresh company\'s originals: Common 1, 2 and the other stock type 1').toEqual(['1', '2', '1']);
      expect((await replaceNo(rp, a.company, c1, testInfo)).no, `the first ${d.stockType} replacement continues after ${d.stockType} 2`).toBe('3');
      expect((await replaceNo(rp, a.company, p, testInfo)).no, `the ${other} replacement continues after ${other} 1`).toBe('2');
      expect((await replaceNo(rp, a.company, c2, testInfo)).no, `${d.stockType} continues at 4 (not moved by ${other})`).toBe('4');
    } finally {
      await co.cleanup();
    }
  });

  test('TC-713 Verify a replacement only moves the certificate sequence of its own company', async ({ page, browser }, testInfo) => {
    const { rp, d: b } = await ready(page);
    // Company A: a fresh company with a company share record and one posted certificate (deactivated at the end);
    // Company B: the reusable company.
    const { co, a } = await freshCompany(page, b, [b.stockType]);
    try {
      const a1 = (await postedSource(page, browser, testInfo, a)).certificate;
      const [b1, b2] = await spareSources(rp, b.company, b.stockType, 2);
      const first = await replaceNo(rp, b.company, b1, testInfo);
      expect((await replaceNo(rp, a.company, a1, testInfo)).no, `company A continues after its certificate ${a1}`).toBe(`${Number(a1) + 1}`);
      expect((await replaceNo(rp, b.company, b2, testInfo)).seq, `company B continues at ${first.no} + 1 (not moved by company A)`).toBe(first.seq + 1);
    } finally {
      await co.cleanup();
    }
  });

  test('TC-714 Verify two replacements of the same share class generated at the same time get different numbers', async ({ page, browser }, testInfo) => {
    const { rp, d } = await ready(page);
    const [c1, c2] = await spareSources(rp, d.company, d.stockType, 2);
    const s1 = await rp.replace(d.company, c1, testInfo);
    const s2 = await rp.replace(d.company, c2, testInfo);
    const last = await printOriginal(page, testInfo, d);
    const second = await ReplacementPage.secondSession(browser);
    try {
      const printed = await Promise.all([rp.print(s1.id), second.rp.print(s2.id)]);
      const seqs = printed.map((r) => replacementSeq(r.newCertificateNumber)).sort((x, y) => x - y);
      expect(seqs, `${last + 1} and ${last + 2}, never the same number`).toEqual([last + 1, last + 2]);
    } finally {
      await second.close();
    }
  });
});

test.describe('Replacement certificate status', () => {
  test('TC-715 Verify a new replacement certificate is tagged Issued', async ({ page }, testInfo) => {
    const { rp, d } = await ready(page);
    const [cert] = await spareSources(rp, d.company, d.stockType);
    const r = await replaceNo(rp, d.company, cert, testInfo);
    const record = await certificateRecord(page, r.ref, r.no);
    expect(record.status, `new replacement certificate ${r.no}`).toBe('Issued');
    expect.soft(record.origin, 'origin').toBe('replacement');
  });
});

test.describe('Replacement number reuse', () => {
  test('TC-716 Verify a replaced certificate number is never assigned again', async ({ page, browser }, testInfo) => {
    const approvers = await requireApproverRoles(browser, ['firstApprover']);
    const { rp, d } = await ready(page);
    const n = await spareWithIssuer(rp, page, d.company, d.stockType);
    const r = await replaceNo(rp, d.company, n.certificate, testInfo);
    await ReplacementPage.approveAndPost(browser, r.ref, approvers.firstApprover);
    expect((await certificateRecord(page, n.issuedBy, n.certificate)).status, `certificate ${n.certificate} is replaced`).toBe('Replaced');
    const original = await printOriginal(page, testInfo, d);
    const [other] = await spareSources(rp, d.company, d.stockType);
    const again = await replaceNo(rp, d.company, other, testInfo);
    expect(String(original), `the new original certificate does not reuse #${n.certificate}`).not.toBe(n.certificate);
    expect(again.no, `the new replacement certificate does not reuse #${n.certificate} or ${r.no}`).not.toMatch(new RegExp(`^(${n.certificate}|${r.no})$`));
  });

  test('TC-717 Verify replacing a replacement certificate takes the next certificate number', async ({ page, browser }, testInfo) => {
    const approvers = await requireApproverRoles(browser, ['firstApprover']);
    const { rp, d } = await ready(page);
    const { co, a } = await freshCompany(page, d, [d.stockType]);
    try {
      const cert = (await postedSource(page, browser, testInfo, a)).certificate;
      const r = await replaceNo(rp, a.company, cert, testInfo);
      expect(r.seq, `the replacement of ${d.stockType} ${cert} continues the sequence`).toBe(Number(cert) + 1);
      await ReplacementPage.approveAndPost(browser, r.ref, approvers.firstApprover);
      const again = await replaceNo(rp, a.company, r.no, testInfo);
      expect(again.seq, `replacing ${r.no} takes the next certificate number, never ${cert} or ${r.no} again`).toBe(r.seq + 1);
    } finally {
      await co.cleanup();
    }
  });
});
