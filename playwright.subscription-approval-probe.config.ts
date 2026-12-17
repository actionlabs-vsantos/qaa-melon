import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

// TEMPORARY: runs only tests/data-setup/subscription-approval-probe.ts (subscription approval flow, Dev 2026-11-26).
export default defineConfig({
  ...base,
  testDir: './tests/data-setup',
  testMatch: /subscription-approval-probe\.ts$/,
  outputDir: 'test-results/subscription-approval-probe',
  reporter: [['list']],
  use: { ...base.use, trace: 'off' },
  projects: [{ name: 'subscription-approval-probe', use: { ...devices['Desktop Chrome'] } }],
});
