import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

// TEMPORARY: runs only tests/data-setup/sts51-*.ts (STS-51 discovery probe). No setup project: the probe signs in itself.
export default defineConfig({
  ...base,
  testDir: './tests/data-setup',
  testMatch: /sts51-.*\.ts$/,
  outputDir: 'test-results/sts51-probe',
  reporter: [['list']],
  use: { ...base.use, trace: 'off' },
  projects: [{ name: 'sts51-probe', use: { ...devices['Desktop Chrome'] } }],
});
