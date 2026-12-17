/**
 * RELAY V20.4 — Direct Apply records and marketplace preparation workflow.
 *
 * Proves against real PostgreSQL that an outcome must declare personal
 * employment vs a company service contract, that only the application owner (or
 * a manager) may record, and that a Fiverr/Contra preparation follows
 * prepared → review → approved → applied with a human confirmation.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { AuthContext } from '@/lib/auth/organization'
import { closeDbPool, serviceDbClient } from '@/lib/db/client'
import { assertNoProductionDatabase } from '@/lib/db/test-isolation'
import {
  createApplicationRecord,
  listApplicationRecords,
} from '@/lib/job-discovery/application-records'
import {
  createPreparation,
  listPreparations,
  recordPreparationOutcome,
  updatePreparation,
} from '@/lib/operations/marketplace-preparations'

const liveDb = Boolean(
  process.env.RELAY_TEST_DATABASE === '1' &&
    (process.env.SERVICE_DATABASE_URL ?? process.env.DATABASE_URL),
)
const describeLive = liveDb ? describe : describe.skip

const RUN = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
const ORG = 'dadada00-0000-4000-8000-0000000000c1'
const ADMIN = 'dadada00-0000-4000-8000-0000000000c2'
const REP = 'dadada00-0000-4000-8000-0000000000c3'
const PROFILE = 'dadada00-0000-4000-8000-0000000000c4'
const JOB = 'dadada00-0000-4000-8000-0000000000c5'
const APPLICATION = 'dadada00-0000-4000-8000-0000000000c6'

let service: ReturnType<typeof serviceDbClient>

function actor(role: 'ADMIN' | 'REP', repId: string): AuthContext {
  return {
    repId,
    orgId: ORG,
    orgName: 'marketplace-live',
    organizationRole: role,
    teamMemberships: [],
    managedTeamIds: [],
    memberTeamIds: [],
    capabilities: new Set(role === 'ADMIN' ? ['MANAGE_TEAM_TARGETS', 'MANAGE_REVENUE_IDENTITIES'] : []),
    isOwner: role === 'ADMIN',
    isAdmin: role === 'ADMIN',
    isManager: role === 'ADMIN',
    isMember: true,
  }
}

describeLive('Direct Apply records + marketplace preparations (V20.4)', () => {
  beforeAll(async () => {
    assertNoProductionDatabase()
    service = serviceDbClient()
    await service.raw(
      `insert into organizations (id, name, plan, timezone, working_days, holidays, settings)
       values ($1, 'marketplace-live', 'active', 'UTC', '{0,1,2,3,4,5,6}', '[]', '{}') on conflict (id) do nothing`,
      [ORG],
    )
    await service.raw(
      `insert into reps (id, organization_id, name, role, timezone) values ($1, $2, 'Mkt Admin', 'admin', 'UTC'), ($3, $2, 'Mkt Rep', 'rep', 'UTC') on conflict (id) do nothing`,
      [ADMIN, ORG, REP],
    )
    await service.raw(
      `insert into profiles (id, organization_id, platform, display_name) values ($1, $2, 'linkedin', 'Mkt Person') on conflict (id) do nothing`,
      [PROFILE, ORG],
    )
    // A board job + application, so the record path has a real parent.
    const sourceId = `src-${RUN}`
    await service.raw(
      `insert into job_sources (id, name, kind) values ($1, 'Rehearsal Source', 'manual') on conflict (id) do nothing`,
      [sourceId],
    )
    await service.raw(
      `insert into jobs (id, title, source_id, source_job_id, apply_url) values ($1, 'Platform Engineer', $2, $3, 'https://example.test/apply') on conflict (id) do nothing`,
      [JOB, sourceId, `job-${RUN}`],
    )
    await service.raw(
      `insert into applications (id, organization_id, job_id, profile_id, rep_id, status, method, notes)
       values ($1, $2, $3, $4, $5, 'applied', 'manual', '') on conflict (id) do nothing`,
      [APPLICATION, ORG, JOB, PROFILE, REP],
    )
  })

  afterAll(async () => {
    await service.raw(`delete from job_application_records where organization_id = $1`, [ORG])
    await service.raw(`delete from marketplace_preparations where organization_id = $1`, [ORG])
    await service.raw(`delete from applications where organization_id = $1`, [ORG])
    await service.raw(`delete from jobs where id = $1`, [JOB])
    await closeDbPool()
  })

  it('requires a contract kind on an outcome and records it', async () => {
    await expect(
      createApplicationRecord(service, actor('ADMIN', ADMIN), JOB, {
        applicationId: APPLICATION,
        kind: 'outcome',
        outcomeType: 'offer',
        note: 'Offer received',
      }),
    ).rejects.toThrow(/personal employment or a company service contract/i)

    const record = await createApplicationRecord(service, actor('REP', REP), JOB, {
      applicationId: APPLICATION,
      kind: 'outcome',
      outcomeType: 'offer',
      contractKind: 'personal_employment',
      valueAmount: 120000,
      note: 'Offer received',
    })
    expect(record.contract_kind).toBe('personal_employment')
    expect(record.value_amount).toBe(120000)

    const reply = await createApplicationRecord(service, actor('REP', REP), JOB, {
      applicationId: APPLICATION,
      kind: 'reply',
      note: 'Recruiter replied',
      occurredAt: '2026-12-10T09:00:00Z',
    })
    expect(reply.outcome_type).toBeNull()

    const records = await listApplicationRecords(service, actor('REP', REP), JOB)
    expect(records.length).toBe(2)
  })

  it('refuses a record on someone else\'s application', async () => {
    const other = 'dadada00-0000-4000-8000-0000000000c7'
    await service.raw(
      `insert into reps (id, organization_id, name, role, timezone) values ($1, $2, 'Other Rep', 'rep', 'UTC') on conflict (id) do nothing`,
      [other, ORG],
    )
    await expect(
      createApplicationRecord(service, actor('REP', other), JOB, {
        applicationId: APPLICATION,
        kind: 'reply',
        note: 'Should be refused',
      }),
    ).rejects.toThrow(/own application/i)
  })

  it('org-scopes the profile and channel and sanitises portfolio evidence', async () => {
    const strayProfile = 'dadada00-0000-4000-8000-0000000000c9'
    await expect(
      createPreparation(service, actor('ADMIN', ADMIN), {
        kind: 'fiverr_gig',
        title: `Cross org ${RUN}`,
        repId: REP,
        profileId: strayProfile,
      }),
    ).rejects.toThrow(/profile not found in this organization/i)

    const draft = await createPreparation(service, actor('ADMIN', ADMIN), {
      kind: 'fiverr_gig',
      title: `Evidence ${RUN}`,
      repId: REP,
      portfolioEvidence: ['  https://example.test/a  ', '', 5, null, { nested: true }] as unknown as string[],
    })
    expect(draft.portfolio_evidence).toEqual(['https://example.test/a'])
  })

  it('walks a Fiverr preparation to applied and records an outcome', async () => {
    const draft = await createPreparation(service, actor('ADMIN', ADMIN), {
      kind: 'fiverr_gig',
      title: `Gig ${RUN}`,
      repId: REP,
      payload: { gig_title: 'I will build a React app', category: 'Web Development' },
      portfolioEvidence: ['https://example.test/portfolio'],
    })
    expect(draft.status).toBe('draft')

    const prepared = await updatePreparation(service, actor('REP', REP), draft.id, { status: 'prepared' })
    expect(prepared.status).toBe('prepared')
    const review = await updatePreparation(service, actor('REP', REP), draft.id, { status: 'review' })
    expect(review.status).toBe('review')

    // A rep cannot approve their own work.
    await expect(updatePreparation(service, actor('REP', REP), draft.id, { status: 'approved' })).rejects.toThrow(/only a manager/i)
    const approved = await updatePreparation(service, actor('ADMIN', ADMIN), draft.id, { status: 'approved' })
    expect(approved.status).toBe('approved')

    const applied = await updatePreparation(service, actor('REP', REP), draft.id, { status: 'applied' })
    expect(applied.status).toBe('applied')
    expect(applied.applied_at).toBeTruthy()

    const withOutcome = await recordPreparationOutcome(service, actor('REP', REP), draft.id, {
      kind: 'buyer_inquiry',
      note: 'Buyer asked about timeline',
    })
    expect(Array.isArray((withOutcome.outcome as Record<string, unknown>).history)).toBe(true)

    const items = await listPreparations(service, actor('ADMIN', ADMIN), { kind: 'fiverr_gig' })
    expect(items.some((item) => item.id === draft.id)).toBe(true)
  })
})
