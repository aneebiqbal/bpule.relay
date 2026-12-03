import { chromium } from 'playwright'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * One authentication per role for Relay V7 dashboard journeys.
 * Uses fill() (not pressSequentially) — matches the working local Better Auth path.
 */
const BASE = (process.env.E2E_BASE_URL || 'http://127.0.0.1:3002').replace(/\/$/, '')
const OUT_DIR = join(process.cwd(), 'e2e/.auth')
const USERS = [
  { role: 'admin', email: 'hassan@scout.dev' },
  { role: 'rep', email: 'madiha@scout.dev' },
]
const PASSWORD = 'scout-dev-password'
const BETWEEN_ROLES_MS = 3_000

async function signIn(role: string, email: string): Promise<string | null> {
  const browser = await chromium.launch()
  try {
    const context = await browser.newContext({ ignoreHTTPSErrors: true, baseURL: BASE })
    const page = await context.newPage()
    await page.goto('/login', { waitUntil: 'networkidle' })
    if (!page.url().includes('/login')) {
      return JSON.stringify(await context.storageState())
    }

    await page.locator('#login-email').fill(email)
    await page.locator('#login-password').fill(PASSWORD)
    await page.locator('button:has-text("Sign in with password")').click()

    await Promise.race([
      page.waitForURL((url) => !url.pathname.includes('/login'), { timeout: 45_000 }),
      page.locator('[role="alert"]').first().waitFor({ state: 'visible', timeout: 45_000 }),
    ]).catch(() => undefined)

    if (page.url().includes('/login')) {
      const alertText = await page.locator('[role="alert"]').first().innerText().catch(() => '')
      if (/could not sign you in|too many|rate limit|try again/i.test(alertText)) {
        console.warn(`[v7-setup] ${role}: rate-limited, waiting 50s`)
        await page.waitForTimeout(50_000)
        await page.locator('#login-email').fill(email)
        await page.locator('#login-password').fill(PASSWORD)
        await page.locator('button:has-text("Sign in with password")').click()
        await page.waitForURL((url) => !url.pathname.includes('/login'), { timeout: 45_000 }).catch(() => undefined)
      }
    }

    if (page.url().includes('/onboarding')) {
      await page.request
        .post('/api/onboarding', {
          data: {
            quiz: {
              contractions: 'sometimes',
              formality: 3,
              sentenceLength: 'medium',
              punctuation: 'standard',
              openers: 'statement',
              emoji: 'none',
              greeting: 'Hey',
              signOff: 'Best',
              neverWords: '',
              preferredWords: '',
            },
            samples: 'v7 dashboard seed',
          },
          failOnStatusCode: false,
        })
        .catch(() => undefined)
      await page.goto('/dashboard', { waitUntil: 'domcontentloaded' })
    }

    if (page.url().includes('/login')) {
      console.error(`[v7-setup] ${role}: still on login (${page.url()})`)
      return null
    }

    for (let attempt = 0; attempt < 20; attempt += 1) {
      const status = await page.request.get('/api/me/status', { failOnStatusCode: false }).catch(() => null)
      if (status?.ok()) break
      await page.waitForTimeout(250)
    }

    return JSON.stringify(await context.storageState())
  } catch (err) {
    console.error(`[v7-setup] ${role} sign-in failed: ${(err as Error).message?.slice(0, 240)}`)
    return null
  } finally {
    await browser.close()
  }
}

export default async function globalSetup() {
  mkdirSync(OUT_DIR, { recursive: true })
  for (let i = 0; i < USERS.length; i++) {
    if (i > 0) await new Promise((r) => setTimeout(r, BETWEEN_ROLES_MS))
    const user = USERS[i]!
    const state = await signIn(user.role, user.email)
    const file = join(OUT_DIR, `${user.role}.json`)
    writeFileSync(file, state ?? '{}')
    console.log(`[v7-setup] ${user.role}: ${state ? 'ok' : 'FAILED'} -> ${file}`)
  }
}
