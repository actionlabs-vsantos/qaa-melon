import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

// TEMPORARY: runs only tests/data-setup/amendment-probe.ts (STS-34 amendment discovery), never part of the normal runs.
export default defineConfig({
  ...base,
  testDir: './tests/data-setup',
  testMatch: /amendment-probe\.ts$/,
  outputDir: 'test-results/amendment-probe',
  reporter: [['list']],
  workers: 1,
  use: { ...base.use, trace: 'off' },
  projects: [
    { name: 'setup', testDir: './tests', testMatch: /auth\.setup\.ts/ },
    { name: 'amendment-probe', use: { ...devices['Desktop Chrome'] }, dependencies: ['setup'] },
  ],
});
