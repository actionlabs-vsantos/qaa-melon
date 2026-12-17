import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

// TEMPORARY: runs only tests/data-setup/sec-fields-probe.ts (STS-179 discovery), never part of the normal runs.
export default defineConfig({
  ...base,
  testDir: './tests/data-setup',
  testMatch: /sec-fields-probe\.ts$/,
  outputDir: 'test-results/sec-fields-probe',
  reporter: [['list']],
  use: { ...base.use, trace: 'off' },
  projects: [
    { name: 'setup', testDir: './tests', testMatch: /auth\.setup\.ts/ },
    { name: 'sec-fields-probe', use: { ...devices['Desktop Chrome'] }, dependencies: ['setup'] },
  ],
});
