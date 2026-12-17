import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

// TEMPORARY: runs only tests/data-setup/numbering-probe.ts (TR-018 discovery), never part of the normal runs.
export default defineConfig({
  ...base,
  testDir: './tests/data-setup',
  testMatch: /numbering-probe\.ts$/,
  outputDir: 'test-results/numbering-probe',
  reporter: [['list']],
  use: { ...base.use, trace: 'off' },
  projects: [
    { name: 'setup', testDir: './tests', testMatch: /auth\.setup\.ts/ },
    { name: 'numbering-probe', use: { ...devices['Desktop Chrome'] }, dependencies: ['setup'] },
  ],
});
