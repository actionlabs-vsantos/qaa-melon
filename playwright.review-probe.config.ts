import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

// TEMPORARY: runs only tests/data-setup/review-probe.ts (SL-007 / STS-40 review discovery), never part of the normal runs.
export default defineConfig({
  ...base,
  testDir: './tests/data-setup',
  testMatch: /review-probe\.ts$/,
  outputDir: 'test-results/review-probe',
  reporter: [['list']],
  workers: 1,
  use: { ...base.use, trace: 'off' },
  projects: [
    { name: 'setup', testDir: './tests', testMatch: /auth\.setup\.ts/ },
    { name: 'review-probe', use: { ...devices['Desktop Chrome'] }, dependencies: ['setup'] },
  ],
});
