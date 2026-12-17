import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

// TEMPORARY: runs only tests/data-setup/sh-search-probe.ts (STS-223 stockholder search), never part of the normal runs.
export default defineConfig({
  ...base,
  testDir: './tests/data-setup',
  testMatch: /sh-search-probe\.ts$/,
  outputDir: 'test-results/sh-search-probe',
  reporter: [['list']],
  use: { ...base.use, trace: 'off' },
  projects: [
    { name: 'setup', testDir: './tests', testMatch: /auth\.setup\.ts/ },
    { name: 'sh-search-probe', use: { ...devices['Desktop Chrome'], channel: process.env.PROBE_CHANNEL || undefined, storageState: '.auth/user.json' }, dependencies: ['setup'] },
  ],
});
