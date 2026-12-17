import { Locator, Page, expect } from '@playwright/test';
import { enableFlutterSemantics, gotoWithRetry } from './flutter';

// Company type-ahead of the "Add a transaction" forms (Direct issue, Transfer; Replacement since 2026-11-24).
// Since Dev 2026-11-23 the Company field loses the focus as soon as its search answers while Flutter semantics is on, so
// the suggestions never appear (by hand it works; same as the report type-aheads, see ReportsPage.searchAndSelect).
// So the page is reloaded without semantics, the form reopened and the field typed by position, the suggestion drawn
// below the field clicked, and semantics switched on again. The reload resets the form: pick the company first.

type Box = { x: number; y: number; width: number; height: number };
/** Where the controls that open the form are, per form type and viewport (measured once with semantics on). */
const formPoints = new Map<string, { tab: Box; add: Box; chip: Box; company: Box }>();
const mid = (b: Box) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export interface CompanyForm {
  page: Page;
  /** Transactions > Add a transaction. */
  addTransaction: Locator;
  /** The transaction type chip of the open form (e.g. "Direct issue"). */
  chip: Locator;
  /**
   * Where the chip was before it was clicked, when choosing it moves it (Voiding: the dialog opens on Replacement, whose
   * "Blocked" banner pushes the chips down; once Voiding is chosen the banner is gone and the chips sit higher).
   */
  chipBox?: { x: number; y: number; width: number; height: number };
  companyField: Locator;
  /** Takes the focus off the form's fields. */
  blur(): Promise<void>;
  /** The Transactions tab the form is added from (default Companies; Replacement / Voiding: Certificates). */
  tab?: 'Companies' | 'Certificates';
}

/**
 * "Name (Code)" ("Code · Name" in the Replacement form) of the chosen company: the form's own field node, else Flutter's editing text box outside the dialog
 * (after pickCompany the form's node stays empty; the editing box is the first "textbox: ... (...)" of the page).
 */
export async function chosenCompany(page: Page, companyField: Locator) {
  const own = (await companyField.ariaSnapshot().catch(() => '')).match(/textbox:\s*"?([^"\n]*)"?/)?.[1]?.trim();
  if (own) return own;
  const snap = await page.locator('body').ariaSnapshot().catch(() => '');
  // Replacement form: "<Code> · <Name>".
  return (snap.match(/textbox(?: "[^"\n]*")?: ([^\n]*\([^\n)]+\))\s*$/m) ?? snap.match(/textbox(?: "[^"\n]*")?: (\S+ · [^\n]+?)\s*$/m))?.[1]?.trim() ?? '';
}

async function measure(f: CompanyForm, key: string) {
  const known = formPoints.get(key);
  if (known) return known;
  const box = async (l: Locator) => { const b = await l.boundingBox(); if (!b) throw new Error('control not on screen'); return b; };
  const chip = f.chipBox ?? await box(f.chip);
  const company = await box(f.companyField);
  // The page behind the dialog: reload (closes the form) and measure the tab and the button.
  await gotoWithRetry(f.page, f.page.url());
  await enableFlutterSemantics(f.page);
  await expect(f.addTransaction, 'Add a transaction').toBeVisible({ timeout: 30_000 });
  const tab = await box(f.page.getByRole('button', { name: f.tab ?? 'Companies', exact: true }).first());
  const points = { tab, add: await box(f.addTransaction), chip, company };
  formPoints.set(key, points);
  return points;
}

/**
 * Picks the company matching `company` (code or name) after typing `typed` (default: company). Call it with the form
 * just opened (Transactions > Add a transaction > the type chip); it leaves the same form open with the company chosen.
 */
export async function pickCompany(f: CompanyForm, formName: string, company: string, typed = company) {
  const page = f.page;
  const p = await measure(f, `${formName} ${JSON.stringify(page.viewportSize())}`);
  const re = new RegExp(escapeRe(company), 'i');
  const lookup = (q: string) => page.waitForResponse((r) => /\/api\/companies\?/.test(r.url()) && r.url().includes(`q=${encodeURIComponent(q)}`), { timeout: 15_000 })
    .then((r) => r.json(), () => null) as Promise<{ content?: { companyCode: string; name: string }[] } | null>;
  for (let attempt = 1; ; attempt++) {
    await gotoWithRetry(page, page.url());
    await page.locator('flt-semantics-placeholder').waitFor({ state: 'attached', timeout: 30_000 });
    await page.waitForTimeout(4000);
    for (const b of [p.tab, p.add, p.chip]) {
      await page.mouse.click(mid(b).x, mid(b).y);
      await page.waitForTimeout(1500);
    }
    const at = { x: p.company.x + p.company.width / 3, y: p.company.y + p.company.height / 2 };
    for (let i = 0; i < 5 && !(await page.evaluate(() => document.activeElement?.tagName === 'INPUT')); i++) {
      await page.mouse.click(at.x, at.y);
      await page.waitForTimeout(500);
    }
    let answer = lookup(typed);
    await page.keyboard.type(typed, { delay: 40 });
    // A partial text can list other companies first: then type the whole code so the match is the first suggestion.
    const first = (await answer)?.content?.[0];
    if (typed !== company && first && !re.test(`${first.companyCode} ${first.name}`)) {
      answer = lookup(company);
      await page.keyboard.press('Control+A');
      await page.keyboard.type(company, { delay: 40 });
      await answer;
    }
    await page.waitForTimeout(1500);
    await page.mouse.click(at.x, p.company.y + p.company.height + 30);
    await page.waitForTimeout(1500);
    await enableFlutterSemantics(page);
    await page.waitForTimeout(1500);
    const shown = await chosenCompany(page, f.companyField);
    if (re.test(shown)) {
      await f.blur();
      return;
    }
    if (attempt >= 2) throw new Error(`Company ${company} not chosen in the ${formName} form (the field shows "${shown}")`);
  }
}
