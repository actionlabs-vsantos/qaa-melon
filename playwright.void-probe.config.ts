import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

// TEMPORARY: runs only tests/data-setup/void-probe.ts (TR-014 discovery), never part of the normal runs.
export default defineConfig({
  ...base,
  testDir: './tests/data-setup',
  testMatch: /void-(probe|data)\.ts$/,
  outputDir: 'test-results/void-probe',
  reporter: [['list']],
  use: { ...base.use, trace: 'off' },
  projects: [
    { name: 'setup', testDir: './tests', testMatch: /auth\.setup\.ts/ },
    { name: 'void-probe', use: { ...devices['Desktop Chrome'] }, dependencies: ['setup'] },
  ],
});
