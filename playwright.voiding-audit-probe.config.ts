import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

// TEMPORARY: runs only tests/data-setup/voiding-audit-probe.ts (TR-015 / STS-54 discovery), never part of the normal runs.
export default defineConfig({
  ...base,
  testDir: './tests/data-setup',
  testMatch: /voiding-audit-probe\.ts$/,
  outputDir: 'test-results/voiding-audit-probe',
  reporter: [['list']],
  workers: 1,
  use: { ...base.use, trace: 'off' },
  projects: [
    { name: 'setup', testDir: './tests', testMatch: /auth\.setup\.ts/ },
    { name: 'voiding-audit-probe', use: { ...devices['Desktop Chrome'] }, dependencies: ['setup'] },
  ],
});
