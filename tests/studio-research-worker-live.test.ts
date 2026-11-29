/**
 * Studio research worker — LIVE against a disposable PostgreSQL.
 *
 * Proves the research executor runs as a durable CONTENT_RESEARCH operational
 * job rather than inside the daily-brief request: enqueue is deduped, the
 * worker records real stage progress, a first-time persona with no topic
 * cluster still gets its findings persisted, and a failing run is retried by
 * the outbox instead of being lost.
 *
 * Requires `.env.test` pointing at a throwaway database (never production).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { closeDbPool, serviceDbClient } from '@/lib/db/client'
import { enqueueResearchRun } from '@/lib/content/research/capture'
import { runOperationalScheduler } from '@/lib/scheduler/run'

const ORG_B = '99999999-9999-9999-9999-999999999999'
const REP_B = '77777777-7777-7777-7777-777777777777'

const liveDb = Boolean(process.env.SERVICE_DATABASE_URL ?? process.env.DATABASE_URL)
const describeLive = liveDb ? describe : describe.skip

describeLive('Studio research worker (live Postgres)', () => {
  const client = serviceDbClient()
  const personaIds: string[] = []
  const jobIds: string[] = []

  beforeAll(async () => {
    // Fail-closed guard is enforced by the vitest config; nothing to do here.
  })

  afterAll(async () => {
    if (personaIds.length > 0) {
      await client.from('content_research_findings').delete().in('persona_id', personaIds)
      await client.from('content_research_runs').delete().in('persona_id', personaIds)
      await client.from('topic_clusters').delete().in('persona_id', personaIds)
      await client.from('content_personas').delete().in('id', personaIds)
    }
    if (jobIds.length > 0) {
      await client.from('operational_jobs').delete().in('id', jobIds)
    }
    await closeDbPool()
  })

  async function makePersona(displayName: string): Promise<string> {
    const { data, error } = await client
      .from('content_personas')
      .insert({ organization_id: ORG_B, rep_id: REP_B, display_name: displayName, platforms: ['linkedin'] })
      .select('id')
      .single()
    if (error) throw new Error(`fixture persona failed: ${error.message}`)
    personaIds.push(data!.id)
    return data!.id
  }

  async function enqueue(personaId: string, query: string, date: string) {
    const result = await enqueueResearchRun(client, {
      organizationId: ORG_B,
      personaId,
      profession: 'hr',
      query,
      businessDate: date,
    })
    const { data: job } = await client
      .from('operational_jobs')
      .select('id')
      .eq('organization_id', ORG_B)
      .eq('dedupe_key', `${personaId}:${date}:hr:${query.toLowerCase().replace(/\s+/g, ' ').trim()}`)
      .single()
    if (job?.id) jobIds.push(job.id)
    return { ...result, jobId: job?.id }
  }

  it('runs research asynchronously, records progress and persists findings for a persona with no cluster', async () => {
    const personaId = await makePersona('Research worker QA')
    const date = new Date().toISOString().slice(0, 10)
    const { runId, enqueued } = await enqueue(personaId, 'HR Tech 2026', date)
    expect(enqueued).toBe(true)

    const summary = await runOperationalScheduler({ organizationId: ORG_B, client, limit: 50, now: new Date() })
    expect(summary.failed).toBe(0)

    const { data: run, error: runError } = await client
      .from('content_research_runs')
      .select('status, stages, findings, cancel_requested')
      .eq('id', runId)
      .single()
    expect(runError).toBeNull()
    expect(run?.status).toBe('succeeded')
    const stages = (run?.stages as Array<{ stage: string; status: string }>) ?? []
    expect(stages.map((s) => s.stage)).toEqual(['PLAN', 'SEARCH', 'RETRIEVE', 'VERIFY', 'CLUSTER', 'RANK'])
    expect(stages.every((s) => s.status === 'done')).toBe(true)
    expect((run?.findings as unknown[]).length).toBeGreaterThan(0)

    // No topic cluster existed; one must have been created so findings persist.
    const { data: clusters } = await client
      .from('topic_clusters')
      .select('id, cluster_name')
      .eq('persona_id', personaId)
    expect(clusters?.length).toBe(1)

    const { data: findings, error: findingsError } = await client
      .from('content_research_findings')
      .select('id, source_url, topic_cluster_id')
      .eq('persona_id', personaId)
    expect(findingsError).toBeNull()
    expect(findings?.length).toBeGreaterThan(0)
    for (const finding of findings ?? []) {
      expect(finding.topic_cluster_id).toBe(clusters![0].id)
      expect(finding.source_url).toMatch(/^https?:\/\//)
    }
  }, 180_000)

  it('does not enqueue a duplicate run for the same persona/day/profession/query', async () => {
    const personaId = await makePersona('Research dedupe QA')
    const date = new Date().toISOString().slice(0, 10)
    const first = await enqueue(personaId, 'hiring strategy', date)
    const second = await enqueue(personaId, 'hiring strategy', date)
    expect(first.enqueued).toBe(true)
    expect(second.enqueued).toBe(false)

    const { count } = await client
      .from('operational_jobs')
      .select('id', { count: 'exact', head: true })
      .eq('organization_id', ORG_B)
      .eq('dedupe_key', `${personaId}:${date}:hr:hiring strategy`)
    expect(count).toBe(1)
  }, 60_000)

  it('records an honest failure and lets the outbox retry it', async () => {
    const personaId = await makePersona('Research failure QA')
    const date = new Date().toISOString().slice(0, 10)
    // No HR feed contains this string, so SEARCH legitimately finds zero items.
    const { runId, jobId } = await enqueue(personaId, 'zzqxnotarealtopic', date)

    await runOperationalScheduler({ organizationId: ORG_B, client, limit: 50, now: new Date() })

    const { data: run } = await client
      .from('content_research_runs')
      .select('status, error, stages')
      .eq('id', runId)
      .single()
    expect(run?.status).toBe('failed')
    expect(run?.error).toBeTruthy()
    // The failed stage is visible, not silently swallowed.
    const stages = (run?.stages as Array<{ stage: string; status: string }>) ?? []
    expect(stages.some((s) => s.status === 'failed')).toBe(true)

    // The job is re-armed for a retry rather than dead-lettered on the first miss.
    const { data: job } = await client
      .from('operational_jobs')
      .select('state, attempt, last_error')
      .eq('id', jobId)
      .single()
    expect(job?.state).toBe('pending')
    expect(job?.attempt).toBe(1)
    expect(job?.last_error).toBeTruthy()
  }, 180_000)

  it('materializes a cache hit under the new job run id so the client can poll it', async () => {
    const personaId = await makePersona('Research cache QA')
    const today = new Date().toISOString().slice(0, 10)
    const tomorrow = new Date(Date.now() + 24 * 3600 * 1000).toISOString().slice(0, 10)

    const first = await enqueue(personaId, 'hiring strategy', today)
    await runOperationalScheduler({ organizationId: ORG_B, client, limit: 50, now: new Date() })

    // A new day is a new dedupe key, so a new job is enqueued; the executor's
    // 24h cache then satisfies it without re-fetching.
    const second = await enqueue(personaId, 'hiring strategy', tomorrow)
    expect(second.enqueued).toBe(true)
    await runOperationalScheduler({ organizationId: ORG_B, client, limit: 50, now: new Date() })

    const { data: run, error } = await client
      .from('content_research_runs')
      .select('status, findings')
      .eq('id', second.runId)
      .single()
    expect(error).toBeNull()
    expect(run?.status).toBe('succeeded')
    expect((run?.findings as unknown[]).length).toBeGreaterThan(0)
  }, 180_000)
})
