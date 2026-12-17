import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

// TEMPORARY: runs only tests/data-setup/print-transaction-probe.ts (STS-212 discovery), never part of the normal runs.
export default defineConfig({
  ...base,
  testDir: './tests/data-setup',
  testMatch: /print-transaction-probe\.ts$/,
  outputDir: 'test-results/print-transaction-probe',
  reporter: [['list']],
  workers: 1,
  use: { ...base.use, trace: 'off', acceptDownloads: true },
  projects: [
    { name: 'setup', testDir: './tests', testMatch: /auth\.setup\.ts/ },
    { name: 'print-transaction-probe', use: { ...devices['Desktop Chrome'] }, dependencies: ['setup'] },
  ],
});
