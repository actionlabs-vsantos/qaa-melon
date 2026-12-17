import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

// TEMPORARY: runs only tests/data-setup/stockholding-replacement-example.ts (bug ticket example data), never part of the normal runs.
export default defineConfig({
  ...base,
  testDir: './tests/data-setup',
  testMatch: /stockholding-replacement-example\.ts$/,
  outputDir: 'test-results/stockholding-replacement-example',
  reporter: [['list']],
  workers: 1,
  use: { ...base.use, trace: 'off' },
  projects: [
    { name: 'setup', testDir: './tests', testMatch: /auth\.setup\.ts/ },
    { name: 'stockholding-replacement-example', use: { ...devices['Desktop Chrome'] }, dependencies: ['setup'] },
  ],
});
