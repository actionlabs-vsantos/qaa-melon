import { defineConfig, devices } from '@playwright/test';
import dotenv from 'dotenv';
import { applyTestData } from './tests/helpers/testDataTab';

dotenv.config();
// Environment links and accounts come from the dashboard's Test data tab; .env fills in whatever the tab does not have.
applyTestData();

export const STORAGE_STATE = '.auth/user.json';

export default defineConfig({
  testDir: './tests',
  // Dashboard runs get their own folder: Playwright wipes outputDir at the start of every run, so a second run
  // (e.g. from a terminal) would otherwise delete the trace/screenshot files of a run still in progress (ENOENT).
  outputDir: process.env.PW_OUTPUT_DIR || 'test-results',
  fullyParallel: false,
  workers: 1, // one test at a time, one browser at a time
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 10_000 },
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: process.env.BASE_URL,
    headless: process.env.HEADLESS === 'true',
    actionTimeout: 15_000,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    // Use the Windows resolver: 2026-11-06 Chromium's own DNS client could not resolve www.gstatic.com on the office
    // network / VPN (ERR_ADDRESS_INVALID), so Flutter's CanvasKit did not load and the app stayed blank.
    launchOptions: { args: ['--disable-features=AsyncDns'] },
  },
  projects: [
    { name: 'setup', testMatch: /auth\.setup\.ts/ },
    {
      name: 'chromium',
      testIgnore: /[\\/](e2e|sanity|uam)[\\/]/,
      use: { ...devices['Desktop Chrome'], storageState: STORAGE_STATE },
      dependencies: ['setup'],
    },
    // E2E scenarios (dashboard E2E tab, E2E-001...): long journeys that sign in as each role themselves. Run them from the
    // E2E tab or with: npx playwright test --project=e2e -g "E2E-002"
    {
      name: 'e2e',
      testMatch: /[\\/]e2e[\\/].*\.spec\.ts$/,
      timeout: 60 * 60_000,
      use: { ...devices['Desktop Chrome'], storageState: STORAGE_STATE },
      dependencies: ['setup'],
    },
    // Sanity scenarios (dashboard Sanity tab, SAN-001...): the short after-deployment check, built on the E2E framework.
    // Run them from the Sanity tab or with: npx playwright test --project=sanity -g "SAN-003"
    {
      name: 'sanity',
      testMatch: /[\\/]sanity[\\/].*\.spec\.ts$/,
      timeout: 20 * 60_000,
      use: { ...devices['Desktop Chrome'], storageState: STORAGE_STATE },
      dependencies: ['setup'],
    },
    // User Access Management cases (dashboard 🔐 Access tab, UAM-001...): role rights checked on the probe account (Viewer
    // test account), whose roles are changed per case and always put back. Run them from the Access tab or with:
    // npx playwright test --project=uam -g "UAM-090"
    {
      name: 'uam',
      testMatch: /[\\/]uam[\\/].*\.spec\.ts$/,
      timeout: 15 * 60_000,
      use: { ...devices['Desktop Chrome'], storageState: STORAGE_STATE },
      dependencies: ['setup'],
    },
    // The same Sanity scenarios against PRODUCTION (command line only: npx playwright test --project=sanity-prod). No
    // sign-in setup: it loads the sessions saved in .auth/prod/ (open-sts-prod-chrome.bat). Sanity never writes data there:
    // visual checks and typing only, and every write request is blocked (tests/sanity/visual.ts).
    {
      name: 'sanity-prod',
      testMatch: /[\\/]sanity[\\/].*\.spec\.ts$/,
      timeout: 10 * 60_000,
      use: { ...devices['Desktop Chrome'], baseURL: process.env.PROD_BASE_URL || 'https://sts.aboitizpower.com', storageState: undefined },
    },
  ],
});
