import fs from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright'

const base = 'http://localhost:3000'
const route = process.env.ROUTE || '/team/profiles/fec8abf0-7fb5-4999-87ea-fee805cc8c12'
const browser = await chromium.launch()
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const page = await context.newPage()
await page.goto(`${base}/login`, { waitUntil: 'networkidle' })
await page.waitForTimeout(1200)
await page.locator('#login-email').fill(process.env.EMAIL || 'owner.p2@local.test')
await page.waitForTimeout(300)
const toggle = page.getByRole('button', { name: 'Use password instead' })
if (await toggle.count()) { await toggle.first().click(); await page.locator('#login-password').waitFor() }
await page.locator('#login-password').fill(process.env.PASSWORD || 'Audit-Owner-2')
await page.waitForTimeout(300)
await page.locator('button.auth-submit').click()
await page.waitForURL((u) => !u.pathname.includes('/login'), { timeout: 60000 })
await page.goto(`${base}${route}`, { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(4000)
const axeSource = fs.readFileSync(path.join(process.cwd(), 'node_modules/axe-core/axe.min.js'), 'utf8')
await page.addScriptTag({ content: axeSource })
const result = await page.evaluate(async () => {
  const r = await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] })
  return r.violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => ({
      id: v.id,
      impact: v.impact,
      help: v.help,
      nodes: v.nodes.map((n) => ({ target: n.target, html: n.html.slice(0, 160), summary: n.failureSummary?.slice(0, 200) })),
    }))
})
console.log(JSON.stringify(result, null, 1))
await browser.close()
