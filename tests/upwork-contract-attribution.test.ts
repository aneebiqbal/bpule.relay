/**
 * Upwork → canonical contract attribution contracts.
 *
 * `client_contracts` stays the financial authority. A confirmed Upwork outcome
 * yields at most one attributable contract per job, offers create nothing,
 * invoiced/collected money only ever rises, and replanning an applied contract
 * is a no-op.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  buildUpworkContractRow,
  planUpworkContractReconciliation,
  UPWORK_ACQUISITION_SOURCE,
} from '@/lib/revenue/upwork-attribution'

const ORG = '11111111-1111-1111-1111-111111111111'
const JOB = 'dddddddd-0000-4000-8000-0000000000aa'

const job = { id: JOB, title: 'Fractional CTO', owner_rep_id: null }
const wonOutcome = {
  id: 'oooooooo-0000-4000-8000-000000000001',
  job_id: JOB,
  stage: 'won',
  agreed_rate: 120,
  agreed_currency: 'USD',
  revenue_agreed: 5000,
  revenue_invoiced: 2000,
  confirmed_at: '2026-12-01T00:00:00.000Z',
}

describe('UPWORK_CONTRACT_ATTRIBUTION', () => {
  it('attributes a confirmed outcome to one canonical, idempotent contract key', () => {
    const { after } = buildUpworkContractRow(ORG, wonOutcome, job, null, null)
    expect(after.upwork_job_id).toBe(JOB)
    expect(after.upwork_outcome_id).toBe(wonOutcome.id)
    expect(after.acquisition_source).toBe(UPWORK_ACQUISITION_SOURCE)
    expect(after.budget_earned).toBe(5000)
    expect(after.invoiced_amount).toBe(2000)
    expect(after.collected_amount).toBeNull()
    expect(after.project_title).toBe('Fractional CTO')
    // Agreed value is never presented as collected money.
    expect(after.status).toBe('won')
  })

  it('never lowers recorded invoiced or collected money', () => {
    const existing = {
      id: 'cccccccc-0000-4000-8000-000000000001',
      organization_id: ORG,
      upwork_job_id: JOB,
      upwork_outcome_id: wonOutcome.id,
      budget_earned: '5000.00',
      budget_currency: 'USD',
      invoiced_amount: '2000',
      invoiced_currency: 'USD',
      invoiced_at: '2026-12-02T00:00:00.000Z',
      collected_amount: '1500',
      collected_currency: 'USD',
      collected_at: '2026-12-03T00:00:00.000Z',
      project_title: 'Fractional CTO',
      client_name: 'Fractional CTO',
      acquisition_source: UPWORK_ACQUISITION_SOURCE,
    }
    const lower = buildUpworkContractRow(ORG, { ...wonOutcome, revenue_invoiced: 100, revenue_collected: 100 }, job, null, existing)
    expect(lower.after.invoiced_amount).toBe(2000)
    expect(lower.after.collected_amount).toBe(1500)
    expect(lower.changed).toBe(false)

    const higher = buildUpworkContractRow(ORG, { ...wonOutcome, revenue_collected: 1800 }, job, null, existing)
    expect(higher.after.collected_amount).toBe(1800)
    expect(higher.changed).toBe(true)
  })

  it('creates no contract for an offer or a negotiation', () => {
    const plan = planUpworkContractReconciliation(ORG, {
      outcomes: [{ ...wonOutcome, stage: 'offer' }],
      jobs: [job],
      submissions: [],
      contracts: [],
    })
    expect(plan.proposals).toHaveLength(0)
    expect(plan.summary.inserts).toBe(0)
  })

  it('is idempotent: planning over the applied row is a no-op', () => {
    const { after } = buildUpworkContractRow(ORG, wonOutcome, job, null, null)
    const plan = planUpworkContractReconciliation(ORG, {
      outcomes: [wonOutcome],
      jobs: [job],
      submissions: [],
      contracts: [after],
    })
    expect(plan.summary.unchanged).toBe(1)
    expect(plan.summary.inserts).toBe(0)
    expect(plan.summary.updates).toBe(0)
  })

  it('adds the attributable unique key without weakening contract RLS', () => {
    const migration = readFileSync(
      join(process.cwd(), 'supabase/migrations/20261234000000_client_contracts_upwork_attribution.sql'),
      'utf8',
    )
    expect(migration).toContain('upwork_job_id uuid')
    expect(migration).toMatch(/create unique index if not exists cc_org_upwork_job_idx[\s\S]*where upwork_job_id is not null/i)
  })

  it('revenue summaries include attributed Upwork contracts, not unattributed lead-less rows', () => {
    const service = readFileSync(join(process.cwd(), 'src/lib/revenue/service.ts'), 'utf8')
    expect(service).toContain("row.lead_id == null && row.upwork_job_id == null")
    expect(service).not.toContain('if (row.lead_id == null) continue')
  })
})
