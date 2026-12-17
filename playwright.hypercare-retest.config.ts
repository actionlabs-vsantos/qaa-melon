import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

// TEMPORARY: runs only tests/data-setup/hypercare-retest.ts (Hypercare For QA Testing retest, 2026-12-15), never part of the normal runs.
export default defineConfig({
  ...base,
  testDir: './tests/data-setup',
  testMatch: /hypercare-retest\.ts$/,
  outputDir: 'C:/Users/v.santos/AppData/Local/Temp/hypercare-retest/results',
  reporter: [['list']],
  workers: 1,
  use: { ...base.use, trace: 'off', headless: true },
  projects: [{ name: 'hypercare-retest', use: { ...devices['Desktop Chrome'], storageState: '.auth/user.json' } }],
});
