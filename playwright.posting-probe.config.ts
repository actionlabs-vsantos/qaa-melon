import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

// TEMPORARY: runs only tests/data-setup/posting-probe.ts (TR-013 posting discovery), never part of the normal runs.
export default defineConfig({
  ...base,
  testDir: './tests/data-setup',
  testMatch: /posting-probe\.ts$/,
  outputDir: 'test-results/posting-probe',
  reporter: [['list']],
  workers: 1,
  use: { ...base.use, trace: 'off' },
  projects: [
    { name: 'setup', testDir: './tests', testMatch: /auth\.setup\.ts/ },
    { name: 'posting-probe', use: { ...devices['Desktop Chrome'] }, dependencies: ['setup'] },
  ],
});
