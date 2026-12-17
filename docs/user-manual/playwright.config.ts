import { defineConfig, devices } from '@playwright/test';
import base from '../../playwright.config';

// User manual screenshots (docs/user-manual). Never part of the normal runs. Run from the repo root:
//   npx playwright test --config docs/user-manual/playwright.config.ts            (all chapters)
//   npx playwright test --config docs/user-manual/playwright.config.ts -g "03"    (one chapter)
// Screenshots go to docs/user-manual/screenshots/, step texts to docs/user-manual/steps/; then build the Word file with
//   node docs/user-manual/build-manual.cjs
export default defineConfig({
  ...base,
  testDir: './capture',
  testMatch: /\.capture\.ts$/,
  outputDir: 'C:/Users/v.santos/AppData/Local/Temp/user-manual/results',
  reporter: [['list']],
  timeout: 30 * 60_000,
  use: { ...base.use, trace: 'off', headless: true, viewport: { width: 1440, height: 900 } },
  projects: [{ name: 'user-manual', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 } }],
});
