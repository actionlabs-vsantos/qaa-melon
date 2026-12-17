import { expect } from '@playwright/test';
import { AppShell } from './AppShell';
import { enableFlutterSemantics, gotoWithRetry, pickMenuItem } from '../helpers/flutter';

// Settings > Certificate Numbering > Certificate numbering (SL-002): a view-only table with the last issued and next
// certificate number per company, share class and sequence ("Original issuance" / "Replacement (separate)"), and a
// Company filter whose items are "<code> · <name>". With a company picked, the Company column is dropped.
// Without the certificate permission the tab still opens but shows "Could not load the sequences. AppException(403)".

export interface NumberingRow {
  company: string;
  shareClass: string;
  sequence: string;
  lastIssued: string;
  next: string;
}

export const ORIGINAL = 'Original issuance';
export const REPLACEMENT = 'Replacement (separate)';
const NO_ACCESS = /could not load|access denied|not permitted|not authori[sz]ed|forbidden|no access/i;
const escapeRe = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export class CertificateNumberingPage extends AppShell {
  get tab() { return this.page.getByRole('button', { name: 'Certificate Numbering Certificate Numbering' }); }
  // The filter's accessible name carries the selected value too ("Company All companies").
  get companyFilter() { return this.page.getByRole('button', { name: /^Company\b/ }).first(); }
  get table() { return this.page.getByRole('columnheader', { name: 'Next number' }); }

  /**
   * Opens the Certificate numbering tab and waits until it shows either the table or a message.
   * Returns false when the Settings page offers no Certificate Numbering tab at all.
   */
  async openNumbering(): Promise<boolean> {
    await gotoWithRetry(this.page, '/settings');
    await enableFlutterSemantics(this.page);
    await this.page.waitForTimeout(3000);
    if (!(await this.tab.isVisible())) return false;
    await this.tab.click();
    // Until 2026-10-28 the tab had inner tabs (Certificate numbering, ...); since 2026-10-29 it shows the table directly.
    const inner = this.page.getByRole('tab', { name: 'Certificate numbering' });
    if (await inner.isVisible({ timeout: 3000 }).catch(() => false)) await inner.click();
    await expect
      .poll(async () => (await this.table.isVisible()) || !!(await this.noAccessMessage()), { timeout: 30_000 })
      .toBe(true);
    await this.page.waitForTimeout(1500);
    return true;
  }

  /** The "could not load / access denied" message on screen, or ''. */
  async noAccessMessage(): Promise<string> {
    const texts = await this.page.locator('flt-semantics').evaluateAll((els) =>
      els.filter((e) => e.childElementCount === 0 || e.getAttribute('aria-label')).map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()));
    return texts.find((t) => NO_ACCESS.test(t)) ?? '';
  }

  /** Every row of the table. `company` is filled in from the filter when a single company is shown. */
  async rows(company = ''): Promise<NumberingRow[]> {
    const cells = await this.page.getByRole('row').evaluateAll((els) =>
      els.map((e) => [...e.querySelectorAll('[role="cell"]')].map((c) => (c.getAttribute('aria-label') || c.textContent || '').trim())));
    return cells
      .filter((c) => c.length >= 4)
      .map((c) => (c.length >= 5 ? c : [company, ...c]))
      .map(([co, shareClass, sequence, lastIssued, next]) => ({ company: co, shareClass, sequence, lastIssued, next }));
  }

  /** Picks a company in the Company filter by its code and waits for its rows. */
  async filterByCompany(code: string) {
    await this.companyFilter.click();
    await pickMenuItem(this.page, new RegExp(`^${escapeRe(code)} · `));
    await expect(this.page.getByRole('columnheader', { name: 'Company', exact: true })).toBeHidden();
    await this.page.waitForTimeout(2000);
  }

  /** Names of the buttons and text fields on the page apart from the menu, tabs and the Company filter. */
  async editControls(): Promise<string[]> {
    const names = await this.page.locator('flt-semantics[role="button"], flt-semantics[role="textbox"], input, textarea').evaluateAll((els) =>
      els.map((e) => (e.getAttribute('aria-label') || e.getAttribute('placeholder') || e.tagName).trim()));
    return names.filter((n) => /edit|save|add|change|update|reset|delete|set |^INPUT$|^TEXTAREA$/i.test(n) && !/^Add transaction$/.test(n));
  }
}

/** True when the last issued / next pair is consistent: "—" (none) -> 1, otherwise next = last + 1. */
export const followsLast = (r: NumberingRow) =>
  /^\d+$/.test(r.lastIssued) ? Number(r.next) === Number(r.lastIssued) + 1 : r.next === '1';
