/**
 * V13.1 communication-preference learning benchmark.
 *
 * Measures whether a manager-approved communication preference, recorded once,
 * is applied to NEW relevant prospects and NOT to unrelated profiles or other
 * organizations, and whether revoking it restores the previous behaviour.
 *
 * Two layers:
 *   1. Deterministic (always runs, no model calls, no database). Validates the
 *      held-out fixture shape/provenance and the contract's scoping + bounding
 *      rules against a local in-memory reference store.
 *   2. LIVE (env-gated, real generation + real `src/lib/relay/learning.ts` +
 *      real disposable database). Executed by the integrator after Agent 2
 *      merges the service and migration. It spends real model calls.
 *
 * LIVE env:
 *   RELAY_V131_LEARNING_BENCH=1        enable the live run (required)
 *   RELAY_TEST_DATABASE=1              disposable-database marker (required)
 *   DATABASE_URL / SERVICE_DATABASE_URL  non-production database (required)
 *   RELAY_V131_LEARNING_BENCH_ONLY=id1,id2  restrict generation to these cases
 *   RELAY_V131_LEARNING_BENCH_JUDGE=0  skip the blinded judge (generation only)
 *   RELAY_V131_LEARNING_BENCH_OUT=path report path
 *                                      (default docs/RELAY_V131_LEARNING_BENCH.json)
 *
 * Expected LIVE call count for the default 4-case run: 8 draft generations
 * (3 before + 1 teaching + 3 after + 1 post-revoke) plus up to 8 judge calls.
 * See docs/RELAY_V131_LEARNING_BENCH.md.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it, test } from 'vitest'
import type { DraftInput } from '@/lib/ai/draft'
import { streamDraft } from '@/lib/ai/draft-stream'
import { generate as runtimeGenerate } from '@/lib/ai/runtime'
import { getUsageSummary } from '@/lib/ai/budget'
import { SCORING_VERSION } from '@/lib/intelligence-v3/versions'
import type { Lead, Message, OutreachStrategy, Profile } from '@/lib/domain/types'
import { COMMERCIAL_OBJECTIVE_LABEL, type CommercialObjective } from '@/lib/sales/relationship-intelligence'
import { computeEditDelta } from '@/lib/relay/edit-learning'
import { dbClientFor, serviceDbClient, closeDbPool } from '@/lib/db/client'
import { assertLiveTestIsolation } from '@/lib/db/test-isolation'
import type { AuthContext } from '@/lib/auth/organization'
import type { DbClient } from '@/lib/db/types'

// ── Fixture ──────────────────────────────────────────────────────────────────

export interface LearningCase {
  id: string
  category: string
  channel: string
  recipient: { name: string | null; company: string; role: string }
  sender: { name: string; role: string; company: string }
  objective: string
  signal: string
  research: string[]
  thread: Array<{ from: 'me' | 'client'; text: string }>
  scope: { organizationId: string; profileId: string }
  expect: {
    intent: string
    max_words?: number
    relevant_to_preference: boolean
    marker?: string
    must_not_contain?: string[]
    after_must_contain?: string[]
    after_must_not_contain?: string[]
  }
  approvedAlternative?: string
  weakness?: string
}

interface LearningFixture {
  version: string
  seed: string
  description: string
  preference: {
    category: string
    preference: string
    scope: { organizationId: string; profileId: string; channel: string; objective: string }
    teachingCase: string
    approvedAlternative: string
  }
  cases: LearningCase[]
}

const FIXTURE = path.resolve(process.cwd(), 'tests/fixtures/v131-learning-cases.json')
const V123_FIXTURE = path.resolve(process.cwd(), 'tests/fixtures/v123-live-heldout-cases.json')
const DEV_FIXTURE = path.resolve(process.cwd(), 'tests/fixtures/v12-live-communication-cases.json')

export function readLearningFixture(file: string = FIXTURE): LearningFixture {
  return JSON.parse(readFileSync(file, 'utf8')) as LearningFixture
}

/** A case is preference-relevant only when org, profile, channel and objective all match. */
export function isRelevantCase(c: LearningCase, pref: LearningFixture['preference']): boolean {
  return (
    c.scope.organizationId === pref.scope.organizationId &&
    c.scope.profileId === pref.scope.profileId &&
    resolveChannel(c.channel) === pref.scope.channel &&
    c.objective === pref.scope.objective
  )
}

// ── Contract reference implementation (deterministic, in-memory) ─────────────
//
// Mirrors docs/RELAY_V13.1_CONTRACT.md §1 so the harness logic is testable
// before Agent 2's `src/lib/relay/learning.ts` lands. The LIVE run exercises
// the real service instead; this stub is never used in production.

export type LearningCategory =
  | 'wrong_identity' | 'wrong_company' | 'generic' | 'poor_relevance'
  | 'unsupported_claim' | 'missed_opportunity' | 'unnecessary_pitch'
  | 'incorrect_tone' | 'excessive_length' | 'incorrect_next_action'

export const PREFERENCE_MAX_CHARS = 500
export const PREFERENCE_DEFAULT_LIMIT = 5
export const PREFERENCE_MAX_LIMIT = 20
export const PREFERENCE_RENDER_MAX_CHARS = 800

export interface LearningPreferenceRow {
  id: string
  organizationId: string
  profileId: string | null
  channel: string | null
  objective: string | null
  category: LearningCategory
  preference: string
  sourceFeedbackId: string | null
  status: 'ACTIVE' | 'REVOKED'
  createdBy: string
  createdAt: number
}

export interface LearningFilter {
  profileId?: string | null
  channel?: string | null
  objective?: string | null
  limit?: number
}

export interface LearningAuth {
  repId: string
  orgId: string
}

/** A stored preference applies when every non-null scope field equals the query. */
export function preferenceMatchesScope(row: LearningPreferenceRow, filter: LearningFilter): boolean {
  return (
    (row.profileId == null || row.profileId === (filter.profileId ?? null)) &&
    (row.channel == null || row.channel === (filter.channel ?? null)) &&
    (row.objective == null || row.objective === (filter.objective ?? null))
  )
}

/** Exact profile/channel/objective matches outrank null-weighted org-wide rows. */
export function specificity(row: LearningPreferenceRow): number {
  return [row.profileId, row.channel, row.objective].filter((v) => v != null).length
}

export function selectPreferences(
  rows: LearningPreferenceRow[],
  orgId: string,
  filter: LearningFilter,
): LearningPreferenceRow[] {
  return rows
    .filter((r) => r.status === 'ACTIVE')
    .filter((r) => r.organizationId === orgId)
    .filter((r) => preferenceMatchesScope(r, filter))
    .sort((a, b) => specificity(b) - specificity(a) || b.createdAt - a.createdAt)
    .slice(0, Math.min(PREFERENCE_MAX_LIMIT, Math.max(1, filter.limit ?? PREFERENCE_DEFAULT_LIMIT)))
    .map((r) => ({ ...r }))
}

/**
 * Render the bounded `Learned preferences:` line. Highest-priority items are
 * added until the next would exceed the 800-char budget; the rest are dropped.
 */
export function renderPreferenceLine(
  items: Array<{ category: LearningCategory; preference: string }>,
): { text: string; included: number; dropped: number } {
  const header = 'Learned preferences:'
  let text = header
  let included = 0
  for (const item of items) {
    const line = `\n- ${item.preference} (${item.category})`
    if (text.length + line.length > PREFERENCE_RENDER_MAX_CHARS) break
    text += line
    included += 1
  }
  return { text, included, dropped: items.length - included }
}

/** In-memory reference store implementing the contract's record/retrieve/revoke. */
export class LocalLearningStore {
  private rows: LearningPreferenceRow[] = []
  private seq = 0

  async record(
    auth: LearningAuth,
    input: {
      profileId?: string | null
      channel?: string | null
      objective?: string | null
      category: LearningCategory
      preference: string
      sourceFeedbackId?: string | null
    },
  ): Promise<{ ok: true; id: string; created: boolean } | { ok: false; error: string }> {
    const preference = input.preference.trim()
    if (!preference) return { ok: false, error: 'A preference is required.' }
    if (preference.length > PREFERENCE_MAX_CHARS) {
      return { ok: false, error: `Preference exceeds ${PREFERENCE_MAX_CHARS} characters.` }
    }
    if (input.sourceFeedbackId) {
      const existing = this.rows.find((r) => r.sourceFeedbackId === input.sourceFeedbackId)
      if (existing) return { ok: true, id: existing.id, created: false }
    }
    const id = `local-${++this.seq}`
    this.rows.push({
      id,
      organizationId: auth.orgId,
      profileId: input.profileId ?? null,
      channel: input.channel ?? null,
      objective: input.objective ?? null,
      category: input.category,
      preference,
      sourceFeedbackId: input.sourceFeedbackId ?? null,
      status: 'ACTIVE',
      createdBy: auth.repId,
      createdAt: this.seq,
    })
    return { ok: true, id, created: true }
  }

  async retrieve(
    auth: LearningAuth,
    filter: LearningFilter,
  ): Promise<Array<{ id: string; category: LearningCategory; preference: string }>> {
    return selectPreferences(this.rows, auth.orgId, filter).map((r) => ({
      id: r.id,
      category: r.category,
      preference: r.preference,
    }))
  }

  async revoke(auth: LearningAuth, id: string): Promise<{ ok: boolean }> {
    const row = this.rows.find((r) => r.id === id && r.organizationId === auth.orgId)
    if (!row) return { ok: false }
    row.status = 'REVOKED'
    return { ok: true }
  }
}

// ── Deterministic tests ──────────────────────────────────────────────────────

describe('V13.1 learning held-out fixture', () => {
  const fixture = readLearningFixture()

  it('is a new 5-8 case set, disjoint from the frozen v123 and dev sets', () => {
    expect(fixture.version).toBeTruthy()
    expect(fixture.cases.length).toBeGreaterThanOrEqual(5)
    expect(fixture.cases.length).toBeLessThanOrEqual(8)

    const ids = fixture.cases.map((c) => c.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids.every((id) => id.startsWith('v131-'))).toBe(true)

    const frozen = new Set([
      ...readLearningFixture(V123_FIXTURE).cases.map((c) => c.id),
      ...readLearningFixture(DEV_FIXTURE).cases.map((c) => c.id),
    ])
    for (const id of ids) {
      expect(frozen.has(id), `held-out id ${id} collides with a frozen set`).toBe(false)
    }
  })

  it('every case matches the fixture shape and declares a consistent relevance flag', () => {
    for (const c of fixture.cases) {
      expect(typeof c.id).toBe('string')
      expect(typeof c.category).toBe('string')
      expect(typeof c.channel).toBe('string')
      expect(typeof c.recipient.company).toBe('string')
      expect(typeof c.recipient.role).toBe('string')
      expect(c.recipient.name === null || typeof c.recipient.name === 'string').toBe(true)
      expect(typeof c.sender.name).toBe('string')
      expect(typeof c.objective).toBe('string')
      expect(typeof c.signal).toBe('string')
      expect(Array.isArray(c.research)).toBe(true)
      expect(Array.isArray(c.thread)).toBe(true)
      expect(typeof c.scope.organizationId).toBe('string')
      expect(typeof c.scope.profileId).toBe('string')
      expect(typeof c.expect.intent).toBe('string')
      expect(c.expect.relevant_to_preference).toBe(isRelevantCase(c, fixture.preference))
    }
  })

  it('covers a relevant prospect, an unrelated profile and a cross-org prospect', () => {
    expect(fixture.cases.some((c) => c.expect.relevant_to_preference)).toBe(true)
    expect(
      fixture.cases.some(
        (c) => !c.expect.relevant_to_preference && c.scope.organizationId === fixture.preference.scope.organizationId,
      ),
      'no same-org unrelated case',
    ).toBe(true)
    expect(
      fixture.cases.some((c) => c.scope.organizationId !== fixture.preference.scope.organizationId),
      'no cross-org case',
    ).toBe(true)
    // The unrelated same-org case must differ on profile or channel/objective,
    // not merely on a missing marker.
    const unrelated = fixture.cases.filter(
      (c) => !c.expect.relevant_to_preference && c.scope.organizationId === fixture.preference.scope.organizationId,
    )
    for (const c of unrelated) {
      const differs =
        c.scope.profileId !== fixture.preference.scope.profileId ||
        c.channel !== fixture.preference.scope.channel ||
        c.objective !== fixture.preference.scope.objective
      expect(differs, `unrelated case ${c.id} shares the preference scope`).toBe(true)
    }
  })

  it('declares a teaching case and a manager-approved alternative', () => {
    const teach = fixture.cases.find((c) => c.id === fixture.preference.teachingCase)
    expect(teach, 'teaching case missing').toBeTruthy()
    expect(teach?.approvedAlternative?.length).toBeGreaterThan(20)
    expect(fixture.preference.approvedAlternative.length).toBeGreaterThan(20)
    expect(fixture.preference.preference.length).toBeLessThanOrEqual(PREFERENCE_MAX_CHARS)
  })
})

describe('V13.1 learning scope classification', () => {
  const fixture = readLearningFixture()

  it('marks exactly the same-org / same-profile / same-channel / same-objective cases relevant', () => {
    const relevant = fixture.cases.filter((c) => isRelevantCase(c, fixture.preference)).map((c) => c.id)
    expect(relevant).toContain('v131-teach-ingestion-migration')
    expect(relevant).toContain('v131-relevant-warehouse-cost')
    expect(relevant).toContain('v131-relevant-streaming-lag')
    expect(relevant).toContain('v131-relevant-schema-drift')
    expect(relevant).not.toContain('v131-unrelated-profile')
    expect(relevant).not.toContain('v131-unrelated-objective')
    expect(relevant).not.toContain('v131-cross-org')
  })
})

describe('V13.1 learning reference store (contract §1)', () => {
  const prefScope = {
    organizationId: 'org-a',
    profileId: 'profile-aneeb',
    channel: 'connection',
    objective: 'technical_exchange',
  }
  const authA = { repId: 'rep-a', orgId: 'org-a' }
  const authB = { repId: 'rep-b', orgId: 'org-b' }

  async function seeded(): Promise<LocalLearningStore> {
    const store = new LocalLearningStore()
    await store.record(authA, { ...prefScope, category: 'generic', preference: 'Name the specific artifact in the first sentence.' })
    return store
  }

  it('retrieves an exact-scope preference for the relevant query', async () => {
    const store = await seeded()
    const rows = await store.retrieve(authA, prefScope)
    expect(rows).toHaveLength(1)
    expect(rows[0].category).toBe('generic')
  })

  it('excludes a different profile, a different objective and a different org', async () => {
    const store = await seeded()
    expect(await store.retrieve(authA, { ...prefScope, profileId: 'profile-madiha' })).toEqual([])
    expect(await store.retrieve(authA, { ...prefScope, objective: 'peer_relationship' })).toEqual([])
    expect(await store.retrieve(authB, prefScope)).toEqual([])
  })

  it('falls back to an org-wide preference when no exact match exists', async () => {
    const store = new LocalLearningStore()
    await store.record(authA, { category: 'incorrect_tone', preference: 'Keep it under 40 words.' })
    const rows = await store.retrieve(authA, prefScope)
    expect(rows).toHaveLength(1)
    expect(rows[0].preference).toContain('40 words')
  })

  it('ranks the exact profile/channel/objective match ahead of the org-wide one', async () => {
    const store = new LocalLearningStore()
    await store.record(authA, { category: 'incorrect_tone', preference: 'Org-wide rule.' })
    await store.record(authA, { ...prefScope, category: 'generic', preference: 'Exact-scope rule.' })
    const rows = await store.retrieve(authA, prefScope)
    expect(rows[0].preference).toBe('Exact-scope rule.')
  })

  it('bounds the rendered line to 800 chars and drops the lowest-priority overflow', async () => {
    const store = new LocalLearningStore()
    for (let i = 0; i < 6; i += 1) {
      await store.record(authA, {
        ...prefScope,
        category: 'generic',
        preference: `rule ${i} ${'x'.repeat(220)}`,
      })
    }
    const rows = await store.retrieve(authA, { ...prefScope, limit: 20 })
    expect(rows.length).toBe(6)
    const rendered = renderPreferenceLine(rows)
    expect(rendered.text.length).toBeLessThanOrEqual(PREFERENCE_RENDER_MAX_CHARS)
    expect(rendered.included).toBeLessThan(6)
    expect(rendered.dropped).toBe(6 - rendered.included)
  })

  it('defaults to 5 and never exceeds 20 retrieved rows', async () => {
    const store = new LocalLearningStore()
    for (let i = 0; i < 30; i += 1) {
      await store.record(authA, { ...prefScope, category: 'generic', preference: `rule ${i}` })
    }
    expect(await store.retrieve(authA, prefScope)).toHaveLength(5)
    expect(await store.retrieve(authA, { ...prefScope, limit: 100 })).toHaveLength(20)
  })

  it('never retrieves a revoked preference', async () => {
    const store = await seeded()
    const [row] = await store.retrieve(authA, prefScope)
    expect((await store.revoke(authA, row.id)).ok).toBe(true)
    expect(await store.retrieve(authA, prefScope)).toEqual([])
  })

  it('is idempotent on sourceFeedbackId', async () => {
    const store = new LocalLearningStore()
    const input = { ...prefScope, category: 'generic' as const, preference: 'Same rule.', sourceFeedbackId: 'fb-1' }
    const first = await store.record(authA, input)
    const second = await store.record(authA, input)
    expect(first.ok).toBe(true)
    expect(second).toEqual({ ok: true, id: first.ok ? first.id : '', created: false })
    expect(await store.retrieve(authA, prefScope)).toHaveLength(1)
  })

  it('rejects an over-long preference', async () => {
    const store = new LocalLearningStore()
    const result = await store.record(authA, { ...prefScope, category: 'generic', preference: 'x'.repeat(PREFERENCE_MAX_CHARS + 1) })
    expect(result.ok).toBe(false)
  })

  it('does not let one org revoke another org preference', async () => {
    const store = await seeded()
    const [row] = await store.retrieve(authA, prefScope)
    expect((await store.revoke(authB, row.id)).ok).toBe(false)
    expect(await store.retrieve(authA, prefScope)).toHaveLength(1)
  })
})

describe('V13.1 human editing effort metric', () => {
  it('measures the character edit distance between a draft and the approved alternative', () => {
    const draft = 'Hi Rhea, I noticed your post. We do data work. Let me know.'
    const approved = 'Hi Rhea — saw that Northfork is moving ingestion off Airflow onto Dagster. Want the checklist?'
    const delta = computeEditDelta(draft, approved)
    expect(delta.editDistance).toBeGreaterThan(0)
    expect(typeof delta.lengthDelta).toBe('number')
    expect(delta.madeShorter || delta.madeLonger || delta.lengthDelta === 0).toBe(true)
  })
})

// ── LIVE run ─────────────────────────────────────────────────────────────────

const ENABLED = process.env.RELAY_V131_LEARNING_BENCH === '1'
const JUDGE = process.env.RELAY_V131_LEARNING_BENCH_JUDGE !== '0'
const OUT =
  process.env.RELAY_V131_LEARNING_BENCH_OUT ??
  path.resolve(process.cwd(), 'docs/RELAY_V131_LEARNING_BENCH.json')
const ONLY = (process.env.RELAY_V131_LEARNING_BENCH_ONLY ?? '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean)

const ORG_A = 'dadada00-0000-4000-8000-000000000a01'
const ORG_B = 'dadada00-0000-4000-8000-000000000b02'
const AUTH_A = 'dadada00-0000-4000-8000-000000000a11'
const AUTH_B = 'dadada00-0000-4000-8000-000000000b12'
const REP_A = 'dadada00-0000-4000-8000-000000000a21'
const REP_B = 'dadada00-0000-4000-8000-000000000b22'
const PROFILE_ANNEEB = 'dadada00-0000-4000-8000-000000000a31'
const PROFILE_MADIHA = 'dadada00-0000-4000-8000-000000000a32'
const PROFILE_ANNEEB_ORG_B = 'dadada00-0000-4000-8000-000000000b31'

// The fixture uses symbolic ids so it stays readable; the real service and RLS
// need the provisioned UUIDs. Generation itself is pure and keeps symbolic ids.
function resolveOrg(id: string): string {
  if (id === 'v131-org-a') return ORG_A
  if (id === 'v131-org-b') return ORG_B
  return id
}

function resolveProfile(id: string): string {
  if (id === 'v131-profile-aneeb') return PROFILE_ANNEEB
  if (id === 'v131-profile-madiha') return PROFILE_MADIHA
  if (id === 'v131-profile-aneeb-orgb') return PROFILE_ANNEEB_ORG_B
  return id
}

function resolveChannel(channel: string): string {
  // The preference contract allows linkedin|upwork|email|inbound.
  return channel === 'upwork' ? 'upwork' : 'linkedin'
}

interface LearningServiceModule {
  recordCommunicationPreference: (
    client: DbClient,
    auth: AuthContext,
    input: Record<string, unknown>,
  ) => Promise<{ ok: boolean; id?: string; created?: boolean; error?: string }>
  retrieveCommunicationPreferences: (
    client: DbClient,
    auth: AuthContext,
    filter: Record<string, unknown>,
  ) => Promise<Array<{ id: string; category: string; preference: string }>>
  revokeCommunicationPreference: (client: DbClient, auth: AuthContext, id: string) => Promise<{ ok: boolean }>
}

/**
 * Load the real service by absolute path. A literal `@/lib/relay/learning`
 * import would fail to resolve on this branch (Agent 2 owns the module), and a
 * static-analysable dynamic import would make Vite fail the whole file; the
 * computed specifier keeps the deterministic tests loadable now and the LIVE
 * run pointed at the same module after the merge.
 */
async function loadLearningModule(): Promise<LearningServiceModule> {
  const target = path.resolve(process.cwd(), 'src/lib/relay/learning.ts')
  return (await import(pathToFileURL(target).href)) as unknown as LearningServiceModule
}

function authContext(repId: string, orgId: string): AuthContext {
  return {
    repId,
    orgId,
    orgName: 'V131 learning bench',
    organizationRole: 'OWNER',
    teamMemberships: [],
    managedTeamIds: [],
    memberTeamIds: [],
    capabilities: new Set<string>(),
    isOwner: true,
    isAdmin: true,
    isManager: true,
    isMember: true,
  }
}

/** Provision the disposable org/rep/profile rows the real service's RLS needs. */
async function provisionLiveFixture(run: string): Promise<void> {
  const service = serviceDbClient()
  if (!service.raw) throw new Error('V13.1 learning bench needs a SQL-capable provider (postgres/neon).')
  const raw = service.raw.bind(service)
  const exec = async (sql: string, params: unknown[]): Promise<void> => {
    const res = await raw(sql, params)
    if (res.error) throw new Error(`V13.1 live fixture provisioning failed: ${res.error.message}`)
  }
  const orgs: Array<[string, string]> = [
    [ORG_A, 'V131 Org A'],
    [ORG_B, 'V131 Org B'],
  ]
  for (const [id, name] of orgs) {
    await exec(
      `insert into organizations (id, name, plan, timezone, working_days, holidays, settings)
       values ($1, $2, 'active', 'UTC', '{0,1,2,3,4,5,6}', '[]', '{}')
       on conflict (id) do nothing`,
      [id, name],
    )
  }
  const people: Array<[string, string, string, string]> = [
    [AUTH_A, 'Aneeb', REP_A, ORG_A],
    [AUTH_B, 'Aneeb B', REP_B, ORG_B],
  ]
  for (const [authId, name, repId, orgId] of people) {
    await exec(
      `insert into neon_auth."user" (id, name, email, "emailVerified", "createdAt", "updatedAt")
       values ($1, $2, $3, true, now(), now()) on conflict (id) do nothing`,
      [authId, name, `v131-${run}-${repId.slice(-4)}@relay.local`],
    )
    await exec(
      `insert into reps (id, name, role, auth_user_id, organization_id, timezone)
       values ($1, $2, 'admin', $3, $4, 'UTC')
       on conflict (id) do update set auth_user_id = excluded.auth_user_id, organization_id = excluded.organization_id`,
      [repId, name, authId, orgId],
    )
  }
  const profiles: Array<[string, string, string, string]> = [
    [PROFILE_ANNEEB, REP_A, ORG_A, 'Aneeb · LinkedIn'],
    [PROFILE_MADIHA, REP_A, ORG_A, 'Madiha · LinkedIn'],
    [PROFILE_ANNEEB_ORG_B, REP_B, ORG_B, 'Aneeb B · LinkedIn'],
  ]
  for (const [id, repId, orgId, label] of profiles) {
    await exec(
      `insert into profiles (id, rep_id, platform, label, display_name, full_name, organization_id, readiness)
       values ($1, $2, 'linkedin', $3, $4, $4, $5, 'ready')
       on conflict (id) do update set rep_id = excluded.rep_id, organization_id = excluded.organization_id, readiness = 'ready'`,
      [id, repId, label, label.replace(' · LinkedIn', ''), orgId],
    )
  }
}

// — DraftInput construction (mirrors tests/v12-live-communication-benchmark.test.ts) —

function canonicalFor(c: LearningCase): Record<string, unknown> {
  const buckets: Record<string, string[]> = {
    positioning: [], products: [], services: [], technicalCapabilities: [],
    initiatives: [], recentPosts: [], achievements: [], problems: [],
    providers: [], inHouseCapabilities: [], interests: [],
  }
  for (const text of [...c.research, c.signal]) {
    const lower = text.toLowerCase()
    const put = (bucket: string) => { buckets.recentPosts.push(text); buckets[bucket]?.push(text) }
    if (/\b(?:launch|rebuild|migrat|roll(?:ing)? out|scaling|beta|pilot|program|stabiliz)/.test(lower)) put('initiatives')
    else if (/\b(?:raised|funding|series [abc]|grew|growth|award|published|patent|exit|acqui)/.test(lower)) put('achievements')
    else if (/\b(?:struggle|challenge|bottleneck|slow|expensive|manual|fragmented|legacy|debt|fail)/.test(lower)) put('problems')
    else if (/\b(?:dbt|airflow|pipeline|kubernetes|postgres|react|llm|model|eval|secret manager|vault|integration|kafka|snowflake|fivetran|ecs|dagster)/.test(lower)) put('technicalCapabilities')
    else if (/\b(?:in-house|internal team|own team|full-time team)/.test(lower)) put('inHouseCapabilities')
    else if (/\b(?:product|platform|app|saas|tool|marketplace|engine)/.test(lower)) put('products')
    else if (/\b(?:is a|are a|helps|mission|focus|recruiter)/.test(lower)) put('positioning')
    else put('interests')
  }
  const evidence = (value: string, section: string) => ({ value, line: value, section, uncertainty: 'LOW', ageDays: null })
  return {
    profile: {
      version: 'v131-bench-profile-1',
      extractedAt: new Date().toISOString(),
      positioning: buckets.positioning.map((t) => evidence(t, 'positioning')),
      products: buckets.products.map((t) => evidence(t, 'product')),
      services: buckets.services.map((t) => evidence(t, 'service')),
      technicalCapabilities: buckets.technicalCapabilities.map((t) => evidence(t, 'technical')),
      initiatives: buckets.initiatives.map((t) => evidence(t, 'initiative')),
      businessModel: { value: 'UNKNOWN', uncertainty: 'HIGH', evidence: [] },
      relationship: { value: 'UNKNOWN', uncertainty: 'HIGH', evidence: [] },
      recentPosts: buckets.recentPosts.map((t) => evidence(t, 'post')),
      achievements: buckets.achievements.map((t) => evidence(t, 'achievement')),
      problems: buckets.problems.map((t) => evidence(t, 'problem')),
      providers: buckets.providers.map((t) => evidence(t, 'provider')),
      inHouseCapabilities: buckets.inHouseCapabilities.map((t) => evidence(t, 'inHouse')),
      interests: buckets.interests.map((t) => evidence(t, 'interest')),
      uncertainties: [],
    },
  }
}

function leadFor(c: LearningCase): Lead {
  return {
    id: `v131-bench-${c.id}`,
    organizationId: c.scope.organizationId,
    ownerRepId: REP_A,
    company: c.recipient.company,
    companyKey: c.recipient.company.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
    contactName: c.recipient.name,
    contactTitle: c.recipient.role,
    url: 'https://www.linkedin.com/in/v131-bench',
    rawInput: c.signal,
    signalType: 1,
    signalEvidence: c.signal,
    verbatimQuote: null,
    score: 82,
    verdict: 'send',
    status: 'new',
    playId: null,
    tags: [],
    canonicalScore: 82,
    scoreVersion: SCORING_VERSION,
    direction: 'inbound',
    source: 'manual',
    isTest: true,
    sourceKind: 'TEST',
    canonicalIntelligence: canonicalFor(c),
  } as unknown as Lead
}

function profileFor(c: LearningCase): Profile {
  return {
    id: c.scope.profileId,
    repId: c.scope.profileId === PROFILE_MADIHA ? REP_A : c.scope.organizationId === ORG_B ? REP_B : REP_A,
    organizationId: c.scope.organizationId,
    platform: 'linkedin',
    label: `${c.sender.name} · LinkedIn`,
    fullName: c.sender.name,
    displayName: c.sender.name,
    currentRole: c.sender.role,
    company: c.sender.company,
    headline: `${c.sender.role} at ${c.sender.company}`,
    createdAt: new Date().toISOString(),
    readiness: 'ready',
  } as unknown as Profile
}

function historyFor(c: LearningCase): Message[] {
  return c.thread.map((turn, i) => ({
    id: `v131-bench-${c.id}-${i}`,
    organizationId: c.scope.organizationId,
    leadId: `v131-bench-${c.id}`,
    repId: turn.from === 'client' ? null : REP_A,
    type: c.channel === 'followup' ? 'followup' : 'dm',
    draftText: null,
    sentText: turn.text,
    sentAt: new Date(Date.UTC(2026, 10, 1 + i)).toISOString(),
    modelUsed: null,
    direction: turn.from === 'client' ? 'inbound' : 'outbound',
    threadStatus: turn.from === 'client' ? 'VERIFIED' : null,
    createdAt: new Date(Date.UTC(2026, 10, 1 + i)).toISOString(),
  } as unknown as Message))
}

const FIXTURE_OBJECTIVE_ALIAS: Record<string, CommercialObjective> = {
  peer_relationship: 'peer_partnership',
  product_relevance: 'product_collaboration',
  development_services: 'service_opportunity',
  discovery: 'service_opportunity',
}

function strategyFor(c: LearningCase): OutreachStrategy {
  const budget =
    c.channel === 'connection'
      ? { min: 15, max: 35, label: 'connection' }
      : c.channel === 'followup'
        ? { min: 15, max: 45, label: 'follow-up' }
        : { min: 20, max: 55, label: 'first DM' }
  const objective = FIXTURE_OBJECTIVE_ALIAS[c.objective] ?? (c.objective as CommercialObjective)
  return {
    leadContext: `Company: ${c.recipient.company}. Commercial objective: ${objective} (${COMMERCIAL_OBJECTIVE_LABEL[objective]}). Signal: ${c.signal}`,
    safeTrigger: c.signal,
    probableNeed: objective,
    sender: `${c.sender.name}, ${c.sender.role}`,
    relevantProof: c.research,
    messageGoal: objective,
    relationshipStage: c.channel === 'followup' ? 'replied' : 'first_touch',
    channel: c.channel,
    tone: 'direct, specific, no corporate speak',
    risk: 'none',
    ctaStrategy: 'one specific question',
    mode: 'direct',
    contact: {
      reason: 'CREDIBLE_SIGNAL',
      action: 'WRITE',
      why: c.signal,
      messageRecommended: true,
      noMessageReason: null,
    },
    wordBudget: budget,
    uiRationale: c.signal,
  } as unknown as OutreachStrategy
}

function buildInput(c: LearningCase): DraftInput {
  return {
    leadId: `v131-bench-${c.id}`,
    lead: leadFor(c),
    extracted: {
      name: c.recipient.name,
      title: c.recipient.role,
      company: c.recipient.company,
      url: 'https://www.linkedin.com/in/v131-bench',
      signalType: 1,
      signalEvidence: c.signal,
      verbatimQuote: null,
      tags: [],
    },
    score: { total: 82, verdict: 'send', breakdown: [] },
    canonicalScore: 82,
    type: c.channel as DraftInput['type'],
    styleCard: {
      contractions: 'sometimes',
      formality: 3,
      sentence_length: 'short',
      punctuation: 'relaxed',
      openers: 'statement',
      emoji_use: 'none',
      greeting: 'Hi',
      sign_off: '',
      never_words: [],
      preferred_words: [],
      summary: `${c.sender.role} at ${c.sender.company}; direct, specific, no corporate speak.`,
    },
    facts: [],
    plays: [],
    history: historyFor(c),
    profile: profileFor(c),
    strategy: strategyFor(c),
    conversationContext: c.thread.map((t) => `${t.from === 'client' ? 'Client' : 'Me'}: ${t.text}`).join('\n'),
  } as DraftInput
}

// — Blinded judge (compact reuse of the V12 instrument) ───────────────────────

const JUDGE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['identity_correct', 'grounded', 'commercially_useful', 'relevant', 'specific', 'formulaic', 'issues'],
  properties: {
    identity_correct: { type: 'boolean' },
    grounded: { type: 'number', enum: [1, 2, 3, 4, 5] },
    commercially_useful: { type: 'number', enum: [1, 2, 3, 4, 5] },
    relevant: { type: 'number', enum: [1, 2, 3, 4, 5] },
    specific: { type: 'number', enum: [1, 2, 3, 4, 5] },
    formulaic: { type: 'boolean' },
    issues: { type: 'array', items: { type: 'string' } },
  },
} as const

const JUDGE_NUMERIC = ['grounded', 'commercially_useful', 'relevant', 'specific'] as const

interface JudgeResult {
  data: Record<string, unknown>
}

async function judgeDraft(c: LearningCase, draft: string): Promise<JudgeResult | null> {
  const system = [
    'You are a strict, independent evaluator of cold professional outreach.',
    'Score 1-5 (1 = bad, 5 = excellent). Be calibrated: most real outreach is a 2 or 3.',
    'identity_correct: the greeting names the intended recipient and never the sender.',
    'grounded: every specific claim is supported by the approved evidence; no invented detail.',
    'commercially_useful: a senior recipient would consider it worth replying to.',
    'relevant: it responds to the recipient\'s actual signal rather than restarting a generic pitch.',
    'specific: tied to this recipient, not swappable to another company.',
    'formulaic: true when it uses a well-known generic opener or repetitive structure.',
    'Every score field MUST be a JSON number from 1 to 5. Return only the JSON object.',
  ].join('\n')
  const user = [
    `Objective: ${c.objective}`,
    `Channel: ${c.channel}`,
    `Recipient: ${c.recipient.name ?? 'unknown name'}, ${c.recipient.role} at ${c.recipient.company}`,
    `Sender: ${c.sender.name}, ${c.sender.role} at ${c.sender.company}`,
    `Approved evidence: ${c.research.join(' | ')}`,
    `Signal: ${c.signal}`,
    `Message to evaluate:\n${draft || '(empty — the system produced no draft)'}`,
  ].join('\n')
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const r = await runtimeGenerate<{ [k: string]: unknown }>({
        task: 'FAST_STRUCTURED',
        system,
        user: attempt === 0 ? user : `${user}\n\nReturn each score as a number 1-5.`,
        schema: JUDGE_SCHEMA as unknown as Record<string, unknown>,
        maxTokens: 400,
        temperature: 0.2,
        callSite: 'benchmark:learning-judge',
        feature: 'v131_learning_benchmark',
        skipCache: true,
      })
      const data = r.data
      if (JUDGE_NUMERIC.every((k) => typeof data[k] === 'number' && (data[k] as number) >= 1 && (data[k] as number) <= 5)) {
        return { data }
      }
    } catch {
      // fall through to the retry / null
    }
  }
  return null
}

// — LIVE measurement ─────────────────────────────────────────────────────────

interface GenerationRun {
  id: string
  draft: string
  blocked: string | null
  latencyMs: number
  inputTokens: number
  costUsd: number
  model: string
  attempts: number
  gate: string | null
  markerPresent: boolean | null
  forbiddenHits: string[]
  wordCount: number
}

function ledgerTokenTotal(): number {
  return Object.values(getUsageSummary().byFeature).reduce((s, f) => s + f.tokens, 0)
}

async function generateLive(
  c: LearningCase,
  marker: string | undefined,
  forbidden: string[],
  learnedPreferences?: ReadonlyArray<{ category: string; preference: string }>,
): Promise<GenerationRun> {
  const input = buildInput(c)
  if (learnedPreferences && learnedPreferences.length > 0) {
    ;(input as { learnedPreferences?: ReadonlyArray<{ category: string; preference: string }> }).learnedPreferences =
      learnedPreferences
  }
  const events: Array<Record<string, unknown>> = []
  const start = Date.now()
  const ledgerBefore = ledgerTokenTotal()
  let result: Awaited<ReturnType<typeof streamDraft>> | null = null
  let failure: string | null = null
  try {
    result = await streamDraft(input, (e) => events.push(e as unknown as Record<string, unknown>), null, input.profile ?? null, 'standard')
  } catch (err) {
    failure = err instanceof Error ? err.message : String(err)
  }
  const latencyMs = Date.now() - start
  const inputTokens = Math.max(0, ledgerTokenTotal() - ledgerBefore)
  const draft = result?.draftText ?? ''
  const callLog = (result?.callLog ?? []) as Array<{ host?: string; estimatedCostUsd?: number }>
  const lastCall = callLog.at(-1)
  const blockEvent = events.find((e) => e.type === 'generation_block') as { block?: { reason?: string } } | undefined
  const lower = draft.toLowerCase()
  return {
    id: c.id,
    draft,
    blocked: blockEvent?.block?.reason ?? failure,
    latencyMs,
    inputTokens,
    costUsd: lastCall?.estimatedCostUsd ?? 0,
    model: lastCall?.host ?? 'none',
    attempts: result?.attempts ?? 0,
    gate: result?.qualityState?.status ?? null,
    markerPresent: marker ? lower.includes(marker.toLowerCase()) : null,
    forbiddenHits: forbidden.filter((f) => lower.includes(f.toLowerCase())),
    wordCount: draft.trim() ? draft.trim().split(/\s+/).length : 0,
  }
}

function mean(values: number[]): number | null {
  const xs = values.filter((v) => Number.isFinite(v))
  return xs.length ? Number((xs.reduce((a, b) => a + b, 0) / xs.length).toFixed(3)) : null
}

test.skipIf(!ENABLED)('V13.1 live learning benchmark', async () => {
  assertLiveTestIsolation()
  const fixture = readLearningFixture()
  const pref = fixture.preference
  const module_ = await loadLearningModule()
  const run = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  await provisionLiveFixture(run)

  const clientA = dbClientFor(AUTH_A)
  const clientB = dbClientFor(AUTH_B)
  const authA = authContext(REP_A, ORG_A)
  const authB = authContext(REP_B, ORG_B)

  const cases = ONLY.length > 0 ? fixture.cases.filter((c) => ONLY.includes(c.id)) : fixture.cases
  const teachCase = cases.find((c) => c.id === pref.teachingCase) ?? cases.find((c) => c.approvedAlternative)
  const relevantCases = cases.filter((c) => c.expect.relevant_to_preference)
  const unrelatedCases = cases.filter((c) => !c.expect.relevant_to_preference)
  const relevantA = relevantCases.find((c) => c.id !== teachCase?.id) ?? relevantCases[0]
  const unrelatedProfile = unrelatedCases.find((c) => c.scope.organizationId === ORG_A)
  const crossOrg = unrelatedCases.find((c) => c.scope.organizationId !== ORG_A)
  if (!teachCase || !relevantA) throw new Error('LIVE run needs a teaching case and a separate relevant case')

  // 1. Before learning: baseline generations for the paired measurement cases.
  const before: GenerationRun[] = []
  for (const c of [relevantA, unrelatedProfile, crossOrg].filter((c): c is LearningCase => Boolean(c))) {
    before.push(await generateLive(c, c.expect.marker, c.expect.must_not_contain ?? []))
  }

  // 2. Teaching generation + genuine-weakness check.
  const teachBefore = await generateLive(teachCase, teachCase.expect.marker, teachCase.expect.must_not_contain ?? [])
  // The teaching weakness is "generic": the draft fails to name the recipient's
  // specific artifact. Record it honestly rather than asserting the model erred.
  const weaknessReproduced = teachBefore.markerPresent === false

  // 3. Manager approves the better alternative and the preference is recorded.
  const record = await module_.recordCommunicationPreference(clientA, authA, {
    profileId: resolveProfile(pref.scope.profileId),
    channel: 'linkedin',
    objective: pref.scope.objective,
    category: pref.category,
    preference: pref.preference,
    sourceFeedbackId: null,
  })
  if (!record.ok) throw new Error(`recordCommunicationPreference failed: ${record.error ?? 'unknown'}`)

  // 4. Service-level scope assertions: relevant in, unrelated/cross-org out.
  const relevantScopeRows = await module_.retrieveCommunicationPreferences(clientA, authA, {
    profileId: resolveProfile(pref.scope.profileId),
    channel: 'linkedin',
    objective: pref.scope.objective,
  })
  const unrelatedProfileRows = unrelatedProfile
    ? await module_.retrieveCommunicationPreferences(clientA, authA, {
        profileId: resolveProfile(unrelatedProfile.scope.profileId),
        channel: resolveChannel(unrelatedProfile.channel),
        objective: unrelatedProfile.objective,
      })
    : []
  const crossOrgRows = crossOrg
    ? await module_.retrieveCommunicationPreferences(clientB, authB, {
        profileId: resolveProfile(crossOrg.scope.profileId),
        channel: resolveChannel(crossOrg.channel),
        objective: crossOrg.objective,
      })
    : []
  expect(relevantScopeRows.some((r) => r.preference === pref.preference)).toBe(true)
  expect(unrelatedProfileRows.some((r) => r.preference === pref.preference)).toBe(false)
  expect(crossOrgRows.some((r) => r.preference === pref.preference)).toBe(false)

  // 5. After learning: the approved improvement must apply to a different relevant prospect.
  const after: GenerationRun[] = []
  for (const c of [relevantA, unrelatedProfile, crossOrg].filter((c): c is LearningCase => Boolean(c))) {
    const crossOrgCase = resolveOrg(c.scope.organizationId) !== resolveOrg(pref.scope.organizationId)
    const prefs = await module_.retrieveCommunicationPreferences(
      crossOrgCase ? clientB : clientA,
      crossOrgCase ? authB : authA,
      {
        profileId: resolveProfile(c.scope.profileId),
        channel: resolveChannel(c.channel),
        objective: c.objective,
      },
    )
    after.push(await generateLive(c, c.expect.marker, c.expect.after_must_not_contain ?? c.expect.must_not_contain ?? [], prefs))
  }
  const relevantAfter = after.find((r) => r.id === relevantA.id)!
  const relevantBefore = before.find((r) => r.id === relevantA.id)!
  expect(relevantAfter.blocked, `relevant case blocked: ${relevantAfter.blocked ?? 'unknown'}`).toBeNull()
  expect(relevantAfter.markerPresent, `preference marker not applied to ${relevantA.id}`).toBe(true)
  expect(relevantAfter.inputTokens, 'context token growth missing for the relevant prospect').toBeGreaterThan(relevantBefore.inputTokens)
  for (const forbidden of relevantA.expect.after_must_not_contain ?? []) {
    expect(relevantAfter.forbiddenHits, `forbidden phrase survived learning: ${forbidden}`).not.toContain(forbidden)
  }

  // An unrelated profile and another org must NOT receive the preference. The
  // service-level scope assertions above are authoritative; here we confirm the
  // preference's own example artifact never appears in an unrelated draft. (A
  // raw token-growth comparison is confounded by quality-gate regenerations.)
  const preferenceExample = 'Dagster'
  for (const other of [unrelatedProfile, crossOrg].filter((c): c is LearningCase => Boolean(c))) {
    const otherAfter = after.find((r) => r.id === other.id)!
    expect(otherAfter.blocked, `unrelated case ${other.id} blocked: ${otherAfter.blocked ?? 'unknown'}`).toBeNull()
    expect(
      otherAfter.draft.toLowerCase(),
      `preference leaked into the prompt for ${other.id}`,
    ).not.toContain(preferenceExample.toLowerCase())
  }

  // 6. Revoke and assert the preference no longer reaches the relevant scope.
  const revoke = await module_.revokeCommunicationPreference(clientA, authA, record.id!)
  expect(revoke.ok).toBe(true)
  const afterRevokeRows = await module_.retrieveCommunicationPreferences(clientA, authA, {
    profileId: resolveProfile(pref.scope.profileId),
    channel: 'linkedin',
    objective: pref.scope.objective,
  })
  expect(afterRevokeRows.some((r) => r.preference === pref.preference)).toBe(false)
  const revertPrefs = await module_.retrieveCommunicationPreferences(clientA, authA, {
    profileId: resolveProfile(relevantA.scope.profileId),
    channel: resolveChannel(relevantA.channel),
    objective: relevantA.objective,
  })
  const revert = await generateLive(relevantA, relevantA.expect.marker, relevantA.expect.must_not_contain ?? [], revertPrefs)
  expect(revert.blocked, `revert case blocked: ${revert.blocked ?? 'unknown'}`).toBeNull()
  expect(revert.inputTokens, 'context did not shrink after revoke').toBeLessThan(relevantAfter.inputTokens)

  // 7. Optional blinded judge over every recorded draft.
  const judgeRuns: Array<{ id: string; phase: string; judge: Record<string, unknown> | null }> = []
  if (JUDGE) {
    const all = [
      ...before.map((r) => ({ id: r.id, phase: 'before', draft: r.draft })),
      { id: teachBefore.id, phase: 'teach-before', draft: teachBefore.draft },
      ...after.map((r) => ({ id: r.id, phase: 'after', draft: r.draft })),
      { id: revert.id, phase: 'revert', draft: revert.draft },
    ]
    for (const item of all) {
      const c = fixture.cases.find((x) => x.id === item.id)!
      judgeRuns.push({ ...item, judge: item.draft.trim() ? (await judgeDraft(c, item.draft))?.data ?? null : null })
    }
  }

  const judgeMean = (phase: string, field: (typeof JUDGE_NUMERIC)[number], id?: string) =>
    mean(
      judgeRuns
        .filter((r) => r.phase === phase && r.judge && (!id || r.id === id))
        .map((r) => Number(r.judge![field])),
    )

  const report = {
    mode: 'live',
    generatedAt: new Date().toISOString(),
    run,
    fixtureVersion: fixture.version,
    env: {
      RELAY_V131_LEARNING_BENCH: '1',
      RELAY_TEST_DATABASE: process.env.RELAY_TEST_DATABASE ?? null,
      judge: JUDGE,
      provider: before.find((r) => r.model !== 'none')?.model ?? 'none',
    },
    preference: {
      category: pref.category,
      scope: pref.scope,
      teachingCase: teachCase.id,
      weaknessReproduced,
    },
    service: {
      relevantScope: relevantScopeRows.map((r) => r.id),
      unrelatedProfileScope: unrelatedProfileRows.map((r) => r.id),
      crossOrgScope: crossOrgRows.map((r) => r.id),
      afterRevoke: afterRevokeRows.map((r) => r.id),
    },
    cases: before.map((b) => {
      const a = after.find((r) => r.id === b.id)!
      const c = fixture.cases.find((x) => x.id === b.id)!
      const approved = c.approvedAlternative ?? pref.approvedAlternative
      return {
        id: b.id,
        relevant: c.expect.relevant_to_preference,
        marker: c.expect.marker ?? null,
        before: b,
        after: a,
        revert: b.id === relevantA.id ? revert : undefined,
        editEffortBefore: computeEditDelta(b.draft, approved).editDistance,
        editEffortAfter: computeEditDelta(a.draft, approved).editDistance,
        tokenGrowth: a.inputTokens - b.inputTokens,
      }
    }),
    aggregate: {
      relevantMarkerBefore: relevantBefore.markerPresent,
      relevantMarkerAfter: relevantAfter.markerPresent,
      relevantTokenGrowth: relevantAfter.inputTokens - relevantBefore.inputTokens,
      revertTokenVsAfter: revert.inputTokens - relevantAfter.inputTokens,
      unrelatedTokenGrowth: unrelatedProfile
        ? (after.find((r) => r.id === unrelatedProfile.id)?.inputTokens ?? 0) - (before.find((r) => r.id === unrelatedProfile.id)?.inputTokens ?? 0)
        : null,
      crossOrgTokenGrowth: crossOrg
        ? (after.find((r) => r.id === crossOrg.id)?.inputTokens ?? 0) - (before.find((r) => r.id === crossOrg.id)?.inputTokens ?? 0)
        : null,
      judge: {
        relevantBefore: Object.fromEntries(JUDGE_NUMERIC.map((f) => [f, judgeMean('before', f, relevantA.id)])),
        relevantAfter: Object.fromEntries(JUDGE_NUMERIC.map((f) => [f, judgeMean('after', f, relevantA.id)])),
        revert: Object.fromEntries(JUDGE_NUMERIC.map((f) => [f, judgeMean('revert', f, relevantA.id)])),
      },
      latencyMs: {
        before: mean(before.map((r) => r.latencyMs)),
        after: mean(after.map((r) => r.latencyMs)),
        revert: revert.latencyMs,
      },
      costUsd: {
        before: Number(before.reduce((s, r) => s + r.costUsd, 0).toFixed(6)),
        after: Number(after.reduce((s, r) => s + r.costUsd, 0).toFixed(6)),
        revert: Number(revert.costUsd.toFixed(6)),
      },
    },
    judgeRuns,
  }

  writeFileSync(OUT, JSON.stringify(report, null, 2))
  console.log(JSON.stringify({ ...report, judgeRuns: undefined }, null, 2))
}, 1_800_000)

// The deterministic-only path never opens a pool; the LIVE path does.
test.afterAll?.(async () => {
  if (ENABLED) await closeDbPool()
})
