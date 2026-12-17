import { Page } from '@playwright/test';

// Who is signed in on an STS page, as the backend knows it (GET /api/auth/session), and which saved Dev session
// (save-dev-session.ts names) that account belongs to.

export type DevAccountInfo = { name: string; displayName: string; roles: string[] };

/** main = all roles (has ADMIN); +1 = First Level Approver; +2 = Final Level Approver; +3 = Viewer (User-only since 2026-12-09). */
export function sessionNameFor(roles: string[]) {
  if (roles.includes('ADMIN')) return 'main';
  if (roles.includes('T2_APPROVER')) return 'finalApprover';
  if (roles.includes('T1_APPROVER')) return 'firstApprover';
  return 'viewer';
}

/**
 * Reloads the page to catch the app's own authorised API call (its token is encrypted in localStorage), then asks
 * /api/auth/session with that header. Returns undefined when the app made no authorised call in time.
 */
export async function identifyAccount(page: Page, timeout = 30_000): Promise<DevAccountInfo | undefined> {
  const request = page.waitForRequest((r) => !!r.headers().authorization && /\/api\//.test(r.url()), { timeout }).catch(() => undefined);
  await page.reload().catch(() => undefined);
  const r = await request;
  if (!r) return undefined;
  const base = r.url().replace(/\/api\/.*/, '/api');
  const res = await page.request.get(`${base}/auth/session`, { headers: { authorization: r.headers().authorization } });
  if (!res.ok()) return undefined;
  const body = (await res.json()) as { displayName?: string; roleCodes?: string[] };
  const roles = body.roleCodes ?? [];
  return { name: sessionNameFor(roles), displayName: body.displayName ?? '?', roles };
}
