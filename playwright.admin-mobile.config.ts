import { defineConfig, devices } from '@playwright/test'
import { config as loadDotenv } from 'dotenv'

loadDotenv({ path: '.env.local' })

/** Mobile (iPhone 14, Chromium) acceptance for the Admin Team Command Center. */
export default defineConfig({
  testDir: './e2e',
  testMatch: /admin-team-command.*\.spec\.ts/,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 120_000,
  reporter: [['list']],
  use: {
    baseURL: process.env.E2E_BASE_URL || 'http://localhost:3300',
  },
  projects: [{
    name: 'mobile-iphone',
    use: {
      ...devices['iPhone 14'],
      defaultBrowserType: 'chromium',
    },
  }],
})
