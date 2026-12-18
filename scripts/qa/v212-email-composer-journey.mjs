#!/usr/bin/env node
/**
 * V21.2 — authenticated browser acceptance for the Email composer.
 *
 * Runs against a local production build (`next start`) and the local Aiven
 * PostgreSQL. It creates its own lead, contact and mailbox through the
 * canonical APIs, then drives the real UI: prepare, edit, save, confirm send.
 * Nothing is sent to a real external recipient — the mailbox is `relay_noop`.
 *
 *   node scripts/qa/v212-email-composer-journey.mjs
 */
import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'

const BASE = process.env.JOURNEY_BASE_URL || 'http://localhost:3210'
const EMAIL = process.env.JOURNEY_EMAIL || 'hassan@scout.dev'
const PASSWORD = process.env.JOURNEY_PASSWORD || 'scout-dev-password'

const stamp = Date.now()
const company = `Composer Acceptance ${stamp}`
const contactEmail = `sarah+${stamp}@acmehealth.com`

function log(step, detail = '') {
  console.log(`  ${step}${detail ? ` — ${detail}` : ''}`)
}

const browser = await chromium.launch({ headless: true })
const context = await browser.newContext({ baseURL: BASE })
const page = await context.newPage()
page.on('request', (req) => {
  if (req.url().includes('/email/')) console.log('  REQ', req.method(), req.url(), req.postData() ?? '')
})
page.on('response', (res) => {
  if (res.url().includes('/email/')) console.log('  RES', res.status(), res.url())
})

try {
  // ── Authentication (real Better Auth password sign-in) ──────────────────
  const signIn = await context.request.post('/api/auth/sign-in/email', {
    data: { email: EMAIL, password: PASSWORD },
  })
  assert.equal(signIn.status(), 200, `sign-in failed: ${await signIn.text()}`)
  log('signed in', EMAIL)

  const workspace = await context.request.get('/api/me/workspace')
  assert.equal(workspace.status(), 200, 'workspace failed')
  const workspaceData = await workspace.json()
  const repId = workspaceData.rep?.id
  assert.ok(repId, 'no rep in workspace')
  log('workspace rep', repId)

  // ── An email identity with a connected noop mailbox ─────────────────────
  const identitiesRes = await context.request.get('/api/admin/revenue-identities')
  assert.equal(identitiesRes.status(), 200, 'identity list failed')
  const identities = (await identitiesRes.json()).identities ?? []
  let identity = identities.find((row) => row.channel === 'email')
  if (!identity) {
    const created = await context.request.post('/api/admin/revenue-identities', {
      data: {
        identityName: `Composer Acceptance Identity ${stamp}`,
        slug: `composer-acceptance-${stamp}`,
        channel: 'email',
        title: 'Email Acceptance Identity',
      },
    })
    assert.equal(created.status(), 201, `identity create failed: ${await created.text()}`)
    identity = (await created.json()).identity
  }
  const identityId = identity.id
  log('identity', identityId)

  const assigned = await context.request.post('/api/admin/assignments', {
    data: { identityId, repId },
  })
  assert.ok(assigned.ok(), `assignment failed: ${await assigned.text()}`)

  const mailbox = await context.request.patch(`/api/admin/revenue-identities/${identityId}/email`, {
    data: {
      mailbox: {
        provider: 'relay_noop',
        senderEmail: `bd+${stamp}@relay.test`,
        senderName: 'Composer Acceptance',
        status: 'CONNECTED',
      },
      policy: {
        dailySendCap: 200,
        minimumDelaySeconds: 0,
        workingHoursStart: 0,
        workingHoursEnd: 23,
        timezone: 'UTC',
        followUpLimit: 1,
      },
    },
  })
  assert.ok(mailbox.ok(), `mailbox configure failed: ${await mailbox.text()}`)
  log('mailbox connected (relay_noop)')

  // ── A lead with a verified contact, created through the canonical API ───
  const leadRes = await context.request.post('/api/leads', {
    data: {
      company,
      contactName: 'Sarah Chen',
      contactTitle: 'CTO',
      titleRaw: `CTO at ${company}`,
      locationRaw: 'San Francisco, CA',
      url: 'https://acmehealth.com/engineering',
      signalType: 6,
      signalEvidence: 'Production outage + migration debt is delaying releases; team says they need external engineering support.',
      rawInput: `${company} reported a production outage and migration debt that is delaying releases, and said they need external engineering support.`,
      verbatimQuote: 'Migration debt caused a production outage and delayed this release.',
      tags: ['backend', 'migration', 'delivery-risk'],
      revenueIdentityId: identityId,
      allowPotentialDuplicate: true,
    },
  })
  assert.ok([200, 201].includes(leadRes.status()), `lead create failed: ${await leadRes.text()}`)
  const leadId = (await leadRes.json()).lead?.id
  assert.ok(leadId, 'no lead id')
  log('lead created', leadId)

  const contactRes = await context.request.post(`/api/leads/${leadId}/contacts`, {
    data: {
      type: 'email',
      value: contactEmail,
      source: 'USER_PROVIDED',
      verificationStatus: 'VERIFIED',
      verificationMethod: 'manual',
      isPrimary: true,
    },
  })
  assert.equal(contactRes.status(), 201, `contact create failed: ${await contactRes.text()}`)
  log('verified contact recorded', contactEmail)

  // ── Composer UI ─────────────────────────────────────────────────────────
  await page.goto('/revenue/email', { waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: 'COMPOSE' }).click()
  await page.getByText('Compose email').waitFor({ timeout: 30_000 })
  log('compose tab opened')

  // The composer renders three selects in order: Lead, From, To.
  const selects = page.locator('select')
  const leadSelect = selects.nth(0)
  const fromSelect = selects.nth(1)
  const toSelect = selects.nth(2)
  await leadSelect.waitFor({ timeout: 30_000 })
  await leadSelect.selectOption(leadId)
  log('lead selected', company)

  await fromSelect.waitFor({ timeout: 30_000 })
  assert.ok(await fromSelect.inputValue(), 'no sender identity selected')
  log('from identity selected', await fromSelect.inputValue())

  await toSelect.waitFor({ timeout: 30_000 })
  assert.ok(await toSelect.inputValue(), 'no recipient selected')
  log('to recipient selected', await toSelect.inputValue())

  await page.getByRole('button', { name: 'Prepare with AI' }).click()
  const subject = page.getByLabel('Subject')
  const body = page.getByLabel('Body')
  await page.getByText(/Draft prepared and ready|Draft prepared:/).waitFor({ timeout: 120_000 })
  assert.ok((await subject.inputValue()).trim().length > 0, 'AI preparation produced no subject')
  assert.ok((await body.inputValue()).trim().length > 0, 'AI preparation produced no body')
  log('AI draft prepared', `"${(await subject.inputValue()).slice(0, 48)}…"`)

  await subject.fill('Composer acceptance subject')
  await body.fill('Hi Sarah, this is the V21.2 composer acceptance body.')
  await page.getByLabel('Cc', { exact: true }).fill(`cc+${stamp}@acmehealth.com`)
  await page.getByLabel('Bcc', { exact: true }).fill(`bcc+${stamp}@acmehealth.com`)

  await page.getByRole('button', { name: 'Save draft' }).click()
  await page.getByText('Draft saved.').waitFor({ timeout: 30_000 })
  log('draft saved')

  // A saved draft is not a send.
  const afterSave = await (await context.request.get(`/api/leads/${leadId}/email`)).json()
  assert.equal(afterSave.messages?.length ?? 0, 0, 'saving a draft created a send')
  assert.ok((afterSave.drafts ?? []).some((draft) => draft.subject === 'Composer acceptance subject'), 'saved draft not found')
  log('verified: save created zero sends')

  await page.getByRole('button', { name: 'Send...' }).click()
  await page.getByRole('button', { name: 'Confirm send' }).click()
  try {
    await page.getByText(/Sent\. This draft is now a confirmed send/).waitFor({ timeout: 60_000 })
  } catch (error) {
    const messages = await page.locator('p').allTextContents()
    throw new Error(`send did not confirm. visible paragraphs: ${JSON.stringify(messages)}`)
  }
  log('send confirmed')

  const afterSend = await (await context.request.get(`/api/leads/${leadId}/email`)).json()
  assert.equal(afterSend.messages?.length ?? 0, 1, 'confirmed send did not create exactly one message')
  assert.equal(afterSend.messages[0].cc?.[0], `cc+${stamp}@acmehealth.com`, 'Cc not recorded on the sent message')
  assert.equal(afterSend.messages[0].bcc?.[0], `bcc+${stamp}@acmehealth.com`, 'Bcc not recorded on the sent message')
  const sentDraft = (afterSend.drafts ?? []).find((draft) => draft.subject === 'Composer acceptance subject')
  assert.equal(sentDraft?.draftStatus, 'SENT', `draft status is not SENT; drafts=${JSON.stringify((afterSend.drafts ?? []).map((draft) => ({ id: draft.id, status: draft.draftStatus, subject: draft.subject, updatedAt: draft.updatedAt })))}`)
  log('verified: one confirmed send with Cc/Bcc')

  await page.goto('/revenue/email', { waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: /WAITING/ }).click()
  await page.getByText(company).waitFor({ timeout: 30_000 })
  log('sent record visible in WAITING')

  console.log('\nV21.2 EMAIL COMPOSER JOURNEY: PASS')
  console.log(`  lead=${leadId} identity=${identityId}`)
} catch (error) {
  console.error('\nV21.2 EMAIL COMPOSER JOURNEY: FAIL')
  console.error(error)
  process.exitCode = 1
} finally {
  await browser.close()
}
