import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

// TEMPORARY: runs only tests/data-setup/tagging-probe.ts (STS-30 discovery), never part of the normal runs.
export default defineConfig({
  ...base,
  testDir: './tests/data-setup',
  testMatch: /tagging-probe\.ts$/,
  outputDir: 'test-results/tagging-probe',
  reporter: [['list']],
  use: { ...base.use, trace: 'off' },
  projects: [
    { name: 'setup', testDir: './tests', testMatch: /auth\.setup\.ts/ },
    { name: 'tagging-probe', use: { ...devices['Desktop Chrome'] }, dependencies: ['setup'] },
  ],
});
