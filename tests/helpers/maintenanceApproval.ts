import type { Browser, Page } from '@playwright/test';
import { openAsRole } from './roles';
import { TransactionPage, escapeRe } from '../pages/TransactionPage';

/**
 * STS-263 / 264 / 266 (Dev since 2026-12-09): a new company, stockholder or company share is a request (MDM-00000n) that
 * waits for the First Level Approver. Until T1 endorses it the record is PENDING and the company / stockholder searches skip
 * it, so the next step (a share record, a transaction) cannot find it. Approvals lists the requests under these chips; the
 * COMPANY column holds the record code (company code, stockholder code, or the company code of a company share).
 */
export type CreationRequest = 'Company creation' | 'Stockholder creation' | 'Company share creation';

/** Turn off with { approve: false } in a create helper when a test needs the record to stay pending (STS-263/264/266 cases). */
export interface ApproveOption { approve?: boolean }

/** The open MDM requests of a record in the Approvals queue (the open page of the chip, paging on with Next). */
async function requestRefs(page: Page, chip: CreationRequest, code: string) {
  const tp = new TransactionPage(page);
  await tp.approvalsMenu.click();
  await page.waitForTimeout(2500);
  await page.getByRole('button', { name: chip, exact: true }).first().click();
  await page.waitForTimeout(2500);
  const refs: string[] = [];
  for (let p = 0; p < 15; p++) {
    // The row's accessible name has its cells space-separated ("MDM-000022 Company creation TESTCO1215162951 — — ..."); its
    // DOM text runs them together, so match by name and read the ref from the first cell.
    const rows = page.getByRole('row', { name: new RegExp(`^MDM-\\d+ .*\\b${escapeRe(code)}\\b`) });
    for (let i = 0; i < (await rows.count()); i++) {
      const ref = (await rows.nth(i).getByRole('cell').first().innerText().catch(() => '')).match(/MDM-\d+/)?.[0];
      if (ref && !refs.includes(ref)) refs.push(ref);
    }
    const next = page.getByRole('button', { name: /^Next/ });
    if (!(await next.isEnabled().catch(() => false))) break;
    await next.click();
    await page.waitForTimeout(3000);
  }
  return refs;
}

/**
 * Signs in as the First Level Approver and endorses every open creation request of a record. Returns the endorsed MDM refs
 * (none when the record needed no approval, e.g. it was already approved).
 */
export async function endorseCreation(browser: Browser, chip: CreationRequest, code: string) {
  const { page, close } = await openAsRole(browser, 'firstApprover');
  try {
    const refs = await requestRefs(page, chip, code);
    for (const ref of refs) {
      const tp = new TransactionPage(page);
      await tp.openApproval(ref);
      await tp.decide(ref, 'Approve', 'Record checked (automation)');
      console.log(`${chip} ${ref} (${code}) endorsed by the First Level Approver`);
    }
    if (!refs.length) console.log(`${chip}: no open request for ${code} in Approvals (already approved?)`);
    return refs;
  } finally {
    await close();
  }
}

/** The browser of a page, for the approver's own session. */
export function browserOf(page: Page): Browser {
  const browser = page.context().browser();
  if (!browser) throw new Error('the page has no browser to open the First Level Approver session');
  return browser;
}
