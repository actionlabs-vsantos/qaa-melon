import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

// TEMPORARY: runs only tests/data-setup/sts286-amendment-history-probe.ts (STS-286 discovery). No setup project: the probe
// signs in by itself, so it leaves the shared .auth files alone.
export default defineConfig({
  ...base,
  testDir: './tests/data-setup',
  testMatch: /sts286-amendment-history-probe\.ts$/,
  outputDir: 'test-results/sts286-probe',
  reporter: [['list']],
  workers: 1,
  use: { ...base.use, trace: 'off' },
  projects: [{ name: 'sts286-probe', use: { ...devices['Desktop Chrome'] } }],
});
