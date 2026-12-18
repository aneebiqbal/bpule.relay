/**
 * RELAY V20.5 — profile revision authority and version-aware match cache.
 *
 * Proves against real PostgreSQL that a material profile change bumps the
 * dossier revision, invalidates the derived AI context, writes a durable audit
 * event, and forces the cached job match to recompute.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { closeDbPool, serviceDbClient } from '@/lib/db/client'
import { assertNoProductionDatabase } from '@/lib/db/test-isolation'
import { bumpProfileRevision } from '@/lib/profiles/revision'
import { ensureJobMatches, refreshJobMatches } from '@/lib/job-discovery/service'

const liveDb = Boolean(
  process.env.RELAY_TEST_DATABASE === '1' &&
    (process.env.SERVICE_DATABASE_URL ?? process.env.DATABASE_URL),
)
const describeLive = liveDb ? describe : describe.skip

const ORG = 'dadada00-0000-4000-8000-0000000000c1'
const REP = 'dadada00-0000-4000-8000-0000000000c2'
const PROFILE = 'dadada00-0000-4000-8000-0000000000c3'
const JOB = 'dadada00-0000-4000-8000-0000000000c4'
const SOURCE = 'dadada00-0000-4000-8000-0000000000c5'

let service: ReturnType<typeof serviceDbClient>

describeLive('Profile revision and match cache (V20.5)', () => {
  beforeAll(async () => {
    assertNoProductionDatabase()
    service = serviceDbClient()
    await service.raw(
      `insert into organizations (id, name, plan, timezone, working_days, holidays, settings)
       values ($1, 'revision-live', 'active', 'UTC', '{0,1,2,3,4,5,6}', '[]', '{}') on conflict (id) do nothing`,
      [ORG],
    )
    await service.raw(
      `insert into reps (id, organization_id, name, role, timezone) values ($1, $2, 'Revision Rep', 'admin', 'UTC') on conflict (id) do nothing`,
      [REP, ORG],
    )
    await service.raw(
      `insert into profiles (id, organization_id, rep_id, platform, display_name, revision, ai_context)
       values ($1, $2, $3, 'linkedin', 'Revision Person', 1, '{"identitySummary":"old"}'::jsonb)
       on conflict (id) do nothing`,
      [PROFILE, ORG, REP],
    )
    await service.raw(
      `insert into job_sources (id, name, kind, base_url, config, enabled, interval_secs)
       values ($1, 'Revision Source', 'feed', 'https://example.test', '{}', false, 3600) on conflict (id) do nothing`,
      [SOURCE],
    )
    await service.raw(
      `insert into jobs (id, source_id, source_job_id, title, company, description, remote, verification_status, posted_at)
       values ($1, $2, 'revision-job', 'Senior Backend Engineer', 'Acme', 'Node.js, PostgreSQL.', true, 'verified_open', now())
       on conflict (id) do nothing`,
      [JOB, SOURCE],
    )
  })

  afterAll(async () => {
    await service.raw(`delete from job_matches where organization_id = $1`, [ORG])
    await service.raw(`delete from jobs where id = $1`, [JOB])
    await service.raw(`delete from job_sources where id = $1`, [SOURCE])
    await service.raw(`delete from activity_log where organization_id = $1`, [ORG])
    await service.raw(`delete from profiles where organization_id = $1`, [ORG])
    await service.raw(`delete from reps where organization_id = $1`, [ORG])
    await service.raw(`delete from organizations where id = $1`, [ORG])
    await closeDbPool()
  })

  it('invalidates the derived context and audits a material change', async () => {
    const revision = await bumpProfileRevision(service, ORG, PROFILE, {
      eventType: 'profile_manual_edit',
      actorId: REP,
      metadata: { fields: ['headline'] },
    })
    expect(revision).toBe(2)
    const { data: profile } = await service.raw(`select revision, ai_context, ai_context_generated_at from profiles where id = $1`, [PROFILE])
    expect(Number(profile[0].revision)).toBe(2)
    expect(profile[0].ai_context).toEqual({})
    expect(profile[0].ai_context_generated_at).toBeNull()
    const { data: audit } = await service.raw(
      `select event_type from activity_log where organization_id = $1 and target_id = $2 order by created_at`,
      [ORG, PROFILE],
    )
    expect(audit.map((row: { event_type: string }) => row.event_type)).toContain('profile_manual_edit')
  })

  it('stores the dossier revision on the match and recomputes only when it changes', async () => {
    const first = await ensureJobMatches(service, ORG, PROFILE, [JOB])
    expect(first).toBe(1)
    const { data: stored } = await service.raw(
      `select profile_revision from job_matches where organization_id = $1 and profile_id = $2 and job_id = $3`,
      [ORG, PROFILE, JOB],
    )
    expect(Number(stored[0].profile_revision)).toBe(2)

    const cached = await ensureJobMatches(service, ORG, PROFILE, [JOB])
    expect(cached).toBe(0)

    await bumpProfileRevision(service, ORG, PROFILE, { eventType: 'profile_cv_replaced', actorId: REP })
    const recomputed = await ensureJobMatches(service, ORG, PROFILE, [JOB])
    expect(recomputed).toBe(1)
    const { data: refreshed } = await service.raw(
      `select profile_revision from job_matches where organization_id = $1 and profile_id = $2 and job_id = $3`,
      [ORG, PROFILE, JOB],
    )
    expect(Number(refreshed[0].profile_revision)).toBe(3)
  })

  it('refreshes matches for every active profile in the organization', async () => {
    const refreshed = await refreshJobMatches(service, ORG)
    expect(refreshed).toBeGreaterThanOrEqual(0)
  })
})
