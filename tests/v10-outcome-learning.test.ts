/**
 * V10 outcome learning — close the loop from real outcomes.
 *
 * A real won/lost lead becomes an auditable decision and, only when a repeated
 * allowlisted pattern exists, one bounded reversible preference proposal.
 * Digest carries real outcomes; the executive brief persists idempotently and
 * never invents revenue.
 */
import { describe, expect, it } from 'vitest'
import type { DbClient } from '@/lib/db/types'
import { createFakeSupabase } from './helpers/fake-supabase'
import { recordLeadOutcomeLearning } from '@/lib/brain/outcomes'
import {
  dailyDigest,
  listDigestHistory,
  recordFeedback,
} from '@/lib/brain/service'
import { DAY_MS } from '@/lib/brain/digest'
import {
  generateExecutiveBrief,
  listExecutiveBriefHistory,
} from '@/lib/executive/loader'

const ORG = 'org-v10'
const REP = 'rep-1'

function asClient(fake: ReturnType<typeof createFakeSupabase>): DbClient {
  return fake.client as unknown as DbClient
}

function lostConversation(leadId: string, now: number, overrides: Record<string, unknown> = {}) {
  return {
    id: `cs-${leadId}`,
    organization_id: ORG,
    lead_id: leadId,
    stage: 'lost',
    last_sent_at: new Date(now - 3 * DAY_MS).toISOString(),
    last_reply_at: null,
    won_at: null,
    lost_at: new Date(now - 2 * DAY_MS).toISOString(),
    lost_reason: null,
    followup_count: 2,
    ...overrides,
  }
}

function lostLead(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    organization_id: ORG,
    company: `Co ${id}`,
    owner_rep_id: REP,
    status: 'lost',
    archived: false,
    is_test: false,
    evidence_ledger: [
      { text: 'verified quote', verified: true, source: 'post' },
      { text: 'unverified guess', verified: false, source: 'guess' },
    ],
    ...overrides,
  }
}

describe('outcome learning', () => {
  it('writes a decision and one bounded preference, then replays idempotently', async () => {
    const now = Date.now()
    const fake = createFakeSupabase({
      leads: [lostLead('lead-1'), lostLead('lead-2'), lostLead('lead-3')],
      conversation_states: [
        lostConversation('lead-1', now),
        lostConversation('lead-2', now),
        lostConversation('lead-3', now),
      ],
      // A rep-level cadence already in effect; the outcome may move it one step.
      preference_updates: [
        {
          id: 'pref-base',
          organization_id: ORG,
          rep_id: REP,
          preference_key: 'followup_cadence',
          previous_value: 4,
          new_value: 5,
          reason: 'manual',
          source: 'manual',
          reversible: true,
          reverted_at: null,
          created_at: new Date(now - 10 * DAY_MS).toISOString(),
        },
      ],
    })
    const client = asClient(fake)

    const first = await recordLeadOutcomeLearning(
      client,
      { orgId: ORG, repId: REP },
      { leadId: 'lead-1', outcome: 'lost', actorRepId: REP },
    )
    expect(first.alreadyRecorded).toBe(false)
    expect(first.decision.decision).toBe('LOST')
    expect(first.decision.source).toBe('outcome')
    // Only the verified ledger entry may back the decision.
    expect(first.decision.evidence).toEqual([{ text: 'verified quote', source: 'post' }])
    expect(first.preferenceUpdate?.source).toBe('outcome')
    expect(first.preferenceUpdate?.previousValue).toBe(5)
    expect(first.preferenceUpdate?.newValue).toBe(6)
    expect(first.preferenceUpdate?.reversible).toBe(true)
    expect(first.preferenceUpdate?.reason).toBe('lead:lead-1:lost_no_reply')

    const replay = await recordLeadOutcomeLearning(
      client,
      { orgId: ORG, repId: REP },
      { leadId: 'lead-1', outcome: 'lost', actorRepId: REP },
    )
    expect(replay.alreadyRecorded).toBe(true)
    expect(replay.preferenceUpdate).toBeNull()
    expect(fake.tables.decision_history).toHaveLength(1)
    expect(fake.tables.preference_updates).toHaveLength(2)
  })

  it('writes no preference when a loss is not a repeated no-reply pattern', async () => {
    const now = Date.now()
    const fake = createFakeSupabase({
      leads: [lostLead('lead-solo')],
      conversation_states: [lostConversation('lead-solo', now)],
    })
    const client = asClient(fake)

    const result = await recordLeadOutcomeLearning(
      client,
      { orgId: ORG, repId: REP },
      { leadId: 'lead-solo', outcome: 'lost', actorRepId: REP },
    )
    expect(result.decision.decision).toBe('LOST')
    expect(result.preferenceUpdate).toBeNull()
    expect(fake.tables.decision_history).toHaveLength(1)
    expect(fake.tables.preference_updates ?? []).toHaveLength(0)
  })

  it('does not propose anything for a won lead', async () => {
    const now = Date.now()
    const fake = createFakeSupabase({
      leads: [lostLead('lead-won', { status: 'won' })],
      conversation_states: [
        lostConversation('lead-won', now, { stage: 'won', won_at: new Date(now - DAY_MS).toISOString(), lost_at: null }),
      ],
    })
    const client = asClient(fake)

    const result = await recordLeadOutcomeLearning(
      client,
      { orgId: ORG, repId: REP },
      { leadId: 'lead-won', outcome: 'won', actorRepId: REP },
    )
    expect(result.decision.decision).toBe('WON')
    expect(result.preferenceUpdate).toBeNull()
  })
})

describe('digest carries real outcomes', () => {
  it('includes won/lost rows from the window and lists stored history', async () => {
    const now = Date.now()
    const recent = new Date(now - DAY_MS).toISOString()
    const old = new Date(now - 30 * DAY_MS).toISOString()
    const fake = createFakeSupabase({
      conversation_states: [
        { id: 'cs-won', organization_id: ORG, lead_id: 'lead-won', stage: 'won', won_at: recent, lost_at: null },
        { id: 'cs-lost', organization_id: ORG, lead_id: 'lead-lost', stage: 'lost', won_at: null, lost_at: recent },
        { id: 'cs-old', organization_id: ORG, lead_id: 'lead-old', stage: 'lost', won_at: null, lost_at: old },
      ],
    })
    const client = asClient(fake)

    const digest = await dailyDigest(client, ORG)
    expect(digest.outcomes['lead-won']).toEqual({ won: 1, lost: 0, replied: 0, total: 1 })
    expect(digest.outcomes['lead-lost']).toEqual({ won: 0, lost: 1, replied: 0, total: 1 })
    expect(digest.outcomes['lead-old']).toBeUndefined()

    const history = await listDigestHistory(client, ORG, 7)
    expect(history).toHaveLength(1)
    expect(history[0].payload.outcomes['lead-won'].won).toBe(1)
  })
})

describe('executive brief persistence', () => {
  it('is idempotent per day and keeps revenue explicitly untracked', async () => {
    const now = Date.parse('2026-12-11T12:00:00.000Z')
    const fake = createFakeSupabase()
    const client = asClient(fake)

    const first = await generateExecutiveBrief(client, ORG, 30, now)
    expect(first.revenue.actualRevenue).toBe('NOT_TRACKED')
    expect(first.generatedAt.slice(0, 10)).toBe('2026-12-11')

    const second = await generateExecutiveBrief(client, ORG, 30, now)
    expect(second.revenue.actualRevenue).toBe('NOT_TRACKED')
    expect(fake.tables.relay_executive_briefs).toHaveLength(1)

    const history = await listExecutiveBriefHistory(client, ORG, 30)
    expect(history).toHaveLength(1)
    expect(history[0].brief.revenue.actualRevenue).toBe('NOT_TRACKED')
  })
})

describe('feedback stays auditable without touching preferences', () => {
  it('records a rejected disposition as a decision but no preference update', async () => {
    const fake = createFakeSupabase({
      recommendation_feedback: [],
      preference_updates: [
        {
          id: 'pref-base',
          organization_id: ORG,
          rep_id: REP,
          preference_key: 'messaging_tone',
          previous_value: 0.5,
          new_value: 0.5,
          reason: 'manual',
          source: 'manual',
          reversible: true,
          reverted_at: null,
          created_at: new Date().toISOString(),
        },
      ],
    })
    const client = asClient(fake)

    await recordFeedback(client, {
      orgId: ORG,
      actorRepId: REP,
      recommendationKey: 'rec:no',
      subjectType: 'lead',
      subjectId: 'lead-1',
      state: 'rejected',
      note: 'wrong tone',
    })

    expect(fake.tables.decision_history).toHaveLength(1)
    expect(fake.tables.decision_history[0]).toMatchObject({
      organization_id: ORG,
      subject_type: 'lead',
      subject_id: 'lead-1',
      decision: 'REJECTED',
      source: 'feedback',
    })
    expect(fake.tables.preference_updates).toHaveLength(1)
  })
})
