import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

// TEMPORARY: runs only tests/data-setup/cert-numbering-example.ts (bug ticket example data), never part of the normal runs.
export default defineConfig({
  ...base,
  testDir: './tests/data-setup',
  testMatch: /(cert-numbering-example|company-typeahead-probe)\.ts$/,
  outputDir: 'test-results/cert-numbering-example',
  reporter: [['list']],
  workers: 1,
  use: { ...base.use, trace: 'off' },
  projects: [
    { name: 'setup', testDir: './tests', testMatch: /auth\.setup\.ts/ },
    { name: 'cert-numbering-example', use: { ...devices['Desktop Chrome'] }, dependencies: ['setup'] },
  ],
});
