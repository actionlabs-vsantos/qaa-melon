import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

// TEMPORARY: runs only tests/data-setup/print-probe.ts (TR-017 printing discovery), never part of the normal runs.
export default defineConfig({
  ...base,
  testDir: './tests/data-setup',
  testMatch: /print-probe\.ts$/,
  outputDir: 'test-results/print-probe',
  reporter: [['list']],
  workers: 1,
  use: { ...base.use, trace: 'off' },
  projects: [
    { name: 'setup', testDir: './tests', testMatch: /auth\.setup\.ts/ },
    { name: 'print-probe', use: { ...devices['Desktop Chrome'] }, dependencies: ['setup'] },
  ],
});
