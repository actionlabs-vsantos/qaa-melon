import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

// TEMPORARY: runs only tests/data-setup/redemption-report-data.ts (STS-234 own test data), never part of the normal runs.
export default defineConfig({
  ...base,
  testDir: './tests/data-setup',
  testMatch: /redemption-report-data\.ts$/,
  outputDir: 'test-results/redemption-report-data',
  reporter: [['list']],
  workers: 1,
  use: { ...base.use, trace: 'off' },
  projects: [
    { name: 'setup', testDir: './tests', testMatch: /auth\.setup\.ts/ },
    { name: 'redemption-report-data', use: { ...devices['Desktop Chrome'] }, dependencies: ['setup'] },
  ],
});
