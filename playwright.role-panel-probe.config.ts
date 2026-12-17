import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

// TEMPORARY: runs only tests/data-setup/role-panel-probe.ts (Add role panel structure, Dev 2026-11-27).
export default defineConfig({
  ...base,
  testDir: './tests/data-setup',
  testMatch: /role-panel-probe\.ts$/,
  outputDir: 'test-results/role-panel-probe',
  reporter: [['list']],
  use: { ...base.use, trace: 'off', storageState: '.auth/user.json' },
  projects: [{ name: 'role-panel-probe', use: { ...devices['Desktop Chrome'], storageState: '.auth/user.json' } }],
});
