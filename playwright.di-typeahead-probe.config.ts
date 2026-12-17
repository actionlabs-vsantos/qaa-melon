import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

// TEMPORARY: runs only tests/data-setup/di-typeahead-probe.ts (E2E fix, 2026-11-23), never part of the normal runs.
export default defineConfig({
  ...base,
  testDir: './tests/data-setup',
  testMatch: /di-typeahead-probe\.ts$/,
  outputDir: 'test-results/di-typeahead-probe',
  reporter: [['list']],
  workers: 1,
  use: { ...base.use, trace: 'off' },
  projects: [
    { name: 'setup', testDir: './tests', testMatch: /auth\.setup\.ts/ },
    { name: 'di-typeahead-probe', use: { ...devices['Desktop Chrome'] }, dependencies: ['setup'] },
  ],
});
