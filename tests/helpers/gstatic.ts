import type { BrowserContext } from '@playwright/test';

/** gstatic files (Flutter CanvasKit, fonts) fetched once per worker. */
const gstaticCache = new Map<string, { status: number; headers: Record<string, string>; body: Buffer }>();

/**
 * Chromium's own DNS lookup of www.gstatic.com / fonts.gstatic.com fails now and then on the office network / VPN
 * (net::ERR_ADDRESS_INVALID, again on 2026-11-07 despite --disable-features=AsyncDns): CanvasKit does not load and the
 * app stays blank. Those requests are fetched by Playwright itself (Node, Windows resolver) and kept for the worker.
 * Apply it to every context that opens the app, also the ones made with browser.newContext() (role sign-ins, data setup).
 */
export async function routeGstatic(context: BrowserContext) {
  await context.route(/^https:\/\/(www|fonts)\.gstatic\.com\//, async (route) => {
    const url = route.request().url();
    try {
      let hit = gstaticCache.get(url);
      if (!hit) {
        const res = await route.fetch();
        hit = { status: res.status(), headers: res.headers(), body: await res.body() };
        if (res.ok()) gstaticCache.set(url, hit);
      }
      await route.fulfill(hit);
    } catch {
      await route.continue().catch(() => undefined);
    }
  });
}
