import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

// TEMPORARY: runs only tests/data-setup/replacement-format-probe.ts (STS-32 discovery), never part of the normal runs.
// No setup project: it reuses the saved User session, so it does not sign in again while another run is active.
export default defineConfig({
  ...base,
  testDir: './tests/data-setup',
  testMatch: /replacement-format-probe\.ts$/,
  outputDir: 'test-results/replacement-format-probe',
  reporter: [['list']],
  workers: 1,
  use: { ...base.use, trace: 'off' },
  projects: [{ name: 'replacement-format-probe', use: { ...devices['Desktop Chrome'] } }],
});
