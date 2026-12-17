/**
 * Profile 360 optimization — the canonical improvement workflow.
 *
 * The professional dossier (`profiles` and its experience/proof tables) is the
 * source of truth for `current_value`. A proposal is never written back to the
 * dossier: APPLIED is an explicit human confirmation that the change was made on
 * the platform, and an `ai_suggestion` is always labelled as a suggestion.
 */
import type { AuthContext } from '@/lib/auth/organization'
import type { DbClient } from '@/lib/db/types'

export type OptimizationStatus =
  | 'ASSIGNED'
  | 'IN_PROGRESS'
  | 'PREPARED'
  | 'REVIEW'
  | 'APPROVED'
  | 'APPLIED'
  | 'REJECTED'

export type OptimizationSource = 'manual' | 'ai_suggestion'

export interface OptimizationField {
  key: string
  label: string
  kind: 'text' | 'textarea' | 'list'
  required: boolean
}

/**
 * Platform-specific field catalog. Keys are stable identifiers; labels are for
 * humans. Unknown keys are rejected at the write boundary, never folded into a
 * generic bucket.
 */
export const OPTIMIZATION_FIELDS: Record<string, OptimizationField[]> = {
  linkedin: [
    { key: 'headline', label: 'Headline', kind: 'text', required: true },
    { key: 'about', label: 'About', kind: 'textarea', required: false },
    { key: 'current_role', label: 'Current role', kind: 'text', required: true },
    { key: 'skills', label: 'Skills', kind: 'list', required: false },
    { key: 'experience', label: 'Experience', kind: 'textarea', required: false },
    { key: 'portfolio', label: 'Portfolio links', kind: 'list', required: false },
  ],
  upwork: [
    { key: 'title', label: 'Profile title', kind: 'text', required: true },
    { key: 'overview', label: 'Overview', kind: 'textarea', required: true },
    { key: 'skills', label: 'Skills', kind: 'list', required: false },
    { key: 'employment', label: 'Employment history', kind: 'textarea', required: false },
    { key: 'portfolio', label: 'Portfolio', kind: 'list', required: false },
    { key: 'rates', label: 'Rates', kind: 'text', required: false },
  ],
  fiverr: [
    { key: 'gig_title', label: 'Gig title', kind: 'text', required: true },
    { key: 'gig_description', label: 'Gig description', kind: 'textarea', required: true },
    { key: 'gig_tags', label: 'Gig tags', kind: 'list', required: false },
    { key: 'packages', label: 'Packages', kind: 'textarea', required: false },
    { key: 'pricing', label: 'Pricing', kind: 'text', required: false },
    { key: 'faqs', label: 'FAQs', kind: 'textarea', required: false },
    { key: 'requirements', label: 'Buyer requirements', kind: 'textarea', required: false },
    { key: 'portfolio', label: 'Portfolio evidence', kind: 'list', required: false },
  ],
  contra: [
    { key: 'service_title', label: 'Service title', kind: 'text', required: true },
    { key: 'service_description', label: 'Service description', kind: 'textarea', required: true },
    { key: 'portfolio', label: 'Portfolio evidence', kind: 'list', required: false },
    { key: 'rates', label: 'Rates', kind: 'text', required: false },
  ],
  github: [
    { key: 'bio', label: 'Bio', kind: 'textarea', required: false },
    { key: 'pinned_repositories', label: 'Pinned repositories', kind: 'list', required: false },
    { key: 'readme', label: 'Profile README', kind: 'textarea', required: false },
  ],
  direct_apply: [
    { key: 'cv_summary', label: 'CV summary', kind: 'textarea', required: true },
    { key: 'cover_letter', label: 'Cover letter', kind: 'textarea', required: false },
    { key: 'availability', label: 'Availability', kind: 'text', required: false },
    { key: 'salary_requirement', label: 'Salary requirement', kind: 'text', required: false },
  ],
  personal_website: [
    { key: 'headline', label: 'Headline', kind: 'text', required: true },
    { key: 'about', label: 'About', kind: 'textarea', required: false },
    { key: 'services', label: 'Services', kind: 'list', required: false },
    { key: 'case_studies', label: 'Case studies', kind: 'list', required: false },
  ],
  company_website: [
    { key: 'headline', label: 'Company headline', kind: 'text', required: true },
    { key: 'about', label: 'About the company', kind: 'textarea', required: false },
    { key: 'services', label: 'Services', kind: 'list', required: false },
    { key: 'case_studies', label: 'Case studies', kind: 'list', required: false },
  ],
  custom: [
    { key: 'headline', label: 'Headline', kind: 'text', required: true },
    { key: 'about', label: 'About', kind: 'textarea', required: false },
    { key: 'skills', label: 'Skills', kind: 'list', required: false },
    { key: 'evidence', label: 'Evidence', kind: 'list', required: false },
  ],
}

/** Resolve the field catalog for a channel, falling back to the custom set. */
export function optimizationFieldsForChannel(channelSlug: string | null | undefined): OptimizationField[] {
  if (channelSlug && OPTIMIZATION_FIELDS[channelSlug]) return OPTIMIZATION_FIELDS[channelSlug]
  return OPTIMIZATION_FIELDS.custom
}

export interface OptimizationItemRow {
  id: string
  organization_id: string
  profile_id: string
  channel_id: string | null
  revenue_identity_id: string | null
  field_key: string
  field_label: string
  current_value: string | null
  proposed_value: string | null
  evidence: string | null
  rep_id: string
  status: OptimizationStatus
  source: OptimizationSource
  rejection_reason: string | null
  approved_by: string | null
  approved_at: string | null
  applied_by: string | null
  applied_at: string | null
  revision: number
  created_at: string
  updated_at: string
}

export interface OptimizationVersionRow {
  id: string
  version: number
  field_key: string
  field_label: string
  current_value: string | null
  proposed_value: string | null
  evidence: string | null
  status: OptimizationStatus
  rep_id: string | null
  source: OptimizationSource
  rejection_reason: string | null
  actor_id: string | null
  created_at: string
}

export interface CreateOptimizationItemInput {
  profileId: string
  channelId?: string | null
  revenueIdentityId?: string | null
  fieldKey: string
  currentValue?: string | null
  proposedValue?: string | null
  evidence?: string | null
  repId: string
  source?: OptimizationSource
}

type ActorRole = 'owner' | 'admin'

interface Transition {
  from: OptimizationStatus[]
  to: OptimizationStatus
  roles: ActorRole[]
  reasonRequired?: boolean
}

const TRANSITIONS: Record<string, Transition> = {
  start: { from: ['ASSIGNED'], to: 'IN_PROGRESS', roles: ['owner', 'admin'] },
  prepare: { from: ['IN_PROGRESS'], to: 'PREPARED', roles: ['owner', 'admin'] },
  submit: { from: ['PREPARED'], to: 'REVIEW', roles: ['owner', 'admin'] },
  approve: { from: ['REVIEW'], to: 'APPROVED', roles: ['admin'] },
  reject: { from: ['REVIEW'], to: 'REJECTED', roles: ['admin'], reasonRequired: true },
  revise: { from: ['REJECTED'], to: 'IN_PROGRESS', roles: ['owner', 'admin'] },
  apply: { from: ['APPROVED'], to: 'APPLIED', roles: ['owner', 'admin'] },
}

function canManage(auth: AuthContext): boolean {
  return auth.isOwner || auth.isAdmin || auth.isManager
}

function parseItem(row: Record<string, unknown>): OptimizationItemRow {
  return {
    id: String(row.id),
    organization_id: String(row.organization_id),
    profile_id: String(row.profile_id),
    channel_id: (row.channel_id as string | null) ?? null,
    revenue_identity_id: (row.revenue_identity_id as string | null) ?? null,
    field_key: String(row.field_key),
    field_label: String(row.field_label),
    current_value: (row.current_value as string | null) ?? null,
    proposed_value: (row.proposed_value as string | null) ?? null,
    evidence: (row.evidence as string | null) ?? null,
    rep_id: String(row.rep_id),
    status: row.status as OptimizationStatus,
    source: (row.source as OptimizationSource) ?? 'manual',
    rejection_reason: (row.rejection_reason as string | null) ?? null,
    approved_by: (row.approved_by as string | null) ?? null,
    approved_at: (row.approved_at as string | null) ?? null,
    applied_by: (row.applied_by as string | null) ?? null,
    applied_at: (row.applied_at as string | null) ?? null,
    revision: Number(row.revision ?? 1),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  }
}

async function loadOwnedItem(client: DbClient, auth: AuthContext, id: string): Promise<OptimizationItemRow> {
  const { data, error } = await client
    .from('profile_optimization_items')
    .select('*')
    .eq('id', id)
    .eq('organization_id', auth.orgId)
    .maybeSingle()
  if (error) throw error
  if (!data) throw new Error('Optimization item not found')
  return parseItem(data as Record<string, unknown>)
}

async function recordVersion(client: DbClient, item: OptimizationItemRow, actorId: string): Promise<void> {
  const { error } = await client.from('profile_optimization_versions').insert({
    item_id: item.id,
    organization_id: item.organization_id,
    version: item.revision,
    field_key: item.field_key,
    field_label: item.field_label,
    current_value: item.current_value,
    proposed_value: item.proposed_value,
    evidence: item.evidence,
    status: item.status,
    rep_id: item.rep_id,
    source: item.source,
    rejection_reason: item.rejection_reason,
    actor_id: actorId,
  })
  if (error) throw error
}

export async function createOptimizationItem(
  client: DbClient,
  auth: AuthContext,
  input: CreateOptimizationItemInput,
): Promise<OptimizationItemRow> {
  if (!canManage(auth)) throw new Error('Only managers and admins can assign profile optimization')
  if (!input.profileId) throw new Error('A profile is required.')
  if (!input.repId) throw new Error('Choose a responsible representative.')

  const { data: profile } = await client
    .from('profiles')
    .select('id, platform')
    .eq('id', input.profileId)
    .eq('organization_id', auth.orgId)
    .maybeSingle()
  if (!profile) throw new Error('Profile not found in this organization')

  const { data: rep } = await client
    .from('reps')
    .select('id, active')
    .eq('id', input.repId)
    .eq('organization_id', auth.orgId)
    .maybeSingle()
  if (!rep || !rep.active) throw new Error('Responsible representative not found or inactive')

  let channelId = input.channelId ?? null
  let channelSlug: string | null = null
  if (channelId) {
    const { data: channel } = await client
      .from('execution_channels')
      .select('id, slug, organization_id')
      .eq('id', channelId)
      .maybeSingle()
    // A system channel (null org) is shared; a custom channel must belong here.
    if (!channel) throw new Error('Channel not found')
    if (channel.organization_id !== null && channel.organization_id !== auth.orgId) {
      throw new Error('Channel not found in this organization')
    }
    channelSlug = channel.slug
  }

  const fields = optimizationFieldsForChannel(channelSlug)
  const field = fields.find((candidate) => candidate.key === input.fieldKey)
  if (!field) throw new Error(`${input.fieldKey} is not a valid optimization field for this channel`)

  if (input.revenueIdentityId) {
    const { data: identity } = await client
      .from('revenue_identities')
      .select('id, profile_id')
      .eq('id', input.revenueIdentityId)
      .eq('organization_id', auth.orgId)
      .maybeSingle()
    if (!identity) throw new Error('Account not found in this organization')
    if (identity.profile_id !== input.profileId) throw new Error('That account belongs to a different profile')
    if (!channelId) channelId = (identity as { channel_id?: string | null }).channel_id ?? null
  }

  const { data, error } = await client
    .from('profile_optimization_items')
    .insert({
      organization_id: auth.orgId,
      profile_id: input.profileId,
      channel_id: channelId,
      revenue_identity_id: input.revenueIdentityId ?? null,
      field_key: field.key,
      field_label: field.label,
      current_value: input.currentValue ?? null,
      proposed_value: input.proposedValue ?? null,
      evidence: input.evidence ?? null,
      rep_id: input.repId,
      status: 'ASSIGNED',
      source: input.source ?? 'manual',
      created_by: auth.repId,
    })
    .select('*')
    .single()
  if (error) throw error
  const item = parseItem(data as Record<string, unknown>)
  await recordVersion(client, item, auth.repId)
  return item
}

export interface OptimizationFilter {
  profileId?: string
  status?: OptimizationStatus
  /** Restrict to one rep's assignments. */
  repId?: string
}

export async function listOptimizationItems(
  client: DbClient,
  auth: AuthContext,
  filter: OptimizationFilter = {},
): Promise<OptimizationItemRow[]> {
  let query = client
    .from('profile_optimization_items')
    .select('*')
    .eq('organization_id', auth.orgId)
    .order('updated_at', { ascending: false })
    .limit(500)
  if (filter.profileId) query = query.eq('profile_id', filter.profileId)
  if (filter.status) query = query.eq('status', filter.status)
  if (filter.repId) query = query.eq('rep_id', filter.repId)
  const { data, error } = await query
  if (error) throw error
  return ((data ?? []) as Array<Record<string, unknown>>).map(parseItem)
}

/** The rep dashboard slice: every item assigned to this rep, no channel filter. */
export async function loadRepOptimization(client: DbClient, orgId: string, repId: string): Promise<OptimizationItemRow[]> {
  const { data, error } = await client
    .from('profile_optimization_items')
    .select('*')
    .eq('organization_id', orgId)
    .eq('rep_id', repId)
    .in('status', ['ASSIGNED', 'IN_PROGRESS', 'PREPARED', 'REVIEW', 'REJECTED'])
    .order('updated_at', { ascending: false })
    .limit(100)
  if (error) throw error
  return ((data ?? []) as Array<Record<string, unknown>>).map(parseItem)
}

export async function listOptimizationVersions(
  client: DbClient,
  auth: AuthContext,
  id: string,
): Promise<OptimizationVersionRow[]> {
  await loadOwnedItem(client, auth, id)
  const { data, error } = await client
    .from('profile_optimization_versions')
    .select('*')
    .eq('item_id', id)
    .order('version', { ascending: true })
    .limit(200)
  if (error) throw error
  return ((data ?? []) as Array<Record<string, unknown>>).map((row) => ({
    id: String(row.id),
    version: Number(row.version),
    field_key: String(row.field_key),
    field_label: String(row.field_label),
    current_value: (row.current_value as string | null) ?? null,
    proposed_value: (row.proposed_value as string | null) ?? null,
    evidence: (row.evidence as string | null) ?? null,
    status: row.status as OptimizationStatus,
    rep_id: (row.rep_id as string | null) ?? null,
    source: (row.source as OptimizationSource) ?? 'manual',
    rejection_reason: (row.rejection_reason as string | null) ?? null,
    actor_id: (row.actor_id as string | null) ?? null,
    created_at: String(row.created_at),
  }))
}

export interface TransitionInput {
  action: keyof typeof TRANSITIONS
  reason?: string
  /** Revision content. Only meaningful on `revise`, but accepted on any transition. */
  proposedValue?: string
  evidence?: string
  currentValue?: string
}

export async function transitionOptimizationItem(
  client: DbClient,
  auth: AuthContext,
  id: string,
  input: TransitionInput,
): Promise<OptimizationItemRow> {
  const item = await loadOwnedItem(client, auth, id)
  const transition = TRANSITIONS[input.action]
  if (!transition) throw new Error('Unknown optimization action')
  if (!transition.from.includes(item.status)) {
    throw new Error(`Cannot ${input.action} an item that is ${item.status}`)
  }

  const isOwner = item.rep_id === auth.repId
  const role: ActorRole | 'none' = canManage(auth) ? 'admin' : isOwner ? 'owner' : 'none'
  if (role === 'none' || !transition.roles.includes(role)) {
    throw new Error('You are not allowed to perform this optimization step')
  }
  if (transition.reasonRequired && !input.reason?.trim()) {
    throw new Error('A rejection needs a reason.')
  }
  // Separation of duties: the approver may never be the assignee, even when
  // the assignee is a manager (who otherwise holds the admin role here).
  if ((input.action === 'approve' || input.action === 'reject') && isOwner) {
    throw new Error('You cannot approve or reject your own optimization work')
  }

  const patch: Record<string, unknown> = {
    status: transition.to,
    updated_at: new Date().toISOString(),
    revision: item.revision + 1,
  }
  if (input.action === 'reject') patch.rejection_reason = input.reason?.trim() || null
  if (input.action === 'approve') {
    patch.approved_by = auth.repId
    patch.approved_at = new Date().toISOString()
    patch.rejection_reason = null
  }
  if (input.action === 'apply') {
    patch.applied_by = auth.repId
    patch.applied_at = new Date().toISOString()
  }
  // A revision reopens the work; the new proposal replaces the rejected one.
  if (input.proposedValue !== undefined) patch.proposed_value = input.proposedValue
  if (input.evidence !== undefined) patch.evidence = input.evidence
  if (input.currentValue !== undefined) patch.current_value = input.currentValue

  const { data, error } = await client
    .from('profile_optimization_items')
    .update(patch)
    .eq('id', id)
    .eq('organization_id', auth.orgId)
    .select('*')
    .single()
  if (error) throw error
  const next = parseItem(data as Record<string, unknown>)
  await recordVersion(client, next, auth.repId)
  return next
}

/** Reassign an item to another representative. */
export async function reassignOptimizationItem(
  client: DbClient,
  auth: AuthContext,
  id: string,
  repId: string,
): Promise<OptimizationItemRow> {
  if (!canManage(auth)) throw new Error('Only managers and admins can reassign profile optimization')
  const item = await loadOwnedItem(client, auth, id)
  const { data: rep } = await client
    .from('reps')
    .select('id, active')
    .eq('id', repId)
    .eq('organization_id', auth.orgId)
    .maybeSingle()
  if (!rep || !rep.active) throw new Error('Representative not found or inactive')

  const { data, error } = await client
    .from('profile_optimization_items')
    .update({ rep_id: repId, updated_at: new Date().toISOString(), revision: item.revision + 1 })
    .eq('id', id)
    .eq('organization_id', auth.orgId)
    .select('*')
    .single()
  if (error) throw error
  const next = parseItem(data as Record<string, unknown>)
  await recordVersion(client, next, auth.repId)
  return next
}
