/**
 * V21 screening-question state (live DB).
 *
 * Proves against real PostgreSQL that:
 *   - a capture that never saw the application form persists `unknown`,
 *     not an empty list masquerading as "none";
 *   - recording exact questions from the form persists `known_present`;
 *   - clearing them after checking persists `known_absent`.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Pool } from 'pg'
import { SupabaseStore } from '@/lib/store/supabase-store'
import { createServiceSupabase } from '@/lib/supabase/service'
import type { Rep } from '@/lib/domain/types'

const url = process.env.TEST_DATABASE_URL ?? process.env.SERVICE_DATABASE_URL
const pool = new Pool({ connectionString: url })

const ORG = '11111111-1111-1111-1111-111111111111'
const REP = 'aaaaaaaa-0000-0000-0000-000000000002'
const RUN = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
const TITLE = `Screening state fixture ${RUN}`

function storeFor() {
  return new SupabaseStore(
    { id: REP, organization_id: ORG, role: 'rep', status: 'active' } as unknown as Rep,
    createServiceSupabase(),
    { id: ORG, name: 'screening-state-live' } as never,
  )
}

async function cleanup() {
  await pool.query('delete from upwork_jobs where title = $1', [TITLE])
}

describe.skipIf(!url)('V21 screening-question state (live DB)', () => {
  let jobId: string

  beforeAll(async () => {
    await cleanup()
  })

  afterAll(async () => {
    await cleanup()
    await pool.end()
  })

  it('persists unknown when the form was never seen, and records exact questions as present', async () => {
    const store = storeFor()
    const job = await store.createUpworkJob({ title: TITLE, description: 'A captured job post.', screeningQuestions: [] })
    jobId = job.id
    expect(job.screeningQuestionsState).toBe('unknown')

    // The representative reads the real application form and records the exact
    // questions. This is a human act, so it becomes known_present.
    await store.updateUpworkJob(jobId, { screeningQuestions: ['Describe your relevant work?', 'What is your rate?'] }, [REP])
    const present = await store.getUpworkJob(jobId)
    expect(present?.screeningQuestionsState).toBe('known_present')
    expect(present?.screeningQuestions).toEqual(['Describe your relevant work?', 'What is your rate?'])
  })

  it('records known_absent when the representative checked and there are none', async () => {
    const store = storeFor()
    await store.updateUpworkJob(jobId, { screeningQuestions: [] }, [REP])
    const absent = await store.getUpworkJob(jobId)
    expect(absent?.screeningQuestionsState).toBe('known_absent')
    expect(absent?.screeningQuestions).toEqual([])
  })

  it('honours an explicitly captured absent state', async () => {
    const store = storeFor()
    const job = await store.createUpworkJob({
      title: `${TITLE} explicit`,
      description: 'Another captured job post.',
      screeningQuestions: [],
      screeningQuestionsState: 'known_absent',
    })
    expect(job.screeningQuestionsState).toBe('known_absent')
    await pool.query('delete from upwork_jobs where id = $1', [job.id])
  })
})
