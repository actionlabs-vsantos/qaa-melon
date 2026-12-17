import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

// TEMPORARY: runs only tests/data-setup/reprint-probe.ts (TR-021 reprinting discovery), never part of the normal runs.
export default defineConfig({
  ...base,
  testDir: './tests/data-setup',
  testMatch: /reprint-probe\.ts$/,
  outputDir: 'test-results/reprint-probe',
  reporter: [['list']],
  workers: 1,
  use: { ...base.use, trace: 'off' },
  projects: [
    { name: 'setup', testDir: './tests', testMatch: /auth\.setup\.ts/ },
    { name: 'reprint-probe', use: { ...devices['Desktop Chrome'] }, dependencies: ['setup'] },
  ],
});
