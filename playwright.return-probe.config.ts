import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

// TEMPORARY: runs only tests/data-setup/return-probe.ts (Return process discovery, 2026-12-09), never part of the normal runs.
export default defineConfig({
  ...base,
  testDir: './tests/data-setup',
  testMatch: /return-probe\.ts$/,
  outputDir: 'test-results/return-probe',
  reporter: [['list']],
  workers: 1,
  use: { ...base.use, trace: 'off' },
  projects: [
    { name: 'setup', testDir: './tests', testMatch: /auth\.setup\.ts/ },
    { name: 'return-probe', use: { ...devices['Desktop Chrome'] }, dependencies: ['setup'] },
  ],
});
