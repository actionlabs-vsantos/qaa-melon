import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

// TEMPORARY: runs only tests/data-setup/enhancement-probe.ts (Enhancement tickets discovery, 2026-12-09), never part of the normal runs.
export default defineConfig({
  ...base,
  testDir: './tests/data-setup',
  testMatch: /enhancement-probe\.ts$/,
  outputDir: 'C:/Users/v.santos/AppData/Local/Temp/enh-probe/results',
  reporter: [['list']],
  use: { ...base.use, trace: 'off', headless: true },
  projects: [{ name: 'enhancement-probe', use: { ...devices['Desktop Chrome'], storageState: '.auth/user.json' } }],
});
