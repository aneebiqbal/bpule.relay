/**
 * Studio research persistence — LIVE against a disposable PostgreSQL.
 *
 * Regression cover for the defects that made Studio silently fall back to
 * generic template ideas for a real persona:
 *   - idea score columns carry CHECK (0..1); a model answering 0..10 aborted
 *     the whole insert,
 *   - the visual director's strategy names are not the column enum,
 *   - regenerating a brief for the same persona+date violated the unique index
 *     (persona_id, local_date, generation_version).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { closeDbPool, dbClientFor, serviceDbClient } from '@/lib/db/client'
import { SupabaseStore } from '@/lib/store/supabase-store'
import type { Organization, Rep } from '@/lib/domain/types'

const ORG_B = '99999999-9999-9999-9999-999999999999'
const REP_B = '77777777-7777-7777-7777-777777777777'
const AUTH_B = '88888888-8888-8888-8888-888888888888'

const liveDb = Boolean(process.env.SERVICE_DATABASE_URL ?? process.env.DATABASE_URL)
const describeLive = liveDb ? describe : describe.skip

describeLive('Studio research persistence (live Postgres)', () => {
  let org: Organization
  let store: SupabaseStore
  const personaIds: string[] = []
  const briefIds: string[] = []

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
    await svc.from('daily_content_ideas').delete().in('brief_id', briefIds)
    await svc.from('daily_content_briefs').delete().in('id', briefIds)
    await svc.from('content_personas').delete().in('id', personaIds)
    await closeDbPool()
  })

  it('persists an idea whose model scores exceed 1 and whose visual type is not the column enum', async () => {
    const persona = await store.createContentPersona({
      repId: REP_B,
      displayName: 'Research QA',
      platforms: ['linkedin'],
    })
    personaIds.push(persona.id)

    const brief = await store.createDailyContentBrief({
      organizationId: org.id,
      personaId: persona.id,
      localDate: '2026-11-28',
      promptVersion: 'test',
    })
    briefIds.push(brief.id)

    // 8.5 / 9 / 7 / 8 is what a 0-10-scale model returns; EDITORIAL_PHOTOGRAPH
    // is the visual director's name, not the enum.
    const idea = await store.createDailyContentIdea({
      briefId: brief.id,
      organizationId: org.id,
      personaId: persona.id,
      ideaType: 'recommended',
      title: 'A specific, non-generic thesis',
      relevanceScore: 8.5,
      noveltyScore: 9,
      credibilityScore: 7,
      insightScore: 8,
      visualType: 'EDITORIAL_PHOTOGRAPH' as never,
      sourceFreshness: 'brand_new' as never,
    })

    expect(Number(idea.relevanceScore)).toBe(1)
    expect(Number(idea.noveltyScore)).toBe(1)
    expect(idea.visualType).toBe('EDITORIAL_GRAPHIC')
    // An unrecognised freshness label is dropped, not rejected.
    expect(idea.sourceFreshness).toBeNull()
  })

  it('regenerating the same persona+date bumps the version instead of violating the unique index', async () => {
    const persona = await store.createContentPersona({
      repId: REP_B,
      displayName: 'Research QA regenerate',
      platforms: ['linkedin'],
    })
    personaIds.push(persona.id)

    const first = await store.createDailyContentBrief({
      organizationId: org.id,
      personaId: persona.id,
      localDate: '2026-11-27',
      generationVersion: 1,
      promptVersion: 'test',
    })
    briefIds.push(first.id)
    const second = await store.createDailyContentBrief({
      organizationId: org.id,
      personaId: persona.id,
      localDate: '2026-11-27',
      generationVersion: (first.generationVersion ?? 1) + 1,
      promptVersion: 'test',
    })
    briefIds.push(second.id)

    expect(second.generationVersion).toBe(first.generationVersion + 1)
    const latest = await store.getLatestDailyContentBrief(persona.id)
    expect(latest?.id).toBe(second.id)
  })

  it('a persona-generated fallback brief is labelled, never passed off as live research', async () => {
    const persona = await store.createContentPersona({
      repId: REP_B,
      displayName: 'Research QA fallback',
      platforms: ['linkedin'],
    })
    personaIds.push(persona.id)
    const brief = await store.createDailyContentBrief({
      organizationId: org.id,
      personaId: persona.id,
      localDate: '2026-11-26',
      promptVersion: 'fallback-v1',
      trendSnapshot: { source: 'fallback', count: 1 },
    })
    briefIds.push(brief.id)
    expect(brief.trendSnapshot).toMatchObject({ source: 'fallback' })
  })
})
