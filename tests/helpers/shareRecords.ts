import { Page, expect } from '@playwright/test';
import { ShareClassesPage, ShareRecord } from '../pages/MaintenancePage';

const isCompany = (r: ShareRecord, company: string) => r.companyCode === company || r.companyName === company;

/** Every company share record of a company (code or name), as Maintenance > Company Shares loads them. */
export async function shareRecordsOf(page: Page, company: string): Promise<ShareRecord[]> {
  const sc = new ShareClassesPage(page);
  await sc.openList();
  return (await sc.records()).filter((r) => isCompany(r, company));
}

/** The company share record of a company and stock type. */
export async function shareRecordOf(page: Page, company: string, stockType: string): Promise<ShareRecord> {
  const record = (await shareRecordsOf(page, company)).find((r) => r.stockType === stockType);
  expect(record, `company share record of ${company} / ${stockType}`).toBeTruthy();
  return record!;
}

/**
 * Shares still available for subscription / issuance: authorized minus subscribed and issued. The share record's
 * subscribed shares are the subscriptions not issued yet: once a subscription's direct issue is posted they move to
 * issued shares (STS-342, tester 2026-11-26), so both count.
 */
export const availableOf = (r: ShareRecord) => r.authorizedShares - r.totalSubscribedShares - r.totalIssuedShares;
