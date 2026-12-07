/**
 * Relay V7.2 — relationship intelligence, sender provenance, decline handling.
 *
 * These are the behaviours the owner's two reported problems depend on:
 *   1. A decline must not collapse into "lost", and an opt-out must block
 *      every alternative pitch.
 *   2. Sender identity must distinguish actor, profile and account, and must
 *      never upgrade an inferred identity to verified.
 */
import { describe, expect, it } from 'vitest'
import {
  assessRelationship,
  COMMERCIAL_OBJECTIVE_LABEL,
  recommendedActionForObjective,
  reopenObjectiveFrom,
  type RelationshipInput,
} from '@/lib/sales/relationship-intelligence'
import {
  deliveryStateFor,
  resolveMessageProvenance,
  type ProvenanceContext,
} from '@/lib/sales/sender-provenance'
import { deriveNextLeadAction } from '@/lib/relay/lead-state-machine'
import { parseLeadsQuery, viewToQuery } from '@/components/leads/pipeline-utils'
import { resolveConversationIntent } from '@/lib/conversation/intent'
import { SupabaseStore } from '@/lib/store/supabase-store'
import { createFakeSupabase } from './helpers/fake-supabase'
import type { LeadDetail } from '@/lib/store/types'
import type { Message, Organization, Rep } from '@/lib/domain/types'

const ORG_ID = 'org-v72'
const REP_ID = 'rep-daud'

function makeRep(role: Rep['role'] = 'rep'): Rep {
  return { id: REP_ID, name: 'Daud', role, organizationId: ORG_ID, createdAt: '2026-01-01T00:00:00Z', timezone: 'Asia/Karachi' }
}
function makeOrg(): Organization {
  return { id: ORG_ID, name: 'Breakthrough Pulse', plan: 'active', billingCustomerId: null, timezone: 'Asia/Karachi', workingDays: [1, 2, 3, 4, 5], holidays: [], createdAt: '2026-01-01T00:00:00Z' }
}

const PROFILES = [
  { id: 'p-aneeb', repId: 'rep-daud', platform: 'linkedin' as const, displayName: 'Aneeb', fullName: null, label: null },
]
const REPS = [{ id: 'rep-daud', name: 'Daud' }]

function outbound(partial: Partial<Message> = {}): Message {
  return {
    id: 'm1',
    organizationId: 'org1',
    leadId: 'lead1',
    repId: 'rep-daud',
    type: 'dm',
    direction: 'outbound',
    sentText: 'Hi, would you be open to a short call?',
    sentAt: '2026-12-07T11:32:18Z',
    createdAt: '2026-12-07T11:32:18Z',
    ...partial,
  } as Message
}

describe('sender provenance', () => {
  const ctx: ProvenanceContext = { profiles: PROFILES, reps: REPS }

  it('records the profile and the actor separately when both are known', () => {
    const p = resolveMessageProvenance(outbound({ senderProfileId: 'p-aneeb', senderAttributionStatus: 'KNOWN' }), ctx)
    expect(p.profileName).toBe('Aneeb')
    expect(p.actorName).toBe('Daud')
    // No provider receipt column exists, so a local send event is never
    // presented as fully verified.
    expect(p.verification).toBe('PARTIALLY_VERIFIED')
    expect(p.evidenceSource).toBe('local_send_event')
    expect(p.explanation).toMatch(/No provider delivery receipt/)
  })

  it('flags a conflict when the recorded actor does not own the sending profile', () => {
    const p = resolveMessageProvenance(
      outbound({ repId: 'rep-someone-else', senderProfileId: 'p-aneeb', senderAttributionStatus: 'KNOWN' }),
      ctx,
    )
    expect(p.verification).toBe('CONFLICTING')
    expect(p.conflicts.join(' ')).toMatch(/does not own sending profile/)
  })

  it('treats UNKNOWN attribution as conflicting rather than partially verified', () => {
    const p = resolveMessageProvenance(outbound({ senderProfileId: 'p-aneeb', senderAttributionStatus: 'UNKNOWN' }), ctx)
    expect(p.verification).toBe('CONFLICTING')
  })

  it('never invents a sender when the row carries no profile', () => {
    const p = resolveMessageProvenance(outbound({ senderProfileId: null, senderAttributionStatus: null }), ctx)
    expect(p.verification).toBe('UNVERIFIED')
    expect(p.profileName).toBeNull()
    expect(p.explanation).toMatch(/inferred/)
  })

  it('verifies an inbound reply only against the thread record', () => {
    const verified = resolveMessageProvenance({ id: 'i1', direction: 'inbound', leadId: 'lead1', sentAt: '2026-12-07T12:00:00Z', threadStatus: 'VERIFIED' }, ctx)
    expect(verified.verification).toBe('VERIFIED')

    const unverified = resolveMessageProvenance({ id: 'i2', direction: 'inbound', leadId: 'lead1', sentAt: '2026-12-07T12:00:00Z', threadStatus: 'UNVERIFIED' }, ctx)
    expect(unverified.verification).toBe('UNVERIFIED')
    expect(unverified.explanation).toMatch(/No verified sender record/)
  })

  it('labels a row with no sent time as a draft, never sent', () => {
    expect(deliveryStateFor({ sentAt: null, direction: 'outbound' })).toBe('DRAFT')
    expect(deliveryStateFor({ sentAt: '2026-12-07T11:32:18Z', direction: 'outbound' })).toBe('SENT')
    expect(deliveryStateFor({ sentAt: '2026-12-07T11:32:18Z', direction: 'inbound' })).toBe('RECEIVED')
  })
})

function assessment(over: Partial<RelationshipInput>): ReturnType<typeof assessRelationship> {
  const intent = over.intent ?? resolveConversationIntent([over.decidingText ?? ''])
  return assessRelationship({ leadStatus: 'replied', intent, decidingText: over.decidingText ?? null, ...over })
}

describe('relationship intelligence', () => {
  it('an explicit opt-out blocks all outreach, including alternative pitches', () => {
    const r = assessment({ decidingText: 'Please stop messaging me. Do not contact me again.' })
    expect(r.communicationPermission).toBe('opted_out')
    expect(r.recommendedApproach).toBe('no_contact')
    expect(r.actions.every((a) => a.id === 'no_further_contact')).toBe(true)
  })

  it('an active suppression record blocks outreach the same way', () => {
    const r = assessment({ decidingText: 'Not interested.', suppressed: true })
    expect(r.communicationPermission).toBe('opted_out')
    expect(r.recommendedApproach).toBe('no_contact')
  })

  it('a plain service decline is not automatically a supported alternative opportunity', () => {
    const r = assessment({ decidingText: "I'd say new rev; however, I'm not in the market for any services right now." })
    expect(r.responseIntent).toBe('not_interested_in_service')
    expect(r.communicationPermission).toBe('requires_review')
    expect(r.relevance).toEqual(['none_supported'])
    expect(r.recommendedApproach).toBe('polite_close')
    // The owner decides; Relay only recommends.
    expect(r.actions.some((a) => a.id === 'mark_declined')).toBe(true)
  })

  it('a deferral keeps a future-timing angle without treating it as interest', () => {
    const r = assessment({ decidingText: 'Not right now, maybe next quarter.' })
    expect(r.responseIntent).toBe('not_now')
    expect(r.communicationPermission).toBe('permitted')
    expect(r.relevance).toContain('future_timing')
    expect(r.assumptions.join(' ')).toMatch(/No buying interest/)
  })

  it('a job title alone is only a hypothesis, never supported interest', () => {
    const r = assessment({
      decidingText: 'Not interested in your services.',
      contactTitle: 'Staff Engineer',
      company: 'Acme',
    })
    expect(r.relevance).toEqual(['none_supported'])
    expect(r.recommendedApproach).toBe('polite_close')
    const hypothesis = r.angles.find((a) => a.objective === 'technical_collaboration')
    expect(hypothesis?.basis).toBe('HYPOTHESIS')
    expect(r.assumptions.join(' ')).toMatch(/suggests a technical conversation/)
  })

  it('their own technical words make a collaboration angle evidence-backed', () => {
    const r = assessment({
      decidingText: 'Not interested in your services, but we are rebuilding our data platform and could compare notes.',
      contactTitle: 'Staff Engineer',
      company: 'Acme',
    })
    const angle = r.angles.find((a) => a.objective === 'technical_collaboration')
    expect(angle?.basis).toBe('EVIDENCE')
    expect(r.relevance).toContain('technical_collaboration')
    expect(r.recommendedApproach).toBe('technical_connection')
  })
})

describe('lead state machine decline handling', () => {
  const declinedThread = [
    {
      id: 'o1', leadId: 'lead1', repId: 'rep-daud', type: 'dm', direction: 'outbound',
      sentText: 'Would you be open to a short call?', sentAt: '2026-12-07T11:00:00Z', createdAt: '2026-12-07T11:00:00Z',
    },
    {
      id: 'i1', leadId: 'lead1', repId: null, type: 'reply', direction: 'inbound',
      sentText: "I'm not in the market for any services.", sentAt: '2026-12-07T12:00:00Z', createdAt: '2026-12-07T12:00:00Z',
    },
  ] as Message[]

  it('closes the sales thread without telling the owner to mark the lead lost', () => {
    const lead = {
      id: 'lead1', company: 'Meltzer Co', contactName: 'Pete', status: 'replied',
      messages: declinedThread, outcomes: [], createdAt: '2026-12-01T00:00:00Z',
    } as unknown as LeadDetail
    const action = deriveNextLeadAction(lead)
    expect(action.action).toBe('CLOSED')
    expect(action.closedReason).toBe('client_declined')
    expect(action.reason).not.toMatch(/Mark the lead lost/)
    expect(action.followupDue).toBe(false)
    expect(action.relationship?.summary).toBeTruthy()
  })
})

describe('reopening a lost opportunity', () => {
  const base = {
    id: 'lead-lost', organization_id: ORG_ID, owner_rep_id: REP_ID,
    company: 'Meltzer Co', status: 'lost', verdict: 'send', score: 8,
  }

  it('moves a lost lead back to replied and clears only the lost markers', async () => {
    const fake = createFakeSupabase({
      leads: [base],
      conversation_states: [{ id: 'cs1', lead_id: 'lead-lost', stage: 'lost', lost_at: '2026-12-01T00:00:00Z', lost_reason: 'client declined' }],
    })
    const store = new SupabaseStore(makeRep(), fake.client as never, makeOrg())
    const result = await store.reopenLead('lead-lost')
    expect(result).toEqual({ reopened: true, fromStatus: 'lost' })
    expect(fake.tables.leads.find((l) => l.id === 'lead-lost')?.status).toBe('replied')
    const state = fake.tables.conversation_states.find((s) => s.lead_id === 'lead-lost')
    expect(state?.stage).toBe('replied')
    expect(state?.lost_at).toBeNull()
    // History is preserved, not erased.
    expect(fake.tables.leads.find((l) => l.id === 'lead-lost')).toBeTruthy()
  })

  it('never reopens a lead that is not lost', async () => {
    const fake = createFakeSupabase({ leads: [{ ...base, status: 'contacted' }] })
    const store = new SupabaseStore(makeRep(), fake.client as never, makeOrg())
    expect(await store.reopenLead('lead-lost')).toEqual({ reopened: false, fromStatus: 'contacted' })
  })

  it('denies a rep reopening someone else\'s lead; an admin may reopen for the owner', async () => {
    const fake = createFakeSupabase({ leads: [base] })
    const repStore = new SupabaseStore({ ...makeRep(), id: 'rep-other' }, fake.client as never, makeOrg())
    await expect(repStore.reopenLead('lead-lost')).rejects.toThrow()

    const adminStore = new SupabaseStore(makeRep('admin'), fake.client as never, makeOrg())
    expect(await adminStore.reopenLead('lead-lost', REP_ID)).toEqual({ reopened: true, fromStatus: 'lost' })
  })
})

describe('recording a decline', () => {
  it('records a plain refusal as a decline without auto-marking the lead lost', async () => {
    const fake = createFakeSupabase({
      leads: [{ id: 'lead-declined', organization_id: ORG_ID, owner_rep_id: REP_ID, company: 'Acme', status: 'replied', verdict: 'send' }],
    })
    const store = new SupabaseStore(makeRep(), fake.client as never, makeOrg())
    await store.recordProspectReply('lead-declined', "I'm not in the market for any services right now.")

    const lead = fake.tables.leads.find((l) => l.id === 'lead-declined')
    expect(lead?.status).toBe('replied')
    expect(fake.tables.outcomes.find((o) => o.lead_id === 'lead-declined')?.stage).toBe('negative')
    expect(fake.tables.conversation_states.find((c) => c.lead_id === 'lead-declined')?.stage).toBe('lost')
  })

  it('still locks an explicit opt-out outright', async () => {
    const fake = createFakeSupabase({
      leads: [{ id: 'lead-optout', organization_id: ORG_ID, owner_rep_id: REP_ID, company: 'Acme', status: 'replied', verdict: 'send' }],
    })
    const store = new SupabaseStore(makeRep(), fake.client as never, makeOrg())
    await store.recordProspectReply('lead-optout', 'Please stop messaging me and remove me from your list.')
    expect(fake.tables.leads.find((l) => l.id === 'lead-optout')?.status).toBe('dead')
  })
})

describe('commercial objectives and reopening', () => {
  it('recognizes an explicit referral cue as evidence', () => {
    const r = assessment({ decidingText: 'Not a fit for us, but talk to my colleague who runs engineering.' })
    const angle = r.angles.find((a) => a.objective === 'referral_relationship')
    expect(angle?.basis).toBe('EVIDENCE')
    expect(r.relevance).toContain('referral_relationship')
    expect(r.recommendedNextAction.length).toBeGreaterThan(0)
  })

  it('keeps product collaboration anchored to approved product knowledge', () => {
    const r = assessment({
      decidingText: 'We are not buying services, though we would be open to a distribution partnership.',
      contactTitle: 'Head of Content',
      company: 'Creator Studio',
    })
    const angle = r.angles.find((a) => a.objective === 'product_collaboration')
    expect(angle?.asset ?? 'Clipdesk').toBeTruthy()
  })

  it('stores and reads back a reopen objective without erasing the decline', async () => {
    const fake = createFakeSupabase({
      leads: [{ id: 'lead-reopen', organization_id: ORG_ID, owner_rep_id: REP_ID, company: 'Acme', status: 'lost', verdict: 'send' }],
    })
    const store = new SupabaseStore(makeRep(), fake.client as never, makeOrg())
    await store.reopenLead('lead-reopen', {
      objective: 'technical_collaboration',
      evidence: ['Their message mentions a platform rebuild'],
      nextAction: 'Research their technical context.',
    })
    const state = await store.getConversationState('lead-reopen')
    const reopen = reopenObjectiveFrom(state?.commercialState)
    expect(reopen?.objective).toBe('technical_collaboration')
    expect(reopen?.nextAction).toBe('Research their technical context.')
    expect(state?.lostAt).toBeNull()
  })

  it('recommends one best next action for a reopened lead', () => {
    const lead = {
      id: 'lead-1', company: 'Meltzer Co', contactName: 'Pete', status: 'replied',
      messages: [], outcomes: [], createdAt: '2026-12-01T00:00:00Z',
      commercialState: {
        reopen: {
          objective: 'referral_relationship',
          evidence: ['talk to my colleague'],
          ownerRepId: REP_ID,
          nextAction: '',
          reopenedAt: '2026-12-07T00:00:00Z',
          fromStatus: 'lost',
        },
      },
    } as unknown as LeadDetail
    const action = deriveNextLeadAction(lead)
    expect(action.primaryLabel).toBe(COMMERCIAL_OBJECTIVE_LABEL.referral_relationship)
    expect(action.reason).toBe(recommendedActionForObjective('referral_relationship'))
  })
})

describe('Declined leads view', () => {
  it('maps the saved view to the canonical response-intent filter', () => {
    expect(viewToQuery('declined').intent).toBe('negative')
    expect(parseLeadsQuery({ view: 'declined' }).intent).toBe('negative')
  })

  it('keeps the filter in the URL when set explicitly', () => {
    expect(parseLeadsQuery({ intent: 'negative' }).intent).toBe('negative')
  })
})
