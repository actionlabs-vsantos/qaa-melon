import { Browser, TestInfo } from '@playwright/test';
import { Journey } from './journey';
import { E2e } from './world';

/**
 * Runs one E2E scenario: signs the encoder in, runs the journey's stages, closes the sessions and reports the outcome
 * (see journey.ts). Call it from a test whose title starts with the scenario ID, e.g.
 *   test('E2E-002 New share issuance ...', ({ browser }, testInfo) => runJourney(browser, testInfo, 'E2E-002', async (e, j) => { ... }));
 */
export async function runJourney(browser: Browser, testInfo: TestInfo, id: string, body: (e: E2e, j: Journey) => Promise<void>) {
  const j = new Journey(testInfo, id);
  const e = new E2e(browser, testInfo, j);
  try {
    const startAs = testInfo.annotations.find((a) => a.type === 'start-as')?.description;
    await j.stage(startAs === 'viewer' ? 'Sign in as the Viewer' : 'Sign in as the encoder (User role)', () => e.start());
    await body(e, j);
  } finally {
    await e.close();
  }
  j.finish();
}
