import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

// TEMPORARY: runs only tests/data-setup/replacement-probe.ts (TR-004 replacement discovery), never part of the normal runs.
export default defineConfig({
  ...base,
  testDir: './tests/data-setup',
  testMatch: /replacement-probe\.ts$/,
  outputDir: 'test-results/replacement-probe',
  reporter: [['list']],
  workers: 1,
  use: { ...base.use, trace: 'off' },
  projects: [
    { name: 'setup', testDir: './tests', testMatch: /auth\.setup\.ts/ },
    { name: 'replacement-probe', use: { ...devices['Desktop Chrome'] }, dependencies: ['setup'] },
  ],
});
