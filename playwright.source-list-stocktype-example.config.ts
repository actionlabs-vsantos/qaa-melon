import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

// TEMPORARY: runs only tests/data-setup/source-list-stocktype-example.ts (bug ticket example data, creates a new company)
// and source-list-stocktype-check.ts (read-only); pass the file name to run just one. Never part of the normal runs.
export default defineConfig({
  ...base,
  testDir: './tests/data-setup',
  testMatch: /source-list-stocktype-(example|check)\.ts$/,
  outputDir: 'test-results/source-list-stocktype-example',
  reporter: [['list']],
  workers: 1,
  use: { ...base.use, trace: 'off' },
  projects: [
    { name: 'setup', testDir: './tests', testMatch: /auth\.setup\.ts/ },
    { name: 'source-list-stocktype-example', use: { ...devices['Desktop Chrome'] }, dependencies: ['setup'] },
  ],
});
