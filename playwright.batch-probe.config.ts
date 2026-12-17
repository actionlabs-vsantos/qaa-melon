import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

// TEMPORARY: runs only tests/data-setup/batch-probe.ts (TR-011 batch posting discovery), never part of the normal runs.
export default defineConfig({
  ...base,
  testDir: './tests/data-setup',
  testMatch: /batch-probe\.ts$/,
  outputDir: 'test-results/batch-probe',
  reporter: [['list']],
  workers: 1,
  use: { ...base.use, trace: 'off' },
  projects: [
    { name: 'setup', testDir: './tests', testMatch: /auth\.setup\.ts/, grep: /User role/ },
    { name: 'batch-probe', use: { ...devices['Desktop Chrome'] }, dependencies: ['setup'] },
  ],
});
