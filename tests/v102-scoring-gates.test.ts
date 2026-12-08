/**
 * V10.2 — scoring gates are five distinct prerequisites, not one stale-score
 * dead end.
 *
 * Production defect: a real lead showed "This lead needs rescoring before a
 * message can be written" for what was actually a missing sender profile / a
 * stale score. The draft path collapsed every prerequisite into a single
 * `needsRescoring` boolean. These tests pin the structured classification:
 *
 *   - stale/missing commercial score does NOT hard-block a reply that has a
 *     verified inbound turn to answer (it produces a visible notice + rescore)
 *   - missing research is an actionable research block
 *   - opt-out / suppression / do-not-contact is a hard permission block
 *   - an unverified inbound sender is a hard identity block
 *   - the rescore route returns the new score/strategy, or an actionable failure
 *   - no path invents a score
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

// ── Stream mocks ─────────────────────────────────────────────────────────────
const { generateMock } = vi.hoisted(() => ({ generateMock: vi.fn() }))

vi.mock('@/lib/ai/runtime', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ai/runtime')>()
  return { ...actual, generate: generateMock }
})

vi.mock('@/lib/ai/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ai/config')>()
  return { ...actual, hasProvider: () => true }
})

// ── Rescore-route mocks ──────────────────────────────────────────────────────
const mocks = vi.hoisted(() => {
  // Self-returning query builder: `.single()` resolves the lead row, and the
  // builder is thenable so `update(...).eq(...)` can be awaited.
  const builder: any = new Proxy(
    {},
    {
      get: (_target, prop) => {
        if (prop === 'single') return async () => ({ data: mocks.lead, error: null })
        if (prop === 'maybeSingle') return async () => ({ data: mocks.lead, error: null })
        if (prop === 'then') return (resolve: (v: unknown) => void) => resolve({ data: [], error: null })
        return () => builder
      },
    },
  )
  return {
    lead: null as Record<string, unknown> | null,
    produce: vi.fn(),
    store: {
      organizationId: 'org-1',
      getCurrentRepId: () => 'rep-1',
      getSupabaseClient: () => ({ from: () => builder }),
    },
  }
})

vi.mock('@/lib/store', () => ({ createScoutStore: async () => mocks.store }))
vi.mock('@/lib/intelligence-v3/bridge', () => ({ produceV3Intelligence: mocks.produce }))
vi.mock('@/lib/prospect/paste-normalize', () => ({ normalizeProspectPaste: (s: string) => s }))

import { SCORING_VERSION } from '@/lib/intelligence-v3/versions'
import {
  SCORE_STALE_NOTICE,
  deriveGenerationBlocks,
  resolveGenerationOutcome,
  type GenerationPrerequisites,
} from '@/lib/relay/draft-generation-state'
import { streamDraft, type DraftStreamEvent } from '@/lib/ai/draft-stream'
import type { DraftInput, DraftResult } from '@/lib/ai/draft'
import type { Message, Profile } from '@/lib/domain/types'
import { POST as refreshIntelligence } from '@/app/api/leads/[id]/refresh-intelligence/route'

// ── Fixtures ─────────────────────────────────────────────────────────────────

function prereq(overrides: Partial<GenerationPrerequisites> = {}): GenerationPrerequisites {
  return {
    type: 'dm',
    canonicalScore: 70,
    scoreVersion: SCORING_VERSION,
    researchCompleteness: 80,
    hasMaterial: true,
    hasProfile: true,
    hasReplyContext: false,
    threadStatus: 'NO_THREAD',
    permission: 'permitted',
    permissionReason: null,
    sendingRestricted: false,
    sendingReason: null,
    messageJob: 'CONFIRM_RELEVANCE',
    ...overrides,
  }
}

function inboundMessage(overrides: Partial<Message> = {}): Message {
  return {
    id: 'm-1',
    organizationId: 'org-1',
    leadId: 'lead-1',
    repId: null,
    type: 'reply',
    draftText: null,
    sentText: 'Thanks for the note — can you share a rate?',
    sentAt: '2026-12-07T00:00:00.000Z',
    modelUsed: null,
    direction: 'inbound',
    threadStatus: 'VERIFIED',
    createdAt: '2026-12-07T00:00:00.000Z',
    ...overrides,
  }
}

const PROFILE: Profile = {
  id: 'profile-1',
  repId: 'rep-1',
  organizationId: 'org-1',
  platform: 'linkedin',
  label: 'Aneeb',
  profileUrl: null,
  headline: null,
  cvPath: null,
  createdAt: '2026-01-01T00:00:00.000Z',
}

function draftInput(overrides: Partial<DraftInput> = {}): DraftInput {
  return {
    leadId: 'lead-1',
    lead: {
      id: 'lead-1',
      organizationId: 'org-1',
      ownerRepId: 'rep-1',
      company: 'Acme',
      companyKey: 'acme',
      contactName: 'Sam',
      contactTitle: 'CTO',
      url: null,
      rawInput: 'Acme is hiring a senior engineer.',
      signalType: 1,
      signalEvidence: 'We are hiring a senior engineer.',
      verbatimQuote: null,
      score: 70,
      verdict: 'send',
      status: 'new',
      playId: null,
      tags: ['ai'],
      createdAt: '2026-12-01T00:00:00.000Z',
      canonicalScore: 70,
      scoreVersion: SCORING_VERSION,
      scoredAt: new Date().toISOString(),
    },
    extracted: {
      name: 'Sam',
      title: 'CTO',
      company: 'Acme',
      url: null,
      signalType: 1,
      signalEvidence: 'We are hiring a senior engineer.',
      verbatimQuote: null,
      tags: ['ai'],
    },
    score: { total: 70, verdict: 'send', breakdown: [] },
    type: 'dm',
    styleCard: null,
    facts: [],
    plays: [],
    profile: PROFILE,
    strategy: null,
    ...overrides,
  }
}

async function collectEvents(input: DraftInput): Promise<{ events: DraftStreamEvent[]; draft: DraftResult }> {
  const events: DraftStreamEvent[] = []
  const draft = await streamDraft(input, (e) => events.push(e), null, input.profile ?? null)
  return { events, draft }
}

beforeEach(() => {
  generateMock.mockReset()
  generateMock.mockResolvedValue({
    data: {
      draft: 'Hi Sam, thanks for the note. I can share a rate once I know the scope — what do you want owned?',
      test_1_reply_or_delete: true,
      test_1_note: 'specific',
      test_2_not_generic: true,
      test_2_note: 'tied to Acme',
    },
    trace: { costTier: 'tier1', provider: 'mock', estimatedCostUsd: 0 },
  })
  mocks.lead = null
  mocks.produce.mockReset()
})

// ── Classification ───────────────────────────────────────────────────────────

describe('V10.2 — five distinct prerequisites', () => {
  it('stale score on a reply with a verified inbound turn is a notice, not a hard block', () => {
    const outcome = resolveGenerationOutcome(prereq({
      type: 'reply',
      scoreVersion: 'relay_decision_v3.0.0',
      hasReplyContext: true,
      threadStatus: 'VERIFIED',
    }))

    expect(outcome.block).toBeNull()
    expect(outcome.notice).not.toBeNull()
    expect(outcome.notice?.kind).toBe('stale_score')
    expect(outcome.notice?.prerequisite).toBe('score')
    expect(outcome.notice?.rescore).toBe(true)
    expect(outcome.notice?.reason).toBe(SCORE_STALE_NOTICE)
    // The detailed reason still travels with the block list for the readiness UI.
    expect(outcome.blocks.find((b) => b.prerequisite === 'score')?.reason).toContain('older intelligence version')
  })

  it('a missing score on a reply with confirmed context is also allowed with a notice', () => {
    const outcome = resolveGenerationOutcome(prereq({
      type: 'reply',
      canonicalScore: null,
      scoreVersion: null,
      hasReplyContext: true,
      threadStatus: 'VERIFIED',
    }))
    expect(outcome.block).toBeNull()
    expect(outcome.notice?.kind).toBe('stale_score')
    expect(outcome.notice?.reason).toBe(SCORE_STALE_NOTICE)
  })

  it('a stale score on a cold lead is a hard block (the reply carve-out is narrow)', () => {
    const outcome = resolveGenerationOutcome(prereq({ scoreVersion: 'relay_decision_v3.0.0' }))
    expect(outcome.block?.kind).toBe('stale_score')
    expect(outcome.block?.rescore).toBe(true)
    expect(outcome.notice).toBeNull()
  })

  it('missing research is an actionable research block', () => {
    const outcome = resolveGenerationOutcome(prereq({ hasMaterial: false, researchCompleteness: 0 }))
    expect(outcome.block?.kind).toBe('research_missing')
    expect(outcome.block?.prerequisite).toBe('research')
    expect(outcome.block?.actionable).toBe(true)
  })

  it('opt-out and suppression are hard permission blocks with no action', () => {
    for (const permission of ['opted_out', 'blocked'] as const) {
      const outcome = resolveGenerationOutcome(prereq({ permission, permissionReason: 'They asked not to be contacted.' }))
      expect(outcome.block?.kind).toBe('permission_sending')
      expect(outcome.block?.prerequisite).toBe('permission')
      expect(outcome.block?.actionable).toBe(false)
    }
  })

  it('an unverified inbound sender is a hard identity block on a reply', () => {
    const outcome = resolveGenerationOutcome(prereq({
      type: 'reply',
      hasReplyContext: true,
      threadStatus: 'UNVERIFIED',
    }))
    expect(outcome.block?.kind).toBe('identity_unresolved')
    expect(outcome.block?.prerequisite).toBe('identity')
    expect(outcome.block?.actionable).toBe(true)
  })

  it('a missing sender profile is an identity block, not a scoring block', () => {
    // The real route derives no strategy without a profile, so both are absent.
    const outcome = resolveGenerationOutcome(prereq({
      hasProfile: false,
      messageJob: null,
    }))
    expect(outcome.block?.kind).toBe('identity_unresolved')
    expect(outcome.block?.prerequisite).toBe('identity')
    expect(outcome.block?.actionable).toBe(true)
    expect(outcome.block?.reason).toContain('No sender profile selected')
  })

  it('a strategy supplied without a profile (preview/eval) is not blocked on identity', () => {
    const outcome = resolveGenerationOutcome(prereq({ hasProfile: false }))
    expect(outcome.block).toBeNull()
  })

  it('an actual sending restriction is a hard sending block', () => {
    const outcome = resolveGenerationOutcome(prereq({
      sendingRestricted: true,
      sendingReason: 'Lead is locked after a connection note.',
    }))
    expect(outcome.block?.kind).toBe('sending_blocked')
    expect(outcome.block?.prerequisite).toBe('sending')
    expect(outcome.block?.actionable).toBe(false)
  })

  it('a current score with material and a verified reply has no block and no notice', () => {
    const outcome = resolveGenerationOutcome(prereq({
      type: 'reply',
      hasReplyContext: true,
      threadStatus: 'VERIFIED',
    }))
    expect(outcome.blocks).toEqual([])
    expect(outcome.block).toBeNull()
    expect(outcome.notice).toBeNull()
  })

  it('never invents a score: a missing score stays missing', () => {
    const blocks = deriveGenerationBlocks(prereq({ canonicalScore: null, scoreVersion: null }))
    const score = blocks.find((b) => b.prerequisite === 'score')
    expect(score?.reason).toBe('This lead has no canonical score yet.')
    expect(score?.rescore).toBe(true)
  })
})

// ── Draft stream ─────────────────────────────────────────────────────────────

describe('V10.2 — draft stream emits the structured block', () => {
  it('stale score + confirmed thread: drafting proceeds and a stale notice is emitted', async () => {
    const input = draftInput({
      type: 'reply',
      lead: { ...draftInput().lead, scoreVersion: 'relay_decision_v3.0.0' },
      history: [inboundMessage()],
      conversationContext: 'Thanks for the note — can you share a rate?',
    })

    const { events, draft } = await collectEvents(input)

    const block = events.find((e) => e.type === 'generation_block')
    const notice = events.find((e) => e.type === 'generation_notice')
    expect(block).toBeUndefined()
    expect(notice).toBeDefined()
    expect(notice?.block.kind).toBe('stale_score')
    expect(notice?.block.reason).toBe(SCORE_STALE_NOTICE)
    expect(notice?.block.rescore).toBe(true)
    // Drafting actually happened.
    expect(draft.draftText.length).toBeGreaterThan(0)
    expect(events.some((e) => e.type === 'done')).toBe(true)
  })

  it('opt-out: hard block, no draft, no model call', async () => {
    const input = draftInput({
      type: 'reply',
      history: [inboundMessage({ sentText: 'stop contacting me please' })],
      conversationContext: 'stop contacting me please',
    })

    const { events, draft } = await collectEvents(input)

    const block = events.find((e) => e.type === 'generation_block')
    expect(block?.block.kind).toBe('permission_sending')
    expect(block?.block.prerequisite).toBe('permission')
    expect(block?.block.actionable).toBe(false)
    expect(draft.draftText).toBe('')
    expect(generateMock).not.toHaveBeenCalled()
  })

  it('missing research on a cold lead: actionable research block', async () => {
    const input = draftInput({
      type: 'dm',
      lead: { ...draftInput().lead, rawInput: null, signalEvidence: null, tags: [] },
      extracted: { ...draftInput().extracted, signalEvidence: '' },
    })

    const { events, draft } = await collectEvents(input)
    const block = events.find((e) => e.type === 'generation_block')
    expect(block?.block.kind).toBe('research_missing')
    expect(block?.block.prerequisite).toBe('research')
    expect(block?.block.actionable).toBe(true)
    expect(draft.draftText).toBe('')
  })
})

// ── Rescore route ────────────────────────────────────────────────────────────

function refreshRequest() {
  return new Request('http://localhost/api/leads/lead-1/refresh-intelligence', {
    method: 'POST',
    headers: { 'x-force-refresh': 'true' },
  })
}

function leadRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'lead-1',
    org_id: 'org-1',
    company: 'Acme',
    contact_name: 'Sam',
    contact_title: 'CTO',
    raw_input: 'Acme is hiring a senior engineer to own the platform.'.repeat(3),
    canonical_score: 60,
    canonical_intelligence: { extractionCompleteness: { score: 80 } },
    created_at: '2026-11-01T00:00:00.000Z',
    scored_at: '2026-11-01T00:00:00.000Z',
    verdict: 'send',
    status: 'new',
    signal_evidence: 'We are hiring a senior engineer.',
    tags: ['ai'],
    score_version: 'relay_decision_v3.0.0',
    ...overrides,
  }
}

describe('V10.2 — one-click rescore route', () => {
  it('returns the new score and strategy on success', async () => {
    mocks.lead = leadRow()
    mocks.produce.mockResolvedValue({
      intelligence: {
        canonicalScore: 72,
        scoreVersion: SCORING_VERSION,
        scoreBreakdown: { dimensions: [] },
        outreachContext: { messageGoal: 'Confirm the current need', cta: 'One question' },
      },
      v3Canonical: true,
    })

    const res = await refreshIntelligence(refreshRequest(), { params: Promise.resolve({ id: 'lead-1' }) })
    const json = await res.json()

    expect(res.status).toBe(200)
    expect(json.refreshed).toBe(true)
    expect(json.newScore).toBe(72)
    expect(json.scoreVersion).toBe(SCORING_VERSION)
    expect(json.qualification).toBe('WORTH_PURSUING')
    expect(json.verdict).toBe('send')
    expect(json.strategy.qualification).toBe('WORTH_PURSUING')
    expect(json.strategy.messageGoal).toBe('Confirm the current need')
    expect(Array.isArray(json.generationBlocks)).toBe(true)
  })

  it('returns an actionable failure when there is no stored research', async () => {
    mocks.lead = leadRow({ raw_input: 'too short' })

    const res = await refreshIntelligence(refreshRequest(), { params: Promise.resolve({ id: 'lead-1' }) })
    const json = await res.json()

    expect(res.status).toBe(400)
    expect(json.refreshed).toBe(false)
    expect(json.actionable).toBe(true)
    expect(json.action).toContain('Paste the profile again')
  })

  it('returns an actionable failure when the pipeline throws', async () => {
    mocks.lead = leadRow()
    mocks.produce.mockRejectedValue(new Error('provider down'))

    const res = await refreshIntelligence(refreshRequest(), { params: Promise.resolve({ id: 'lead-1' }) })
    const json = await res.json()

    expect(res.status).toBe(500)
    expect(json.refreshed).toBe(false)
    expect(json.actionable).toBe(true)
    expect(json.action).toBeTruthy()
  })
})
