import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

// TEMPORARY: runs only tests/data-setup/subscription-form-probe.ts (E2E-003, Dev 2026-11-25). The probe signs in itself.
export default defineConfig({
  ...base,
  testDir: './tests/data-setup',
  testMatch: /subscription-form-probe\.ts$/,
  outputDir: 'test-results/subscription-form-probe',
  reporter: [['list']],
  use: { ...base.use, trace: 'off' },
  projects: [{ name: 'subscription-form-probe', use: { ...devices['Desktop Chrome'] } }],
});
