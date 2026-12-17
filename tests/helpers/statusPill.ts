import { Locator, Page, expect } from '@playwright/test';
import { scrollIntoView } from './flutter';
import { TransactionPage, escapeRe } from '../pages/TransactionPage';

// Transaction status pills of the Dev lists (seen 2026-11-10, tests/data-setup/approval-status-probe.ts): every list has a
// TRANSACTION STATUS column whose pill reads "Status: <status>": Approved light blue, Posted dark blue, Voided red. Flutter
// draws the pill on a canvas, so its colour is read from a screenshot of the status cell: the most frequent coloured
// (not grey / white) pixel colour is the pill's background.

export const STATUSES = ['Submitted', 'Pending 1st-Level Review', 'Pending Final Approval', 'Pending 2nd-Level Review', 'Pending - Team Leader', 'Pending - Attorney', 'Approved', 'Posted', 'Returned', 'Rejected', 'Voided', 'Draft'];
const STATUS_RE = new RegExp(`Status:\\s*(${STATUSES.map(escapeRe).join('|')})`, 'g');

/** The transaction status in a row or details text (the last "Status: x"; a subscription row also has a payment status). */
export function statusIn(text: string) {
  const all = [...text.matchAll(STATUS_RE)].map((m) => m[1]);
  return all[all.length - 1] ?? '';
}

export interface Rgb { r: number; g: number; b: number }
export const rgbText = (c: Rgb | null) => (c ? `rgb(${c.r}, ${c.g}, ${c.b})` : 'no coloured pixels');
/** The light-blue Approved pill: a light colour with blue as its strongest part. */
export const isLightBlue = (c: Rgb | null) => !!c && c.b >= c.r + 12 && c.b >= c.g && (c.r + c.g + c.b) / 3 > 185;
/** Two pill colours that look the same (each channel within 16). */
export const sameColour = (a: Rgb | null, b: Rgb | null) => !!a && !!b && Math.abs(a.r - b.r) <= 16 && Math.abs(a.g - b.g) <= 16 && Math.abs(a.b - b.b) <= 16;

/** The background colour of the status pill of a list row (its "Status:" cell, else the row's right part). */
export async function pillColour(page: Page, row: Locator): Promise<Rgb | null> {
  const vp = page.viewportSize();
  if ((vp?.width ?? 0) < 1600) await page.setViewportSize({ width: 1600, height: Math.max(vp?.height ?? 900, 900) });
  const cell = row.getByRole('cell', { name: /Status:/ }).last();
  const target = (await cell.count()) ? cell : row;
  await scrollIntoView(page, target);
  await page.waitForTimeout(500);
  const box = await target.boundingBox();
  expect(box, 'the status cell is on screen').toBeTruthy();
  const clip = { x: Math.max(0, box!.x), y: Math.max(0, box!.y), width: Math.max(1, Math.min(box!.width, 400)), height: Math.max(1, box!.height) };
  const png = (await page.screenshot({ clip })).toString('base64');
  return page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width;
    c.height = img.height;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    const counts = new Map<string, number>();
    for (let i = 0; i < d.length; i += 4) {
      const [r, g, b] = [d[i], d[i + 1], d[i + 2]];
      if (Math.max(r, g, b) - Math.min(r, g, b) < 15) continue; // white, grey, black: not the pill
      const k = `${r >> 3},${g >> 3},${b >> 3}`;
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
    if (!top) return null;
    const [r, g, b] = top[0].split(',').map((n) => Number(n) * 8 + 4);
    return { r, g, b };
  }, png);
}

export type ListName = 'Subscription' | 'Direct issue' | 'Transfer' | 'Redemption' | 'Amendment' | 'Replacement' | 'Voiding';
const TAB: Record<ListName, 'Companies' | 'Certificates'> = {
  Subscription: 'Companies', 'Direct issue': 'Companies', Transfer: 'Companies', Redemption: 'Companies', Amendment: 'Companies',
  Replacement: 'Certificates', Voiding: 'Certificates',
};

/** Opens Transactions > Companies / Certificates > <list> (first page, newest first). */
export async function openList(page: Page, list: ListName) {
  const tp = new TransactionPage(page);
  await tp.openTransactions();
  await page.getByRole('button', { name: TAB[list], exact: true }).first().click();
  await page.waitForTimeout(2000);
  await page.getByRole('button', { name: new RegExp(`^${escapeRe(list)}`) }).first().click();
  await page.waitForTimeout(3000);
}

/** The list's row of a reference no. (pages on with Next); fails when it is not listed. */
export async function findRow(page: Page, list: ListName, ref: string) {
  await openList(page, list);
  const row = page.getByRole('row', { name: new RegExp(`(^|\\s)${escapeRe(ref)}\\b`) }).first();
  for (let p = 0; p < 20 && !(await row.count()); p++) {
    const next = page.getByRole('button', { name: 'Next', exact: true });
    if (!(await next.isEnabled().catch(() => false))) break;
    await next.click();
    await page.waitForTimeout(2000);
  }
  await expect(row, `${ref} in the ${list} list`).toBeVisible({ timeout: 20_000 });
  return row;
}

/** Row text with the status of a reference no. on a list. */
export async function listStatus(page: Page, list: ListName, ref: string) {
  const row = await findRow(page, list, ref);
  const text = ((await row.getAttribute('aria-label')) || (await row.ariaSnapshot()) || '').replace(/\s+/g, ' ');
  return { row, text, status: statusIn(text) };
}

/** The column headers of the open list. */
export const columnHeaders = (page: Page) => page.getByRole('columnheader').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()));
