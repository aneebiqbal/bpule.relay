/**
 * Programmatic RLS audit.
 *
 * The SQL-level certification lives in `supabase/tests/studio_rls.sql`; this
 * helper answers the structural half of the same question for a single table:
 * is RLS enabled, which policies are in force, and is every policy pinned to
 * the organization? It is read-only and safe to call from a test.
 */
import type { DbClient } from './types'

export interface RlsPolicyAudit {
  name: string
  /** Normalized command: SELECT / INSERT / UPDATE / DELETE / ALL. */
  command: string
  roles: string[]
  using: string | null
  withCheck: string | null
}

export interface RlsTableAudit {
  table: string
  rlsEnabled: boolean
  policies: RlsPolicyAudit[]
  /** RLS on, at least one policy, and every policy mentions the organization. */
  organizationScoped: boolean
  /** Policies whose USING/WITH CHECK never mention the organization. */
  unscopedPolicies: string[]
}

interface PolicyRow {
  rls_enabled: boolean | string | null
  name: string | null
  cmd: string | null
  roles: string | string[] | null
  qual: string | null
  with_check: string | null
}

/** An organization predicate is either the column or the resolver function. */
const ORG_SCOPE = /(organization_id|current_org_id\s*\()/i

function roleList(value: string | string[] | null): string[] {
  if (!value) return []
  if (Array.isArray(value)) return value
  // `name[]` arrives as `{authenticated,service_role}` from some drivers.
  return String(value)
    .replace(/[{}]/g, '')
    .split(',')
    .map((role) => role.trim())
    .filter(Boolean)
}

function boolean(value: boolean | string | null): boolean {
  return value === true || value === 't' || value === 'true'
}

export async function auditTableRls(client: DbClient, table: string): Promise<RlsTableAudit> {
  if (!client.raw) {
    throw new Error(`RLS audit of "${table}" needs a raw-query client.`)
  }
  const result = await client.raw<PolicyRow[]>(
    `select c.relrowsecurity as rls_enabled,
            p.policyname as name,
            p.cmd,
            p.roles,
            p.qual,
            p.with_check
       from pg_class c
       join pg_namespace n on n.oid = c.relnamespace
       left join pg_policies p
         on p.schemaname = n.nspname and p.tablename = c.relname
      where n.nspname = 'public' and c.relname = $1`,
    [table],
  )
  if (result.error) throw new Error(result.error.message)

  const rows = result.data ?? []
  const rlsEnabled = boolean(rows[0]?.rls_enabled ?? null)
  const policies = (rows ?? [])
    .filter((row) => Boolean(row.name))
    .map((row) => ({
      name: row.name as string,
      command: (row.cmd ?? 'ALL').toUpperCase(),
      roles: roleList(row.roles ?? null),
      using: row.qual ?? null,
      withCheck: row.with_check ?? null,
    }))
  const unscopedPolicies = policies
    .filter((policy) => !ORG_SCOPE.test(`${policy.using ?? ''} ${policy.withCheck ?? ''}`))
    .map((policy) => policy.name)

  return {
    table,
    rlsEnabled,
    policies,
    organizationScoped: rlsEnabled && policies.length > 0 && unscopedPolicies.length === 0,
    unscopedPolicies,
  }
}


