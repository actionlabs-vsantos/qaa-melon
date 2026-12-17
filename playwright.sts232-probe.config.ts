import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

// TEMPORARY: runs only tests/data-setup/sts232-replacement-report-probe.ts (STS-232 own test data), never part of the normal runs.
export default defineConfig({
  ...base,
  testDir: './tests/data-setup',
  testMatch: /sts232-replacement-report-probe\.ts$/,
  outputDir: 'test-results/sts232-probe',
  reporter: [['list']],
  workers: 1,
  use: { ...base.use, trace: 'off' },
  projects: [
    { name: 'setup', testDir: './tests', testMatch: /auth\.setup\.ts/ },
    { name: 'sts232-probe', use: { ...devices['Desktop Chrome'] }, dependencies: ['setup'] },
  ],
});
