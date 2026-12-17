import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

// TEMPORARY: runs only tests/data-setup/undo-probe.ts (TR-016 / STS-45 discovery), never part of the normal runs.
// Own output folder so it does not clash with other probe runs (playwright.redemption-data.config.ts).
export default defineConfig({
  ...base,
  testDir: './tests/data-setup',
  testMatch: /undo-probe\.ts$/,
  outputDir: 'test-results/undo-probe',
  reporter: [['list']],
  projects: [
    { name: 'setup', testDir: './tests', testMatch: /auth\.setup\.ts/ },
    { name: 'undo-probe', use: { ...devices['Desktop Chrome'] }, dependencies: ['setup'] },
  ],
});
