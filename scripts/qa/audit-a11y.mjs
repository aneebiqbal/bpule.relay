import fs from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright'

const base = process.env.BASE || 'http://localhost:3000'
const routes = (process.env.ROUTES || '/dashboard').split(',')
const axeSource = fs.readFileSync(path.join(process.cwd(), 'node_modules/axe-core/axe.min.js'), 'utf8')
const viewports = [
  { name: '1440', width: 1440, height: 900 },
  { name: '390', width: 390, height: 844 },
]

const browser = await chromium.launch()
const context = await browser.newContext({ viewport: viewports[0] })
const page = await context.newPage()
await page.goto(`${base}/login`, { waitUntil: 'networkidle' })
await page.waitForTimeout(1200)
await page.locator('#login-email').fill(process.env.EMAIL || 'owner.audit@local.test')
await page.waitForTimeout(300)
const toggle = page.getByRole('button', { name: 'Use password instead' })
if (await toggle.count()) { await toggle.first().click(); await page.locator('#login-password').waitFor() }
await page.locator('#login-password').fill(process.env.PASSWORD || 'Audit-Owner-1')
await page.waitForTimeout(300)
await page.locator('button.auth-submit').click()
await page.waitForURL((u) => !u.pathname.includes('/login'), { timeout: 60000 })

let failures = 0
for (const vp of viewports) {
  await page.setViewportSize({ width: vp.width, height: vp.height })
  for (const route of routes) {
    await page.goto(`${base}${route}`, { waitUntil: 'domcontentloaded' })
    await page.waitForTimeout(3500)
    await page.addScriptTag({ content: axeSource })
    const violations = await page.evaluate(async () => {
      const r = await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] })
      return r.violations.map((x) => ({ id: x.id, impact: x.impact, nodes: x.nodes.length, help: x.help }))
    })
    const serious = violations.filter((x) => x.impact === 'critical' || x.impact === 'serious')
    failures += serious.length
    console.log(`${vp.name} ${route}: ${violations.length} violations (${serious.length} serious/critical)`)
    for (const item of serious) console.log(`   - ${item.id} [${item.impact}] x${item.nodes} ${item.help}`)
  }
}
await browser.close()
console.log(failures === 0 ? 'A11Y_PASS' : `A11Y_FAIL (${failures})`)
