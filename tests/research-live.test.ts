/**
 * Durable research runs — LIVE against a disposable PostgreSQL.
 * Proves the run survives a process restart (it is a row, not a temp file),
 * that the organization scope holds, and that cross-org reads are denied.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { closeDbPool, dbClientFor, serviceDbClient } from '@/lib/db/client'
import { SupabaseStore } from '@/lib/store/supabase-store'
import { createDbResearchStore } from '@/lib/content/research/db-store'
import { startResearchRun } from '@/lib/content/research/run'
import type { Organization, Rep } from '@/lib/domain/types'

const ORG_B = '99999999-9999-9999-9999-999999999999'
const REP_B = '77777777-7777-7777-7777-777777777777'
const AUTH_B = '88888888-8888-8888-8888-888888888888'
const AUTH_A = '12345678-1234-1234-1234-1234567890ab'
const REP_A = '22222222-2222-2222-2222-222222222222'

const liveDb = Boolean(process.env.SERVICE_DATABASE_URL ?? process.env.DATABASE_URL)
const describeLive = liveDb ? describe : describe.skip

describeLive('Durable research runs (live Postgres)', () => {
  let org: Organization
  let store: SupabaseStore
  const personaIds: string[] = []

  beforeAll(async () => {
    const svc = serviceDbClient()
    const { data: orgRow } = await svc
      .from('organizations')
      .select('id, name, plan, billing_customer_id, timezone, working_days, holidays, created_at, settings')
      .eq('id', ORG_B)
      .maybeSingle()
    if (!orgRow) throw new Error(`live fixture: organization ${ORG_B} is missing`)
    org = {
      id: orgRow.id as string,
      name: orgRow.name as string,
      plan: orgRow.plan as Organization['plan'],
      billingCustomerId: (orgRow.billing_customer_id as string) ?? null,
      timezone: (orgRow.timezone as string) ?? 'UTC',
      workingDays: (orgRow.working_days as number[]) ?? [1, 2, 3, 4, 5],
      holidays: (orgRow.holidays as Organization['holidays']) ?? [],
      createdAt: orgRow.created_at as string,
      settings: (orgRow.settings as Record<string, unknown>) ?? {},
    }
    const rep: Rep = {
      id: REP_B,
      name: 'Test Org B Rep',
      role: 'admin',
      organizationId: ORG_B,
      createdAt: new Date().toISOString(),
      timezone: 'UTC',
    }
    store = new SupabaseStore(rep, dbClientFor(AUTH_B), org, null, true)
  })

  afterAll(async () => {
    const svc = serviceDbClient()
    await svc.from('content_research_runs').delete().in('persona_id', personaIds)
    await svc.from('content_personas').delete().in('id', personaIds)
    await closeDbPool()
  })

  it('persists a run as a row that survives a new client/adapter instance', async () => {
    const persona = await store.createContentPersona({
      repId: REP_B,
      displayName: 'Research live QA',
      platforms: ['linkedin'],
    })
    personaIds.push(persona.id)

    const dbStore = createDbResearchStore(dbClientFor(AUTH_B))
    const started = await startResearchRun({
      personaId: persona.id,
      organizationId: org.id,
      profession: 'recruiting',
      query: 'hiring strategy',
      store: dbStore,
      fetchSource: {
        async search() {
          return [
            { url: 'https://example.com/hiring', title: 'Hiring strategy 2026', excerpt: 'Structured loops cut time to feedback by half.', publishedAt: new Date().toISOString() },
          ]
        },
      },
    })
    expect(started.run.status).toBe('succeeded')
    expect(started.run.sources.length).toBeGreaterThan(0)

    // A brand-new adapter over a brand-new connection must see the same run:
    // that is what "survives a restart" means.
    const reopened = createDbResearchStore(dbClientFor(AUTH_B))
    const runs = await reopened.list(org.id)
    const found = runs.find((run) => run.id === started.run.id)
    expect(found).toBeTruthy()
    expect(found?.sources.length).toBe(started.run.sources.length)
    expect(found?.findings.length).toBe(started.run.findings.length)
  })

  it('enforces one in-flight run per persona', async () => {
    const persona = await store.createContentPersona({
      repId: REP_B,
      displayName: 'Research concurrency QA',
      platforms: ['linkedin'],
    })
    personaIds.push(persona.id)

    const svc = serviceDbClient()
    await svc.from('content_research_runs').insert({
      organization_id: org.id,
      persona_id: persona.id,
      profession: 'recruiting',
      query: 'in flight',
      status: 'running',
    })

    await expect(
      svc.from('content_research_runs').insert({
        organization_id: org.id,
        persona_id: persona.id,
        profession: 'recruiting',
        query: 'second',
        status: 'running',
      }),
    ).resolves.toMatchObject({ error: expect.objectContaining({ message: expect.stringContaining('one_running') }) })
  })

  it('denies another organization read access to a research run', async () => {
    const persona = await store.createContentPersona({
      repId: REP_B,
      displayName: 'Research private QA',
      platforms: ['linkedin'],
    })
    personaIds.push(persona.id)

    const dbStore = createDbResearchStore(dbClientFor(AUTH_B))
    const started = await startResearchRun({
      personaId: persona.id,
      organizationId: org.id,
      profession: 'recruiting',
      query: 'private',
      store: dbStore,
      fetchSource: { async search() { return [{ url: 'https://example.com/private', title: 'Private' }] } },
    })

    const orgAStore = createDbResearchStore(dbClientFor(AUTH_A))
    const visible = (await orgAStore.list('11111111-1111-1111-1111-111111111111')).find((run) => run.id === started.run.id)
    expect(visible).toBeUndefined()

    // Adversarial: read the row directly as org A.
    const orgAClient = dbClientFor(AUTH_A)
    const direct = await orgAClient
      .from('content_research_runs')
      .select('id')
      .eq('id', started.run.id)
    expect(direct.error).toBeNull()
    expect(direct.data ?? []).toHaveLength(0)
    expect(REP_A).toBeTruthy()
  })
})
