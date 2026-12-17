import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

// TEMPORARY: runs only tests/data-setup/transfer-probe.ts (TR-003 / STS-28 discovery), never part of the normal runs.
// Own output folder so it does not clash with other probe runs.
export default defineConfig({
  ...base,
  testDir: './tests/data-setup',
  testMatch: /transfer-probe\.ts$/,
  outputDir: 'test-results/transfer-probe',
  reporter: [['list']],
  use: { ...base.use, trace: 'off' },
  projects: [
    { name: 'setup', testDir: './tests', testMatch: /auth\.setup\.ts/ },
    { name: 'transfer-probe', use: { ...devices['Desktop Chrome'] }, dependencies: ['setup'] },
  ],
});
