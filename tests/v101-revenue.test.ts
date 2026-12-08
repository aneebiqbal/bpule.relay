/**
 * V10.1 commercial outcomes.
 *
 * One agreed contract per won lead, collected revenue kept separate from the
 * agreed value, org-scoped reads/writes, and an executive brief section that
 * never conflates the two.
 */
import { describe, expect, it } from 'vitest'
import type { DbClient } from '@/lib/db/types'
import { createFakeSupabase } from './helpers/fake-supabase'
import {
  OutcomeNotFound,
  listOutcomes,
  recordOutcome,
  revenueSummary,
  updateCollected,
  writeOff,
} from '@/lib/revenue/service'
import { buildExecutiveBrief, type ExecutiveBriefInput } from '@/lib/executive/brief'
import { loadExecutiveBriefData } from '@/lib/executive/loader'

type Row = Record<string, unknown>

const ORG_A = 'org-a'
const ORG_B = 'org-b'
const REP_A = 'rep-a'
const NOW = Date.parse('2026-12-12T12:00:00.000Z')
const NOW_ISO = new Date(NOW).toISOString()

function asClient(fake: ReturnType<typeof createFakeSupabase>): DbClient {
  return fake.client as unknown as DbClient
}

function leadRow(overrides: Partial<Row> = {}): Row {
  return {
    id: 'lead-a',
    organization_id: ORG_A,
    status: 'won',
    company: 'Acme',
    contact_name: 'Jane',
    source: 'linkedin',
    owner_rep_id: REP_A,
    sender_profile_id: null,
    best_profile_id: null,
    ...overrides,
  }
}

function contractRow(overrides: Partial<Row> = {}): Row {
  return {
    id: 'cc-a',
    organization_id: ORG_A,
    lead_id: 'lead-a',
    owner_rep_id: REP_A,
    acquisition_source: 'linkedin',
    status: 'won',
    budget_earned: '5000.00',
    budget_currency: 'USD',
    collected_amount: null,
    collected_currency: null,
    collected_at: null,
    recorded_by: REP_A,
    recorded_at: NOW_ISO,
    created_at: NOW_ISO,
    updated_at: NOW_ISO,
    ...overrides,
  }
}

function emptyInput(overrides: Partial<ExecutiveBriefInput> = {}): ExecutiveBriefInput {
  return {
    windowDays: 30,
    leads: [],
    conversations: [],
    upworkJobs: [],
    upworkApplications: [],
    tasks: [],
    reps: [],
    trainingRows: [],
    researchRuns: null,
    scoringFeedbackCount: null,
    ...overrides,
  }
}

describe('recordOutcome', () => {
  it('is idempotent per lead: a second record updates the same contract', async () => {
    const fake = createFakeSupabase({
      leads: [leadRow()],
      conversation_states: [{ lead_id: 'lead-a', won_at: NOW_ISO }],
    })
    const client = asClient(fake)
    const auth = { orgId: ORG_A, repId: REP_A }

    const first = await recordOutcome(client, auth, { leadId: 'lead-a', contractValue: 5000, currency: 'USD' })
    const second = await recordOutcome(client, auth, { leadId: 'lead-a', contractValue: 6000, currency: 'USD', note: 'revised' })

    expect(second.id).toBe(first.id)
    expect(fake.tables.client_contracts).toHaveLength(1)
    expect(second.contractValue).toBe(6000)
    expect(second.status).toBe('won')
    expect(second.projectTitle).toBe('Acme engagement')
    expect(second.ownerRepId).toBe(REP_A)
  })

  it('rejects a lead that is not won and an unknown currency or amount', async () => {
    const fake = createFakeSupabase({
      leads: [leadRow({ id: 'lead-new', status: 'new' }), leadRow()],
    })
    const client = asClient(fake)
    const auth = { orgId: ORG_A, repId: REP_A }

    await expect(recordOutcome(client, auth, { leadId: 'lead-new', contractValue: 100 })).rejects.toThrow('LEAD_NOT_WON')
    await expect(recordOutcome(client, auth, { leadId: 'lead-a', contractValue: 100, currency: 'XYZ' })).rejects.toThrow('INVALID_CURRENCY')
    await expect(recordOutcome(client, auth, { leadId: 'lead-a', contractValue: -5 })).rejects.toThrow('INVALID_CONTRACT_VALUE')
    expect(fake.tables.client_contracts ?? []).toHaveLength(0)
  })
})

describe('collected revenue stays separate from the agreed value', () => {
  it('keeps contract value and collected value distinct in the summary', async () => {
    const fake = createFakeSupabase({
      leads: [leadRow()],
      conversation_states: [{ lead_id: 'lead-a', won_at: NOW_ISO }],
    })
    const client = asClient(fake)
    const auth = { orgId: ORG_A, repId: REP_A }
    const outcome = await recordOutcome(client, auth, { leadId: 'lead-a', contractValue: 5000, currency: 'USD' })

    const collected = await updateCollected(client, auth, { id: outcome.id, amount: 2000, currency: 'USD', at: NOW_ISO })
    expect(collected.status).toBe('collected')
    expect(collected.collectedAmount).toBe(2000)
    expect(collected.recordedBy).toBe(REP_A)
    expect(collected.recordedAt).toBeTruthy()

    const summary = await revenueSummary(client, ORG_A, 30, NOW)
    expect(summary.contractValue).toBe(5000)
    expect(summary.collectedValue).toBe(2000)
    expect(summary.wonCount).toBe(1)
    expect(summary.conversionCount).toBe(1)
    expect(summary.currencies).toEqual(['USD'])
    expect(summary.bySource[0]).toMatchObject({ source: 'linkedin', contractValue: 5000, collectedValue: 2000, wonCount: 1 })
    expect(summary.byRep[0]).toMatchObject({ repId: REP_A, contractValue: 5000, collectedValue: 2000 })
  })

  it('allows collecting more than the agreed value but flags it', async () => {
    const fake = createFakeSupabase({
      leads: [leadRow()],
      conversation_states: [{ lead_id: 'lead-a', won_at: NOW_ISO }],
    })
    const client = asClient(fake)
    const auth = { orgId: ORG_A, repId: REP_A }
    const outcome = await recordOutcome(client, auth, { leadId: 'lead-a', contractValue: 100 })

    const collected = await updateCollected(client, auth, { id: outcome.id, amount: 150 })
    expect(collected.overContract).toBe(true)
    const summary = await revenueSummary(client, ORG_A, 30, NOW)
    expect(summary.overContractCount).toBe(1)
  })

  it('writes off an agreed deal and refuses to write off a collected one', async () => {
    const fake = createFakeSupabase({
      leads: [leadRow(), leadRow({ id: 'lead-b', company: 'Beta' })],
      conversation_states: [{ lead_id: 'lead-a', won_at: NOW_ISO }, { lead_id: 'lead-b', won_at: NOW_ISO }],
    })
    const client = asClient(fake)
    const auth = { orgId: ORG_A, repId: REP_A }
    const outcome = await recordOutcome(client, auth, { leadId: 'lead-a', contractValue: 100 })

    const written = await writeOff(client, auth, { id: outcome.id, note: 'client churned' })
    expect(written.status).toBe('written_off')
    expect(written.evidenceNote).toBe('client churned')

    const collected = await recordOutcome(client, auth, { leadId: 'lead-b', contractValue: 100 })
    await updateCollected(client, auth, { id: collected.id, amount: 100 })
    await expect(writeOff(client, auth, { id: collected.id })).rejects.toThrow('OUTCOME_ALREADY_COLLECTED')
  })
})

describe('currency and amount validation', () => {
  it('rejects unknown currencies and negative amounts on collection too', async () => {
    const fake = createFakeSupabase({
      leads: [leadRow()],
      conversation_states: [{ lead_id: 'lead-a', won_at: NOW_ISO }],
    })
    const client = asClient(fake)
    const auth = { orgId: ORG_A, repId: REP_A }
    const outcome = await recordOutcome(client, auth, { leadId: 'lead-a', contractValue: 100 })

    await expect(updateCollected(client, auth, { id: outcome.id, amount: 10, currency: 'NOPE' })).rejects.toThrow('INVALID_CURRENCY')
    await expect(updateCollected(client, auth, { id: outcome.id, amount: -1 })).rejects.toThrow('INVALID_AMOUNT')
  })
})

describe('organization scoping', () => {
  it('never reads or writes another tenant’s outcome', async () => {
    const fake = createFakeSupabase({
      leads: [leadRow(), leadRow({ id: 'lead-b', organization_id: ORG_B, owner_rep_id: 'rep-b' })],
      conversation_states: [{ lead_id: 'lead-a', won_at: NOW_ISO }],
      client_contracts: [
        contractRow(),
        contractRow({ id: 'cc-b', organization_id: ORG_B, lead_id: 'lead-b', owner_rep_id: 'rep-b' }),
        // An imported portfolio row (no lead) must not appear as an outcome.
        contractRow({ id: 'cc-portfolio', lead_id: null }),
      ],
    })
    const client = asClient(fake)
    const authA = { orgId: ORG_A, repId: REP_A }

    await expect(recordOutcome(client, authA, { leadId: 'lead-b', contractValue: 100 })).rejects.toThrow(OutcomeNotFound)
    await expect(updateCollected(client, authA, { id: 'cc-b', amount: 100 })).rejects.toThrow(OutcomeNotFound)
    await expect(writeOff(client, authA, { id: 'cc-b' })).rejects.toThrow(OutcomeNotFound)

    const list = await listOutcomes(client, ORG_A)
    expect(list).toHaveLength(1)
    expect(list[0].leadId).toBe('lead-a')
    expect(list[0].lead?.company).toBe('Acme')
  })
})

describe('executive brief commercial section', () => {
  it('stays NOT_TRACKED with no recorded outcomes', async () => {
    const fake = createFakeSupabase()
    const client = asClient(fake)
    const summary = await revenueSummary(client, ORG_A, 30, NOW)
    expect(summary).toMatchObject({ contractValue: 0, collectedValue: 0, wonCount: 0, conversionCount: 0, bySource: [], byRep: [] })

    const brief = buildExecutiveBrief(emptyInput(), NOW)
    expect(brief.commercial).toMatchObject({ basis: 'NOT_TRACKED', contractValue: 0, collectedValue: 0, wonCount: 0, bySource: [] })
    expect(brief.revenue.actualRevenue).toBe('NOT_TRACKED')
    expect(brief.revenue.actualRevenueBasis).toBe('NOT_TRACKED')
    expect(brief.revenue.unknownReasons).toContain('Deal revenue is not stored on leads or Upwork jobs.')
  })

  it('reports agreed value separately from collected revenue and attributes by source', () => {
    const brief = buildExecutiveBrief(
      emptyInput({
        commercial: [
          { id: 'cc-a', leadId: 'lead-a', ownerRepId: REP_A, source: 'linkedin', status: 'won', contractValue: 5000, contractCurrency: 'USD', collectedValue: null, collectedCurrency: null },
          { id: 'cc-b', leadId: 'lead-b', ownerRepId: REP_A, source: 'upwork', status: 'collected', contractValue: 3000, contractCurrency: 'USD', collectedValue: 3000, collectedCurrency: 'USD' },
        ],
      }),
      NOW,
    )

    expect(brief.commercial).toMatchObject({ basis: 'RECORDED', contractValue: 8000, collectedValue: 3000, currency: 'USD', wonCount: 2 })
    expect(brief.commercial.bySource.find((row) => row.source === 'linkedin')).toMatchObject({ contractValue: 5000, collectedValue: 0, wonCount: 1 })
    expect(brief.commercial.bySource.find((row) => row.source === 'upwork')).toMatchObject({ contractValue: 3000, collectedValue: 3000, wonCount: 1 })
    expect(brief.revenue.actualRevenue).toBe(3000)
    expect(brief.revenue.actualRevenueBasis).toBe('COLLECTED')
    expect(brief.revenue.actualRevenueLabel).toBe('Collected revenue')
  })

  it('keeps actual revenue NOT_TRACKED when deals are agreed but nothing is collected', () => {
    const brief = buildExecutiveBrief(
      emptyInput({
        commercial: [
          { id: 'cc-a', leadId: 'lead-a', ownerRepId: REP_A, source: 'linkedin', status: 'won', contractValue: 5000, contractCurrency: 'USD', collectedValue: null, collectedCurrency: null },
        ],
      }),
      NOW,
    )
    expect(brief.commercial.basis).toBe('RECORDED')
    expect(brief.revenue.actualRevenue).toBe('NOT_TRACKED')
    expect(brief.revenue.unknownReasons).toContain('Agreed contract value is recorded, but no collections have been recorded yet.')
  })

  it('loads recorded outcomes through the executive loader', async () => {
    const fake = createFakeSupabase({
      leads: [leadRow()],
      client_contracts: [contractRow({ collected_amount: '2000.00', collected_currency: 'USD', status: 'collected' })],
    })
    const input = await loadExecutiveBriefData(asClient(fake), ORG_A, 30, NOW)
    expect(input.commercial).toHaveLength(1)
    expect(input.commercial?.[0]).toMatchObject({ leadId: 'lead-a', contractValue: 5000, collectedValue: 2000, status: 'collected' })
  })
})
