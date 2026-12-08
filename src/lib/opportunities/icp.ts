/**
 * Ideal Customer Profile — deterministic, per-org fit scoring.
 *
 * A profile is a small bag of must-have / nice-to-have / negative terms over the
 * dossier's stored text. `scoreIcp` is pure and bounded to 0..1; it never calls
 * a model and never invents a match. The shortlist gates on `min_score`.
 */
import type { DbClient } from '@/lib/db/types'

export interface IcpCriteria {
  keywords?: string[]
  capabilities?: string[]
  industries?: string[]
  signals?: string[]
}

export interface IcpProfile {
  id: string
  organization_id: string
  name: string
  must_have: IcpCriteria
  nice_to_have: IcpCriteria
  negative: IcpCriteria
  min_score: number
  enabled: boolean
  created_at?: string | null
  updated_at?: string | null
}

/** Seed payload mirrored in the V10.1 migration; safe to use when no row exists. */
export const DEFAULT_ICP_NAME = 'Relay default ICP'
/** Percent 0..100, matching the `min_score` column. */
export const DEFAULT_ICP_MIN_SCORE = 20
export const DEFAULT_ICP_CRITERIA: Pick<IcpProfile, 'must_have' | 'nice_to_have' | 'negative'> = {
  must_have: {
    keywords: [
      'custom software',
      'web app',
      'web application',
      'mobile app',
      'platform',
      'product operations',
      'creator',
      'integration',
      'checkout',
      'marketplace',
    ],
    capabilities: ['react', 'next.js', 'typescript', 'node.js', 'python', 'postgres', 'supabase', 'api', 'design'],
  },
  nice_to_have: {
    keywords: ['budget approved', 'funding', 'series', 'launch', 'scale', 'growth', 'remote'],
    signals: ['growth', 'funding'],
  },
  negative: {
    keywords: [
      'we are hiring',
      'join our team',
      'apply now',
      'full-time role',
      'salary',
      'equity',
      'benefits',
      'recruiter',
      'vacancy',
      'procurement specialist',
    ],
  },
}

export function defaultIcpProfile(organizationId: string): IcpProfile {
  return {
    id: `default-${organizationId}`,
    organization_id: organizationId,
    name: DEFAULT_ICP_NAME,
    ...DEFAULT_ICP_CRITERIA,
    min_score: DEFAULT_ICP_MIN_SCORE,
    enabled: true,
  }
}

type CriteriaBag = Partial<Record<keyof IcpCriteria, unknown>>

function asTerms(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  for (const item of value) {
    if (typeof item !== 'string') continue
    const term = item.trim().toLowerCase()
    if (term) seen.add(term)
  }
  return [...seen]
}

function criteriaTerms(criteria: IcpCriteria | null | undefined): string[] {
  if (!criteria || typeof criteria !== 'object') return []
  const record = criteria as CriteriaBag
  return [
    ...asTerms(record.keywords),
    ...asTerms(record.capabilities),
    ...asTerms(record.industries),
    ...asTerms(record.signals),
  ]
}

export interface IcpScorableDossier {
  company_name?: string | null
  title?: string | null
  domain?: string | null
  company_domain?: string | null
  service_fit?: { reasons?: string[]; capabilities?: string[] } | null
  signals?: Array<{ topic?: string; evidence?: string }> | null
  evidence?: Array<{ text?: string }> | null
}

function haystack(dossier: IcpScorableDossier): string {
  const parts: string[] = [dossier.company_name, dossier.title, dossier.domain, dossier.company_domain]
    .filter((part): part is string => Boolean(part))
  for (const reason of dossier.service_fit?.reasons ?? []) parts.push(reason)
  for (const capability of dossier.service_fit?.capabilities ?? []) parts.push(capability)
  for (const signal of dossier.signals ?? []) {
    if (signal.topic) parts.push(signal.topic)
    if (signal.evidence) parts.push(signal.evidence)
  }
  for (const item of dossier.evidence ?? []) {
    if (item.text) parts.push(item.text)
  }
  return parts.filter((part): part is string => Boolean(part)).join('\n').toLowerCase()
}

function hitCount(terms: readonly string[], text: string): number {
  let hits = 0
  for (const term of terms) if (text.includes(term)) hits += 1
  return hits
}

/**
 * Score one dossier against one profile. 0..1, rounded to four decimals so two
 * identical inputs always compare equal.
 *
 * Presence-based coverage: the first three must-have matches carry the signal
 * (a long keyword list must not dilute a real hit), then up to two nice-to-have
 * matches add on top. Each negative term costs 0.10, capped at 0.30.
 */
export function scoreIcp(
  dossier: IcpScorableDossier | null | undefined,
  profile: Pick<IcpProfile, 'must_have' | 'nice_to_have' | 'negative'> | null | undefined,
): number {
  if (!dossier || !profile) return 0
  const text = haystack(dossier)
  if (!text.trim()) return 0

  const must = criteriaTerms(profile.must_have)
  const nice = criteriaTerms(profile.nice_to_have)
  const negative = criteriaTerms(profile.negative)

  const mustCoverage = must.length === 0 ? 1 : Math.min(1, hitCount(must, text) / Math.min(3, must.length))
  const niceCoverage = nice.length === 0 ? 0 : Math.min(1, hitCount(nice, text) / Math.min(2, nice.length))
  const negativePenalty = Math.min(0.3, 0.1 * hitCount(negative, text))

  const score = 0.7 * mustCoverage + 0.3 * niceCoverage - negativePenalty
  return Math.round(Math.max(0, Math.min(1, score)) * 10_000) / 10_000
}

function rowToProfile(row: Record<string, unknown>): IcpProfile {
  return {
    id: String(row.id),
    organization_id: String(row.organization_id),
    name: String(row.name ?? 'ICP'),
    must_have: (row.must_have as IcpCriteria) ?? {},
    nice_to_have: (row.nice_to_have as IcpCriteria) ?? {},
    negative: (row.negative as IcpCriteria) ?? {},
    min_score: Number(row.min_score ?? DEFAULT_ICP_MIN_SCORE),
    enabled: Boolean(row.enabled),
    created_at: (row.created_at as string | null) ?? null,
    updated_at: (row.updated_at as string | null) ?? null,
  }
}

export async function listIcpProfiles(client: DbClient, orgId: string): Promise<IcpProfile[]> {
  const { data, error } = await client
    .from('relay_ideal_customer_profiles')
    .select('*')
    .eq('organization_id', orgId)
    .eq('enabled', true)
    .order('created_at', { ascending: true })
    .order('id', { ascending: true })
    .limit(20)
  if (error) throw error
  return ((data ?? []) as Array<Record<string, unknown>>).map(rowToProfile)
}

/** First enabled profile deterministically; the seeded default when none exists. */
export async function getDefaultIcpProfile(client: DbClient, orgId: string): Promise<IcpProfile> {
  const profiles = await listIcpProfiles(client, orgId)
  return profiles[0] ?? defaultIcpProfile(orgId)
}
