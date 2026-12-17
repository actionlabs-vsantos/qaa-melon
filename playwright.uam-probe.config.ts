import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

// TEMPORARY: runs only tests/data-setup/uam-probe.ts (UAM first-run discovery, 2026-12-15), never part of the normal runs.
export default defineConfig({
  ...base,
  testDir: './tests/data-setup',
  testMatch: /uam-probe\.ts$/,
  outputDir: 'test-results/uam-probe',
  reporter: [['list']],
  workers: 1,
  timeout: 15 * 60_000,
  use: { ...base.use, trace: 'off' },
  projects: [
    { name: 'setup', testDir: './tests', testMatch: /auth\.setup\.ts/ },
    { name: 'uam-probe', use: { ...devices['Desktop Chrome'], storageState: '.auth/user.json', viewport: { width: 1600, height: 1500 } }, dependencies: ['setup'] },
  ],
});
