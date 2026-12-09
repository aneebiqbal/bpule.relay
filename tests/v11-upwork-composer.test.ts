/**
 * V11-5 — Upwork communication quality + composer workspace contracts.
 *
 * One generator (no direct OpenAI path in upwork-v2), the shared deterministic
 * proposal gate, correct profile selection, and a composer explanation that is
 * private to the rep and never leaks into the customer-facing message.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'

let composePayload: Record<string, unknown> | null = null
let failRuntime = false

vi.mock('@/lib/ai/runtime', () => ({
  generate: vi.fn(async () => {
    if (failRuntime) throw new Error('provider down')
    return { data: composePayload, trace: { model: 'mock-model' } }
  }),
}))

import { evaluateCoverLetter, evaluateScreeningAnswers } from '@/lib/upwork/application-gate'
import { pickUpworkProfile } from '@/lib/upwork-v2'
import { composeMessage, type ComposeContext } from '@/lib/conversation/composer'
import { resolveRecipientIdentity } from '@/lib/identity/contract'
import { emptyMemory } from '@/lib/conversation/types'
import type { LeadDetail } from '@/lib/store/types'

function makeLead(overrides: Record<string, unknown> = {}): LeadDetail {
  return {
    id: 'lead-1',
    contactName: 'Jane Smith',
    contactTitle: 'CTO',
    company: 'Acme Corp',
    canonicalIntelligence: null,
    commercialState: { objective: 'service_opportunity', lastAngle: 'question' },
    tags: [],
    messages: [],
    ...overrides,
  } as unknown as LeadDetail
}

function makeCtx(lead: LeadDetail = makeLead()): ComposeContext {
  return { lead, thread: [], memory: emptyMemory(), profile: null, styleCard: null, proof: [], edits: [] }
}

const JOB = {
  title: 'React Native maintenance',
  description: 'Maintain a React Native mobile app with TypeScript and a Node.js backend.',
  skills: ['React Native', 'TypeScript'],
  screeningQuestions: [] as string[],
}

const PROFILE = {
  claimableText: ['React Native', 'TypeScript', 'Node.js'],
  proof: ['Built the Dexta Mobility React Native pickup app'],
  allowedNumbers: [] as string[],
}

describe('one Upwork generator', () => {
  it('upwork-v2 has no direct OpenAI fetch or second proposal generator', () => {
    const source = readFileSync('src/lib/upwork-v2.ts', 'utf8')
    expect(source).not.toContain('fetchOpenAI')
    expect(source).not.toContain('generateUpworkApplication')
  })

  it('the proposal route uses the canonical context + shared gate only', () => {
    const source = readFileSync('src/app/api/upwork/jobs/[id]/generate/route.ts', 'utf8')
    expect(source).toContain('buildSalesGenerationContext')
    expect(source).toContain('evaluateCoverLetter')
    expect(source).toContain('evaluateScreeningAnswers')
    expect(source).not.toContain('fetchOpenAI')
  })
})

describe('proposal quality gate', () => {
  it('blocks a generic first-contact opener', () => {
    const evaluation = evaluateCoverLetter(
      'Hi, I came across your job posting. I have 8+ years of experience building scalable apps.',
      JOB,
      PROFILE,
    )
    expect(evaluation.passed).toBe(false)
    expect(evaluation.issues.some((i) => i.code === 'BANNED_PHRASE' || i.code === 'GENERIC_OPENER')).toBe(true)
  })

  it('blocks invented metrics and exaggeration', () => {
    const evaluation = evaluateCoverLetter(
      'I rebuilt the Dexta Mobility pickup app in React Native, cutting crash rates by 47% and raising bookings 12x.',
      JOB,
      PROFILE,
    )
    expect(evaluation.passed).toBe(false)
    expect(evaluation.issues.some((i) => i.code === 'INVENTED_NUMBER')).toBe(true)
  })

  it('blocks a screening answer that uses banned marketing language', () => {
    const evaluation = evaluateScreeningAnswers(
      [{ question: 'Do you have React Native experience?', answer: 'Yes, I am thrilled to have 12 years of experience.' }],
      JOB,
      PROFILE,
      '',
    )
    expect(evaluation.passed).toBe(false)
    expect(evaluation.issues.some((i) => i.code === 'BANNED_PHRASE')).toBe(true)
  })
})

describe('profile selection', () => {
  it('uses the best match when no profile was requested', () => {
    const profiles = [{ id: 'a' }, { id: 'b' }]
    const matches = [
      { profileId: 'a', matchScore: 20 },
      { profileId: 'b', matchScore: 90 },
    ]
    const picked = pickUpworkProfile(profiles, matches, null)
    expect(picked.profile?.id).toBe('b')
    expect(picked.source).toBe('best_match')
  })

  it('honours an explicit eligible request over score order', () => {
    const profiles = [{ id: 'a' }, { id: 'b' }]
    const matches = [
      { profileId: 'a', matchScore: 20 },
      { profileId: 'b', matchScore: 90 },
    ]
    expect(pickUpworkProfile(profiles, matches, 'a')).toMatchObject({ profile: { id: 'a' }, source: 'requested' })
  })

  it('never silently substitutes an ineligible requested id', () => {
    const picked = pickUpworkProfile([{ id: 'a' }], [], 'missing')
    expect(picked.profile).toBeNull()
  })
})

describe('composer workspace metadata', () => {
  beforeEach(() => {
    composePayload = null
    failRuntime = false
  })

  it('resolves the recipient through the canonical identity contract', () => {
    expect(resolveRecipientIdentity({ contactName: 'Jane Smith', contactTitle: 'CTO', company: 'Acme Corp' })).toMatchObject({
      fullName: 'Jane Smith',
      preferredFirst: 'Jane',
      role: 'CTO',
      company: 'Acme Corp',
    })
    // A sender-owned field is never a source for the recipient name.
    expect(resolveRecipientIdentity({ extractedName: 'Extracted Name', contactName: 'Jane Smith' }).fullName).toBe('Extracted Name')
  })

  it('returns recipient, objective, intent, speed and a private explanation', async () => {
    composePayload = {
      message: 'I maintained a React Native pickup app for a logistics client and can help Acme with the migration. What is failing right now?',
      goal: 'Answer and qualify',
      answers: [],
      nextStep: 'They share the failing flow',
      why: 'PRIVATE EXPLANATION: cite the Dexta Mobility proof, then ask one question',
    }

    const result = await composeMessage(makeCtx(), { intent: 'custom' })

    expect(result.text).not.toContain('PRIVATE EXPLANATION')
    expect(result.explanation).toContain('PRIVATE EXPLANATION')
    expect(result.recipient).toMatchObject({ fullName: 'Jane Smith', preferredFirst: 'Jane', role: 'CTO', company: 'Acme Corp' })
    expect(result.objective).toBe('service_opportunity')
    expect(result.latestIntent).toBeNull()
    expect(result.latencyMs).toBeGreaterThanOrEqual(0)
    expect(result.error).toBeNull()
    expect(result.recoverable).toBe(false)
  })

  it('reports a recoverable error when generation fails', async () => {
    failRuntime = true
    const result = await composeMessage(makeCtx(), { intent: 'custom' })
    expect(result.fallback).toBe(true)
    expect(result.recoverable).toBe(true)
    expect(result.error).toBeTruthy()
    expect(result.text.length).toBeGreaterThan(0)
  })
})
