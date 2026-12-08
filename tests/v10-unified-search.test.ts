/**
 * V10 — unified, tenant-scoped Cmd-K search.
 *
 * Pure group shaping for the new surfaces (knowledge, opportunities, jobs,
 * accounts, projects) plus a source-structure contract: every org-scoped
 * source is read with the explicit organization predicate, and a source that
 * is not migrated yet contributes nothing instead of failing the palette.
 *
 * Synthetic fixtures only — no production rows, no PII.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  buildSearchGroups,
  emptySearchGroups,
  sanitizeSearchTerm,
  searchOperational,
  type SearchInput,
} from '@/lib/operations/global-search'
import { commandVisible, SEARCH_GROUP_LABEL, type SearchGroupKey } from '@/lib/operations/search-shared'
import type { AuthContext } from '@/lib/auth/organization'
import type { OperationalScope } from '@/lib/operations/scope'

const ROOT = process.cwd()
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8')

const baseInput = (over: Partial<SearchInput> = {}): SearchInput => ({
  term: 'acme',
  people: [],
  leads: [],
  conversationLeadIds: new Set<string>(),
  tasks: [],
  canOpenRep: true,
  ...over,
})

// ─── GROUP SHAPE ─────────────────────────────────────────────────────────────

describe('V10_SEARCH_GROUPS', () => {
  it('V10_GROUP_KEYS: the new surfaces have labels and an empty state', () => {
    const added: SearchGroupKey[] = ['knowledge', 'opportunities', 'jobs', 'accounts', 'projects']
    for (const key of added) expect(SEARCH_GROUP_LABEL[key].length, key).toBeGreaterThan(0)
    expect(Object.keys(emptySearchGroups())).toEqual([
      'people',
      'companies',
      'leads',
      'tasks',
      'conversations',
      'knowledge',
      'opportunities',
      'jobs',
      'accounts',
      'projects',
    ])
  })

  it('V10_GROUP_LINKS: knowledge, opportunities, jobs, accounts and projects resolve', () => {
    const groups = buildSearchGroups(
      baseInput({
        knowledge: [
          { id: 'k1', title: 'Acme positioning', category: 'positioning' },
          { id: 'k2', title: 'Orbit pricing', category: 'pricing' },
        ],
        opportunities: [
          { id: 'o1', title: 'Acme rollout', companyName: 'Acme', status: 'ARCHIVED' },
          { id: 'o2', title: 'Acme pilot', companyName: 'Acme', status: 'OPEN' },
        ],
        jobs: [
          { id: 'j1', title: 'Acme engineer', company: 'Acme' },
          { id: 'j2', title: 'Orbit role', company: 'Orbit' },
        ],
        accounts: [{ id: 'c1', key: 'acme', name: 'Acme' }],
        projects: [{ id: 'p1', title: 'Acme migration', profileId: 'prof1' }],
      }),
    )

    expect(groups.knowledge.map((k) => k.id)).toEqual(['k1'])
    expect(groups.knowledge[0]).toMatchObject({ label: 'Acme positioning', detail: 'positioning', href: '/admin/knowledge' })
    // Open dossiers rank ahead of archived ones.
    expect(groups.opportunities.map((o) => o.id)).toEqual(['o2', 'o1'])
    expect(groups.opportunities[0]).toMatchObject({ href: '/opportunities/o2', detail: 'Acme' })
    expect(groups.jobs.map((j) => j.id)).toEqual(['j1'])
    expect(groups.jobs[0]).toMatchObject({ label: 'Acme engineer', detail: 'Acme', href: '/jobs/j1' })
    expect(groups.accounts).toEqual([{ id: 'c1', label: 'Acme', detail: null, href: '/accounts/acme' }])
    expect(groups.projects[0]).toMatchObject({ label: 'Acme migration', href: '/team/profiles/prof1' })
  })

  it('V10_GROUP_TERM_MATCH: a hit in the detail field still surfaces the row', () => {
    const groups = buildSearchGroups(
      baseInput({
        opportunities: [{ id: 'o1', title: 'Rollout', companyName: 'Acme', status: 'OPEN' }],
        jobs: [{ id: 'j1', title: 'Engineer', company: 'Acme' }],
      }),
    )
    expect(groups.opportunities.map((o) => o.id)).toEqual(['o1'])
    expect(groups.jobs.map((j) => j.id)).toEqual(['j1'])
  })

  it('V10_GROUP_PER_GROUP: each surface is capped at five and prefix matches first', () => {
    const knowledge = [
      { id: 'z', title: 'Zed acme', category: null },
      ...Array.from({ length: 6 }, (_v, i) => ({ id: `k${i}`, title: `Acme ${i}`, category: null })),
    ]
    const groups = buildSearchGroups(baseInput({ knowledge }))
    expect(groups.knowledge).toHaveLength(5)
    expect(groups.knowledge.map((k) => k.id)).toEqual(['k0', 'k1', 'k2', 'k3', 'k4'])
  })

  it('V10_SANITIZE: PostgREST wildcards and syntax stay stripped', () => {
    expect(sanitizeSearchTerm('acme:*')).toBe('acme')
    expect(sanitizeSearchTerm('a,b')).toBe('a b')
    expect(sanitizeSearchTerm('  Acme   Corp ')).toBe('Acme Corp')
  })
})

// ─── OPERATIONAL SOURCE CONTRACT ─────────────────────────────────────────────

describe('V10_SEARCH_SOURCES', () => {
  it('V10_ORG_PREDICATE: every org-scoped source is constrained explicitly', () => {
    const source = read('src/lib/operations/global-search.ts')
    for (const table of ['company_knowledge_entries', 'opportunity_dossiers', 'portfolio_projects', 'companies']) {
      const at = source.indexOf(`from('${table}')`)
      expect(at, table).toBeGreaterThan(-1)
      expect(source.slice(at, at + 400), table).toMatch(/\.eq\('organization_id', auth\.orgId\)/)
    }
  })

  it('V10_JOBS_PUBLIC_CATALOG: jobs has no org column, so it filters to live listings', () => {
    const source = read('src/lib/operations/global-search.ts')
    const at = source.indexOf("from('jobs')")
    expect(at).toBeGreaterThan(-1)
    const next = source.indexOf('.from(', at + 1)
    const segment = source.slice(at, next > 0 ? next : at + 500)
    expect(segment).toMatch(/verification_status/)
    expect(segment).not.toMatch(/organization_id/)
  })

  it('V10_SCHEMA_GUARD: an unmigrated source contributes nothing instead of failing', async () => {
    const client = fakeClient({
      companies: { data: null, error: { code: '42P01', message: 'relation "companies" does not exist' } },
    })
    const groups = await searchOperational(client, fakeAuth(), fakeScope(), 'acme')
    expect(groups.accounts).toEqual([])
    expect(groups.knowledge).toEqual([])
    expect(groups.opportunities).toEqual([])
  })

  it('V10_SCHEMA_GUARD: a real failure on a new source still throws', async () => {
    const client = fakeClient({
      jobs: { data: null, error: { code: '42000', message: 'boom' } },
    })
    await expect(searchOperational(client, fakeAuth(), fakeScope(), 'acme')).rejects.toMatchObject({ code: '42000' })
  })
})

// ─── PALETTE CONTRACT ────────────────────────────────────────────────────────

describe('V10_PALETTE', () => {
  it('V10_COMMANDS: the new destinations are present and resolve', () => {
    const palette = read('src/components/command-palette.tsx')
    for (const href of ['/opportunities', '/training', '/admin/knowledge', '/facts', '/performance']) {
      expect(palette, href).toContain(`router.push('${href}')`)
    }
  })

  it('V10_COMMAND_SCOPE: knowledge is admin-only; opportunities and training are not', () => {
    const rep = { isAdmin: false, isManager: false }
    const admin = { isAdmin: true, isManager: true }
    expect(commandVisible({ id: 'knowledge', group: 'Admin' }, rep)).toBe(false)
    expect(commandVisible({ id: 'knowledge', group: 'Admin' }, admin)).toBe(true)
    expect(commandVisible({ id: 'open-opportunities', group: 'Relay' }, rep)).toBe(true)
    expect(commandVisible({ id: 'open-training', group: 'Navigation' }, rep)).toBe(true)
  })
})

// ─── fixtures ────────────────────────────────────────────────────────────────

function fakeAuth(): AuthContext {
  return { orgId: 'org' } as AuthContext
}

function fakeScope(): OperationalScope {
  return { mode: 'org', orgId: 'org', actorRepId: 'a', repIds: null }
}

/** Minimal thenable query builder: every chain returns itself, await resolves the fixture. */
function fakeClient(results: Record<string, { data: unknown; error: unknown }>) {
  const make = (result: { data: unknown; error: unknown }) => {
    const builder: Record<string, unknown> = {
      select: () => builder,
      eq: () => builder,
      neq: () => builder,
      in: () => builder,
      or: () => builder,
      ilike: () => builder,
      order: () => builder,
      limit: () => builder,
      then: (resolve: (value: { data: unknown; error: unknown }) => unknown) => resolve(result),
    }
    return builder
  }
  return {
    provider: 'supabase',
    from: (table: string) => make(results[table] ?? { data: [], error: null }),
  } as never
}
