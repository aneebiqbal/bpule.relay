/**
 * Fiverr gig and Contra opportunity preparation.
 *
 * Both platforms are manual, so this is a preparation + human-approval +
 * confirmation workflow. `applied` means a person confirmed the change on the
 * platform; Relay never publishes anything.
 */
import type { AuthContext } from '@/lib/auth/organization'
import type { DbClient } from '@/lib/db/types'

export type MarketplaceKind = 'fiverr_gig' | 'contra_opportunity'
export type MarketplaceStatus = 'draft' | 'prepared' | 'review' | 'approved' | 'applied' | 'rejected'

export interface MarketplacePreparationRow {
  id: string
  organization_id: string
  channel_id: string | null
  profile_id: string | null
  rep_id: string
  kind: MarketplaceKind
  title: string
  payload: Record<string, unknown>
  portfolio_evidence: unknown[]
  status: MarketplaceStatus
  rejection_reason: string | null
  approved_by: string | null
  approved_at: string | null
  applied_by: string | null
  applied_at: string | null
  outcome: Record<string, unknown> | null
  created_at: string
  updated_at: string
}

export interface CreatePreparationInput {
  kind: MarketplaceKind
  title: string
  profileId?: string | null
  channelId?: string | null
  repId: string
  payload?: Record<string, unknown>
  portfolioEvidence?: unknown[]
}

export interface OutcomeInput {
  kind: 'buyer_inquiry' | 'interview' | 'offer' | 'won' | 'lost' | 'reply'
  note: string
  valueAmount?: number | null
  valueCurrency?: string | null
}

const KINDS: MarketplaceKind[] = ['fiverr_gig', 'contra_opportunity']
const STATUSES: MarketplaceStatus[] = ['draft', 'prepared', 'review', 'approved', 'applied', 'rejected']
const OUTCOME_KINDS: Array<OutcomeInput['kind']> = ['buyer_inquiry', 'interview', 'offer', 'won', 'lost', 'reply']

function parseRow(row: Record<string, unknown>): MarketplacePreparationRow {
  return {
    id: String(row.id),
    organization_id: String(row.organization_id),
    channel_id: (row.channel_id as string | null) ?? null,
    profile_id: (row.profile_id as string | null) ?? null,
    rep_id: String(row.rep_id),
    kind: row.kind as MarketplaceKind,
    title: String(row.title),
    payload: (row.payload as Record<string, unknown>) ?? {},
    portfolio_evidence: Array.isArray(row.portfolio_evidence) ? (row.portfolio_evidence as unknown[]) : [],
    status: row.status as MarketplaceStatus,
    rejection_reason: (row.rejection_reason as string | null) ?? null,
    approved_by: (row.approved_by as string | null) ?? null,
    approved_at: (row.approved_at as string | null) ?? null,
    applied_by: (row.applied_by as string | null) ?? null,
    applied_at: (row.applied_at as string | null) ?? null,
    outcome: (row.outcome as Record<string, unknown> | null) ?? null,
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  }
}

function canManage(auth: AuthContext): boolean {
  return auth.isOwner || auth.isAdmin || auth.isManager
}

async function loadOwned(client: DbClient, auth: AuthContext, id: string): Promise<MarketplacePreparationRow> {
  const { data, error } = await client
    .from('marketplace_preparations')
    .select('*')
    .eq('id', id)
    .eq('organization_id', auth.orgId)
    .maybeSingle()
  if (error) throw error
  if (!data) throw new Error('Preparation not found')
  return parseRow(data as Record<string, unknown>)
}

export async function createPreparation(
  client: DbClient,
  auth: AuthContext,
  input: CreatePreparationInput,
): Promise<MarketplacePreparationRow> {
  if (!canManage(auth)) throw new Error('Only managers and admins can prepare marketplace work')
  if (!KINDS.includes(input.kind)) throw new Error('Unknown marketplace kind.')
  const title = input.title.trim()
  if (!title) throw new Error('A title is required.')
  if (!input.repId) throw new Error('Choose a responsible representative.')

  const { data: rep } = await client
    .from('reps')
    .select('id, active')
    .eq('id', input.repId)
    .eq('organization_id', auth.orgId)
    .maybeSingle()
  if (!rep || !rep.active) throw new Error('Responsible representative not found or inactive')

  // A client-supplied UUID is never trusted: the profile and channel must belong
  // to this organization (a system channel has a null organization_id).
  if (input.profileId) {
    const { data: profile } = await client
      .from('profiles')
      .select('id')
      .eq('id', input.profileId)
      .eq('organization_id', auth.orgId)
      .maybeSingle()
    if (!profile) throw new Error('Profile not found in this organization')
  }
  if (input.channelId) {
    const { data: channel } = await client
      .from('execution_channels')
      .select('id, organization_id')
      .eq('id', input.channelId)
      .maybeSingle()
    if (!channel || (channel.organization_id !== null && channel.organization_id !== auth.orgId)) {
      throw new Error('Channel not found in this organization')
    }
  }

  const { data, error } = await client
    .from('marketplace_preparations')
    .insert({
      organization_id: auth.orgId,
      kind: input.kind,
      title,
      profile_id: input.profileId ?? null,
      channel_id: input.channelId ?? null,
      rep_id: input.repId,
      payload: JSON.stringify(input.payload ?? {}),
      // Evidence is a list of human-readable references, never arbitrary JSON.
      portfolio_evidence: JSON.stringify(
        (input.portfolioEvidence ?? []).filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0).map((entry) => entry.trim()).slice(0, 50),
      ),
      status: 'draft',
      created_by: auth.repId,
    })
    .select('*')
    .single()
  if (error) throw error
  return parseRow(data as Record<string, unknown>)
}

export async function listPreparations(
  client: DbClient,
  auth: AuthContext,
  filter: { kind?: MarketplaceKind; repId?: string } = {},
): Promise<MarketplacePreparationRow[]> {
  let query = client
    .from('marketplace_preparations')
    .select('*')
    .eq('organization_id', auth.orgId)
    .order('updated_at', { ascending: false })
    .limit(300)
  if (filter.kind) query = query.eq('kind', filter.kind)
  const { data, error } = filter.repId ? await query.eq('rep_id', filter.repId) : await query
  if (error) throw error
  return ((data ?? []) as Array<Record<string, unknown>>).map(parseRow)
}

export interface PreparationPatch {
  title?: string
  payload?: Record<string, unknown>
  portfolioEvidence?: unknown[]
  status?: MarketplaceStatus
  reason?: string
  repId?: string
}

/** Edit the material, or drive the workflow: prepared → review → approved → applied. */
export async function updatePreparation(
  client: DbClient,
  auth: AuthContext,
  id: string,
  patch: PreparationPatch,
): Promise<MarketplacePreparationRow> {
  const item = await loadOwned(client, auth, id)
  const patchRow: Record<string, unknown> = { updated_at: new Date().toISOString() }

  const isOwner = item.rep_id === auth.repId
  const editor = canManage(auth) ? 'admin' : isOwner ? 'owner' : 'none'

  if (patch.title !== undefined) {
    if (item.status === 'applied') throw new Error('An applied preparation is read-only.')
    const title = patch.title.trim()
    if (!title) throw new Error('A title is required.')
    patchRow.title = title
  }
  if (patch.payload !== undefined) {
    if (item.status === 'applied') throw new Error('An applied preparation is read-only.')
    patchRow.payload = JSON.stringify(patch.payload)
  }
  if (patch.portfolioEvidence !== undefined) {
    patchRow.portfolio_evidence = JSON.stringify(patch.portfolioEvidence)
  }
  if (patch.repId !== undefined) {
    if (!canManage(auth)) throw new Error('Only managers and admins can reassign preparation work.')
    const { data: rep } = await client
      .from('reps')
      .select('id, active')
      .eq('id', patch.repId)
      .eq('organization_id', auth.orgId)
      .maybeSingle()
    if (!rep || !rep.active) throw new Error('Representative not found or inactive')
    patchRow.rep_id = patch.repId
  }

  if (patch.status !== undefined) {
    if (!STATUSES.includes(patch.status)) throw new Error('Unknown status.')
    const order: MarketplaceStatus[] = ['draft', 'prepared', 'review', 'approved', 'applied']
    const fromIndex = order.indexOf(item.status)
    const toIndex = order.indexOf(patch.status)
    const forward = toIndex === fromIndex + 1
    const isRejection = patch.status === 'rejected' && item.status === 'review'

    if (isRejection) {
      if (editor !== 'admin') throw new Error('Only a manager or admin can reject prepared work.')
      if (!patch.reason?.trim()) throw new Error('A rejection needs a reason.')
      patchRow.rejection_reason = patch.reason.trim()
    } else if (!forward) {
      throw new Error(`Cannot move ${item.status} to ${patch.status}.`)
    } else if (patch.status === 'review') {
      if (editor === 'none') throw new Error('You are not allowed to submit this preparation.')
      patchRow.rejection_reason = null
    } else if (patch.status === 'approved') {
      if (editor !== 'admin') throw new Error('Only a manager or admin can approve preparation work.')
      patchRow.approved_by = auth.repId
      patchRow.approved_at = new Date().toISOString()
    } else if (patch.status === 'applied') {
      if (item.status !== 'approved') throw new Error('Only approved work can be confirmed as applied.')
      if (editor === 'none') throw new Error('You are not allowed to confirm this preparation.')
      patchRow.applied_by = auth.repId
      patchRow.applied_at = new Date().toISOString()
    }
    patchRow.status = patch.status
  }

  const { data, error } = await client
    .from('marketplace_preparations')
    .update(patchRow)
    .eq('id', id)
    .eq('organization_id', auth.orgId)
    .select('*')
    .single()
  if (error) throw error
  return parseRow(data as Record<string, unknown>)
}

/** Record a buyer inquiry, reply or commercial outcome. Never auto-published. */
export async function recordPreparationOutcome(
  client: DbClient,
  auth: AuthContext,
  id: string,
  input: OutcomeInput,
): Promise<MarketplacePreparationRow> {
  const item = await loadOwned(client, auth, id)
  const isOwner = item.rep_id === auth.repId
  if (!isOwner && !canManage(auth)) throw new Error('You are not allowed to record this outcome.')
  if (!OUTCOME_KINDS.includes(input.kind)) throw new Error('Unknown outcome kind.')
  if (!input.note.trim()) throw new Error('Describe what happened.')
  if (input.valueAmount !== undefined && input.valueAmount !== null) {
    const amount = Number(input.valueAmount)
    if (!Number.isFinite(amount) || amount < 0) throw new Error('Value must be a positive amount.')
  }

  const existing = (item.outcome ?? {}) as Record<string, unknown>
  const history = Array.isArray(existing.history) ? (existing.history as unknown[]) : []
  const outcome = {
    ...existing,
    last_kind: input.kind,
    last_at: new Date().toISOString(),
    history: [...history, { kind: input.kind, note: input.note, value_amount: input.valueAmount ?? null, value_currency: input.valueCurrency ?? null, at: new Date().toISOString() }],
  }

  const { data, error } = await client
    .from('marketplace_preparations')
    .update({ outcome: JSON.stringify(outcome), updated_at: new Date().toISOString() })
    .eq('id', id)
    .eq('organization_id', auth.orgId)
    .select('*')
    .single()
  if (error) throw error
  return parseRow(data as Record<string, unknown>)
}
