import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

// TEMPORARY: runs only tests/data-setup/approval-status-probe.ts (TR-012 approval status discovery), never part of the normal runs.
export default defineConfig({
  ...base,
  testDir: './tests/data-setup',
  testMatch: /approval-status-probe\.ts$/,
  outputDir: 'test-results/approval-status-probe',
  reporter: [['list']],
  workers: 1,
  use: { ...base.use, trace: 'off' },
  projects: [
    { name: 'setup', testDir: './tests', testMatch: /auth\.setup\.ts/, grep: /User role/ },
    { name: 'approval-status-probe', use: { ...devices['Desktop Chrome'] }, dependencies: ['setup'] },
  ],
});
