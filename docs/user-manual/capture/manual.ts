import { Browser, Locator, Page, TestInfo, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { openSignedIn, Account } from '../../../tests/helpers/devSessions';
import { enableFlutterSemantics, gotoWithRetry, typeInto } from '../../../tests/helpers/flutter';
import { E2e } from '../../../tests/e2e/framework/world';
import { Journey } from '../../../tests/e2e/framework/journey';
import { rec, installRecorder, ROOT } from './recorder';

// Shared parts of the user manual capture: the demo company's data (kept in docs/user-manual/demo-data.json so a chapter
// can be captured again on its own), signed-in pages with the recorder attached, and the approval steps.

export { rec };

// Every sign-in, also the ones the page objects make for other roles (reviewAs, asRole ...), runs unrecorded.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const sessions = require('../../../tests/helpers/devSessions');
if (!sessions.__manualQuiet) {
  const original = sessions.openSignedIn;
  sessions.openSignedIn = (...args: unknown[]) => rec.quiet(() => original(...args));
  sessions.__manualQuiet = true;
}

export const DEMO_FILE = path.join(ROOT, 'demo-data.json');

export interface Demo {
  company?: { code: string; name: string };
  holders?: string[];
  holderNames?: string[];
  treasury?: string;
  [key: string]: unknown;
}

export function demo(): Demo {
  try { return JSON.parse(fs.readFileSync(DEMO_FILE, 'utf8')); } catch { return {}; }
}
export function saveDemo(patch: Partial<Demo>) {
  const d = { ...demo(), ...patch };
  fs.writeFileSync(DEMO_FILE, JSON.stringify(d, null, 2));
  return d;
}

const host = () => new URL(process.env.BASE_URL ?? 'https://x').host;

/** A page signed in as the account (saved Dev session), with the recorder attached. Sign-in itself is never recorded. */
export async function signedIn(browser: Browser, who: Account) {
  const s = await rec.quiet(() => openSignedIn(browser, who));
  installRecorder(s.page, host());
  await rec.quiet(() => enableFlutterSemantics(s.page).catch(() => undefined));
  return s;
}

/** Opens an app path (not recorded) and turns on the accessibility tree. */
export async function open(page: Page, p: string, wait = 2500) {
  await rec.quiet(async () => {
    await gotoWithRetry(page, p);
    await enableFlutterSemantics(page);
    await page.waitForTimeout(wait);
  });
}

/** The E2E framework's encoder session pointed at the demo company (for the suite's flows). */
export async function encoder(browser: Browser, testInfo: TestInfo) {
  const e = new E2e(browser, testInfo, new Journey(testInfo, 'MANUAL'));
  await rec.quiet(() => e.start());
  installRecorder(e.page, host());
  const d = demo();
  if (d.company && d.holders) {
    e.world = {
      company: { code: d.company.code, name: d.company.name } as never,
      holders: d.holders, holderNames: d.holderNames ?? [], treasury: d.treasury,
    };
  }
  return e;
}

/**
 * The 1st Level Approver decides on a request in Approvals (chip = Approvals filter, e.g. "Company creation", "Direct
 * issue"). Recorded only when a section is open and `record` is true.
 */
export async function decide(browser: Browser, chip: string, ref: string, action: string, note: string, opts: { who?: Account; record?: boolean; optional?: boolean } = {}) {
  const body = async () => {
    const { page, close } = await signedIn(browser, opts.who ?? 'firstApprover');
    try {
      await open(page, '/transactions', 3000);
      await page.getByRole('button', { name: 'Approvals', exact: true }).click();
      await page.waitForTimeout(3000);
      await page.getByRole('button', { name: chip, exact: true }).click();
      await page.waitForTimeout(3000);
      const row = page.getByRole('row').filter({ hasText: ref }).first();
      if (!(await row.waitFor({ timeout: 20_000 }).then(() => true, () => false))) {
        const rows = await page.getByRole('row').evaluateAll((els) => els.slice(0, 6).map((e) => (e.getAttribute('aria-label') || e.textContent || '').replace(/\s+/g, ' ').slice(0, 200)));
        const msg = `${ref} not found in Approvals > ${chip}; first rows: ${rows.join(' | ')}`;
        if (opts.optional) { console.log(msg); return false; }
        throw new Error(msg);
      }
      await row.getByRole('button', { name: /Review/ }).click();
      await page.waitForTimeout(2500);
      if (opts.record) await rec.show('The review panel shows the details of the request.', page);
      const box = page.getByRole('textbox').filter({ visible: true }).last();
      if (await box.isVisible().catch(() => false)) await typeInto(page, box, note);
      await page.waitForTimeout(400);
      await page.getByRole('button', { name: action, exact: true }).last().click();
      await page.waitForTimeout(1500);
      const confirm = page.getByRole('alertdialog').or(page.getByRole('dialog')).last();
      const remarks = confirm.getByRole('textbox').first();
      if (await remarks.isVisible({ timeout: 2000 }).catch(() => false) && !(await remarks.inputValue().catch(() => ''))) await typeInto(page, remarks, note);
      const ok = confirm.getByRole('button', { name: new RegExp(`^(${action}|Confirm|Yes|Submit)`) }).last();
      if (await ok.isVisible({ timeout: 2000 }).catch(() => false) && await ok.isEnabled().catch(() => false)) await ok.click();
      await page.waitForTimeout(2500);
      if (opts.record) await rec.show('A message confirms the decision and the request leaves the queue.', page);
      return true;
    } finally { await close(); }
  };
  return opts.record ? body() : rec.quiet(body);
}

/** Text of every semantics node on screen (for finding references in messages). */
export async function screenText(page: Page) {
  const t = await page.locator('flt-semantics').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || (e.childElementCount === 0 ? e.textContent : '') || '').trim()));
  return [...new Set(t.filter(Boolean))].join('\n');
}

/** The newest request reference (e.g. MDM-000015) of an Approvals chip, read as the 1st Level Approver. */
export async function newestRequest(browser: Browser, chip: string, match: RegExp | string) {
  return rec.quiet(async () => {
    const { page, close } = await openSignedIn(browser, 'firstApprover');
    try {
      await gotoWithRetry(page, '/approvals');
      await enableFlutterSemantics(page);
      await page.waitForTimeout(3000);
      await page.getByRole('button', { name: chip, exact: true }).click();
      await page.waitForTimeout(3000);
      const rows = await page.getByRole('row').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').replace(/\s+/g, ' ')));
      const hit = rows.find((r) => (typeof match === 'string' ? r.includes(match) : match.test(r)));
      return hit?.match(/[A-Z]{3}-\d{6}/)?.[0] ?? '';
    } finally { await close(); }
  });
}

/**
 * Runs a page object method unrecorded and writes one hand-made step for it instead (for steps the page objects do with
 * raw mouse clicks or page reloads, e.g. the company type-ahead). The screenshot is taken afterwards, `highlight` outlined.
 */
export function narrate<T extends object>(obj: T, method: keyof T & string, text: string, highlight?: (o: T) => Locator) {
  const original = (obj[method] as unknown as (...a: unknown[]) => Promise<unknown>).bind(obj);
  (obj as Record<string, unknown>)[method] = async (...args: unknown[]) => {
    const r = await rec.quiet(() => original(...args));
    const page = (obj as unknown as { page: Page }).page;
    await rec.say(text, page, highlight?.(obj));
    return r;
  };
}

export const today = () => new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
