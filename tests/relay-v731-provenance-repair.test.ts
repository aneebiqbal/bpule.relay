/**
 * V7.3.1 — historical sender-provenance repair.
 *
 * The repair must be evidence-only: it removes a seller profile from an inbound
 * row and rebuilds an outbound profile from the connected account's linked
 * profile. It never guesses a sender, and the runtime resolver must tell a
 * legitimate delegated send apart from a real conflict.
 */
import { describe, expect, it } from 'vitest'
import {
  classifyProvenanceRow,
  isDelegatedSend,
  planProvenanceRepair,
  type ProvenanceRepairContext,
  type ProvenanceRepairRow,
} from '@/lib/sales/provenance-repair'
import { resolveMessageProvenance } from '@/lib/sales/sender-provenance'
import { SupabaseStore } from '@/lib/store/supabase-store'
import { createFakeSupabase } from './helpers/fake-supabase'
import type { Organization, Rep } from '@/lib/domain/types'

const ORG = 'org-v731'
const OWNER = 'rep-owner'
const ACTOR = 'rep-actor'

const CTX: ProvenanceRepairContext = {
  profiles: [
    { id: 'p-owner', repId: OWNER },
    { id: 'p-other', repId: 'rep-other' },
  ],
  identities: [{ id: 'id-1', profileId: 'p-owner' }],
  assignments: [{ revenueIdentityId: 'id-1', repId: ACTOR }],
  coverage: [{ profileId: 'p-other', repId: ACTOR, active: true }],
}

function row(over: Partial<ProvenanceRepairRow>): ProvenanceRepairRow {
  return {
    id: 'm1',
    organizationId: ORG,
    direction: 'outbound',
    repId: OWNER,
    senderProfileId: 'p-owner',
    revenueIdentityId: 'id-1',
    ...over,
  }
}

describe('provenance repair classification', () => {
  it('removes a seller profile from an inbound row and marks it unknown', () => {
    const d = classifyProvenanceRow(row({ direction: 'inbound', senderProfileId: 'p-owner', repId: ACTOR }), CTX)
    expect(d.category).toBe('INBOUND_SELLER_PROFILE')
    expect(d.repair).toEqual({ senderProfileId: null, senderAttributionStatus: 'UNKNOWN', reason: expect.any(String) })
  })

  it('leaves a clean inbound row alone', () => {
    const d = classifyProvenanceRow(row({ direction: 'inbound', senderProfileId: null }), CTX)
    expect(d.category).toBe('OK')
    expect(d.repair).toBeNull()
  })

  it('rebuilds an outbound profile from the connected account link', () => {
    const mismatch = classifyProvenanceRow(row({ senderProfileId: 'p-other' }), CTX)
    expect(mismatch.category).toBe('OUTBOUND_IDENTITY_PROFILE_MISMATCH')
    expect(mismatch.repair?.senderProfileId).toBe('p-owner')

    const missing = classifyProvenanceRow(row({ senderProfileId: null }), CTX)
    expect(missing.category).toBe('OUTBOUND_PROFILE_FROM_IDENTITY')
    expect(missing.repair?.senderProfileId).toBe('p-owner')
    expect(missing.repair?.senderAttributionStatus).toBe('KNOWN')
  })

  it('recognises a delegated send as legitimate, not a conflict', () => {
    const viaAssignment = classifyProvenanceRow(row({ repId: ACTOR, senderProfileId: 'p-owner' }), CTX)
    expect(viaAssignment.category).toBe('DELEGATED')
    expect(viaAssignment.repair).toBeNull()

    const viaCoverage = classifyProvenanceRow(row({ repId: ACTOR, senderProfileId: 'p-other', revenueIdentityId: null }), CTX)
    expect(viaCoverage.category).toBe('DELEGATED')
  })

  it('keeps an unexplained actor/profile mismatch as a conflict', () => {
    const d = classifyProvenanceRow(row({ repId: 'rep-stranger', senderProfileId: 'p-owner' }), CTX)
    expect(d.category).toBe('CONFLICT')
    expect(d.repair).toBeNull()
    expect(d.keepReason).toMatch(/human/)
  })

  it('keeps a row with no profile and no account as missing evidence', () => {
    const d = classifyProvenanceRow(row({ senderProfileId: null, revenueIdentityId: null }), CTX)
    expect(d.category).toBe('MISSING_EVIDENCE')
    expect(d.repair).toBeNull()
  })

  it('plans counts by category and groups repairs by organization', () => {
    const plan = planProvenanceRepair(
      [
        row({ id: 'a', direction: 'inbound', senderProfileId: 'p-owner' }),
        row({ id: 'b', senderProfileId: 'p-other' }),
        row({ id: 'c', repId: ACTOR, senderProfileId: 'p-owner' }),
        row({ id: 'd', repId: 'rep-stranger', senderProfileId: 'p-owner' }),
        row({ id: 'e', senderProfileId: null, revenueIdentityId: null }),
        row({ id: 'f', senderProfileId: 'p-owner' }),
      ],
      CTX,
    )
    expect(plan.counts).toMatchObject({
      INBOUND_SELLER_PROFILE: 1,
      OUTBOUND_IDENTITY_PROFILE_MISMATCH: 1,
      DELEGATED: 1,
      CONFLICT: 1,
      MISSING_EVIDENCE: 1,
      OK: 1,
    })
    expect(plan.repairCount).toBe(2)
    expect(plan.byOrganization[ORG].map((d) => d.rowId)).toEqual(['a', 'b', 'c', 'd', 'e', 'f'])
  })

  it('delegation is only a seat, never an inference', () => {
    expect(isDelegatedSend(row({ repId: ACTOR, senderProfileId: 'p-owner', revenueIdentityId: 'id-1' }), CTX)).toBe(true)
    expect(isDelegatedSend(row({ repId: ACTOR, senderProfileId: 'p-owner', revenueIdentityId: 'id-1' }), { ...CTX, assignments: [] })).toBe(false)
    expect(isDelegatedSend(row({ repId: ACTOR, senderProfileId: 'p-other', revenueIdentityId: null }), { ...CTX, coverage: [{ profileId: 'p-other', repId: ACTOR, active: false }] })).toBe(false)
  })
})

describe('resolver delegation evidence', () => {
  const profiles = [
    { id: 'p-owner', repId: OWNER, platform: 'linkedin' as const, displayName: 'Owner', fullName: null, label: null },
  ]
  const reps = [{ id: OWNER, name: 'Owner' }, { id: ACTOR, name: 'Actor' }]

  it('does not call a delegated send conflicting when a seat is recorded', () => {
    const p = resolveMessageProvenance(
      { id: 'm', direction: 'outbound', leadId: 'l', sentAt: '2026-12-08T00:00:00Z', repId: ACTOR, senderProfileId: 'p-owner', revenueIdentityId: 'id-1', senderAttributionStatus: 'KNOWN' },
      { profiles, reps, assignments: [{ revenueIdentityId: 'id-1', repId: ACTOR }] },
    )
    expect(p.verification).toBe('PARTIALLY_VERIFIED')
    expect(p.conflicts).toHaveLength(0)
    expect(p.explanation).toMatch(/delegate/)
  })

  it('still flags an unexplained mismatch as conflicting', () => {
    const p = resolveMessageProvenance(
      { id: 'm', direction: 'outbound', leadId: 'l', sentAt: '2026-12-08T00:00:00Z', repId: 'rep-stranger', senderProfileId: 'p-owner', revenueIdentityId: 'id-1', senderAttributionStatus: 'KNOWN' },
      { profiles, reps },
    )
    expect(p.verification).toBe('CONFLICTING')
    expect(p.conflicts.join(' ')).toMatch(/does not own/)
  })
})

function makeRep(): Rep {
  return { id: OWNER, name: 'Owner', role: 'rep', organizationId: ORG, createdAt: '2026-01-01T00:00:00Z', timezone: 'UTC' }
}
function makeOrg(): Organization {
  return { id: ORG, name: 'V731 Org', plan: 'active', billingCustomerId: null, timezone: 'UTC', workingDays: [1, 2, 3, 4, 5], holidays: [], createdAt: '2026-01-01T00:00:00Z' }
}

describe('new message persistence', () => {
  it('persists actor, profile, account, direction and timestamp on an outbound send', async () => {
    const fake = createFakeSupabase({
      leads: [{
        id: 'lead-1', organization_id: ORG, owner_rep_id: OWNER, company: 'Acme',
        status: 'new', verdict: 'send', sender_profile_id: 'p-owner', revenue_identity_id: 'id-1',
      }],
    })
    const store = new SupabaseStore(makeRep(), fake.client as never, makeOrg())
    const result = await store.markContacted('lead-1', 'Hello there', 'dm')
    const message = fake.tables.messages.find((m) => m.id === result.messageId)
    expect(message).toMatchObject({
      rep_id: OWNER,
      sender_profile_id: 'p-owner',
      revenue_identity_id: 'id-1',
      direction: 'outbound',
      sender_attribution_status: 'KNOWN',
    })
    expect(message?.sent_at).toBeTruthy()
  })

  it('persists an inbound reply with no seller profile and the received time', async () => {
    const fake = createFakeSupabase({
      leads: [{ id: 'lead-2', organization_id: ORG, owner_rep_id: OWNER, company: 'Acme', status: 'replied', verdict: 'send' }],
    })
    const store = new SupabaseStore(makeRep(), fake.client as never, makeOrg())
    const received = '2026-12-07T09:15:00.000Z'
    await store.recordProspectReply('lead-2', 'Not right now.', { receivedAt: received, threadStatus: 'VERIFIED' })
    const message = fake.tables.messages.find((m) => m.lead_id === 'lead-2' && m.direction === 'inbound')
    expect(message).toMatchObject({
      rep_id: OWNER,
      sender_profile_id: null,
      revenue_identity_id: null,
      direction: 'inbound',
      sender_attribution_status: 'UNKNOWN',
      thread_status: 'VERIFIED',
      sent_at: received,
    })
  })
})
