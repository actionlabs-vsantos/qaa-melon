import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

// TEMPORARY: runs only tests/data-setup/redemption-data.ts (redemption test data), never part of the normal runs.
export default defineConfig({
  ...base,
  testDir: './tests/data-setup',
  testMatch: /(redemption-(data|probe)|undo-probe)\.ts$/,
  outputDir: 'test-results/redemption-data',
  reporter: [['list']],
  projects: [
    { name: 'setup', testDir: './tests', testMatch: /auth\.setup\.ts/ },
    { name: 'redemption-data', use: { ...devices['Desktop Chrome'] }, dependencies: ['setup'] },
  ],
});
