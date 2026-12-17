import { Page, Locator } from '@playwright/test';

// The app is Flutter web (canvas). Flutter only builds a DOM/accessibility tree
// after its hidden "Enable accessibility" placeholder is activated.
export async function enableFlutterSemantics(page: Page) {
  const placeholder = page.locator('flt-semantics-placeholder');
  // Dev now and then serves a page on which Flutter never starts (blank, seen 2026-11-07): reload once before failing.
  if (!(await placeholder.waitFor({ state: 'attached', timeout: 30_000 }).then(() => true, () => false))) {
    await page.reload();
    await placeholder.waitFor({ state: 'attached', timeout: 30_000 });
  }
  // The placeholder sits off-screen, so click it via the DOM.
  await placeholder.evaluate((el) => (el as HTMLElement).click());
  await page.locator('flt-semantics').first().waitFor({ state: 'attached', timeout: 15_000 });
}

const isTextInputFocused = (page: Page) =>
  page.evaluate(() => ['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName ?? ''));

// Scrolls Flutter's virtual viewport (mouse wheel) until the field is on screen.
export async function scrollIntoView(page: Page, field: Locator, margin = 90) {
  const vh = page.viewportSize()?.height ?? 720;
  for (let i = 0; i < 20; i++) {
    const box = await field.boundingBox();
    if (box && box.y >= margin && box.y + box.height <= vh - margin) return;
    const down = !box || box.y > vh / 2;
    await page.mouse.move((page.viewportSize()?.width ?? 1280) / 2, vh / 2);
    await page.mouse.wheel(0, down ? 160 : -160);
    await page.waitForTimeout(120);
  }
}

// Flutter text fields are canvas-backed: filling a semantics node directly types into whichever field
// had focus last, and fields below the fold can't be clicked. So: scroll to it, click it, make sure a
// real <input>/<textarea> has focus, and only then type. Never types if focus is elsewhere, because a
// space typed into a focused button would activate it (e.g. Sign out).
export async function typeInto(page: Page, field: Locator, text: string) {
  await scrollIntoView(page, field);
  await field.click();
  const deadline = Date.now() + 3000;
  while (!(await isTextInputFocused(page))) {
    if (Date.now() > deadline) throw new Error('Text field did not receive focus; refusing to type');
    await page.waitForTimeout(100);
  }
  await page.keyboard.press('Control+A');
  await page.keyboard.press('Delete');
  if (text) await page.keyboard.type(text, { delay: 5 });
}

// Long Flutter dropdowns (e.g. Country) only build the menu items that are on screen and ignore typed text.
// Scroll the open menu with the mouse wheel until the item exists, then click it.
export async function pickMenuItem(page: Page, name: string | RegExp) {
  const item = typeof name === 'string' ? page.getByRole('menuitem', { name, exact: true }) : page.getByRole('menuitem', { name });
  const menu = page.getByRole('menu').last();
  await menu.waitFor();
  for (let i = 0; i < 120; i++) {
    if (await item.count()) {
      await item.first().click();
      return;
    }
    const box = await menu.boundingBox();
    if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, 300);
    await page.waitForTimeout(120);
  }
  throw new Error(`Menu item "${name}" not found`);
}

/** Value of the focused text field (Flutter only puts a field's text into the DOM while it has focus). */
export async function fieldValue(page: Page, field: Locator): Promise<string> {
  await field.click();
  await page.waitForTimeout(200);
  return page.evaluate(() => (document.activeElement as HTMLInputElement | null)?.value ?? '');
}

export const uniqueSuffix = () => Date.now().toString(36).toUpperCase();

// The dev host is only reachable on the company network/VPN and DNS occasionally drops for a few seconds.
// Retry navigation through those blips instead of failing a test that never got to run.
export async function gotoWithRetry(page: Page, url: string, attempts = 8) {
  for (let i = 1; ; i++) {
    try {
      await page.goto(url);
      return;
    } catch (e) {
      const transient = /ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED|ERR_NETWORK_CHANGED|ERR_CONNECTION|ERR_TIMED_OUT/.test(String(e));
      if (!transient || i >= attempts) throw e;
      await page.waitForTimeout(5000);
    }
  }
}
