/**
 * Direct Apply reply / interview / outcome records.
 *
 * The status transition says a stage happened; these rows say what happened.
 * A record is only accepted for an application the caller owns in this
 * organization, and an outcome must declare whether it is personal employment
 * or a company service contract — the two are never merged.
 */
import type { AuthContext } from '@/lib/auth/organization'
import type { DbClient } from '@/lib/db/types'

export type ApplicationRecordKind = 'reply' | 'interview' | 'outcome'
export type ApplicationOutcomeType = 'offer' | 'hired' | 'rejected' | 'withdrawn'
export type ApplicationContractKind = 'personal_employment' | 'company_service'

export interface ApplicationRecordRow {
  id: string
  application_id: string
  job_id: string
  profile_id: string | null
  kind: ApplicationRecordKind
  outcome_type: ApplicationOutcomeType | null
  contract_kind: ApplicationContractKind | null
  value_amount: number | null
  value_currency: string | null
  occurred_at: string
  note: string
  rep_id: string | null
  created_at: string
}

export interface CreateApplicationRecordInput {
  applicationId: string
  kind: ApplicationRecordKind
  note: string
  occurredAt?: string
  outcomeType?: ApplicationOutcomeType
  contractKind?: ApplicationContractKind
  valueAmount?: number | null
  valueCurrency?: string | null
}

const KINDS: ApplicationRecordKind[] = ['reply', 'interview', 'outcome']
const OUTCOMES: ApplicationOutcomeType[] = ['offer', 'hired', 'rejected', 'withdrawn']
const CONTRACTS: ApplicationContractKind[] = ['personal_employment', 'company_service']

function parseRow(row: Record<string, unknown>): ApplicationRecordRow {
  return {
    id: String(row.id),
    application_id: String(row.application_id),
    job_id: String(row.job_id),
    profile_id: (row.profile_id as string | null) ?? null,
    kind: row.kind as ApplicationRecordKind,
    outcome_type: (row.outcome_type as ApplicationOutcomeType | null) ?? null,
    contract_kind: (row.contract_kind as ApplicationContractKind | null) ?? null,
    value_amount: row.value_amount === null ? null : Number(row.value_amount),
    value_currency: (row.value_currency as string | null) ?? null,
    occurred_at: String(row.occurred_at),
    note: String(row.note ?? ''),
    rep_id: (row.rep_id as string | null) ?? null,
    created_at: String(row.created_at),
  }
}

export async function createApplicationRecord(
  client: DbClient,
  auth: AuthContext,
  jobId: string,
  input: CreateApplicationRecordInput,
): Promise<ApplicationRecordRow> {
  if (!KINDS.includes(input.kind)) throw new Error('Unknown record kind.')
  if (!input.applicationId) throw new Error('An application is required.')
  if (input.kind === 'outcome' && !input.outcomeType) throw new Error('An outcome needs a result.')
  if (input.kind === 'outcome' && !input.contractKind) {
    throw new Error('Declare whether this outcome is personal employment or a company service contract.')
  }
  if (input.outcomeType && !OUTCOMES.includes(input.outcomeType)) throw new Error('Unknown outcome result.')
  if (input.contractKind && !CONTRACTS.includes(input.contractKind)) throw new Error('Unknown contract kind.')
  if (input.valueAmount !== undefined && input.valueAmount !== null) {
    const amount = Number(input.valueAmount)
    if (!Number.isFinite(amount) || amount < 0) throw new Error('Value must be a positive amount.')
  }

  const { data: application, error } = await client
    .from('applications')
    .select('id, job_id, profile_id, rep_id, organization_id')
    .eq('id', input.applicationId)
    .eq('organization_id', auth.orgId)
    .maybeSingle()
  if (error) throw error
  if (!application) throw new Error('Application not found in this organization')
  if (application.job_id !== jobId) throw new Error('That application belongs to a different job')
  const isOwner = application.rep_id === auth.repId
  if (!isOwner && !auth.isAdmin && !auth.isManager && !auth.isOwner) {
    throw new Error('You can only record work on your own application')
  }

  const { data, error: insertError } = await client
    .from('job_application_records')
    .insert({
      organization_id: auth.orgId,
      application_id: input.applicationId,
      job_id: jobId,
      profile_id: application.profile_id,
      rep_id: auth.repId,
      kind: input.kind,
      outcome_type: input.kind === 'outcome' ? input.outcomeType : null,
      contract_kind: input.kind === 'outcome' ? input.contractKind : null,
      value_amount: input.valueAmount ?? null,
      value_currency: input.valueCurrency ?? null,
      occurred_at: input.occurredAt ?? new Date().toISOString(),
      note: input.note,
      created_by: auth.repId,
    })
    .select('*')
    .single()
  if (insertError) throw insertError
  return parseRow(data as Record<string, unknown>)
}

export async function listApplicationRecords(
  client: DbClient,
  auth: AuthContext,
  jobId: string,
): Promise<ApplicationRecordRow[]> {
  // Org scoping is the RLS boundary; a manager/admin sees every record in the
  // org, a rep sees the rows they recorded.
  const query = client
    .from('job_application_records')
    .select('*')
    .eq('organization_id', auth.orgId)
    .eq('job_id', jobId)
    .order('occurred_at', { ascending: false })
    .limit(200)
  const { data, error } = auth.isAdmin || auth.isManager || auth.isOwner
    ? await query
    : await query.eq('rep_id', auth.repId)
  if (error) throw error
  return ((data ?? []) as Array<Record<string, unknown>>).map(parseRow)
}
