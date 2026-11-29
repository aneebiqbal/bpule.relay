import { defineConfig, devices } from '@playwright/test'
import { config as loadDotenv } from 'dotenv'

loadDotenv({ path: '.env.local' })

/**
 * Authenticated acceptance run against the disposable staging database.
 * Requires the dev server on E2E_BASE_URL and staging users provisioned by
 * scripts/qa/staging-workspace.ts.
 */
export default defineConfig({
  testDir: './tests/browser',
  testMatch: /studio-v3-acceptance\.spec\.ts/,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 240_000,
  expect: { timeout: 30_000 },
  reporter: [['list']],
  outputDir: 'qa-artifacts/playwright-staging',
  use: {
    baseURL: process.env.E2E_BASE_URL || 'http://localhost:3300',
    ignoreHTTPSErrors: true,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'desktop-chrome', use: { ...devices['Desktop Chrome'] } }],
})
