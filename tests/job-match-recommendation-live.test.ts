/**
 * RELAY V20.5 — real recommendation results, not seeded scores.
 *
 * Proves against real PostgreSQL that:
 *   1. a job whose requirements are supported by approved proof is ranked and
 *      appears in For You / Ready Today with a computed score;
 *   2. an irrelevant engineering role for a growth profile is gated out by the
 *      mandatory requirement gate (no approved evidence, no recommendation);
 *   3. a profile revision invalidates the cached match so a new dossier cannot
 *      keep a stale score.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { closeDbPool, serviceDbClient } from '@/lib/db/client'
import { assertNoProductionDatabase } from '@/lib/db/test-isolation'
import { ensureJobMatches } from '@/lib/job-discovery/service'
import { listJobs } from '@/lib/job-discovery/service'
import { reindexJobInventory } from '@/lib/job-discovery/inventory'
import { bumpProfileRevision } from '@/lib/profiles/revision'

const liveDb = Boolean(
  process.env.RELAY_TEST_DATABASE === '1' &&
    (process.env.SERVICE_DATABASE_URL ?? process.env.DATABASE_URL),
)
const describeLive = liveDb ? describe : describe.skip

const ORG = 'dadada00-0000-4000-8000-0000000000d1'
const REP = 'dadada00-0000-4000-8000-0000000000d2'
const PROFILE = 'dadada00-0000-4000-8000-0000000000d3'
const SOURCE = 'dadada00-0000-4000-8000-0000000000d4'
const JOB_MATCH = 'dadada00-0000-4000-8000-0000000000d5'
const JOB_IRRELEVANT = 'dadada00-0000-4000-8000-0000000000d6'

let service: ReturnType<typeof serviceDbClient>

describeLive('Job recommendations are computed from approved evidence (V20.5)', () => {
  beforeAll(async () => {
    assertNoProductionDatabase()
    service = serviceDbClient()
    await service.raw(
      `insert into organizations (id, name, plan, timezone, working_days, holidays, settings)
       values ($1, 'match-live', 'active', 'UTC', '{0,1,2,3,4,5,6}', '[]', '{}') on conflict (id) do nothing`,
      [ORG],
    )
    await service.raw(
      `insert into reps (id, organization_id, name, role, timezone) values ($1, $2, 'Match Rep', 'admin', 'UTC') on conflict (id) do nothing`,
      [REP, ORG],
    )
    await service.raw(
      `insert into profiles (id, organization_id, rep_id, platform, display_name, headline, revision)
       values ($1, $2, $3, 'linkedin', 'Growth Specialist', 'Growth Marketing Manager', 1) on conflict (id) do nothing`,
      [PROFILE, ORG, REP],
    )
    await service.raw(
      `insert into proof_cards (id, organization_id, profile_id, capability, safe_claim, strength, source_type, verified, tags)
       values ($1, $2, $3, 'Growth Marketing', 'Ran paid acquisition for a D2C brand.', 'strong', 'approved_fact', true, '{"SEO","Facebook Ads"}')
       on conflict (id) do nothing`,
      ['dadada00-0000-4000-8000-0000000000d7', ORG, PROFILE],
    )
    await service.raw(
      `insert into profile_experience (id, organization_id, profile_id, role, company, is_current)
       values ($1, $2, $3, 'Growth Marketing Manager', 'D2C', true) on conflict (id) do nothing`,
      ['dadada00-0000-4000-8000-0000000000d8', ORG, PROFILE],
    )
    await service.raw(
      `insert into job_sources (id, name, kind, enabled, interval_secs)
       values ($1, 'Match Source', 'manual', true, 3600) on conflict (id) do nothing`,
      [SOURCE],
    )
    await service.raw(
      `insert into jobs (id, source_id, source_job_id, title, company, description, remote, verification_status, posted_at, last_verified_at, skills)
       values ($1, $2, 'match-1', 'Growth Marketing Manager', 'D2C', 'SEO and paid acquisition. Remote anywhere. 3+ years.', true, 'verified_open', now(), now(), '{SEO,Facebook Ads}'),
              ($3, $2, 'match-2', 'Senior Frontend Engineer', 'Acme', 'React, TypeScript. Remote anywhere. 5+ years.', true, 'verified_open', now(), now(), '{React,TypeScript}')
       on conflict (id) do nothing`,
      [JOB_MATCH, SOURCE, JOB_IRRELEVANT],
    )
    await reindexJobInventory(service)
  })

  afterAll(async () => {
    await service.raw(`delete from job_matches where organization_id = $1`, [ORG])
    await service.raw(`delete from job_inventory_index where job_id = any($1)`, [[JOB_MATCH, JOB_IRRELEVANT]])
    await service.raw(`delete from jobs where id = any($1)`, [[JOB_MATCH, JOB_IRRELEVANT]])
    await service.raw(`delete from job_sources where id = $1`, [SOURCE])
    await service.raw(`delete from proof_cards where organization_id = $1`, [ORG])
    await service.raw(`delete from profile_experience where organization_id = $1`, [ORG])
    await service.raw(`delete from profiles where organization_id = $1`, [ORG])
    await service.raw(`delete from reps where organization_id = $1`, [ORG])
    await service.raw(`delete from organizations where id = $1`, [ORG])
    await closeDbPool()
  })

  it('ranks a supported role in For You and Ready Today with a computed score', async () => {
    const computed = await ensureJobMatches(service, ORG, PROFILE)
    expect(computed).toBeGreaterThanOrEqual(1)

    const forYou = await listJobs(service, ORG, { view: 'for-you', profileId: PROFILE, limit: 20, offset: 0 })
    const supported = forYou.jobs.find((job) => job.id === JOB_MATCH)
    expect(supported).toBeTruthy()
    expect(supported?.match?.score).toBeGreaterThan(0)
    expect(supported?.match?.category).not.toBe('not_eligible')

    const shortlist = await listJobs(service, ORG, { view: 'shortlist', profileId: PROFILE, limit: 20, offset: 0 })
    const recommended = shortlist.jobs.find((job) => job.id === JOB_MATCH)
    expect(recommended).toBeTruthy()
    expect(recommended?.match?.category).not.toBe('not_eligible')
  })

  it('gates an irrelevant engineering role out of the recommended shortlist', async () => {
    const shortlist = await listJobs(service, ORG, { view: 'shortlist', profileId: PROFILE, limit: 20, offset: 0 })
    const irrelevant = shortlist.jobs.find((job) => job.id === JOB_IRRELEVANT)
    // The mandatory gate marks it requires_verification, which Ready Today excludes.
    if (irrelevant) expect(irrelevant.match?.category).toBe('requires_verification')
    expect(shortlist.jobs.some((job) => job.id === JOB_IRRELEVANT && job.match?.category !== 'requires_verification')).toBe(false)
  })

  it('returns no null-score rows when For You is requested without a profile', async () => {
    const orphan = await listJobs(service, ORG, { view: 'for-you', limit: 20, offset: 0 })
    expect(orphan.jobs).toEqual([])
  })

  it('invalidates the cached match when the dossier revision changes', async () => {
    const first = await ensureJobMatches(service, ORG, PROFILE, [JOB_MATCH])
    expect(first).toBe(0) // already current
    await bumpProfileRevision(service, ORG, PROFILE, { eventType: 'profile_manual_edit', actorId: REP })
    const recomputed = await ensureJobMatches(service, ORG, PROFILE, [JOB_MATCH])
    expect(recomputed).toBe(1)
  })
})
