/**
 * Canonical commercial outcomes.
 *
 * One `client_contracts` row per won lead. The AGREED contract value
 * (`budget_earned`) is stored separately from COLLECTED revenue
 * (`collected_amount`), so an agreed figure is never presented as money in the
 * bank. Deterministic, org-scoped, no AI, no accounting.
 *
 * Every method scopes by `organizationId`: a cross-tenant id resolves to "not
 * found" rather than leaking a row.
 */
import type { DbClient } from '@/lib/db/types'

const TABLE = 'client_contracts'
const DAY_MS = 86_400_000

export const COMMERCIAL_OUTCOME_STATUSES = ['won', 'collected', 'written_off'] as const
export type CommercialOutcomeStatus = (typeof COMMERCIAL_OUTCOME_STATUSES)[number]

/**
 * ISO 4217 subset the workspace actually trades in. Unknown codes are rejected
 * rather than silently stored, so summaries never mix unlabelled currencies.
 * shortcut: subset only, extend when a real deal uses another currency.
 */
export const COMMERCIAL_CURRENCIES = [
  'USD', 'EUR', 'GBP', 'CAD', 'AUD', 'NZD', 'CHF', 'SEK', 'NOK', 'DKK', 'PLN',
  'AED', 'SAR', 'QAR', 'KWD', 'BHD', 'OMR', 'JOD', 'ILS', 'TRY', 'EGP', 'MAD',
  'NGN', 'KES', 'ZAR', 'INR', 'BDT', 'PKR', 'LKR', 'NPR', 'JPY', 'CNY', 'HKD',
  'SGD', 'KRW', 'THB', 'MYR', 'IDR', 'PHP', 'VND', 'BRL', 'MXN',
] as const

export type RevenueAuth = { orgId: string; repId: string }

export interface RecordOutcomeInput {
  leadId: string
  contractValue: number
  currency?: string | null
  role?: string | null
  note?: string | null
  ownerRepId?: string | null
  source?: string | null
  projectTitle?: string | null
  clientName?: string | null
}

export interface CommercialOutcome {
  id: string
  organizationId: string
  leadId: string | null
  ownerRepId: string | null
  acquisitionSource: string | null
  status: CommercialOutcomeStatus
  contractValue: number | null
  contractCurrency: string | null
  invoicedAmount: number | null
  invoicedCurrency: string | null
  invoicedAt: string | null
  invoicedBy: string | null
  collectedAmount: number | null
  collectedCurrency: string | null
  collectedAt: string | null
  recordedBy: string | null
  recordedAt: string | null
  evidenceNote: string | null
  projectTitle: string | null
  clientName: string | null
  profileId: string | null
  createdAt: string
  updatedAt: string
  /** True when recorded collections exceed the agreed contract value. */
  overContract: boolean
  lead: { company: string | null; source: string | null; ownerRepId: string | null } | null
}

export interface CommercialSummary {
  contractValue: number
  invoicedValue: number
  collectedValue: number
  currencies: string[]
  bySource: Array<{ source: string; contractValue: number; invoicedValue: number; collectedValue: number; wonCount: number }>
  byRep: Array<{ repId: string; contractValue: number; invoicedValue: number; collectedValue: number; wonCount: number }>
  wonCount: number
  invoicedCount: number
  conversionCount: number
  overContractCount: number
  windowDays: number | null
}

/**
 * Scope for a summary. `window` is an exact [start, end] recording window used
 * instead of the rolling `days` window; `repIds` narrows to employees (null =
 * whole organization, [] = nobody). Additive — callers that pass nothing keep
 * the original all-time / days behaviour.
 */
export interface RevenueSummaryFilter {
  window?: { start: string; end: string }
  repIds?: string[] | null
  profileId?: string | null
  source?: string | null
  /** Coarse acquisition bucket: `other` means every non-LinkedIn/Upwork origin. */
  sourceBucket?: 'linkedin' | 'upwork' | 'other'
}

export interface WonLead {
  id: string
  company: string | null
  source: string | null
  ownerRepId: string | null
}

/** Thrown when an id belongs to another tenant or does not exist. */
export class OutcomeNotFound extends Error {
  constructor() {
    super('OUTCOME_NOT_FOUND')
    this.name = 'OutcomeNotFound'
  }
}

const BAD_REQUEST = new Set([
  'INVALID_LEAD',
  'INVALID_CONTRACT_VALUE',
  'INVALID_AMOUNT',
  'INVALID_CURRENCY',
  'INVALID_AT',
  'LEAD_NOT_WON',
  'OUTCOME_WRITTEN_OFF',
  'OUTCOME_ALREADY_COLLECTED',
])

/** Map a service error to an HTTP status; unknown failures are a 500. */
export function revenueErrorStatus(err: unknown): number {
  const message = err instanceof Error ? err.message : ''
  if (message === 'OUTCOME_NOT_FOUND') return 404
  if (BAD_REQUEST.has(message)) return 400
  return 500
}

type Row = Record<string, unknown>

function text(value: unknown): string | null {
  if (value === null || value === undefined) return null
  const trimmed = String(value).trim()
  return trimmed.length > 0 ? trimmed : null
}

function num(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? Math.round(parsed * 100) / 100 : null
}

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

export function isCommercialCurrency(value: unknown): value is string {
  return typeof value === 'string' && (COMMERCIAL_CURRENCIES as readonly string[]).includes(value.toUpperCase())
}

function normalizeCurrency(value: unknown): string {
  const code = text(value)?.toUpperCase() ?? 'USD'
  if (!isCommercialCurrency(code)) throw new Error('INVALID_CURRENCY')
  return code
}

function parseAmount(value: unknown): number | null {
  const amount = num(value)
  return amount !== null && amount >= 0 ? amount : null
}

function parseInstant(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null
  const parsed = Date.parse(String(value))
  return Number.isNaN(parsed) ? null : new Date(parsed).toISOString()
}

function mapOutcome(row: Row): CommercialOutcome {
  const contractValue = num(row.budget_earned)
  const collectedAmount = num(row.collected_amount)
  const status = (COMMERCIAL_OUTCOME_STATUSES as readonly string[]).includes(row.status as string)
    ? (row.status as CommercialOutcomeStatus)
    : 'won'
  return {
    id: row.id as string,
    organizationId: row.organization_id as string,
    leadId: (row.lead_id as string | null) ?? null,
    ownerRepId: (row.owner_rep_id as string | null) ?? null,
    acquisitionSource: text(row.acquisition_source),
    status,
    contractValue,
    contractCurrency: text(row.budget_currency) ?? 'USD',
    invoicedAmount: num(row.invoiced_amount),
    invoicedCurrency: text(row.invoiced_currency),
    invoicedAt: (row.invoiced_at as string | null) ?? null,
    invoicedBy: (row.invoiced_by as string | null) ?? null,
    collectedAmount,
    collectedCurrency: text(row.collected_currency),
    collectedAt: (row.collected_at as string | null) ?? null,
    recordedBy: (row.recorded_by as string | null) ?? null,
    recordedAt: (row.recorded_at as string | null) ?? null,
    evidenceNote: text(row.evidence_note),
    projectTitle: text(row.project_title),
    clientName: text(row.client_name),
    profileId: (row.profile_id as string | null) ?? null,
    createdAt: (row.created_at as string | null) ?? '',
    updatedAt: (row.updated_at as string | null) ?? '',
    overContract: contractValue !== null && collectedAmount !== null && collectedAmount > contractValue,
    lead: null,
  }
}

async function getRow(client: DbClient, orgId: string, id: string): Promise<Row> {
  const { data, error } = await client
    .from(TABLE)
    .select('*')
    .eq('id', id)
    .eq('organization_id', orgId)
    .maybeSingle()
  if (error) throw error
  if (!data) throw new OutcomeNotFound()
  return data as Row
}

/** True when the lead is won by status or by a recorded conversation win. */
async function isWonLead(client: DbClient, leadId: string): Promise<boolean> {
  const { data, error } = await client
    .from('conversation_states')
    .select('lead_id, won_at')
    .eq('lead_id', leadId)
    .maybeSingle()
  if (error) throw error
  return Boolean(data?.won_at)
}

/**
 * Create or update the commercial outcome for a won lead. Idempotent by
 * `lead_id`: one agreed contract per lead. Re-recording updates the agreed
 * value but never resets a collection or a write-off.
 */
export async function recordOutcome(
  client: DbClient,
  auth: RevenueAuth,
  input: RecordOutcomeInput,
): Promise<CommercialOutcome> {
  const leadId = text(input.leadId)
  if (!leadId) throw new Error('INVALID_LEAD')
  const contractValue = parseAmount(input.contractValue)
  if (contractValue === null) throw new Error('INVALID_CONTRACT_VALUE')
  const currency = normalizeCurrency(input.currency)

  const { data: lead, error: leadError } = await client
    .from('leads')
    .select('id, organization_id, status, company, contact_name, source, owner_rep_id, sender_profile_id, best_profile_id')
    .eq('id', leadId)
    .maybeSingle()
  if (leadError) throw leadError
  const leadRow = lead as Row | null
  // A lead from another tenant is indistinguishable from a missing lead.
  if (!leadRow || leadRow.organization_id !== auth.orgId) throw new OutcomeNotFound()
  if (leadRow.status !== 'won' && !(await isWonLead(client, leadId))) {
    throw new Error('LEAD_NOT_WON')
  }

  const { data: existingRow, error: existingError } = await client
    .from(TABLE)
    .select('*')
    .eq('lead_id', leadId)
    .eq('organization_id', auth.orgId)
    .maybeSingle()
  if (existingError) throw existingError

  const now = new Date().toISOString()
  const company = text(leadRow.company) ?? 'Unknown company'
  const payload: Row = {
    organization_id: auth.orgId,
    lead_id: leadId,
    owner_rep_id: text(input.ownerRepId) ?? (leadRow.owner_rep_id as string | null) ?? auth.repId,
    acquisition_source: text(input.source) ?? (leadRow.source as string | null),
    budget_earned: contractValue,
    budget_currency: currency,
    project_title: text(input.projectTitle) ?? `${company} engagement`,
    client_name: text(input.clientName) ?? text(leadRow.contact_name) ?? company,
    my_role: text(input.role),
    profile_id: (leadRow.sender_profile_id as string | null) ?? (leadRow.best_profile_id as string | null) ?? null,
    source_kind: 'manual',
    // Re-recording the agreed value never wipes an existing evidence note.
    evidence_note: input.note !== undefined ? text(input.note) : text(existingRow?.evidence_note),
    recorded_by: auth.repId,
    recorded_at: now,
    updated_at: now,
  }

  if (existingRow) {
    const { data, error } = await client
      .from(TABLE)
      .update(payload)
      .eq('id', existingRow.id)
      .eq('organization_id', auth.orgId)
      .select('*')
      .single()
    if (error) throw error
    return mapOutcome(data as Row)
  }

  const { data, error } = await client
    .from(TABLE)
    .insert({ ...payload, status: 'won', created_at: now })
    .select('*')
    .single()
  if (error) throw error
  return mapOutcome(data as Row)
}

/** Lead-linked outcomes for one org, newest recording first. */
export async function listOutcomes(client: DbClient, orgId: string): Promise<CommercialOutcome[]> {
  const [contracts, leads] = await Promise.all([
    client
      .from(TABLE)
      .select('*')
      .eq('organization_id', orgId)
      .order('recorded_at', { ascending: false, nullsFirst: false })
      .limit(2000),
    client
      .from('leads')
      .select('id, company, source, owner_rep_id')
      .eq('organization_id', orgId)
      .limit(5000),
  ])
  if (contracts.error) throw contracts.error
  if (leads.error) throw leads.error

  const leadById = new Map(
    ((leads.data ?? []) as Row[]).map((row) => [
      row.id as string,
      {
        company: text(row.company),
        source: text(row.source),
        ownerRepId: (row.owner_rep_id as string | null) ?? null,
      },
    ]),
  )
  return ((contracts.data ?? []) as Row[])
    .filter((row) => row.lead_id != null)
    .map((row) => ({ ...mapOutcome(row), lead: leadById.get(row.lead_id as string) ?? null }))
}

/**
 * Record collected revenue against an outcome. Audited: `recorded_by` /
 * `recorded_at` move to the actor and the collection time. Collecting more
 * than the agreed value is allowed but flagged (`overContract`).
 */
export async function updateCollected(
  client: DbClient,
  auth: RevenueAuth,
  input: { id: string; amount: number; currency?: string | null; at?: string | null; note?: string | null },
): Promise<CommercialOutcome> {
  const outcome = mapOutcome(await getRow(client, auth.orgId, input.id))
  if (outcome.status === 'written_off') throw new Error('OUTCOME_WRITTEN_OFF')
  const amount = parseAmount(input.amount)
  if (amount === null) throw new Error('INVALID_AMOUNT')
  const currency = input.currency !== undefined && input.currency !== null
    ? normalizeCurrency(input.currency)
    : outcome.contractCurrency ?? 'USD'
  const at = input.at !== undefined && input.at !== null ? parseInstant(input.at) : null
  if (input.at !== undefined && input.at !== null && at === null) throw new Error('INVALID_AT')
  const now = new Date().toISOString()

  const { data, error } = await client
    .from(TABLE)
    .update({
      status: 'collected',
      collected_amount: amount,
      collected_currency: currency,
      collected_at: at ?? now,
      evidence_note: text(input.note) ?? outcome.evidenceNote,
      recorded_by: auth.repId,
      recorded_at: now,
      updated_at: now,
    })
    .eq('id', input.id)
    .eq('organization_id', auth.orgId)
    .select('*')
    .single()
  if (error) throw error
  return mapOutcome(data as Row)
}

/**
 * Record the invoiced value of an agreed deal. Invoicing is separate from both
 * the agreed value and a collection: it never derives either, and a written-off
 * deal cannot be invoiced.
 */
export async function updateInvoiced(
  client: DbClient,
  auth: RevenueAuth,
  input: { id: string; amount: number; currency?: string | null; at?: string | null; note?: string | null },
): Promise<CommercialOutcome> {
  const outcome = mapOutcome(await getRow(client, auth.orgId, input.id))
  if (outcome.status === 'written_off') throw new Error('OUTCOME_WRITTEN_OFF')
  const amount = parseAmount(input.amount)
  if (amount === null) throw new Error('INVALID_AMOUNT')
  const currency = input.currency !== undefined && input.currency !== null
    ? normalizeCurrency(input.currency)
    : outcome.contractCurrency ?? 'USD'
  const at = input.at !== undefined && input.at !== null ? parseInstant(input.at) : null
  if (input.at !== undefined && input.at !== null && at === null) throw new Error('INVALID_AT')
  const now = new Date().toISOString()

  const { data, error } = await client
    .from(TABLE)
    .update({
      invoiced_amount: amount,
      invoiced_currency: currency,
      invoiced_at: at ?? now,
      invoiced_by: auth.repId,
      evidence_note: text(input.note) ?? outcome.evidenceNote,
      recorded_by: auth.repId,
      recorded_at: now,
      updated_at: now,
    })
    .eq('id', input.id)
    .eq('organization_id', auth.orgId)
    .select('*')
    .single()
  if (error) throw error
  return mapOutcome(data as Row)
}

/** Mark an agreed deal as written off. A collected deal cannot be written off. */
export async function writeOff(
  client: DbClient,
  auth: RevenueAuth,
  input: { id: string; note?: string | null },
): Promise<CommercialOutcome> {
  const outcome = mapOutcome(await getRow(client, auth.orgId, input.id))
  if (outcome.status === 'collected') throw new Error('OUTCOME_ALREADY_COLLECTED')
  const now = new Date().toISOString()
  const { data, error } = await client
    .from(TABLE)
    .update({
      status: 'written_off',
      evidence_note: text(input.note) ?? outcome.evidenceNote,
      recorded_by: auth.repId,
      recorded_at: now,
      updated_at: now,
    })
    .eq('id', input.id)
    .eq('organization_id', auth.orgId)
    .select('*')
    .single()
  if (error) throw error
  return mapOutcome(data as Row)
}

/**
 * Deterministic revenue summary. `days` bounds the window by recording time;
 * `null`/`0` means all time. Contract value and collected value are separate
 * totals, never merged.
 */
export async function revenueSummary(
  client: DbClient,
  orgId: string,
  days?: number | null,
  now: number = Date.now(),
  filter?: RevenueSummaryFilter,
): Promise<CommercialSummary> {
  const span = Number.isFinite(days) && (days as number) > 0 ? Math.min(365, Math.floor(days as number)) : 0
  const rollingSince = span > 0 ? new Date(now - span * DAY_MS).toISOString() : null
  const since = filter?.window?.start ?? rollingSince
  const until = filter?.window?.end ?? null
  if (filter?.repIds && filter.repIds.length === 0) {
    return {
      contractValue: 0, invoicedValue: 0, collectedValue: 0, currencies: [],
      bySource: [], byRep: [], wonCount: 0, invoicedCount: 0,
      conversionCount: 0, overContractCount: 0, windowDays: span > 0 ? span : null,
    }
  }

  let query = client
    .from(TABLE)
    .select('lead_id, upwork_job_id, owner_rep_id, acquisition_source, status, budget_earned, budget_currency, invoiced_amount, invoiced_currency, collected_amount, collected_currency, recorded_at, created_at')
    .eq('organization_id', orgId)
    .limit(5000)
  if (filter?.repIds) query = query.in('owner_rep_id', filter.repIds)
  if (filter?.profileId) query = query.eq('profile_id', filter.profileId)
  if (filter?.source) query = query.eq('acquisition_source', filter.source)
  const { data, error } = await query
  if (error) throw error

  const bySource = new Map<string, { source: string; contractValue: number; invoicedValue: number; collectedValue: number; wonCount: number }>()
  const byRep = new Map<string, { repId: string; contractValue: number; invoicedValue: number; collectedValue: number; wonCount: number }>()
  const currencies = new Set<string>()
  let contractValue = 0
  let invoicedValue = 0
  let collectedValue = 0
  let wonCount = 0
  let invoicedCount = 0
  let conversionCount = 0
  let overContractCount = 0

  for (const row of (data ?? []) as Row[]) {
    // A lead-linked contract is the canonical record. An Upwork-attributed
    // contract has no lead but carries the unique upwork_job_id link; any other
    // lead-less row is not revenue and stays excluded.
    if (row.lead_id == null && row.upwork_job_id == null) continue
    const recorded = (row.recorded_at as string | null) ?? (row.created_at as string | null)
    if (since && (!recorded || Date.parse(recorded) < Date.parse(since))) continue
    if (until && (!recorded || Date.parse(recorded) > Date.parse(until))) continue
    if (filter?.sourceBucket) {
      const bucket = text(row.acquisition_source)
      const inBucket =
        filter.sourceBucket === 'other'
          ? bucket !== 'linkedin' && bucket !== 'upwork'
          : bucket === filter.sourceBucket
      if (!inBucket) continue
    }

    const rowContract = num(row.budget_earned) ?? 0
    const rowInvoiced = num(row.invoiced_amount) ?? 0
    const rowCollected = num(row.collected_amount) ?? 0
    contractValue += rowContract
    invoicedValue += rowInvoiced
    collectedValue += rowCollected
    wonCount += 1
    if (row.invoiced_amount != null) invoicedCount += 1
    if (row.collected_amount != null) conversionCount += 1
    if (rowContract > 0 && rowCollected > rowContract) overContractCount += 1
    if (row.budget_currency) currencies.add(String(row.budget_currency))
    if (row.invoiced_currency) currencies.add(String(row.invoiced_currency))
    if (row.collected_currency) currencies.add(String(row.collected_currency))

    const source = text(row.acquisition_source) ?? 'unknown'
    const sourceRow = bySource.get(source) ?? { source, contractValue: 0, invoicedValue: 0, collectedValue: 0, wonCount: 0 }
    sourceRow.contractValue += rowContract
    sourceRow.invoicedValue += rowInvoiced
    sourceRow.collectedValue += rowCollected
    sourceRow.wonCount += 1
    bySource.set(source, sourceRow)

    const repId = (row.owner_rep_id as string | null) ?? 'unassigned'
    const repRow = byRep.get(repId) ?? { repId, contractValue: 0, invoicedValue: 0, collectedValue: 0, wonCount: 0 }
    repRow.contractValue += rowContract
    repRow.invoicedValue += rowInvoiced
    repRow.collectedValue += rowCollected
    repRow.wonCount += 1
    byRep.set(repId, repRow)
  }

  return {
    contractValue: round2(contractValue),
    invoicedValue: round2(invoicedValue),
    collectedValue: round2(collectedValue),
    currencies: [...currencies].sort(),
    bySource: [...bySource.values()]
      .map((row) => ({ ...row, contractValue: round2(row.contractValue), invoicedValue: round2(row.invoicedValue), collectedValue: round2(row.collectedValue) }))
      .sort((a, b) => b.contractValue - a.contractValue || a.source.localeCompare(b.source)),
    byRep: [...byRep.values()]
      .map((row) => ({ ...row, contractValue: round2(row.contractValue), invoicedValue: round2(row.invoicedValue), collectedValue: round2(row.collectedValue) }))
      .sort((a, b) => b.contractValue - a.contractValue || a.repId.localeCompare(b.repId)),
    wonCount,
    invoicedCount,
    conversionCount,
    overContractCount,
    windowDays: span > 0 ? span : null,
  }
}

/** Won leads that do not have a recorded outcome yet, for the recorder UI. */
export async function listWonLeads(
  client: DbClient,
  orgId: string,
  recordedLeadIds: ReadonlySet<string> = new Set(),
): Promise<WonLead[]> {
  const [leads, states] = await Promise.all([
    client
      .from('leads')
      .select('id, company, source, owner_rep_id, status')
      .eq('organization_id', orgId)
      .limit(5000),
    client
      .from('conversation_states')
      .select('lead_id, won_at')
      .eq('organization_id', orgId)
      .limit(5000),
  ])
  if (leads.error) throw leads.error
  if (states.error) throw states.error

  const wonByConversation = new Set(
    ((states.data ?? []) as Row[])
      .filter((row) => row.won_at != null && row.lead_id != null)
      .map((row) => row.lead_id as string),
  )
  return ((leads.data ?? []) as Row[])
    .filter((row) => !recordedLeadIds.has(row.id as string))
    .filter((row) => row.status === 'won' || wonByConversation.has(row.id as string))
    .map((row) => ({
      id: row.id as string,
      company: text(row.company),
      source: text(row.source),
      ownerRepId: (row.owner_rep_id as string | null) ?? null,
    }))
    .sort((a, b) => (a.company ?? '').localeCompare(b.company ?? '') || a.id.localeCompare(b.id))
    .slice(0, 200)
}
