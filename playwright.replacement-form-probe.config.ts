import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

// TEMPORARY: runs only tests/data-setup/replacement-form-probe.ts (E2E-005 fix, 2026-11-24), never part of the normal runs.
export default defineConfig({
  ...base,
  testDir: './tests/data-setup',
  testMatch: /replacement-form-probe\.ts$/,
  outputDir: 'test-results/replacement-form-probe',
  reporter: [['list']],
  workers: 1,
  use: { ...base.use, trace: 'off' },
  projects: [
    { name: 'setup', testDir: './tests', testMatch: /auth\.setup\.ts/ },
    { name: 'replacement-form-probe', use: { ...devices['Desktop Chrome'] }, dependencies: ['setup'] },
  ],
});
