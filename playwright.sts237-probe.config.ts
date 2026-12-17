import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

// TEMPORARY: runs only tests/data-setup/sts237-amendment-form-probe.ts (STS-237 amendment form discovery), never part of the normal runs.
export default defineConfig({
  ...base,
  testDir: './tests/data-setup',
  testMatch: /sts237-amendment-form-probe\.ts$/,
  outputDir: 'test-results/sts237-probe',
  reporter: [['list']],
  workers: 1,
  use: { ...base.use, trace: 'off' },
  projects: [
    { name: 'setup', testDir: './tests', testMatch: /auth\.setup\.ts/ },
    { name: 'sts237-probe', use: { ...devices['Desktop Chrome'] }, dependencies: ['setup'] },
  ],
});
