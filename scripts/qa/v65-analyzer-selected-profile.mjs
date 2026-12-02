#!/usr/bin/env node
/**
 * RELAY V6.5 — Analyzer uses the SELECTED profile (P0).
 *
 *   RELAY_STAGING_DATABASE_URL='postgres://mac@127.0.0.1:5433/relay_browser_qa' \
 *     node scripts/qa/analyzer-fixtures.mjs
 *   QA_DATABASE_URL='postgres://mac@127.0.0.1:5433/relay_browser_qa' \
 *     node scripts/qa/v65-analyzer-selected-profile.mjs [base] [shotsDir]
 *
 * Real server routes, real Better Auth sessions, disposable database only.
 */
import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'

const base = process.argv[2] ?? 'http://localhost:3211'
const shots = process.argv[3] ?? 'docs/qa-shots'
mkdirSync(shots, { recursive: true })

const PASSWORD = 'staging-password-1'
const ANEEB = '10000000-4000-8000-0000-000000000001'
const FIZA = '10000000-4000-8000-0000-000000000002'
const EMPTY = '10000000-4000-8000-0000-000000000003'
const ID_ANEEB = '10000000-4000-8000-0000-000000000011'
const ID_FIZA = '10000000-4000-8000-0000-000000000012'
const ID_EMPTY = '10000000-4000-8000-0000-000000000013'
const ORG_B_PROFILE = '0d000000-4000-8000-0000-000000000020'

const PASTE = `Tara Ahmed
CTO at Northwind Retail
About
Northwind Retail is rebuilding its storefront on React and Node.js with a PostgreSQL backend. We are looking for an external team to own the front end and the API.
Experience
CTO, Northwind Retail
Previously engineering lead at a logistics scale-up.`

const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok })
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`)
}

const browser = await chromium.launch()

async function signIn(email) {
  const ctx = await browser.newContext()
  const page = await ctx.newPage()
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    await page.goto(`${base}/login`, { waitUntil: 'domcontentloaded' })
    await page.locator('#login-email').fill(email)
    await page.locator('#login-password').fill(PASSWORD)
    await page.locator('button.auth-submit').click()
    try {
      await page.waitForURL((url) => !url.pathname.includes('/login'), { timeout: 30_000 })
      return { ctx, page }
    } catch {
      if (attempt === 2) {
        const body = await page.locator('body').innerText().catch(() => '')
        throw new Error(`sign-in failed for ${email} at ${page.url()}: ${body.slice(0, 200)}`)
      }
    }
  }
  throw new Error(`sign-in failed for ${email}`)
}

/** POST the analyze route and decode the SSE stream (the real endpoint). */
function analyzeRaw(page, profileId, identityId) {
  return page.evaluate(
    async ({ rawText, profileId, identityId }) => {
      const res = await fetch('/api/prospect/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rawText,
          profileId,
          revenueIdentityId: identityId,
          forceReanalyze: true,
        }),
      })
      const text = await res.text()
      const contentType = res.headers.get('content-type') ?? ''
      // A rejected identity is answered as JSON before the stream opens; a
      // selection failure inside the pipeline is an SSE error event.
      if (!contentType.includes('text/event-stream')) {
        let body = null
        try {
          body = JSON.parse(text)
        } catch {}
        return { status: res.status, done: null, error: body?.error ?? null, body }
      }
      let done = null
      let error = null
      for (const line of text.split('\n')) {
        if (!line.startsWith('data: ')) continue
        const payload = JSON.parse(line.slice(6))
        if (payload.type === 'done') done = payload
        if (payload.type === 'error') error = payload.message
      }
      return { status: res.status, done, error }
    },
    { rawText: PASTE, profileId, identityId },
  )
}

const shot = async (page, name) => {
  await page.screenshot({ path: `${shots}/${name}`, fullPage: false })
}

const optionLabels = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('#prospect-sender option')].map((option) => ({
      value: option.value,
      label: option.textContent.trim(),
    })),
  )

try {
  const admin = await signIn('admin.stg@org-a.test')
  check('admin signs in', !admin.page.url().includes('/login'), admin.page.url())

  await admin.page.goto(`${base}/prospect`, { waitUntil: 'domcontentloaded' })
  await admin.page.waitForTimeout(2500)

  // 1. Two organisation profiles are offered, and both are eligible.
  const options = await optionLabels(admin.page)
  const labels = options.map((option) => option.label)
  check('the Analyzer offers Aneeb and Fiza', labels.includes('Aneeb') && labels.includes('Fiza'), JSON.stringify(labels))
  const aneebOption = options.find((option) => option.label === 'Aneeb')
  check('Aneeb carries its canonical profile id', aneebOption?.value === ANEEB, aneebOption?.value ?? 'missing')
  await shot(admin.page, 'analyzer-01-selector.png')

  // 2-4. Select Aneeb and analyze through the real UI.
  // The id `prospect-sender` is also on the "Sender match" heading, so scope
  // every selector read to the <select> itself.
  await admin.page.selectOption('select#prospect-sender', ANEEB)
  await admin.page.waitForTimeout(300)
  const summary = await admin.page.locator('p', { hasText: 'Prospecting as' }).first().innerText().catch(() => '')
  check('the selected-profile summary names Aneeb before analysis', summary.includes('Aneeb'), summary.replace(/\n/g, ' '))

  await admin.page.fill('#prospect-source', PASTE)
  await admin.page.getByRole('button', { name: /^(Analyze|Re-analyze)$/ }).click()
  await admin.page.waitForSelector('text=Analyzed using:', { timeout: 120_000 })
  const usedAneeb = await admin.page.locator('p', { hasText: 'Analyzed using:' }).first().innerText()
  check('the result identifies Aneeb as the profile used', usedAneeb.includes('Aneeb'), usedAneeb.replace(/\n/g, ' '))
  await shot(admin.page, 'analyzer-02-analyzed-aneeb.png')

  // 5. Switch to Fiza: no stale Aneeb attribution.
  await admin.page.selectOption('select#prospect-sender', FIZA)
  await admin.page.waitForTimeout(500)
  await admin.page.getByRole('button', { name: /^(Analyze|Re-analyze)$/ }).click()
  await admin.page.waitForSelector('text=Analyzed using:', { timeout: 120_000 })
  const usedFiza = await admin.page.locator('p', { hasText: 'Analyzed using:' }).first().innerText()
  check('switching to Fiza analyses using Fiza', usedFiza.includes('Fiza') && !usedFiza.includes('Aneeb'), usedFiza.replace(/\n/g, ' '))

  // 6. Refresh keeps the sender and the result.
  await admin.page.reload({ waitUntil: 'domcontentloaded' })
  await admin.page.waitForTimeout(2500)
  const afterReload = await admin.page.locator('p', { hasText: 'Analyzed using:' }).first().innerText().catch(() => '')
  const reloadedValue = await admin.page.locator('select#prospect-sender').inputValue().catch(() => '')
  check('refresh keeps the selected sender', reloadedValue === FIZA, reloadedValue)
  check('refresh keeps the completed analysis', afterReload.includes('Fiza'), afterReload.replace(/\n/g, ' '))

  // 11. Profile-specific scores use each profile's own data. The provider was
  // unavailable in this run (see the report), so the live match percentages
  // are asserted deterministically in tests/analyzer-eligibility-live.test.ts;
  // here we assert the ranking is built per profile, not from one shared model.
  const aneebRun = await analyzeRaw(admin.page, ANEEB, ID_ANEEB)
  const fizaRun = await analyzeRaw(admin.page, FIZA, ID_FIZA)
  const aneebRank = aneebRun.done?.senderRouting?.rankings?.find((row) => row.senderId === ANEEB)
  const fizaRank = fizaRun.done?.senderRouting?.rankings?.find((row) => row.senderId === FIZA)
  check(
    'the ranking is per profile, not one shared sender model',
    aneebRank?.name === 'Aneeb' &&
      fizaRank?.name === 'Fiza' &&
      aneebRank?.senderId === ANEEB &&
      fizaRank?.senderId === FIZA,
    `${aneebRank?.senderId ?? '?'} vs ${fizaRank?.senderId ?? '?'}`,
  )
  check(
    'the server reports the selected profile id and name',
    aneebRun.done?.selectedProfileId === ANEEB && aneebRun.done?.selectedProfileName === 'Aneeb',
    JSON.stringify({ id: aneebRun.done?.selectedProfileId, name: aneebRun.done?.selectedProfileName }),
  )
  check('the ranking marks Aneeb analysable by this admin', aneebRank?.accessibleToRep === true, JSON.stringify(aneebRank ?? null))

  // 4. Provider provenance: a deterministic fallback must be declared, and a
  // live provider result must NOT carry the banner. The invariant is what
  // matters, so this holds with or without provider credits.
  const usedFallback = aneebRun.done?.decisionFallback === true || aneebRun.done?.extractionFallback === true
  const bannerCount = await admin.page.locator('text=AI provider unavailable').count()
  check(
    'the fallback banner presence matches the server provenance',
    (bannerCount > 0) === usedFallback,
    `banner=${bannerCount} fallback=${usedFallback}`,
  )
  check(
    'the result reports where the decision came from',
    Boolean(aneebRun.done?.decisionProvider) && Boolean(aneebRun.done?.decisionModel),
    JSON.stringify({ provider: aneebRun.done?.decisionProvider, model: aneebRun.done?.decisionModel }),
  )

  // 12. Missing profile data is reported as incomplete, not as authorization.
  const emptyRun = await analyzeRaw(admin.page, EMPTY, ID_EMPTY)
  check(
    'an incomplete profile still analyses and is flagged',
    Boolean(emptyRun.done) && emptyRun.done?.selectedProfileKnowledgeReady === false,
    emptyRun.error ?? JSON.stringify({ id: emptyRun.done?.selectedProfileId, ready: emptyRun.done?.selectedProfileKnowledgeReady }),
  )
  check(
    'the server names which approved-knowledge fields are missing',
    (emptyRun.done?.selectedProfileKnowledgeGap?.length ?? 0) > 0,
    JSON.stringify(emptyRun.done?.selectedProfileKnowledgeGap ?? []),
  )

  // The same warning in the UI, naming the fields and offering a fix.
  await admin.page.selectOption('select#prospect-sender', EMPTY)
  await admin.page.waitForTimeout(500)
  await admin.page.getByRole('button', { name: /^(Analyze|Re-analyze)$/ }).click()
  await admin.page.waitForSelector('text=Profile data incomplete', { timeout: 120_000 })
  const gapText = await admin.page.locator('body').innerText().catch(() => '')
  check(
    'the incomplete-profile notice names the missing fields',
    /Profile data incomplete/.test(gapText) && /is missing/.test(gapText) && /skills/.test(gapText),
    gapText.split('\n').find((line) => line.includes('is missing')) ?? '',
  )
  const completeLink = await admin.page.locator('text=Complete the profile').first().innerText().catch(() => '')
  check('the incomplete-profile notice offers a way to complete it', completeLink === 'Complete the profile', completeLink)
  await shot(admin.page, 'analyzer-03-incomplete-profile.png')

  // 10. A cross-organization profile id is a safe denial.
  const foreignRun = await analyzeRaw(admin.page, ORG_B_PROFILE, null)
  check(
    'a cross-organization profile id is denied',
    Boolean(foreignRun.error) && !foreignRun.done,
    foreignRun.error ?? String(foreignRun.status),
  )

  await admin.ctx.close()

  // 8/9. A plain rep neither sees nor can analyse an unauthorized profile.
  const member = await signIn('member.stg@org-a.test')
  await member.page.goto(`${base}/prospect`, { waitUntil: 'domcontentloaded' })
  await member.page.waitForTimeout(2500)
  const memberOptions = (await optionLabels(member.page)).map((option) => option.label)
  check('a rep is not offered profiles they hold no seat on', !memberOptions.includes('Aneeb') && !memberOptions.includes('Fiza'), JSON.stringify(memberOptions))

  const repRun = await analyzeRaw(member.page, ANEEB, ID_ANEEB)
  check(
    'a rep cannot analyse an unauthorized profile',
    Boolean(repRun.error) && !repRun.done,
    repRun.error ?? JSON.stringify(repRun.done?.selectedProfileId ?? null),
  )
  check(
    'the denial names availability, not a generic failure',
    /not available/i.test(repRun.error ?? ''),
    repRun.error ?? '',
  )
  await member.ctx.close()

  // 5. OWNER and MANAGER against real persisted assignments.
  const owner = await signIn('owner.stg@org-a.test')
  await owner.page.goto(`${base}/prospect`, { waitUntil: 'domcontentloaded' })
  await owner.page.waitForTimeout(2500)
  const ownerOptions = (await optionLabels(owner.page)).map((option) => option.label)
  check('an OWNER is offered the organization profiles', ownerOptions.includes('Aneeb') && ownerOptions.includes('Fiza'), JSON.stringify(ownerOptions))
  const ownerRun = await analyzeRaw(owner.page, ANEEB, ID_ANEEB)
  check(
    'an OWNER analyses using the selected organization profile',
    ownerRun.done?.selectedProfileId === ANEEB && ownerRun.done?.selectedProfileName === 'Aneeb',
    ownerRun.error ?? JSON.stringify({ id: ownerRun.done?.selectedProfileId, name: ownerRun.done?.selectedProfileName }),
  )
  await owner.ctx.close()

  const manager = await signIn('manager.stg@org-a.test')
  await manager.page.goto(`${base}/prospect`, { waitUntil: 'domcontentloaded' })
  await manager.page.waitForTimeout(2500)
  const managerOptions = (await optionLabels(manager.page)).map((option) => option.label)
  check(
    'a MANAGER is not offered profiles outside their executable scope',
    !managerOptions.includes('Aneeb') && !managerOptions.includes('Fiza'),
    JSON.stringify(managerOptions),
  )
  const managerRun = await analyzeRaw(manager.page, ANEEB, ID_ANEEB)
  check(
    'a MANAGER cannot analyse a profile outside their scope',
    Boolean(managerRun.error) && !managerRun.done,
    managerRun.error ?? JSON.stringify(managerRun.done?.selectedProfileId ?? null),
  )
  await manager.ctx.close()

  // Cross-organization: a signed-in foreign user cannot analyse an org A profile.
  const foreign = await signIn('bowner.stg@org-b.test')
  const foreignUserRun = await analyzeRaw(foreign.page, ANEEB, ID_ANEEB)
  check(
    'a cross-organization analyse is denied',
    Boolean(foreignUserRun.error) && !foreignUserRun.done,
    foreignUserRun.error ?? String(foreignUserRun.status),
  )
  await foreign.ctx.close()
} finally {
  await browser.close()
}

const failed = results.filter((row) => !row.ok)
console.log(`\n${results.length - failed.length}/${results.length} checks passed`)
if (failed.length > 0) {
  console.error(`FAILED: ${failed.map((row) => row.name).join(', ')}`)
  process.exit(1)
}
