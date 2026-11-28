import { defineConfig, devices } from '@playwright/test'
import { config as loadDotenv } from 'dotenv'

loadDotenv({ path: '.env.local' })

/** Mobile acceptance (iPhone 14) against the disposable staging database. */
export default defineConfig({
  testDir: './tests/browser',
  testMatch: /studio-v3-mobile\.spec\.ts/,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 240_000,
  reporter: [['list']],
  outputDir: 'qa-artifacts/playwright-staging-mobile',
  use: {
    baseURL: process.env.E2E_BASE_URL || 'http://localhost:3300',
  },
  // Chromium with a phone viewport/touch: WebKit is not installed here, and the
  // layout under test is the same responsive CSS.
  projects: [{
    name: 'mobile-iphone',
    use: {
      ...devices['iPhone 14'],
      defaultBrowserType: 'chromium',
    },
  }],
})
