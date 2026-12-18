/**
 * V20.5 live-DB regressions:
 *   1. ensureJobMatches actually persists a match row (the `profile` table bug).
 *   2. AI context staleness invalidation + deterministic refresh + version row.
 *
 * Runs against the disposable live database only.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Pool } from 'pg'
import { ensureJobMatches, invalidateJobMatches } from '@/lib/job-discovery/service'
import { markProfileAiContextStale, refreshProfileAiContext, assembleAiContext } from '@/lib/profile-intelligence/ai-context'
import { createServiceSupabase } from '@/lib/supabase/service'
import type { DbClient } from '@/lib/db/types'

// Service/owner role for fixture writes and reads; RLS does not apply.
const url = process.env.TEST_DATABASE_URL ?? process.env.SERVICE_DATABASE_URL
const pool = new Pool({ connectionString: url })

const ORG = '11111111-1111-1111-1111-111111111111'
const REP = 'aaaaaaaa-0000-0000-0000-000000000002'
const PROFILE = '44444444-4444-4444-4444-444444444444'
const JOB = '55555555-5555-5555-5555-555555555555'

async function reset() {
  await pool.query('delete from job_matches where job_id = $1', [JOB])
  await pool.query('delete from jobs where id = $1', [JOB])
  await pool.query('delete from profile_ai_context_versions where profile_id = $1', [PROFILE])
  await pool.query('delete from profiles where id = $1', [PROFILE])
  await pool.query(
    `insert into profiles (id, rep_id, organization_id, platform, full_name, display_name, "current_role", headline,
       primary_skills, service_capabilities, industries, technologies, differentiators, ai_context_freshness)
     values ($1, $2, $3, 'upwork', 'Madiha Irfan', 'Madiha Irfan', 'Digital Growth Specialist',
       'SEO & Digital Marketing Specialist', '["SEO","GEO"]', '["SEO, GEO and AEO"]', '["SaaS"]', '["GA4","GTM"]',
       '["Accountable for outcomes"]', 'fresh')`,
    [PROFILE, REP, ORG],
  )
  await pool.query(
    `insert into jobs (id, source_id, source_job_id, title, company, verification_status, remote, posted_at, last_seen_at, description, skills)
     values ($1, 'remoteok', 'v205-1', 'AI Platform Engineer', 'Supabase', 'recently_seen', true, now(), now(),
       'Python machine-learning infrastructure on GCP with PostgreSQL.', '{Python,PostgreSQL,GCP}')`,
    [JOB],
  )
}

describe.skipIf(!url)('V20.5 matching + AI context (live DB)', () => {
  let db: DbClient

  beforeAll(async () => {
    process.env.DATABASE_URL = url
    process.env.SERVICE_DATABASE_URL = url
    process.env.RELAY_DB_PROVIDER = 'postgres'
    db = createServiceSupabase()
    await reset()
  })

  afterAll(async () => {
    await reset()
    await pool.end()
  })

  it('ensureJobMatches persists a match for the profile', async () => {
    const computed = await ensureJobMatches(db, ORG, PROFILE, [JOB])
    expect(computed).toBe(1)
    const { rows } = await pool.query('select score, category, score_version from job_matches where job_id = $1 and profile_id = $2', [JOB, PROFILE])
    expect(rows).toHaveLength(1)
    expect(rows[0].score_version).toBe(4)
  })

  it('invalidateJobMatches drops the cached row so the next read recomputes', async () => {
    await invalidateJobMatches(db, ORG, PROFILE)
    const { rows } = await pool.query('select count(*)::int n from job_matches where job_id = $1 and profile_id = $2', [JOB, PROFILE])
    expect(rows[0].n).toBe(0)
  })

  it('marks derived AI context stale and refreshes it deterministically', async () => {
    await markProfileAiContextStale(db, PROFILE)
    const stale = await pool.query('select ai_context_freshness, ai_context_revision from profiles where id = $1', [PROFILE])
    expect(stale.rows[0].ai_context_freshness).toBe('stale')
    const staleRevision = Number(stale.rows[0].ai_context_revision)

    await refreshProfileAiContext(db, PROFILE)
    const fresh = await pool.query('select ai_context_freshness, ai_context_revision, ai_context from profiles where id = $1', [PROFILE])
    expect(fresh.rows[0].ai_context_freshness).toBe('fresh')
    expect(Number(fresh.rows[0].ai_context_revision)).toBe(staleRevision + 1)
    expect(fresh.rows[0].ai_context.capabilities).toContain('SEO, GEO and AEO')

    const versions = await pool.query('select revision, freshness, approval_status from profile_ai_context_versions where profile_id = $1 order by revision', [PROFILE])
    expect(versions.rows.length).toBe(1)
    expect(versions.rows[0].freshness).toBe('fresh')
    expect(versions.rows[0].approval_status).toBe('approved')
  })

  it('assembleAiContext is deterministic and invents nothing', () => {
    const first = assembleAiContext({
      profile: { displayName: 'Madiha Irfan', currentRole: 'Digital Growth Specialist', serviceCapabilities: ['SEO'], industries: ['SaaS'], technologies: ['GA4'], differentiators: ['Accountable'] } as never,
      evidence: { proofCards: [], portfolioProjects: [] },
    })
    const second = assembleAiContext({
      profile: { displayName: 'Madiha Irfan', currentRole: 'Digital Growth Specialist', serviceCapabilities: ['SEO'], industries: ['SaaS'], technologies: ['GA4'], differentiators: ['Accountable'] } as never,
      evidence: { proofCards: [], portfolioProjects: [] },
    })
    expect(first).toEqual(second)
    expect(first.identitySummary).toContain('Madiha Irfan')
  })
})
