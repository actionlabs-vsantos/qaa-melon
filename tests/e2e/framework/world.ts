import { Browser, Page, TestInfo, expect } from '@playwright/test';
import { CompanyPage, keepCompany, newCompanyData, CompanyData } from '../../pages/CompanyPage';
import { ShareClassesPage, StockholdersPage, keepStockholder, newStockholderData, ShareRecord } from '../../pages/MaintenancePage';
import { openAsRole, Role } from '../../helpers/roles';
import { requireApproverRoles } from '../../helpers/approverRoles';
import { isProd, openProdSession } from '../../helpers/prodSessions';
import { shareRecordsOf } from '../../helpers/shareRecords';
import { TxData, txData } from '../../helpers/transactionData';
import { Journey, Stage } from './journey';
import { E2eData, e2eData } from './data';

// What every journey works on: its own company (TESTCO<stamp>), a share record per stock type and its own stockholders,
// made on each run by the encoder (User role account). Nothing is cleaned up: the data stays active so the tester can look
// it up in STS (the codes are in .auth/e2e/<scenario>.json and in the stage notes). Only the sign-in accounts are shared.

export interface World {
  company: CompanyData;
  /** Stockholder codes: [0] = A (first holder / seller), [1] = B (buyer), [2] = C (when asked for). */
  holders: string[];
  holderNames: string[];
  treasury?: string;
}

export class E2e {
  /** The encoder (User role account, mrap_test1), signed in for the whole journey. */
  page!: Page;
  private closeEncoder?: () => Promise<void>;
  readonly data: E2eData = e2eData();
  world?: World;
  approvers?: { firstApprover: Role; secondApprover: Role };

  constructor(readonly browser: Browser, readonly testInfo: TestInfo, readonly j: Journey) {}

  /** Signs the encoder in (fresh PingOne sign-in, no saved session). */
  async start() {
    // A test can start as another role with the annotation { type: 'start-as', description: 'viewer' } (Sanity SAN-010).
    const role = (this.testInfo.annotations.find((a) => a.type === 'start-as')?.description ?? 'user') as Role;
    const { page, close } = isProd(this.testInfo) ? await openProdSession(this.browser, role) : await openAsRole(this.browser, role);
    this.page = page;
    this.closeEncoder = close;
    this.j.state.__page = page;
  }

  /** The approver accounts (read once, as Admin); blocks the stage when a level has no account. */
  async approverAccounts() {
    // Production has one saved session per approver level, so nothing is read from the Roles table there.
    if (isProd(this.testInfo)) return { firstApprover: 'firstApprover' as Role, secondApprover: 'secondApprover' as Role };
    this.approvers ??=await requireApproverRoles(this.browser, ['firstApprover', 'secondApprover']);
    return this.approvers;
  }

  async close() { await this.closeEncoder?.().catch(() => undefined); }

  /** TxData the page objects take, pointing at the journey's company and stockholders. */
  tx(stockType = this.data.mainStockType): TxData {
    const w = this.need();
    return { ...txData(), company: w.company.code, stockType, otherStockType: stockType === this.data.mainStockType ? this.data.otherStockType : this.data.mainStockType, stockholders: w.holders };
  }

  need(): World {
    if (!this.world) throw new Error('The E2E company was not set up');
    return this.world;
  }

  /** The share record of the journey's company for a stock type (Maintenance > Company Shares data). */
  async shareRecord(stockType = this.data.mainStockType): Promise<ShareRecord> {
    const r = (await shareRecordsOf(this.page, this.need().company.code)).find((x) => x.stockType === stockType);
    expect(r, `share record of ${this.need().company.code} / ${stockType}`).toBeTruthy();
    return r!;
  }

  /** Shares a holder has in a report's rows, matched on the unique date stamp of the holder's name ("Dela Rosa, Marco, 11221530"). */
  heldBy(rows: Array<{ stockholderName?: string; sharesSubscribed?: number }>, holder: number) {
    const stamp = this.need().holderNames[holder].split(', ').pop()!;
    return rows.filter((r) => String(r.stockholderName ?? '').includes(stamp)).reduce((t, r) => t + Number(r.sharesSubscribed ?? 0), 0);
  }

  /** Runs body signed in as another role (fresh context, closed afterwards). */
  async as<T>(role: Role, body: (page: Page) => Promise<T>): Promise<T> {
    const { page, close } = isProd(this.testInfo) ? await openProdSession(this.browser, role) : await openAsRole(this.browser, role);
    try { return await body(page); } finally { await close(); }
  }
}

/**
 * Stage body: a fresh company with a share record per stock type, `holders` stockholders and, when asked, the company's
 * treasury stockholder ("<company name> (TREASURY)", which a Reissuable redemption needs).
 */
export async function setUpCompany(e: E2e, s: Stage, opts: { holders?: number; treasury?: boolean; label: string }) {
  const d = e.data;
  const company = newCompanyData({ remarks: `${opts.label} (E2E automation data; kept for inspection)` });
  const co = new CompanyPage(e.page);
  await co.openCompanies();
  await co.create(company);
  keepCompany(company.code);
  s.note(`Company ${company.code} · ${company.name}`);
  e.j.state.company = company.code;

  const shares = new ShareClassesPage(e.page);
  await shares.openList();
  for (const stockType of [d.mainStockType, d.otherStockType]) {
    await shares.create(company.code, { stockType, authorized: String(d.authorizedShares), par: String(d.parValue) });
  }

  const sp = new StockholdersPage(e.page);
  await sp.openTab();
  const holders: string[] = [];
  const holderNames: string[] = [];
  for (let i = 0; i < (opts.holders ?? 2); i++) {
    const data = newStockholderData({ remarks: `${opts.label} (E2E automation data)` });
    const { stockholderCode } = await sp.create(data);
    const code = stockholderCode || data.code;
    keepStockholder(code);
    holders.push(code);
    holderNames.push(data.name);
    await e.page.waitForTimeout(1100); // the next generated code needs another second
  }
  let treasury: string | undefined;
  if (opts.treasury) {
    const data = newStockholderData({ name: `${company.name} (TREASURY)`, type: 'Corporate', remarks: `${opts.label}: treasury stockholder` });
    const { stockholderCode } = await sp.create(data);
    treasury = stockholderCode || data.code;
    keepStockholder(treasury);
  }
  s.note(`Stockholders ${holders.join(', ')}${treasury ? `; treasury ${treasury}` : ''}`);
  e.world = { company, holders, holderNames, treasury };
  e.j.state.holders = holders;
  if (treasury) e.j.state.treasury = treasury;

  const records = await shareRecordsOf(e.page, company.code);
  await s.check('a share record per stock type with the authorized shares and nothing subscribed yet', () => {
    for (const t of [d.mainStockType, d.otherStockType]) {
      const r = records.find((x) => x.stockType === t);
      expect(r, `${t} share record`).toBeTruthy();
      expect(r!.authorizedShares, `${t}: authorized shares`).toBe(d.authorizedShares);
      expect(r!.totalSubscribedShares + r!.totalIssuedShares, `${t}: nothing subscribed or issued`).toBe(0);
    }
  });
  return e.world;
}

/** A whole number of shares as the app formats it ("1,000"). */
export const n = (v: number) => v.toLocaleString('en-US');
