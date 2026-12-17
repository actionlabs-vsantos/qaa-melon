import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

// TEMPORARY: runs only tests/data-setup/date-editing-probe.ts (TR-022 / STS-49 discovery), never part of the normal runs.
export default defineConfig({
  ...base,
  testDir: './tests/data-setup',
  testMatch: /date-editing-probe\.ts$/,
  outputDir: 'test-results/date-editing-probe',
  reporter: [['list']],
  workers: 1,
  use: { ...base.use, trace: 'off' },
  projects: [
    { name: 'setup', testDir: './tests', testMatch: /auth\.setup\.ts/ },
    { name: 'date-editing-probe', use: { ...devices['Desktop Chrome'] }, dependencies: ['setup'] },
  ],
});
