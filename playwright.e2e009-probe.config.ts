import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

// TEMPORARY: runs only tests/data-setup/e2e009-probe.ts (E2E-009 return / reject / SoD discovery), never part of the normal runs.
export default defineConfig({
  ...base,
  testDir: './tests/data-setup',
  testMatch: /e2e009-probe\.ts$/,
  outputDir: 'test-results/e2e009-probe',
  reporter: [['list']],
  workers: 1,
  use: { ...base.use, trace: 'off' },
  projects: [
    { name: 'setup', testDir: './tests', testMatch: /auth\.setup\.ts/ },
    { name: 'e2e009-probe', use: { ...devices['Desktop Chrome'] }, dependencies: ['setup'] },
  ],
});
