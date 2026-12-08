/**
 * V10.2 sender identity review.
 *
 * The manual workflow must be honest: a confirmation or correction is a human
 * decision, recorded as `manual_confirmation`, never a provider receipt. The
 * resolver must say so, the audit must be idempotent where the workflow
 * promises it, and the dead `?tab=sender` deep link must be gone.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import {
  confirmSenderParticipant,
  correctSenderAttribution,
  loadSenderReview,
  markSenderUnresolved,
} from '@/lib/conversation/sender-review'
import { resolveMessageProvenance } from '@/lib/sales/sender-provenance'
import { createFakeSupabase } from './helpers/fake-supabase'
import type { AuthContext } from '@/lib/auth/organization'
import type { LeadDetail } from '@/lib/store/types'

const ORG = 'org-v102'
const OWNER = 'rep-owner'
const OTHER_REP = 'rep-other'

const ACTOR: AuthContext = {
  repId: OWNER,
  orgId: ORG,
  orgName: 'Org',
  organizationRole: 'MEMBER',
  teamMemberships: [],
  managedTeamIds: [],
  memberTeamIds: [],
  capabilities: new Set(),
  isOwner: false,
  isAdmin: false,
  isManager: false,
  isMember: true,
}

const LEAD = {
  id: 'lead-1',
  organizationId: ORG,
  ownerRepId: OWNER,
  company: 'Meltzer Co',
  contactName: 'Pete Meltzer',
  contactTitle: 'Head of Revenue',
  url: 'https://linkedin.com/in/pete',
  status: 'new',
  messages: [],
  outcomes: [],
  followupCount: 0,
  createdAt: '2026-12-07T00:00:00.000Z',
} as unknown as LeadDetail

const INBOUND = {
  id: 'm-in',
  organization_id: ORG,
  lead_id: 'lead-1',
  direction: 'inbound',
  type: 'reply',
  sent_text: 'Thanks for reaching out. I am not in the market.',
  sent_at: '2026-12-07T22:26:12.000Z',
  created_at: '2026-12-07T22:26:12.000Z',
  thread_status: 'UNVERIFIED',
  sender_attribution_status: 'UNKNOWN',
  sender_profile_id: null,
  revenue_identity_id: null,
  sender_confirmed_at: null,
  sender_confirmed_by: null,
}

const OUTBOUND = {
  id: 'm-out',
  organization_id: ORG,
  lead_id: 'lead-1',
  direction: 'outbound',
  type: 'dm',
  sent_text: 'Hi Pete, would you be open to a short call?',
  sent_at: '2026-12-07T21:26:12.000Z',
  created_at: '2026-12-07T21:26:12.000Z',
  thread_status: 'UNVERIFIED',
  sender_attribution_status: 'KNOWN',
  sender_profile_id: 'p-1',
  revenue_identity_id: null,
  sender_confirmed_at: null,
  sender_confirmed_by: null,
}

function makeStore(fake: ReturnType<typeof createFakeSupabase>, lead: LeadDetail = LEAD) {
  return {
    getSupabaseClient: () => fake.client,
    getLead: async () => lead,
    listAllProfiles: async () => [],
    listAllReps: async () => [{ id: OWNER, name: 'Owner' }],
  }
}

describe('V10.2 sender identity review', () => {
  it('confirms a participant, sets VERIFIED and writes one audit row (idempotent)', async () => {
    const fake = createFakeSupabase({ messages: [INBOUND], sender_confirmations: [] })
    const store = makeStore(fake)

    const first = await confirmSenderParticipant(store, 'lead-1', 'm-in', ACTOR, 'Checked their LinkedIn')
    expect(first.ok).toBe(true)
    expect(first.idempotent).toBeFalsy()

    const message = fake.tables.messages.find((row) => row.id === 'm-in')!
    expect(message.thread_status).toBe('VERIFIED')
    expect(message.sender_confirmed_at).toBeTruthy()
    expect(message.sender_confirmed_by).toBe(OWNER)

    const audits = fake.tables.sender_confirmations
    expect(audits).toHaveLength(1)
    expect(audits[0].action).toBe('CONFIRMED_PARTICIPANT')
    expect(audits[0].actor_rep_id).toBe(OWNER)
    expect(audits[0].evidence.source).toBe('manual_confirmation')
    expect(audits[0].evidence.basis).toBe('participant')
    expect(audits[0].note).toBe('Checked their LinkedIn')

    const second = await confirmSenderParticipant(store, 'lead-1', 'm-in', ACTOR)
    expect(second.ok).toBe(true)
    expect(second.idempotent).toBe(true)
    expect(fake.tables.sender_confirmations).toHaveLength(1)
  })

  it('refuses to confirm an outbound message', async () => {
    const fake = createFakeSupabase({ messages: [OUTBOUND], sender_confirmations: [] })
    const store = makeStore(fake)
    const result = await confirmSenderParticipant(store, 'lead-1', 'm-out', ACTOR)
    expect(result.ok).toBe(false)
    expect(result.status).toBe(400)
    expect(fake.tables.sender_confirmations).toHaveLength(0)
  })

  it('corrects an attribution with an audit and never invents provider evidence', async () => {
    const fake = createFakeSupabase({
      messages: [OUTBOUND],
      profiles: [{ id: 'p-2', organization_id: ORG, rep_id: OWNER, platform: 'linkedin', display_name: 'QA Sender' }],
      sender_confirmations: [],
    })
    const store = makeStore(fake)

    const result = await correctSenderAttribution(store, 'lead-1', 'm-out', ACTOR, {
      senderProfileId: 'p-2',
      note: 'The recorded profile was wrong.',
    })
    expect(result.ok).toBe(true)

    const audits = fake.tables.sender_confirmations
    expect(audits).toHaveLength(1)
    expect(audits[0].action).toBe('CORRECTED_ATTRIBUTION')
    expect(audits[0].evidence.source).toBe('manual_confirmation')
    expect(audits[0].evidence.from.senderProfileId).toBe('p-1')
    expect(audits[0].evidence.to.senderProfileId).toBe('p-2')
    expect(JSON.stringify(audits[0])).not.toContain('provider_receipt')

    const message = fake.tables.messages.find((row) => row.id === 'm-out')!
    expect(message.sender_profile_id).toBe('p-2')
    expect(message.sender_attribution_status).toBe('KNOWN')
    expect(message.sender_confirmed_at).toBeTruthy()

    const provenance = resolveMessageProvenance(
      {
        id: 'm-out',
        direction: 'outbound',
        senderProfileId: 'p-2',
        senderAttributionStatus: 'KNOWN',
        senderConfirmedAt: message.sender_confirmed_at,
        senderConfirmedBy: OWNER,
      },
      { profiles: [{ id: 'p-2', repId: OWNER, platform: 'linkedin', displayName: 'QA Sender' }] },
    )
    expect(provenance.verification).toBe('PARTIALLY_VERIFIED')
    expect(provenance.evidenceSource).toBe('manual_confirmation')
    expect(provenance.explanation).toContain('Manually')
    expect(provenance.explanation).not.toContain('provider_receipt')
  })

  it('rejects a correction to a profile outside the organization', async () => {
    const fake = createFakeSupabase({ messages: [OUTBOUND], sender_confirmations: [] })
    const store = makeStore(fake)
    const result = await correctSenderAttribution(store, 'lead-1', 'm-out', ACTOR, { senderProfileId: 'p-foreign' })
    expect(result.ok).toBe(false)
    expect(result.status).toBe(400)
    expect(fake.tables.sender_confirmations).toHaveLength(0)
  })

  it('marks a conflict unresolved and clears the manual confirmation', async () => {
    const fake = createFakeSupabase({
      messages: [{
        ...INBOUND,
        thread_status: 'VERIFIED',
        sender_confirmed_at: '2026-12-08T00:00:00.000Z',
        sender_confirmed_by: OWNER,
      }],
      sender_confirmations: [],
    })
    const store = makeStore(fake)

    const result = await markSenderUnresolved(store, 'lead-1', 'm-in', ACTOR, 'Identity could not be reconciled.')
    expect(result.ok).toBe(true)

    const message = fake.tables.messages.find((row) => row.id === 'm-in')!
    expect(message.thread_status).toBe('UNVERIFIED')
    expect(message.sender_confirmed_at).toBeNull()
    expect(message.sender_confirmed_by).toBeNull()

    const audits = fake.tables.sender_confirmations
    expect(audits).toHaveLength(1)
    expect(audits[0].action).toBe('MARKED_UNRESOLVED')
    expect(audits[0].evidence.source).toBe('manual_confirmation')
    expect(audits[0].evidence.basis).toBe('unresolved')

    const provenance = resolveMessageProvenance(message)
    expect(provenance.verification).toBe('UNVERIFIED')
    expect(provenance.evidenceSource).toBe('inferred')
  })

  it('keeps manual confirmation distinct from provider verification', () => {
    const context = { reps: [{ id: OWNER, name: 'Owner' }] }
    const manual = resolveMessageProvenance(
      {
        id: 'm-in',
        direction: 'inbound',
        threadStatus: 'VERIFIED',
        senderConfirmedAt: '2026-12-08T00:00:00.000Z',
        senderConfirmedBy: OWNER,
      },
      context,
    )
    expect(manual.verification).toBe('VERIFIED')
    expect(manual.evidenceSource).toBe('manual_confirmation')
    expect(manual.explanation).toContain('Manually confirmed by Owner')

    const provider = resolveMessageProvenance({ id: 'm-in', direction: 'inbound', threadStatus: 'VERIFIED' }, context)
    expect(provider.evidenceSource).toBe('verified_thread_record')
    expect(provider.evidenceSource).not.toBe('manual_confirmation')

    // The resolver never claims a provider receipt for a locally recorded row.
    for (const provenance of [manual, provider]) {
      expect(provenance.evidenceSource).not.toBe('provider_receipt')
    }
  })

  it('does not overwrite a provider/thread verification with a manual one', async () => {
    const fake = createFakeSupabase({
      messages: [{ ...INBOUND, thread_status: 'VERIFIED' }],
      sender_confirmations: [],
    })
    const store = makeStore(fake)
    const result = await confirmSenderParticipant(store, 'lead-1', 'm-in', ACTOR)
    expect(result.ok).toBe(true)
    expect(result.idempotent).toBe(true)
    expect(fake.tables.sender_confirmations).toHaveLength(0)
    const message = fake.tables.messages.find((row) => row.id === 'm-in')!
    expect(message.sender_confirmed_at).toBeNull()
  })

  it('loads the review view with provenance, evidence and audit history', async () => {
    const fake = createFakeSupabase({
      messages: [INBOUND, OUTBOUND],
      sender_confirmations: [{
        id: 1,
        organization_id: ORG,
        message_id: 'm-in',
        lead_id: 'lead-1',
        action: 'CONFIRMED_PARTICIPANT',
        actor_rep_id: OTHER_REP,
        evidence: { source: 'manual_confirmation', basis: 'participant' },
        note: null,
        created_at: '2026-12-08T00:00:00.000Z',
      }],
    })
    const store = makeStore(fake)
    const data = await loadSenderReview(store, 'lead-1', ACTOR)
    expect(data).not.toBeNull()
    expect(data!.unverifiedCount).toBe(1)
    expect(data!.messages).toHaveLength(2)
    expect(data!.confirmations).toHaveLength(1)
    expect(data!.confirmations[0].actorName).toBeNull() // OTHER_REP is not in the reps list
    const inbound = data!.messages.find((message) => message.id === 'm-in')!
    expect(inbound.evidence.leadContact.name).toBe('Pete Meltzer')
    expect(inbound.evidence.leadContact.title).toBe('Head of Revenue')
    expect(inbound.provenance.verification).toBe('UNVERIFIED')
  })

  it('denies a rep who neither owns the lead nor manages', async () => {
    const fake = createFakeSupabase({ messages: [INBOUND], sender_confirmations: [] })
    const store = makeStore(fake)
    const result = await confirmSenderParticipant(store, 'lead-1', 'm-in', { ...ACTOR, repId: 'rep-stranger' })
    expect(result.ok).toBe(false)
    expect(result.status).toBe(404)
  })

  it('removes the dead ?tab=sender deep link', () => {
    const root = process.cwd()
    const read = (rel: string) => readFileSync(path.join(root, rel), 'utf8')
    const qa = read('src/components/admin/qa-center.tsx')
    expect(qa).not.toContain('?tab=sender')
    expect(qa).toContain('senderReview=1')

    const trust = read('src/components/leads/lead-trust-and-thesis.tsx')
    expect(trust).not.toContain('?tab=conversation')
    expect(trust).toContain('SenderReviewPanel')
  })
})
