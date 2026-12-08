import type { DbClient } from '@/lib/db/types'
/**
 * Account layer (Phase 8.13–8.17).
 *
 * An account is the set of leads sharing a `company_key`. The canonical
 * `companies` table is a derived identity projection (one row per normalized
 * key) populated from the canonical writers — leads and opportunity dossiers —
 * so Cmd-K and /accounts never create a second company record.
 *
 * Commercial potential uses the existing qualification bands; no new scoring.
 * Revenue is reported from the canonical commercial outcomes, never estimated.
 */
import { chunkedIn } from '@/lib/supabase/chunked-in'
import { readAllPages } from '@/lib/operations/paged-read'
import { qualifyCanonicalScore } from '@/lib/scoring/qualification'
import { furthestStage, type FunnelStep } from '@/lib/operations/performance'
import { sourceBucket } from '@/lib/operations/filters'
import { evaluateFollowUpPolicy } from '@/lib/conversation/follow-up-policy'

export interface AccountLead {
  id: string
  company: string | null
  companyKey: string
  contactName: string | null
  contactTitle: string | null
  ownerRepId: string | null
  ownerName: string | null
  profileId: string | null
  profileName: string | null
  status: string | null
  source: string | null
  region: string | null
  score: number | null
  createdAt: string
  stage: string | null
  lastSentAt: string | null
  lastReplyAt: string | null
  nextFollowupAt: string | null
  followupCount: number | null
  wonAt: string | null
}

export interface AccountRow {
  companyKey: string
  company: string
  region: string | null
  people: number
  activeOpportunities: number
  profiles: string[]
  owners: string[]
  relationship: FunnelStep['key']
  relationshipLabel: string
  lastActivityAt: string | null
  nextAction: string
  nextActionHref: string | null
  wins: number
}

// ─── Canonical company identity ──────────────────────────────────────────────
//
// `companies` is a derived projection of leads + opportunity_dossiers, not a
// second company writer. These pure helpers carry the same normalization and
// dedupe rule as the migration so it is testable without a database.

export interface CompanyRecord {
  id: string
  organizationId: string
  name: string
  domain: string | null
  companyKey: string
  firstSeen: string
  lastSeen: string
}

export interface CompanyIdentity {
  name: string
  domain: string | null
  companyKey: string
  firstSeen: string
  lastSeen: string
}

export interface CompanyLeadInput {
  company: string | null
  companyKey?: string | null
  createdAt?: string | null
}

export interface CompanyDossierInput {
  companyName: string | null
  companyDomain?: string | null
  createdAt?: string | null
}

/** The canonical key: identical to the leads.company_key generated column. */
export function normalizeCompanyKey(value: string | null | undefined): string {
  return (value ?? '').toLowerCase().replace(/[^a-z0-9]/g, '')
}

/** Most recent name wins; ties break to the longest, then lexical — deterministic. */
function betterName(next: string | null, nextAt: string, prev: string | null, prevAt: string): string | null {
  if (!prev) return next
  if (!next) return prev
  if (nextAt !== prevAt) return nextAt > prevAt ? next : prev
  if (next.length !== prev.length) return next.length > prev.length ? next : prev
  return next < prev ? next : prev
}

/**
 * Pure: lead + dossier identity inputs → one row per normalized company key.
 * Deterministic and idempotent: feeding the output back in adds nothing.
 */
export function buildCompanyIdentities(
  leads: readonly CompanyLeadInput[],
  dossiers: readonly CompanyDossierInput[] = [],
  now = new Date().toISOString(),
): CompanyIdentity[] {
  const byKey = new Map<string, CompanyIdentity>()
  const merge = (key: string | null, name: string | null, domain: string | null, at?: string | null) => {
    if (!key) return
    const stamp = at ?? now
    const current = byKey.get(key)
    if (!current) {
      byKey.set(key, { name: name ?? key, domain, companyKey: key, firstSeen: stamp, lastSeen: stamp })
      return
    }
    current.name = betterName(name, stamp, current.name, current.lastSeen) ?? current.name
    current.domain = current.domain ?? domain
    if (stamp < current.firstSeen) current.firstSeen = stamp
    if (stamp > current.lastSeen) current.lastSeen = stamp
  }
  for (const lead of leads) {
    const name = lead.company?.trim()
    if (!name) continue
    merge(lead.companyKey || normalizeCompanyKey(name), name, null, lead.createdAt)
  }
  for (const dossier of dossiers) {
    const name = (dossier.companyName ?? '').trim() || (dossier.companyDomain ?? '').trim()
    if (!name) continue
    const key = normalizeCompanyKey(dossier.companyName) || normalizeCompanyKey(dossier.companyDomain)
    merge(key, name, dossier.companyDomain?.trim() || null, dossier.createdAt)
  }
  return [...byKey.values()].sort(
    (a, b) => (a.lastSeen < b.lastSeen ? 1 : a.lastSeen > b.lastSeen ? -1 : a.companyKey < b.companyKey ? -1 : 1),
  )
}

/** A canonical company with no in-scope leads yet: identity only, never invented numbers. */
export function buildCompanyOverview(company: CompanyRecord): AccountOverview {
  return {
    company: company.name,
    companyKey: company.companyKey,
    domain: company.domain,
    region: null,
    sources: [],
    metrics: { people: 0, openLeads: 0, activeConversations: 0, meetings: 0, proposals: 0, wins: 0 },
    potential: { label: 'Not scored', score: null, leadId: null, leadLabel: null },
    relationshipLabel: RELATIONSHIP_LABEL.lead,
    profiles: [],
    owners: [],
    lastActivityAt: company.lastSeen,
    nextAction: { label: 'No open opportunity', href: null },
    people: [],
  }
}

/** Append canonical companies the lead-derived rows do not already cover. */
export function withCanonicalCompanies(
  rows: readonly AccountRow[],
  companies: readonly CompanyRecord[],
): AccountRow[] {
  const seen = new Set(rows.map((row) => row.companyKey))
  const extras = companies
    .filter((company) => !seen.has(company.companyKey))
    .map<AccountRow>((company) => ({
      companyKey: company.companyKey,
      company: company.name,
      region: null,
      people: 0,
      activeOpportunities: 0,
      profiles: [],
      owners: [],
      relationship: 'lead',
      relationshipLabel: RELATIONSHIP_LABEL.lead,
      lastActivityAt: company.lastSeen,
      nextAction: 'No open opportunity',
      nextActionHref: null,
      wins: 0,
    }))
  return [...rows, ...extras].sort((a, b) => (a.lastActivityAt ?? '') < (b.lastActivityAt ?? '') ? 1 : -1)
}

const CLOSED = new Set(['won', 'lost', 'dead', 'no'])

export const RELATIONSHIP_LABEL: Record<FunnelStep['key'], string> = {
  lead: 'Not contacted',
  contact: 'Contacted',
  reply: 'In conversation',
  meeting: 'Meeting',
  proposal: 'Proposal',
  won: 'Won',
}

const RANK: Record<FunnelStep['key'], number> = { lead: 0, contact: 1, reply: 2, meeting: 3, proposal: 4, won: 5 }

function latest(...values: Array<string | null | undefined>): string | null {
  let out: string | null = null
  for (const v of values) if (v && (!out || v > out)) out = v
  return out
}

function stageOf(lead: AccountLead): FunnelStep['key'] {
  return furthestStage({
    id: lead.id,
    status: lead.status,
    stage: lead.stage,
    lastSentAt: lead.lastSentAt,
    lastReplyAt: lead.lastReplyAt,
    wonAt: lead.wonAt,
  })
}

function personName(lead: AccountLead): string {
  return lead.contactName?.trim() || 'Unnamed contact'
}

/** The single most urgent next step across the account's open leads. */
export function accountNextAction(leads: readonly AccountLead[], now = Date.now()): { label: string; href: string | null } {
  const open = leads.filter((l) => !CLOSED.has(l.status ?? ''))
  const waiting = open
    .filter((l) => l.lastReplyAt && (!l.lastSentAt || l.lastReplyAt > l.lastSentAt))
    .sort((a, b) => (a.lastReplyAt! < b.lastReplyAt! ? -1 : 1))[0]
  if (waiting) return { label: `Reply to ${personName(waiting)}`, href: `/chats?lead=${waiting.id}` }
  const followUp = open
    .filter((l) => {
      if (!l.lastSentAt) return false
      // The live cadence, not the stored snapshot: an old 5-day schedule must
      // not make a 6-day follow-up look due (BUG-46).
      return evaluateFollowUpPolicy({
        leadStatus: l.status,
        lastOutboundAt: l.lastSentAt,
        lastInboundAt: l.lastReplyAt,
        followupCount: l.followupCount ?? 0,
        channel: 'linkedin',
        now: new Date(now),
      }).eligible
    })
    .sort((a, b) => (a.lastSentAt! < b.lastSentAt! ? -1 : 1))[0]
  if (followUp) return { label: `Follow up with ${personName(followUp)}`, href: `/leads/${followUp.id}` }
  const untouched = open.filter((l) => !l.lastSentAt).sort((a, b) => (b.score ?? -1) - (a.score ?? -1))[0]
  if (untouched) return { label: `Contact ${personName(untouched)}`, href: `/leads/${untouched.id}` }
  if (open.length > 0) return { label: 'Waiting on prospect', href: null }
  return { label: 'No open opportunity', href: null }
}

/** Pure: group leads into account rows. Leads without a company key are skipped. */
export function groupAccounts(leads: readonly AccountLead[], now = Date.now()): AccountRow[] {
  const byKey = new Map<string, AccountLead[]>()
  for (const lead of leads) {
    if (!lead.companyKey) continue
    const list = byKey.get(lead.companyKey) ?? []
    list.push(lead)
    byKey.set(lead.companyKey, list)
  }
  const rows: AccountRow[] = []
  for (const [companyKey, list] of byKey) {
    const open = list.filter((l) => !CLOSED.has(l.status ?? ''))
    let relationship: FunnelStep['key'] = 'lead'
    for (const l of list) {
      const s = stageOf(l)
      if (RANK[s] > RANK[relationship]) relationship = s
    }
    const next = accountNextAction(list, now)
    rows.push({
      companyKey,
      company: list.find((l) => l.company?.trim())?.company?.trim() ?? companyKey,
      region: list.find((l) => l.region)?.region ?? null,
      people: new Set(list.map((l) => (l.contactName?.trim() || l.id).toLowerCase())).size,
      activeOpportunities: open.length,
      profiles: [...new Set(list.map((l) => l.profileName).filter(Boolean))] as string[],
      owners: [...new Set(list.map((l) => l.ownerName).filter(Boolean))] as string[],
      relationship,
      relationshipLabel: RELATIONSHIP_LABEL[relationship],
      lastActivityAt: latest(...list.flatMap((l) => [l.createdAt, l.lastSentAt, l.lastReplyAt])),
      nextAction: next.label,
      nextActionHref: next.href,
      wins: list.filter((l) => stageOf(l) === 'won').length,
    })
  }
  return rows.sort((a, b) => (a.lastActivityAt ?? '') < (b.lastActivityAt ?? '') ? 1 : -1)
}

export interface AccountPerson {
  leadId: string
  name: string
  title: string | null
  stageLabel: string
  profileName: string | null
  ownerName: string | null
  lastActivityAt: string | null
}

export interface AccountOverview {
  company: string
  companyKey: string
  domain: string | null
  region: string | null
  sources: string[]
  metrics: {
    people: number
    openLeads: number
    activeConversations: number
    meetings: number
    proposals: number
    wins: number
  }
  potential: { label: string; score: number | null; leadId: string | null; leadLabel: string | null }
  relationshipLabel: string
  profiles: string[]
  owners: string[]
  lastActivityAt: string | null
  nextAction: { label: string; href: string | null }
  people: AccountPerson[]
}

const POTENTIAL_LABEL: Record<string, string> = {
  STRONG: 'Strong fit',
  WORTH_PURSUING: 'Worth pursuing',
  MAYBE: 'Maybe',
  LOW: 'Low',
  SKIP: 'Skip',
  INELIGIBLE: 'Ineligible',
}

/** Pure: the Account 360 overview from one account's leads. */
export function buildAccountOverview(leads: readonly AccountLead[], now = Date.now()): AccountOverview | null {
  if (leads.length === 0) return null
  const row = groupAccounts(leads, now)[0]
  const open = leads.filter((l) => !CLOSED.has(l.status ?? ''))
  const best = [...open].filter((l) => l.score != null).sort((a, b) => (b.score ?? 0) - (a.score ?? 0))[0] ?? null
  const band = best?.score != null ? qualifyCanonicalScore(best.score).qualification : null
  const stages = leads.map(stageOf)
  return {
    company: row.company,
    companyKey: row.companyKey,
    domain: null,
    region: row.region,
    sources: [...new Set(leads.map((l) => sourceBucket(l.source)))].map((s) =>
      s === 'linkedin' ? 'LinkedIn' : s === 'upwork' ? 'Upwork' : 'Other',
    ),
    metrics: {
      people: row.people,
      openLeads: open.length,
      activeConversations: open.filter((l) => l.lastReplyAt).length,
      meetings: stages.filter((s) => s === 'meeting').length,
      proposals: stages.filter((s) => s === 'proposal').length,
      wins: row.wins,
    },
    potential: {
      label: band ? POTENTIAL_LABEL[band] ?? band : 'Not scored',
      score: best?.score ?? null,
      leadId: best?.id ?? null,
      leadLabel: best ? personName(best) : null,
    },
    relationshipLabel: row.relationshipLabel,
    profiles: row.profiles,
    owners: row.owners,
    lastActivityAt: row.lastActivityAt,
    nextAction: { label: row.nextAction, href: row.nextActionHref },
    people: leads
      .map((l) => ({
        leadId: l.id,
        name: personName(l),
        title: l.contactTitle,
        stageLabel: RELATIONSHIP_LABEL[stageOf(l)],
        profileName: l.profileName,
        ownerName: l.ownerName,
        lastActivityAt: latest(l.createdAt, l.lastSentAt, l.lastReplyAt),
      }))
      .sort((a, b) => ((a.lastActivityAt ?? '') < (b.lastActivityAt ?? '') ? 1 : -1)),
  }
}

// ─── Loaders ─────────────────────────────────────────────────────────────────

const ACCOUNT_LEAD_COLUMNS =
  'id, company, company_key, contact_name, contact_title, owner_rep_id, revenue_identity_id, status, source, market_region, canonical_score, created_at'

/**
 * Ceiling for one scope's account leads, read in pages of 1,000. Production
 * holds ~800 leads (2026-11-01); past the ceiling the page says so. A SQL
 * rollup by company_key is the step after this, not before.
 */
export const ACCOUNT_LEAD_CAP = 10_000

interface RawLead {
  id: string
  company: string | null
  company_key: string | null
  contact_name: string | null
  contact_title: string | null
  owner_rep_id: string | null
  revenue_identity_id: string | null
  status: string | null
  source: string | null
  market_region: string | null
  canonical_score: number | null
  created_at: string
}

async function hydrate(client: DbClient, orgId: string, raw: RawLead[]): Promise<AccountLead[]> {
  const keyed = raw.filter((l) => l.company_key)
  const identityIds = [...new Set(keyed.map((l) => l.revenue_identity_id).filter(Boolean))] as string[]
  const ownerIds = [...new Set(keyed.map((l) => l.owner_rep_id).filter(Boolean))] as string[]
  const [states, identities, reps] = await Promise.all([
    chunkedIn<{
      lead_id: string
      stage: string | null
      last_sent_at: string | null
      last_reply_at: string | null
      next_followup_at: string | null
      followup_count: number | null
      won_at: string | null
    }>(keyed.map((l) => l.id), (chunk) =>
      client
        .from('conversation_states')
        .select('lead_id, stage, last_sent_at, last_reply_at, next_followup_at, followup_count, won_at')
        .eq('organization_id', orgId)
        .in('lead_id', chunk),
    ).catch(() => []),
    chunkedIn<{ id: string; identity_name: string }>(identityIds, (chunk) =>
      client.from('revenue_identities').select('id, identity_name').eq('organization_id', orgId).in('id', chunk),
    ).catch(() => []),
    chunkedIn<{ id: string; name: string }>(ownerIds, (chunk) =>
      client.from('reps').select('id, name').eq('organization_id', orgId).in('id', chunk),
    ),
  ])
  const stateBy = new Map(states.map((s) => [s.lead_id, s]))
  const identityName = new Map(identities.map((i) => [i.id, i.identity_name]))
  const repName = new Map(reps.map((r) => [r.id, r.name]))
  return keyed.map((l) => {
    const s = stateBy.get(l.id)
    return {
      id: l.id,
      company: l.company,
      companyKey: l.company_key!,
      contactName: l.contact_name,
      contactTitle: l.contact_title,
      ownerRepId: l.owner_rep_id,
      ownerName: l.owner_rep_id ? repName.get(l.owner_rep_id) ?? null : null,
      profileId: l.revenue_identity_id,
      profileName: l.revenue_identity_id ? identityName.get(l.revenue_identity_id) ?? null : null,
      status: l.status,
      source: l.source,
      region: l.market_region,
      score: l.canonical_score,
      createdAt: l.created_at,
      stage: s?.stage ?? null,
      lastSentAt: s?.last_sent_at ?? null,
      lastReplyAt: s?.last_reply_at ?? null,
      nextFollowupAt: s?.next_followup_at ?? null,
      followupCount: s?.followup_count ?? null,
      wonAt: s?.won_at ?? null,
    }
  })
}

export async function loadAccountLeads(
  client: DbClient,
  query: { orgId: string; repIds: string[] | null; companyKey?: string | null; q?: string | null },
): Promise<{ leads: AccountLead[]; truncated: boolean }> {
  if (query.repIds && query.repIds.length === 0) return { leads: [], truncated: false }
  const term = query.q ? query.q.replace(/[%,()\\]/g, ' ').trim().slice(0, 80) : ''
  const { rows: raw, truncated } = await readAllPages<RawLead>(
    (from, to) => {
      let q = client
        .from('leads')
        .select(ACCOUNT_LEAD_COLUMNS)
        .eq('organization_id', query.orgId)
        .eq('archived', false)
        .eq('is_test', false)
        .not('company_key', 'is', null)
        .order('created_at', { ascending: false })
        .order('id', { ascending: true })
        .range(from, to)
      if (query.repIds) q = q.in('owner_rep_id', query.repIds)
      if (query.companyKey) q = q.eq('company_key', query.companyKey)
      if (term) q = q.ilike('company', `%${term}%`)
      return q as unknown as PromiseLike<{ data: RawLead[] | null; error: unknown }>
    },
    { ceiling: ACCOUNT_LEAD_CAP },
  )
  return { leads: await hydrate(client, query.orgId, raw), truncated }
}

// ─── Canonical company loaders ───────────────────────────────────────────────

const COMPANY_COLUMNS = 'id, organization_id, name, domain, company_key, first_seen, last_seen'

interface RawCompany {
  id: string
  organization_id: string
  name: string
  domain: string | null
  company_key: string
  first_seen: string
  last_seen: string
}

function mapCompany(row: RawCompany): CompanyRecord {
  return {
    id: row.id,
    organizationId: row.organization_id,
    name: row.name,
    domain: row.domain,
    companyKey: row.company_key,
    firstSeen: row.first_seen,
    lastSeen: row.last_seen,
  }
}

/**
 * Canonical companies for one org, most recently seen first. A search term
 * narrows by name; the caller still scopes every open by its own authorization.
 */
export async function loadCompanies(
  client: DbClient,
  query: { orgId: string; q?: string | null; limit?: number },
): Promise<CompanyRecord[]> {
  const term = query.q ? query.q.replace(/[%,()\\]/g, ' ').trim().slice(0, 80) : ''
  let q = client
    .from('companies')
    .select(COMPANY_COLUMNS)
    .eq('organization_id', query.orgId)
    .order('last_seen', { ascending: false })
    .limit(query.limit ?? 500)
  if (term) q = q.ilike('name', `%${term}%`)
  const { data, error } = await q
  if (error) throw error
  return ((data ?? []) as RawCompany[]).map(mapCompany)
}

/** One canonical company in this org, or null. Never leaks another tenant's row. */
export async function loadCompany(client: DbClient, orgId: string, companyKey: string): Promise<CompanyRecord | null> {
  const { data, error } = await client
    .from('companies')
    .select(COMPANY_COLUMNS)
    .eq('organization_id', orgId)
    .eq('company_key', companyKey)
    .maybeSingle()
  if (error) throw error
  return data ? mapCompany(data as RawCompany) : null
}

/**
 * Refresh the derived company projection for one org from the canonical writers
 * (leads + opportunity dossiers). Idempotent; the daily cycle calls it after
 * discovery so new dossiers reach Cmd-K and /accounts without a migration.
 */
export async function refreshCompanies(client: DbClient, orgId: string): Promise<void> {
  await client.raw!(
    `insert into companies (organization_id, name, domain, company_key, first_seen, last_seen)
     select organization_id,
            (array_agg(company order by created_at desc nulls last, length(company) desc, company))[1],
            null, company_key, min(created_at), max(created_at)
     from leads
     where organization_id = ? and company_key is not null and nullif(btrim(company), '') is not null
     group by organization_id, company_key
     on conflict (organization_id, company_key) do update
       set name = case when length(excluded.name) > length(companies.name) then excluded.name else companies.name end,
           first_seen = least(companies.first_seen, excluded.first_seen),
           last_seen = greatest(companies.last_seen, excluded.last_seen)`,
    [orgId],
  )
  await client.raw!(
    `with dossier_companies as (
       select organization_id,
              nullif(btrim(coalesce(nullif(btrim(company_name), ''), nullif(btrim(company_domain), ''))), '') as name,
              nullif(btrim(company_domain), '') as domain,
              case when nullif(btrim(company_name), '') is not null
                   then lower(regexp_replace(btrim(company_name), '[^a-z0-9]', '', 'gi'))
                   else lower(regexp_replace(btrim(company_domain), '[^a-z0-9]', '', 'gi')) end as company_key,
              created_at
       from opportunity_dossiers
       where organization_id = ? and nullif(btrim(coalesce(company_name, company_domain)), '') is not null
     )
     insert into companies (organization_id, name, domain, company_key, first_seen, last_seen)
     select organization_id,
            (array_agg(name order by created_at desc nulls last, length(name) desc, name))[1],
            (array_agg(domain order by domain))[1],
            company_key, min(created_at), max(created_at)
     from dossier_companies
     where company_key <> ''
     group by organization_id, company_key
     on conflict (organization_id, company_key) do update
       set name = case when companies.name is null or length(excluded.name) > length(companies.name) then excluded.name else companies.name end,
           domain = coalesce(excluded.domain, companies.domain),
           first_seen = least(companies.first_seen, excluded.first_seen),
           last_seen = greatest(companies.last_seen, excluded.last_seen)`,
    [orgId],
  )
}
