import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

// TEMPORARY: runs only tests/data-setup/redesign-probe.ts (Dev form redesign of 2026-11-24). The probe signs in itself.
export default defineConfig({
  ...base,
  testDir: './tests/data-setup',
  testMatch: /redesign-probe\.ts$/,
  outputDir: 'test-results/redesign-probe',
  reporter: [['list']],
  use: { ...base.use, trace: 'off' },
  projects: [{ name: 'redesign-probe', use: { ...devices['Desktop Chrome'] } }],
});
