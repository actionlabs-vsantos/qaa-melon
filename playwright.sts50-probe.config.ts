import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

// TEMPORARY: runs only tests/data-setup/sts50-*.ts (STS-50 discovery probe). No setup project: the probe signs in itself.
export default defineConfig({
  ...base,
  testDir: './tests/data-setup',
  testMatch: /sts50-.*\.ts$/,
  outputDir: 'test-results/sts50-probe',
  reporter: [['list']],
  use: { ...base.use, trace: 'off' },
  projects: [{ name: 'sts50-probe', use: { ...devices['Desktop Chrome'] } }],
});
