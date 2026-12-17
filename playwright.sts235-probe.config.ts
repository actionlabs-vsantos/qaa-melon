import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

// TEMPORARY: runs only tests/data-setup/sts235-amendment-report.ts (STS-235 discovery + own data), never part of the normal runs.
// Own copy of the User sign-in, so another session's run does not empty it under this one.
process.env.USER_STATE_FILE ||= '.auth/role-user-sts235.json';

export default defineConfig({
  ...base,
  testDir: './tests/data-setup',
  testMatch: /sts235-amendment-report\.ts$/,
  outputDir: 'test-results/sts235-probe',
  reporter: [['list']],
  use: { ...base.use, trace: 'off' },
  projects: [
    { name: 'setup', testDir: './tests', testMatch: /auth\.setup\.ts/ },
    { name: 'sts235-probe', use: { ...devices['Desktop Chrome'], storageState: '.auth/user.json' }, dependencies: ['setup'] },
  ],
});
