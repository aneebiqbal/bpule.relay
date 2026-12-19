import { chromium, devices } from '@playwright/test'

const BASE = process.env.JOURNEY_BASE_URL || 'http://localhost:3231'
const browser = await chromium.launch({ headless: true })

function report(label, ok, detail = '') {
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`)
  if (!ok) process.exitCode = 1
}

// ── Desktop + SEO ────────────────────────────────────────────────────────
const desktop = await browser.newContext({ baseURL: BASE })
const dpage = await desktop.newPage()
await dpage.goto('/', { waitUntil: 'domcontentloaded' })
await dpage.waitForLoadState('networkidle')
const title = await dpage.title()
const canonical = await dpage.locator('link[rel="canonical"]').getAttribute('href')
const h1Count = await dpage.locator('h1').count()
const jsonLd = await dpage.locator('script[type="application/ld+json"]').count()
report('landing title', /Relay/.test(title), title)
report('canonical URL', /^https:\/\/relay\.bpulse\.dev\/?$/.test(canonical ?? ''), String(canonical))
report('single h1', h1Count === 1, `h1=${h1Count}`)
report('structured data present', jsonLd > 0, `json-ld blocks=${jsonLd}`)
const dOverflow = await dpage.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
report('desktop no horizontal overflow', dOverflow <= 1, `overflow=${dOverflow}px`)

// ── Mobile ───────────────────────────────────────────────────────────────
const mobile = await browser.newContext({ ...devices['iPhone 14'], baseURL: BASE })
const mpage = await mobile.newPage()
await mpage.goto('/', { waitUntil: 'domcontentloaded' })
await mpage.waitForLoadState('networkidle')
const mOverflow = await mpage.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
report('mobile no horizontal overflow', mOverflow <= 1, `overflow=${mOverflow}px`)
const ctaCount = await mpage.locator('a[href="/signup"]').count()
report('mobile conversion action present', ctaCount > 0, `${ctaCount} signup link(s)`)

// ── Reduced motion ───────────────────────────────────────────────────────
const reduced = await browser.newContext({ baseURL: BASE, reducedMotion: 'reduce' })
const rpage = await reduced.newPage()
await rpage.goto('/', { waitUntil: 'domcontentloaded' })
const reducedReady = await rpage.locator('h1').first().isVisible().catch(() => false)
report('reduced-motion render', reducedReady)

// ── Accessibility basics ─────────────────────────────────────────────────
const images = dpage.locator('img')
const imageCount = await images.count()
let missingAlt = 0
for (let i = 0; i < imageCount; i += 1) {
  const alt = await images.nth(i).getAttribute('alt')
  if (alt === null) missingAlt += 1
}
report('images carry alt', missingAlt === 0, `${imageCount} img, ${missingAlt} without alt`)
report('metadata description', (await dpage.locator('meta[name="description"]').count()) > 0)

await browser.close()
console.log(process.exitCode ? '\nLANDING CHECKS: FAIL' : '\nLANDING CHECKS: PASS')
