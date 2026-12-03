import { defineConfig, devices } from '@playwright/test'
import { config as loadDotenv } from 'dotenv'

loadDotenv({ path: '.env.local' })

/**
 * Relay V7 dashboard certification — one login per role via globalSetup + storageState.
 *
 *   E2E_BASE_URL=http://127.0.0.1:3002 npx playwright test -c playwright.v7.config.ts
 *
 * Use HTTPS for local dev when session cookies require it (see prospect-v3 config notes).
 */
const BASE = process.env.E2E_BASE_URL || 'http://127.0.0.1:3002'

export default defineConfig({
  testDir: './e2e',
  testMatch: /v7-dashboard-journeys\.spec\.ts/,
  globalSetup: process.env.SKIP_V7_GLOBAL_SETUP ? undefined : './e2e/v7-global-setup.ts',
  fullyParallel: false,
  forbidOnly: true,
  retries: 1,
  workers: 1,
  reporter: [['list']],
  timeout: 60_000,
  use: {
    baseURL: BASE,
    ignoreHTTPSErrors: true,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    actionTimeout: 20_000,
    navigationTimeout: 45_000,
  },
  projects: [
    {
      name: 'admin-desktop',
      grep: /V7 Admin Dashboard/,
      use: {
        ...devices['Desktop Chrome'],
        storageState: './e2e/.auth/admin.json',
      },
    },
    {
      name: 'rep-desktop',
      grep: /V7 Rep Dashboard/,
      use: {
        ...devices['Desktop Chrome'],
        storageState: './e2e/.auth/rep.json',
      },
    },
    {
      name: 'admin-mobile',
      grep: /V7 Admin Mobile/,
      use: {
        ...devices['Pixel 5'],
        storageState: './e2e/.auth/admin.json',
      },
    },
  ],
})