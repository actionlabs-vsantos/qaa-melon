import fs from 'node:fs';
import { Browser, Page } from '@playwright/test';
import { CompanyPage, keepCompany, newCompanyData } from '../pages/CompanyPage';
import { ShareClassesPage, StockholdersPage, keepStockholder, newStockholderData } from '../pages/MaintenancePage';
import { availableOf, shareRecordsOf } from './shareRecords';
import { USER_STATE, userSessionReady } from './roles';
import { routeGstatic } from './gstatic';
import { TxData, txData } from './transactionData';

// The automation's own transaction test data: a company with company share records for TX_STOCK_TYPE and
// TX_OTHER_STOCK_TYPE (plenty of authorized shares) and two active stockholders. It is made once by the User role account
// (who may add companies, company shares and stockholders), kept out of the cleanup, remembered in .auth/tx-test-data.json
// and reused by every later run. Each run checks it first (company active, both share records with shares left,
// stockholders active) and replaces only what is gone. TX_COMPANY / TX_STOCKHOLDERS in .env still win when set.

const FILE = '.auth/tx-test-data.json';
const AUTHORIZED = '10000000';
/** Below this many available shares the company is replaced (each direct issue takes 100). */
const LOW = 10_000;
const STOCKHOLDERS = 2;
const REMARKS = 'Reusable automation test data (tests/helpers/reusableTxData.ts): please keep active';

interface Saved { company: string; stockholders: string[]; updated: string }

function load(): Saved {
  try {
    const s = JSON.parse(fs.readFileSync(FILE, 'utf8')) as Saved;
    return { company: s.company ?? '', stockholders: s.stockholders ?? [], updated: s.updated ?? '' };
  } catch {
    return { company: '', stockholders: [], updated: '' };
  }
}

function save(s: Saved) {
  fs.mkdirSync('.auth', { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify({ ...s, updated: new Date().toISOString() }, null, 2));
}

async function companyUsable(page: Page, code: string, d: TxData) {
  if (!code) return false;
  const co = new CompanyPage(page);
  await co.openMaintenance();
  await co.setStatusFilter('Active');
  await co.search(code);
  if ((await co.row(new RegExp(code)).count()) === 0) return false;
  const records = await shareRecordsOf(page, code);
  return [d.stockType, d.otherStockType].every((t) => records.some((r) => r.stockType === t && availableOf(r) >= LOW));
}

async function newCompany(page: Page, d: TxData) {
  const data = newCompanyData({ remarks: REMARKS });
  const co = new CompanyPage(page);
  await co.openCompanies();
  await co.create(data);
  keepCompany(data.code);
  const shares = new ShareClassesPage(page);
  await shares.openList();
  for (const stockType of [d.stockType, d.otherStockType]) await shares.create(data.code, { stockType, authorized: AUTHORIZED, par: '1' });
  return data.code;
}

async function activeStockholders(page: Page, codes: string[]) {
  if (!codes.length) return [];
  const sp = new StockholdersPage(page);
  await sp.openTab();
  await sp.filterStatus('All');
  const active: string[] = [];
  for (const code of codes) {
    await sp.search(code);
    // The row name may run the code into the name ("1120134706Dela Rosa, ..."; Dev 2026-11-20).
    if ((await sp.row(new RegExp(`^${code}(?!\\d).*Status: Active`)).count()) > 0) active.push(code);
  }
  return active;
}

async function newStockholder(page: Page) {
  const sp = new StockholdersPage(page);
  await sp.openTab();
  const data = newStockholderData({ remarks: REMARKS });
  const { stockholderCode } = await sp.create(data);
  const code = stockholderCode || data.code;
  keepStockholder(data.code);
  keepStockholder(code);
  await page.waitForTimeout(1100); // the next generated code needs another second
  return code;
}

/** Checks the saved test data and makes whatever is missing; returns the company code and stockholder codes. */
async function ensure(page: Page): Promise<Saved> {
  const d = txData();
  const saved = load();
  const company = (await companyUsable(page, saved.company, d)) ? saved.company : await newCompany(page, d);
  const stockholders = await activeStockholders(page, saved.stockholders);
  while (stockholders.length < STOCKHOLDERS) stockholders.push(await newStockholder(page));
  const now = { company, stockholders, updated: saved.updated };
  if (company !== saved.company || stockholders.join() !== saved.stockholders.join()) save(now);
  return now;
}

let ready: Promise<Saved> | undefined;

/**
 * Makes sure the reusable test data exists (once per worker, as the User role). Call it from a beforeAll of a spec that
 * runs as the User role; give the hook time (creating everything takes a few minutes the first time).
 */
export async function prepareTxData(browser: Browser) {
  const d = txData();
  if (d.company && d.stockholders.length >= STOCKHOLDERS) return; // the .env data is used
  if (!userSessionReady()) return; // the cases are skipped by runAsUser
  ready ??= (async () => {
    const context = await browser.newContext({ storageState: USER_STATE });
    await routeGstatic(context);
    try {
      return await ensure(await context.newPage());
    } finally {
      await context.close();
    }
  })();
  await ready;
}

/** TxData with the reusable company and stockholders filled in where .env names none (after prepareTxData). */
export function ownTxData(): TxData {
  const d = txData();
  const own = load();
  return {
    ...d,
    company: d.company || own.company,
    stockholders: d.stockholders.length ? d.stockholders : own.stockholders,
  };
}
