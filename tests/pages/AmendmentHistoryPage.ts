import fs from 'node:fs';
import { Locator, expect } from '@playwright/test';
import { AmendmentPage } from './AmendmentPage';
import { scrollIntoView } from '../helpers/flutter';

// Amendment History (Jira STS-286, TR-009 / TR-010), seen in Dev 2026-11-21 (tests/data-setup/sts286-amendment-history-probe.ts):
// - It is the "History" table of the Amendment form (Transactions > Add a transaction > Companies > Amendment), filled once a
//   Company code is chosen. Columns DATE (MM/DD/YYYY), AMENDMENT NO., TYPE, BEFORE, AFTER, ACTIONS; one row per changed field
//   (a Company shares amendment = an "Authorized stock" and a "Par value" row), the "..." Actions button on the first row
//   of each amendment. Before choosing a company: "Select a company to view amendment history."; a company without any:
//   "No amendment history recorded for this company." (GET /transactions/company-amendments/history/<code>, rows with status).
// - Actions menu: "View details", "Download PDF".
// - View details = dialog "Transaction detail" ("Reference no. AMD-â€¦ Â· Amendment Â· <type> Â· read-only"): Amendment information
//   (Amendment no., Amendment date, SEC approval date, Status, Company "<name> (<code>)", Amendment type, Submitted by),
//   the changed values per type, Documents (DOCUMENT / FILE NAME / ACTION "View"), Remarks, Approval trail (Submitted,
//   1st Level Approver, Posted with names and times) and a History of the company's other amendments (REF NO., SEC APPROVED,
//   TYPE, BEFORE, AFTER). GET /transactions/company-amendments/<AMD>.
// - View opens the file in a new tab (GET .../company-amendments/attachments/<attachmentId>/file, application/pdf).
// - Download PDF: GET .../company-amendments/<AMD>/pdf, saved as "Amendment AMD-â€¦ - <d Mon yyyy h.mm AM>.pdf".

export interface HistoryRow { date: string; ref: string; type: string; before: string; after: string }

export const NO_HISTORY = 'No amendment history recorded for this company.';
export const SELECT_COMPANY = 'Select a company to view amendment history.';

export class AmendmentHistoryPage extends AmendmentPage {
  get actionsButtons() { return this.form.getByRole('button', { name: 'Actions', exact: true }); }
  get details() { return this.page.getByRole('dialog').filter({ hasText: 'Approval trail' }).last(); }

  /** Opens the Amendment form and chooses the company, so its History is shown. */
  async openHistory(company: string) {
    await this.openTransactions();
    await this.openForm();
    await this.chooseCompanyCode(company);
  }

  /** The History table's cell texts, from the ACTIONS header to the end of the table. */
  async historyCells() {
    const lines = await this.formLines();
    const start = lines.findIndex((l) => /^ACTIONS$/.test(l));
    if (start < 0) return [];
    const end = lines.findIndex((l, i) => i > start && /^Submit routes to|^Cancel$/.test(l));
    return lines.slice(start + 1, end < 0 ? undefined : end);
  }

  /** The History rows (one per changed field). */
  async historyTable(): Promise<HistoryRow[]> {
    const cells = (await this.historyCells()).filter((c) => c !== 'Actions');
    const rows: HistoryRow[] = [];
    for (let i = 0; i < cells.length; i++) {
      if (!/^\d{2}\/\d{2}\/\d{4}$/.test(cells[i])) continue;
      const next = cells.slice(i + 1).findIndex((c) => /^\d{2}\/\d{2}\/\d{4}$/.test(c));
      const row = cells.slice(i + 1, next < 0 ? undefined : i + 1 + next);
      rows.push({ date: cells[i], ref: row[0] ?? '', type: row[1] ?? '', before: row[2] ?? '', after: row[3] ?? '' });
    }
    return rows;
  }

  /** The "..." Actions button on the row of an amendment: the button nearest to (below / level with) its first AMD text. */
  async actionsFor(ref: string): Promise<Locator> {
    const refText = this.form.getByText(ref, { exact: true }).first();
    await scrollIntoView(this.page, refText);
    // Measure the vertical centres once the list has stopped scrolling (two equal reads in a row).
    const measure = async () => {
      const b = (await refText.boundingBox())!;
      const buttons = await this.actionsButtons.evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return r.y + r.height / 2; }));
      return { y: b.y + b.height / 2, buttons };
    };
    let m = await measure();
    for (let i = 0; i < 10; i++) {
      await this.page.waitForTimeout(400);
      const again = await measure();
      const still = again.y === m.y && again.buttons.join() === m.buttons.join();
      m = again;
      if (still) break;
    }
    let best = -1;
    for (let i = 0; i < m.buttons.length; i++) if (best < 0 || Math.abs(m.buttons[i] - m.y) < Math.abs(m.buttons[best] - m.y)) best = i;
    expect(best, `an Actions button on the ${ref} row`).toBeGreaterThanOrEqual(0);
    expect(Math.abs(m.buttons[best] - m.y), `the Actions button is on the ${ref} row`).toBeLessThan(20);
    return this.actionsButtons.nth(best);
  }

  /** Opens the Actions menu of an amendment; returns the menu items. */
  async openActions(ref: string) {
    await (await this.actionsFor(ref)).click();
    await this.page.waitForTimeout(1200);
    return this.page.getByRole('menuitem').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()));
  }

  /** Actions > View details; returns the details dialog text. */
  async viewDetails(ref: string) {
    await this.openActions(ref);
    const loaded = this.page.waitForResponse((r) => r.url().endsWith(`/company-amendments/${ref}`), { timeout: 30_000 }).catch(() => null);
    await this.page.getByRole('menuitem', { name: 'View details' }).click();
    await loaded;
    await expect(this.details, `${ref} details`).toBeVisible({ timeout: 20_000 });
    await this.page.waitForTimeout(1500);
    return this.detailsText();
  }

  async detailsText() { return (await this.details.innerText()).replace(/\s+\n/g, '\n'); }

  async closeDetails() {
    await this.details.getByRole('button', { name: 'Close', exact: true }).last().click();
    await this.page.waitForTimeout(1000);
  }

  /** Clicks View on the nth document of the open details; returns the served file (status, content type, bytes). */
  async viewDocument(nth: number) {
    const file = this.page.waitForResponse((r) => /\/company-amendments\/attachments\/\d+\/file/.test(r.url()), { timeout: 30_000 });
    const popup = this.page.waitForEvent('popup', { timeout: 15_000 }).catch(() => null);
    await this.details.getByRole('button', { name: 'View', exact: true }).nth(nth).click();
    const res = await file;
    const tab = await popup;
    const out = { status: res.status(), type: res.headers()['content-type'] ?? '', body: await res.body(), opened: !!tab };
    await tab?.close().catch(() => {});
    return out;
  }

  /** Actions > Download PDF; returns the file name and its bytes. */
  async downloadPdf(ref: string) {
    await this.openActions(ref);
    const download = this.page.waitForEvent('download', { timeout: 60_000 });
    await this.page.getByRole('menuitem', { name: 'Download PDF' }).click();
    const d = await download;
    const path = await d.path();
    return { name: d.suggestedFilename(), body: fs.readFileSync(path) };
  }
}
