import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

// TEMPORARY: runs only tests/data-setup/sts31-audit-log-probe.ts (STS-31 own test data), never part of the normal runs.
// No setup project: the probe signs in per role itself, so it does not touch the shared .auth files of other sessions.
export default defineConfig({
  ...base,
  testDir: './tests/data-setup',
  testMatch: /sts31-audit-log-probe\.ts$/,
  outputDir: 'test-results/sts31-probe',
  reporter: [['list']],
  workers: 1,
  use: { ...base.use, trace: 'off' },
  projects: [{ name: 'sts31-probe', use: { ...devices['Desktop Chrome'] } }],
});
