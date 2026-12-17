import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

// TEMPORARY: runs only tests/data-setup/replacement-report-stocktype-example.ts (bug ticket example data), never part of the normal runs.
export default defineConfig({
  ...base,
  testDir: './tests/data-setup',
  testMatch: /replacement-report-stocktype-(example|check)\.ts$/,
  outputDir: 'test-results/replacement-report-stocktype-example',
  reporter: [['list']],
  workers: 1,
  use: { ...base.use, trace: 'off' },
  projects: [
    { name: 'setup', testDir: './tests', testMatch: /auth\.setup\.ts/ },
    { name: 'replacement-report-stocktype-example', use: { ...devices['Desktop Chrome'] }, dependencies: ['setup'] },
  ],
});
