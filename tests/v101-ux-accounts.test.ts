/**
 * V10.1 — canonical accounts + primary-surface UX repairs.
 *
 * The account model is a derived identity projection: one `companies` row per
 * normalized company key, populated idempotently from leads and opportunity
 * dossiers. These tests pin the pure projection, the migration contract, the
 * org-scoped API loaders, the Cmd-K accounts group, and the source-level
 * dead-link/filter repairs on the primary surfaces.
 *
 * Synthetic fixtures only — no production rows, no PII.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { DbClient } from '@/lib/db/types'
import {
  buildCompanyIdentities,
  buildCompanyOverview,
  loadCompanies,
  loadCompany,
  normalizeCompanyKey,
  withCanonicalCompanies,
  type CompanyDossierInput,
  type CompanyLeadInput,
  type CompanyRecord,
} from '@/lib/operations/accounts'
import { searchOperational } from '@/lib/operations/global-search'
import { createFakeSupabase } from './helpers/fake-supabase'
import type { AuthContext } from '@/lib/auth/organization'
import type { OperationalScope } from '@/lib/operations/scope'

const ROOT = process.cwd()
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8')
const MIGRATION = 'supabase/migrations/20261212050000_v101_accounts.sql'

const NOW = '2026-12-12T12:00:00.000Z'

function lead(over: Partial<CompanyLeadInput> = {}): CompanyLeadInput {
  return { company: 'Acme Inc', companyKey: 'acmeinc', createdAt: NOW, ...over }
}

function dossier(over: Partial<CompanyDossierInput> = {}): CompanyDossierInput {
  return { companyName: 'Acme Inc', companyDomain: 'acme.com', createdAt: NOW, ...over }
}

function companyRow(over: Record<string, unknown> = {}) {
  return {
    id: 'c1',
    organization_id: 'org-a',
    name: 'Acme Inc',
    domain: 'acme.com',
    company_key: 'acmeinc',
    first_seen: NOW,
    last_seen: NOW,
    ...over,
  }
}

// ─── CANONICAL PROJECTION ────────────────────────────────────────────────────

describe('V10.1 canonical company projection', () => {
  it('V101_NORMALIZE: keys match the leads.company_key generated column', () => {
    expect(normalizeCompanyKey('Acme, Inc.')).toBe('acmeinc')
    expect(normalizeCompanyKey('  ACME  INC ')).toBe('acmeinc')
    expect(normalizeCompanyKey('openai.com')).toBe('openaicom')
    expect(normalizeCompanyKey(null)).toBe('')
  })

  it('V101_DEDUPE: one row per normalized key across leads and dossiers', () => {
    const rows = buildCompanyIdentities(
      [lead({ company: 'Acme Inc', companyKey: 'acmeinc', createdAt: '2026-12-01T00:00:00.000Z' })],
      [
        dossier({ companyName: 'Acme, Inc.', companyDomain: 'acme.com', createdAt: '2026-12-02T00:00:00.000Z' }),
        dossier({ companyName: 'ACME INC', companyDomain: null, createdAt: '2026-12-03T00:00:00.000Z' }),
      ],
    )
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ companyKey: 'acmeinc', domain: 'acme.com' })
  })

  it('V101_IDEMPOTENT: re-running the projection adds no rows and changes nothing', () => {
    const leads = [lead(), lead({ company: 'Orbit', companyKey: 'orbit' })]
    const dossiers = [dossier(), dossier({ companyName: 'Orbit', companyDomain: 'orbit.dev' })]
    const first = buildCompanyIdentities(leads, dossiers, NOW)
    const second = buildCompanyIdentities(leads, dossiers, NOW)
    expect(second).toEqual(first)

    // Feeding the projected rows back in as lead inputs is a no-op.
    const replay = buildCompanyIdentities(
      [
        ...leads,
        ...first.map((row) => ({ company: row.name, companyKey: row.companyKey, createdAt: row.lastSeen })),
      ],
      dossiers,
      NOW,
    )
    expect(replay).toEqual(first)
  })

  it('V101_DOMAIN_ONLY: a dossier with only a domain still gets a normalized key', () => {
    const rows = buildCompanyIdentities([], [dossier({ companyName: null, companyDomain: 'Northwind.com' })])
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ companyKey: 'northwindcom', domain: 'Northwind.com' })
  })

  it('V101_NAME_RECENCY: the most recent name wins; the domain is retained', () => {
    const rows = buildCompanyIdentities(
      [lead({ company: 'Acme', companyKey: 'acme', createdAt: '2026-12-01T00:00:00.000Z' })],
      [dossier({ companyName: 'Acme Incorporated', companyDomain: 'acme.io', createdAt: '2026-12-10T00:00:00.000Z' })],
    )
    expect(rows[0]).toMatchObject({ name: 'Acme Incorporated', domain: 'acme.io' })
  })

  it('V101_COMPANY_OVERVIEW: a company with no leads has identity, not invented numbers', () => {
    const company: CompanyRecord = {
      id: 'c1',
      organizationId: 'org-a',
      name: 'OpenAI',
      domain: 'openai.com',
      companyKey: 'openai',
      firstSeen: NOW,
      lastSeen: NOW,
    }
    const overview = buildCompanyOverview(company)
    expect(overview.company).toBe('OpenAI')
    expect(overview.domain).toBe('openai.com')
    expect(overview.metrics).toEqual({
      people: 0,
      openLeads: 0,
      activeConversations: 0,
      meetings: 0,
      proposals: 0,
      wins: 0,
    })
    expect(overview.nextAction).toEqual({ label: 'No open opportunity', href: null })
  })

  it('V101_WITH_CANONICAL: the account list gains dossier-only companies exactly once', () => {
    const rows = withCanonicalCompanies(
      [
        {
          companyKey: 'acmeinc',
          company: 'Acme Inc',
          region: null,
          people: 2,
          activeOpportunities: 1,
          profiles: [],
          owners: [],
          relationship: 'reply' as const,
          relationshipLabel: 'In conversation',
          lastActivityAt: '2026-12-11T00:00:00.000Z',
          nextAction: 'Reply to Sarah',
          nextActionHref: '/chats?lead=l1',
          wins: 0,
        },
      ],
      [
        { id: 'c1', organizationId: 'org-a', name: 'Acme Inc', domain: null, companyKey: 'acmeinc', firstSeen: NOW, lastSeen: '2026-12-11T00:00:00.000Z' },
        { id: 'c2', organizationId: 'org-a', name: 'OpenAI', domain: 'openai.com', companyKey: 'openai', firstSeen: NOW, lastSeen: '2026-12-10T00:00:00.000Z' },
      ],
    )
    expect(rows.map((row) => row.companyKey)).toEqual(['acmeinc', 'openai'])
    expect(rows[1]).toMatchObject({ company: 'OpenAI', people: 0, nextAction: 'No open opportunity' })
  })
})

// ─── MIGRATION CONTRACT ──────────────────────────────────────────────────────

describe('V10.1 accounts migration', () => {
  const sql = read(MIGRATION)

  it('V101_MIGRATION_TABLE: minimal canonical table with a per-org unique key', () => {
    expect(sql).toMatch(/create table if not exists companies\b/i)
    expect(sql).toMatch(/organization_id uuid not null/i)
    expect(sql).toMatch(/name text not null/i)
    expect(sql).toMatch(/domain text/i)
    expect(sql).toMatch(/company_key text not null/i)
    expect(sql).toMatch(/create unique index if not exists companies_org_key_unique\s+on companies \(organization_id, company_key\)/i)
  })

  it('V101_MIGRATION_POPULATION: leads and dossiers both populate, idempotently', () => {
    expect(sql).toMatch(/from leads\b/i)
    expect(sql).toMatch(/from opportunity_dossiers\b/i)
    expect(sql.match(/on conflict \(organization_id, company_key\) do update/gi)).toHaveLength(2)
  })

  it('V101_MIGRATION_NORMALIZE: the dossier key matches leads.company_key', () => {
    expect(sql).toMatch(/lower\(regexp_replace\(btrim\(company_name\), '\[\^a-z0-9\]', '', 'gi'\)\)/i)
  })

  it('V101_MIGRATION_TENANT: RLS is enabled and the policy is org-scoped', () => {
    expect(sql).toMatch(/alter table companies enable row level security/i)
    expect(sql).toMatch(/organization_id = current_org_id\(\)/i)
  })
})

// ─── API ORG SCOPING ─────────────────────────────────────────────────────────

describe('V10.1 accounts API org scope', () => {
  it('V101_API_LIST: loadCompanies returns only the caller organization rows', async () => {
    const fake = createFakeSupabase({
      companies: [
        companyRow({ id: 'c-a', organization_id: 'org-a' }),
        companyRow({ id: 'c-b', organization_id: 'org-b', company_key: 'otherco' }),
      ],
    })
    const rows = await loadCompanies(fake.client as unknown as DbClient, { orgId: 'org-a' })
    expect(rows.map((row) => row.id)).toEqual(['c-a'])
  })

  it('V101_API_DETAIL: loadCompany never returns another tenant row', async () => {
    const fake = createFakeSupabase({
      companies: [companyRow({ id: 'c-b', organization_id: 'org-b' })],
    })
    const client = fake.client as unknown as DbClient
    expect(await loadCompany(client, 'org-a', 'acmeinc')).toBeNull()
    expect(await loadCompany(client, 'org-b', 'acmeinc')).toMatchObject({ id: 'c-b' })
  })

  it('V101_API_ROUTES: both routes authenticate and pass auth.orgId to the loader', () => {
    const list = read('src/app/api/accounts/route.ts')
    const detail = read('src/app/api/accounts/[key]/route.ts')
    for (const source of [list, detail]) {
      expect(source).toContain('getAuthContext()')
      expect(source).toContain('auth.orgId')
      expect(source).toContain('Unauthorized')
    }
    expect(list).toContain('loadCompanies(client, { orgId: auth.orgId, q })')
    expect(detail).toContain('loadCompany(client, auth.orgId, decodeURIComponent(key))')
  })

  it('V101_API_LOADER: the loaders carry the explicit org predicate', () => {
    const source = read('src/lib/operations/accounts.ts')
    expect(source).toMatch(/\.from\('companies'\)[\s\S]{0,300}?\.eq\('organization_id', query\.orgId\)/)
    expect(source).toMatch(/\.eq\('organization_id', orgId\)/)
  })
})

// ─── CMD-K ACCOUNTS GROUP ────────────────────────────────────────────────────

describe('V10.1 Cmd-K accounts group', () => {
  it('V101_SEARCH_GROUP: real company rows become canonical account hits', async () => {
    const client = fakeSearchClient({
      companies: {
        data: [
          { id: 'c1', name: 'Acme Inc', company_key: 'acmeinc', domain: 'acme.com' },
          { id: 'c2', name: 'Orbit', company_key: 'orbit', domain: null },
        ],
        error: null,
      },
    })
    const groups = await searchOperational(client, fakeAuth(), fakeScope(), 'acme')
    expect(groups.accounts).toEqual([{ id: 'c1', label: 'Acme Inc', detail: 'acme.com', href: '/accounts/acmeinc' }])
  })

  it('V101_SEARCH_SOURCE: the accounts query is org-scoped and selects the canonical key', () => {
    const source = read('src/lib/operations/global-search.ts')
    const at = source.indexOf("from('companies')")
    expect(at).toBeGreaterThan(-1)
    const segment = source.slice(at, at + 400)
    expect(segment).toMatch(/\.eq\('organization_id', auth\.orgId\)/)
    expect(segment).toMatch(/company_key/)
  })

  it('V101_SEARCH_KEY_MAP: the table column company_key becomes the group key contract', () => {
    // A bare cast left `key` undefined, so every account hit linked to
    // /accounts/undefined. The mapping is the fix.
    const source = read('src/lib/operations/global-search.ts')
    expect(source).toMatch(/key: row\.company_key/)
    expect(source).not.toMatch(/as SearchInput\['accounts'\]/)
  })
})

// ─── UX DEAD-LINK / FILTER REPAIRS ───────────────────────────────────────────

describe('V10.1 primary-surface dead-link repairs', () => {
  it('V101_TASK_SCOPE: /tasks?scope=team is gone; the links open real filters', () => {
    // task-workspace-view.tsx reads `assign` and `source`, never `scope`.
    const tasks = read('src/components/tasks/task-workspace-view.tsx')
    expect(tasks).not.toContain("searchParams.get('scope')")
    expect(tasks).toContain("searchParams.get('assign')")
    expect(tasks).toContain("searchParams.get('source')")

    const manager = read('src/components/v4/v4-manager-home.tsx')
    expect(manager).not.toContain('/tasks?scope=team')
    expect(manager).toContain('/tasks?assign=1')
    expect(manager).toContain('/tasks?source=ASSIGNED&view=all')

    const admin = read('src/components/v4/v4-admin-home.tsx')
    expect(admin).not.toContain('/tasks?scope=team')
    expect(admin).toContain('/tasks?source=ASSIGNED&view=all')
  })

  it('V101_MOBILE_SEARCH: the shell keeps a visible search entry point on mobile', () => {
    const shell = read('src/components/v4/v4-app-shell.tsx')
    // Desktop retains the wide search field; mobile gets its own trigger.
    expect(shell).toMatch(/className="ml-2 hidden min-w-0 flex-1[\s\S]*sm:flex/)
    expect(shell).toMatch(/aria-label="Search Relay"[\s\S]{0,200}sm:hidden|sm:hidden[\s\S]{0,200}aria-label="Search Relay"/)
    expect(shell).toContain('openPalette(true)')
  })

  it('V101_ACCOUNT_360_FALLBACK: a canonical company page opens without leads', () => {
    const page = read('src/app/(app)/accounts/[company]/page.tsx')
    expect(page).toContain('loadCompany(')
    expect(page).toContain('buildCompanyOverview(')
    expect(page).toContain('notFound()')
  })

  it('V101_ACCOUNTS_LIST_WIRING: the list merges canonical dossier-only companies', () => {
    const page = read('src/app/(app)/accounts/page.tsx')
    expect(page).toContain('loadCompanies(')
    expect(page).toContain('withCanonicalCompanies(')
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
function fakeSearchClient(results: Record<string, { data: unknown; error: unknown }>) {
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
