import type { Browser, Locator, Page, TestInfo } from '@playwright/test';
import { expect } from '@playwright/test';
import { runJourney } from '../e2e/framework/scenario';
import type { E2e } from '../e2e/framework/world';
import type { Journey } from '../e2e/framework/journey';
import { typeInto } from '../helpers/flutter';

// The Sanity suite NEVER creates data: it only looks at screens and may type into a form, then leaves it with Cancel /
// Discard. Nothing in tests/sanity may press Save, Submit, Print, Approve or Post. Use these helpers for forms.

// Safety net for production: every browser context the Sanity suite opens (encoder, approvers, viewer, admin) gets a route
// that ABORTS any request that could write (anything but GET / HEAD / OPTIONS) unless it belongs to signing in (PingOne or
// an /auth/ path of the app). So even if a locator ever hit Save, nothing would reach STS. A blocked write fails the test.
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const SIGN_IN = /pingone|pingidentity|\/auth\/|\/oauth2?\/|\/token\b/i;
// The app itself logs every page view to its audit trail (POST /api/audit/navigation). It is blocked too, but is not the
// test's doing, so it does not fail the run. Every other blocked write does.
const APP_PAGE_VIEW_LOG = /\/api\/audit\/navigation\b/i;

/** Runs a Sanity journey with the write guard on all browser contexts. Use this instead of runJourney in tests/sanity. */
export async function sanityJourney(browser: Browser, testInfo: TestInfo, id: string, body: (e: E2e, j: Journey) => Promise<void>) {
  const blocked: string[] = [];
  const open = browser.newContext.bind(browser);
  browser.newContext = (async (...args: Parameters<Browser['newContext']>) => {
    const context = await open(...args);
    await context.route('**/*', (route) => {
      const r = route.request();
      if (SAFE_METHODS.has(r.method()) || SIGN_IN.test(r.url())) return route.fallback();
      if (!APP_PAGE_VIEW_LOG.test(r.url())) blocked.push(`${r.method()} ${r.url()}`);
      return route.abort('blockedbyclient');
    });
    return context;
  }) as Browser['newContext'];
  try {
    await runJourney(browser, testInfo, id, body);
  } finally {
    browser.newContext = open;
  }
  if (blocked.length) throw new Error(`Sanity must not write data, but the page tried: ${[...new Set(blocked)].join('; ')}`);
}

/** Types a sample text into a field of an open form (nothing is saved) and checks the form took it. */
export async function tryTyping(page: Page, field: Locator, text = 'SANITY typing only') {
  await expect(field).toBeVisible();
  await typeInto(page, field, text);
}

/** Leaves an open form without saving: Cancel (or Close / Escape) and "Discard" when the form asks about unsaved changes. */
export async function leaveForm(page: Page) {
  const cancel = page.getByRole('button', { name: /^(Cancel|Close)$/ }).last();
  if (await cancel.isVisible().catch(() => false)) await cancel.click();
  else await page.keyboard.press('Escape');
  const discard = page.getByRole('button', { name: 'Discard', exact: true });
  if (await discard.waitFor({ timeout: 2500 }).then(() => true, () => false)) await discard.click();
  await page.waitForTimeout(1000);
}

/** Fails when the screen shows an error message instead of its content (the semantics text of the whole page). */
export async function expectNoError(page: Page) {
  const text = await page.locator('body').ariaSnapshot();
  const found = text.match(/(something went wrong|failed to load|unable to load|could not load|an error occurred|server error|access denied|not authori[sz]ed)/i);
  expect(found?.[0] ?? '', 'an error message on the screen').toBe('');
}

/**
 * Opens the Actions menu of the first row of the list on screen and closes it with Escape, clicking nothing in it.
 * Returns false when the list has no rows (nothing to look at).
 */
export async function lookAtRowMenu(page: Page): Promise<boolean> {
  const actions = page.getByRole('button', { name: 'Actions', exact: true }).first();
  if (!(await actions.isVisible().catch(() => false))) return false;
  await actions.click();
  await expect(page.getByRole('menuitem').first(), 'the row Actions menu lists its actions').toBeVisible({ timeout: 10_000 });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(800);
  return true;
}

/** Opens the notification panel (the bell in the header) and closes it again; empty is fine. */
export async function lookAtNotifications(page: Page) {
  await page.getByRole('button', { name: /^Notifications?/i }).first().click();
  await expect(page.getByRole('button', { name: 'View all notifications' }), 'the notification panel opens').toBeVisible({ timeout: 10_000 });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(800);
}

// ---------------------------------------------------------------------------------------------------------------------
// Field checks (SAN-011): type into EVERY text field of an open form, then trigger the form's own validation messages by
// typing wrong values. All of it stays on the screen: nothing is saved.

const NUMBER_FIELD = /(shares?|amount|price|par|authori[sz]ed|quantity|number|no\.?|tin|zip|postal|phone|mobile|contact)/i;
const EMAIL_FIELD = /e-?mail/i;
const MESSAGE = /(required|invalid|must be|must not|only (accepts|digits|numbers|letters)|please (enter|select|provide)|cannot be|can't be|exceed|greater than|less than|not allowed|already exists|too (long|short)|maximum|minimum)/i;

export interface FieldsTyped { typed: string[]; skipped: string[] }

/** A field's label: its accessible name (Flutter puts it in aria-label), else its placeholder. */
async function labelOf(field: Locator): Promise<string> {
  return (await field.evaluate((el) => (el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.textContent || '').trim()).catch(() => '')).replace(/\s+/g, ' ').slice(0, 60);
}

/** Types a fitting sample into every editable text field of the open form (read-only fields are skipped). */
export async function typeIntoEveryField(page: Page, form: Locator): Promise<FieldsTyped> {
  const boxes = form.getByRole('textbox');
  await expect(boxes.first(), 'the form has text fields').toBeVisible();
  const out: FieldsTyped = { typed: [], skipped: [] };
  const count = await boxes.count();
  for (let i = 0; i < count; i++) {
    const box = boxes.nth(i);
    const label = (await labelOf(box)) || `field ${i + 1}`;
    if (!(await box.isVisible().catch(() => false)) || !(await box.isEditable().catch(() => false))) { out.skipped.push(label); continue; }
    const text = EMAIL_FIELD.test(label) ? 'sanity@example.com' : NUMBER_FIELD.test(label) ? '100' : 'SANITY typing only';
    try {
      await typeInto(page, box, text);
      out.typed.push(label);
    } catch {
      // a type-ahead / picker field that does not take free text: not a failure of the form
      out.skipped.push(label);
      await page.keyboard.press('Escape');
    }
  }
  expect(out.typed.length, `fields that took typing (skipped: ${out.skipped.join(', ') || 'none'})`).toBeGreaterThan(0);
  return out;
}

/**
 * Makes the form show its own validation messages without saving: letters in the number fields, a malformed email, and the
 * first text field emptied and left. Returns the messages found on the form (may be empty when the form validates only on
 * Save, which Sanity never presses).
 */
export async function provokeFieldErrors(page: Page, form: Locator): Promise<string[]> {
  const boxes = form.getByRole('textbox');
  const count = await boxes.count();
  for (let i = 0; i < count; i++) {
    const box = boxes.nth(i);
    const label = await labelOf(box);
    const bad = EMAIL_FIELD.test(label) ? 'not-an-email' : NUMBER_FIELD.test(label) ? 'abc!?' : null;
    if (!bad || !(await box.isEditable().catch(() => false))) continue;
    await typeInto(page, box, bad).catch(() => undefined);
    await page.keyboard.press('Tab');
  }
  const first = boxes.first();
  if (await first.isEditable().catch(() => false)) {
    await typeInto(page, first, '').catch(() => undefined);
    await page.keyboard.press('Tab');
  }
  await page.waitForTimeout(600);
  const text = await form.ariaSnapshot().catch(() => '');
  return [...new Set(text.split('\n').map((l) => l.replace(/^[\s-]*\w+\s*/, '').replace(/["']/g, '').trim()).filter((l) => l && l.length < 160 && MESSAGE.test(l)))];
}

/** Leaves the open form and checks it is really gone, so the next form can open. */
export async function leaveFormAndCheck(page: Page, form: Locator) {
  await leaveForm(page);
  await expect(form, 'the form is closed').toBeHidden({ timeout: 10_000 });
}
