import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

// TEMPORARY: runs only tests/data-setup/issuance-validation-probe.ts (STS-41 discovery), never part of the normal runs.
export default defineConfig({
  ...base,
  testDir: './tests/data-setup',
  testMatch: /issuance-validation-probe\.ts$/,
  outputDir: 'test-results/issuance-validation-probe',
  reporter: [['list']],
  workers: 1,
  use: { ...base.use, trace: 'off' },
  projects: [
    { name: 'setup', testDir: './tests', testMatch: /auth\.setup\.ts/ },
    { name: 'issuance-validation-probe', use: { ...devices['Desktop Chrome'] }, dependencies: ['setup'] },
  ],
});
