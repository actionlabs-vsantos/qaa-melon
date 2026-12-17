import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

// TEMPORARY: runs only tests/data-setup/transfer-form-probe.ts (E2E-004 fix, 2026-11-24), never part of the normal runs.
export default defineConfig({
  ...base,
  testDir: './tests/data-setup',
  testMatch: /transfer-(form|report)-probe\.ts$/,
  outputDir: 'test-results/transfer-form-probe',
  reporter: [['list']],
  workers: 1,
  use: { ...base.use, trace: 'off' },
  projects: [
    { name: 'setup', testDir: './tests', testMatch: /auth\.setup\.ts/ },
    { name: 'transfer-form-probe', use: { ...devices['Desktop Chrome'] }, dependencies: ['setup'] },
  ],
});
