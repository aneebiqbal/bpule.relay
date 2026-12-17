/**
 * Organization-scoped reusable work templates.
 *
 * A template is a SHAPE, never a requirement. It stores a named set of channel
 * lanes and applies through the canonical `saveWorkSetup` writer, so an applied
 * template produces exactly the rows a hand-built Work Setup would — and a
 * second apply of the same request changes nothing.
 */
import type { AuthContext } from '@/lib/auth/organization'
import type { DbClient } from '@/lib/db/types'
import { saveWorkSetup, type WorkSetupAllocation } from '@/lib/operations/work-setup-write'
import { createAssignedTask } from '@/lib/tasks/assigned-tasks'
import { loadActivityCatalog } from '@/lib/execution/activity-catalog'

export type WorkTemplateRecurrence = 'NONE' | 'DAILY' | 'WEEKDAYS'
export type WorkTemplateReviewPolicy = 'none' | 'manager_review'

export interface WorkTemplateLane {
  activityKey: string
  targetCount: number
  recurrence: WorkTemplateRecurrence
  /** Catalog evidence policy name; informational on the shape, enforced on record. */
  evidencePolicy?: string | null
  reviewPolicy?: WorkTemplateReviewPolicy | null
}

export interface WorkTemplateRow {
  id: string
  organization_id: string
  name: string
  description: string | null
  channel_id: string | null
  lanes: WorkTemplateLane[]
  archived_at: string | null
  created_by: string | null
  created_at: string
  updated_at: string
}

export interface WorkTemplateInput {
  name: string
  description?: string | null
  channelId?: string | null
  lanes: WorkTemplateLane[]
}

export interface WorkTemplateApplyTarget {
  identityId: string
  primaryRepId: string
  operatorRepIds?: string[]
  backupRepIds?: string[]
  /**
   * Per-lane shares. When omitted the whole lane target goes to the primary rep.
   * Names a rep without an executable seat are rejected by the canonical writer.
   */
  allocations?: WorkTemplateAllocation[]
}

export interface WorkTemplateAllocation {
  activityKey: string
  repId: string
  targetCount: number
}

export interface WorkTemplateApplyInput {
  targets: WorkTemplateApplyTarget[]
  /** Customize the template lanes before applying; omitted lanes are used as stored. */
  lanes?: WorkTemplateLane[]
}

export interface WorkTemplateApplyResult {
  ok: boolean
  error?: string
  results: Array<{
    identityId: string
    ok: boolean
    error?: string
    targetsWritten: number
    allocationsWritten: number
    reviewTasksCreated: number
  }>
}

const RECURRENCES: WorkTemplateRecurrence[] = ['NONE', 'DAILY', 'WEEKDAYS']
const REVIEW_POLICIES: WorkTemplateReviewPolicy[] = ['none', 'manager_review']

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Deterministic lane validation. Unknown activity keys are rejected later by the catalog. */
export function parseWorkTemplateLanes(value: unknown): { ok: true; lanes: WorkTemplateLane[] } | { ok: false; error: string } {
  if (!Array.isArray(value)) return { ok: false, error: 'Lanes must be a list.' }
  if (value.length === 0) return { ok: false, error: 'A template needs at least one lane.' }
  if (value.length > 25) return { ok: false, error: 'A template may define at most 25 lanes.' }
  const seen = new Set<string>()
  const lanes: WorkTemplateLane[] = []
  for (const [index, raw] of value.entries()) {
    if (!isRecord(raw)) return { ok: false, error: `Lane ${index + 1} is not an object.` }
    const key = typeof raw.activityKey === 'string' ? raw.activityKey.trim() : ''
    if (!key) return { ok: false, error: `Lane ${index + 1} needs an activity.` }
    if (seen.has(key)) return { ok: false, error: `Duplicate ${key} lane.` }
    seen.add(key)
    const targetCount = Math.round(Number(raw.targetCount))
    if (!Number.isFinite(targetCount) || targetCount < 0) {
      return { ok: false, error: `${key} must have a zero or positive quantity.` }
    }
    const recurrence = RECURRENCES.includes(raw.recurrence as WorkTemplateRecurrence)
      ? (raw.recurrence as WorkTemplateRecurrence)
      : 'NONE'
    const reviewPolicy = raw.reviewPolicy === 'manager_review' ? 'manager_review' : 'none'
    const evidencePolicy = typeof raw.evidencePolicy === 'string' && raw.evidencePolicy.trim() ? raw.evidencePolicy.trim() : null
    lanes.push({ activityKey: key, targetCount, recurrence, evidencePolicy, reviewPolicy })
  }
  return { ok: true, lanes }
}

function parseRow(row: Record<string, unknown>): WorkTemplateRow {
  const parsed = parseWorkTemplateLanes(Array.isArray(row.lanes) ? row.lanes : [])
  return {
    id: String(row.id),
    organization_id: String(row.organization_id),
    name: String(row.name),
    description: (row.description as string | null) ?? null,
    channel_id: (row.channel_id as string | null) ?? null,
    lanes: parsed.ok ? parsed.lanes : [],
    archived_at: (row.archived_at as string | null) ?? null,
    created_by: (row.created_by as string | null) ?? null,
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  }
}

function canManage(auth: AuthContext): boolean {
  return auth.isOwner || auth.isAdmin || auth.isManager
}

/**
 * A template names a channel, so its lanes must be real activities on that
 * channel. Without this the shape boundary accepts any key and the failure only
 * appears at apply time.
 */
async function assertLanesAllowed(
  client: DbClient,
  channelId: string | null,
  lanes: WorkTemplateLane[],
): Promise<void> {
  if (!channelId) return
  const catalog = await loadActivityCatalog(client).catch(() => null)
  if (!catalog) return
  const channel = catalog.channels.find((candidate) => candidate.id === channelId)
  if (!channel) return
  // Shape validation only: the key must be a real, enabled activity on the
  // channel. The effective-window check belongs to the apply path, which
  // resolves against the organization's business date.
  const enabled = new Set(
    catalog.definitions
      .filter((definition) => definition.channelId === channel.id && definition.enabled)
      .map((definition) => definition.key),
  )
  const unknown = lanes.map((lane) => lane.activityKey).filter((key) => !enabled.has(key))
  if (unknown.length > 0) {
    throw new Error(`${unknown.join(', ')} ${unknown.length === 1 ? 'is' : 'are'} not enabled activities on this channel`)
  }
}

export async function createWorkTemplate(client: DbClient, auth: AuthContext, input: WorkTemplateInput): Promise<WorkTemplateRow> {
  if (!canManage(auth)) throw new Error('Only managers and admins can manage work templates')
  const name = input.name.trim()
  if (!name) throw new Error('A template needs a name.')
  const lanes = parseWorkTemplateLanes(input.lanes)
  if (!lanes.ok) throw new Error(lanes.error)

  if (input.channelId) {
    const { data: channel } = await client
      .from('execution_channels')
      .select('id')
      .eq('id', input.channelId)
      .eq('organization_id', auth.orgId)
      .maybeSingle()
    if (!channel) throw new Error('Channel not found in this organization')
  }
  await assertLanesAllowed(client, input.channelId ?? null, lanes.lanes)

  const { data, error } = await client
    .from('work_templates')
    .insert({
      organization_id: auth.orgId,
      name,
      description: input.description?.trim() || null,
      channel_id: input.channelId ?? null,
      lanes: JSON.stringify(lanes.lanes),
      created_by: auth.repId,
    })
    .select('*')
    .single()
  if (error) {
    if (/duplicate key|work_templates_org_name_uniq/i.test(error.message)) {
      throw new Error('A template with that name already exists.')
    }
    throw error
  }
  return parseRow(data as Record<string, unknown>)
}

export async function listWorkTemplates(client: DbClient, auth: AuthContext): Promise<WorkTemplateRow[]> {
  const { data, error } = await client
    .from('work_templates')
    .select('*')
    .eq('organization_id', auth.orgId)
    .order('archived_at', { ascending: true })
    .order('name', { ascending: true })
    .limit(200)
  if (error) throw error
  return ((data ?? []) as Array<Record<string, unknown>>).map(parseRow)
}

async function loadOwnedTemplate(client: DbClient, auth: AuthContext, id: string): Promise<WorkTemplateRow> {
  const { data, error } = await client
    .from('work_templates')
    .select('*')
    .eq('id', id)
    .eq('organization_id', auth.orgId)
    .maybeSingle()
  if (error) throw error
  if (!data) throw new Error('Template not found')
  return parseRow(data as Record<string, unknown>)
}

export async function updateWorkTemplate(
  client: DbClient,
  auth: AuthContext,
  id: string,
  patch: Partial<WorkTemplateInput> & { archived?: boolean },
): Promise<WorkTemplateRow> {
  if (!canManage(auth)) throw new Error('Only managers and admins can manage work templates')
  const existing = await loadOwnedTemplate(client, auth, id)

  const next: Record<string, unknown> = { updated_at: new Date().toISOString() }
  if (patch.name !== undefined) {
    const name = patch.name.trim()
    if (!name) throw new Error('A template needs a name.')
    next.name = name
  }
  if (patch.description !== undefined) next.description = patch.description?.trim() || null
  if (patch.channelId !== undefined) {
    if (patch.channelId) {
      const { data: channel } = await client
        .from('execution_channels')
        .select('id')
        .eq('id', patch.channelId)
        .eq('organization_id', auth.orgId)
        .maybeSingle()
      if (!channel) throw new Error('Channel not found in this organization')
    }
    next.channel_id = patch.channelId
  }
  if (patch.lanes !== undefined) {
    const lanes = parseWorkTemplateLanes(patch.lanes)
    if (!lanes.ok) throw new Error(lanes.error)
    await assertLanesAllowed(client, (next.channel_id as string | null) ?? existing.channel_id, lanes.lanes)
    // jsonb arrives as text through the provider-aware client; a raw JS array
    // would be bound as a Postgres array literal and rejected.
    next.lanes = JSON.stringify(lanes.lanes)
  }
  if (patch.archived !== undefined) {
    if (patch.archived && existing.archived_at) throw new Error('Template is already archived')
    next.archived_at = patch.archived ? new Date().toISOString() : null
  }

  const { data, error } = await client
    .from('work_templates')
    .update(next)
    .eq('id', id)
    .eq('organization_id', auth.orgId)
    .select('*')
    .single()
  if (error) {
    if (/duplicate key|work_templates_org_name_uniq/i.test(error.message)) {
      throw new Error('A template with that name already exists.')
    }
    throw error
  }
  return parseRow(data as Record<string, unknown>)
}

/** Archive or restore a template. An archived template cannot be applied. */
export async function archiveWorkTemplate(
  client: DbClient,
  auth: AuthContext,
  id: string,
): Promise<WorkTemplateRow> {
  if (!canManage(auth)) throw new Error('Only managers and admins can manage work templates')
  await loadOwnedTemplate(client, auth, id)
  const { data, error } = await client
    .from('work_templates')
    .update({ archived_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq('id', id)
    .eq('organization_id', auth.orgId)
    .select('*')
    .single()
  if (error) throw error
  return parseRow(data as Record<string, unknown>)
}

/** Duplicate a shape. Applied work is never copied — only the configuration. */
export async function duplicateWorkTemplate(client: DbClient, auth: AuthContext, id: string): Promise<WorkTemplateRow> {
  if (!canManage(auth)) throw new Error('Only managers and admins can manage work templates')
  const source = await loadOwnedTemplate(client, auth, id)
  const name = await unusedTemplateName(client, auth, `${source.name} (copy)`)
  const { data, error } = await client
    .from('work_templates')
    .insert({
      organization_id: auth.orgId,
      name,
      description: source.description,
      channel_id: source.channel_id,
      lanes: JSON.stringify(source.lanes),
      created_by: auth.repId,
    })
    .select('*')
    .single()
  if (error) throw error
  return parseRow(data as Record<string, unknown>)
}

async function unusedTemplateName(client: DbClient, auth: AuthContext, desired: string): Promise<string> {
  const { data } = await client
    .from('work_templates')
    .select('name')
    .eq('organization_id', auth.orgId)
    .is('archived_at', null)
    .limit(200)
  const taken = new Set(((data ?? []) as Array<{ name: string }>).map((row) => row.name))
  if (!taken.has(desired)) return desired
  for (let index = 2; index < 50; index += 1) {
    const candidate = `${desired.replace(/ \(\d+\)$/, '')} (${index})`
    if (!taken.has(candidate)) return candidate
  }
  return `${desired} ${Date.now()}`
}

/**
 * Apply a template. Each target becomes one canonical Work Setup save; the
 * writer's own uniqueness is what makes a repeated apply a no-op.
 */
export async function applyWorkTemplate(
  client: DbClient,
  auth: AuthContext,
  id: string,
  input: WorkTemplateApplyInput,
): Promise<WorkTemplateApplyResult> {
  if (!canManage(auth)) throw new Error('Only managers and admins can manage work templates')
  const template = await loadOwnedTemplate(client, auth, id)
  if (template.archived_at) throw new Error('An archived template cannot be applied')
  if (!Array.isArray(input.targets) || input.targets.length === 0) {
    throw new Error('Choose at least one account to apply this template to.')
  }

  const lanes = input.lanes === undefined
    ? { ok: true as const, lanes: template.lanes }
    : parseWorkTemplateLanes(input.lanes)
  if (!lanes.ok) throw new Error(lanes.error)
  const effectiveLanes = lanes.lanes

  const results: WorkTemplateApplyResult['results'] = []
  for (const target of input.targets) {
    if (!target.identityId || !target.primaryRepId) {
      results.push({ identityId: target.identityId ?? '', ok: false, error: 'An account and a primary rep are required.', targetsWritten: 0, allocationsWritten: 0, reviewTasksCreated: 0 })
      continue
    }
    try {
      const operators = (target.operatorRepIds ?? []).map((repId, index) => ({ repId, priority: index + 1 }))
      const backups = (target.backupRepIds ?? []).map((repId, index) => ({ repId, priority: index + 1 }))
      const allocations = (target.allocations?.length
        ? target.allocations.map((row) => ({ activityType: row.activityKey, repId: row.repId, targetCount: Math.round(Number(row.targetCount)) }))
        : effectiveLanes
            .filter((lane) => lane.targetCount > 0)
            .map((lane) => ({ activityType: lane.activityKey, repId: target.primaryRepId, targetCount: lane.targetCount }))
      ) as WorkSetupAllocation[]
      const save = await saveWorkSetup(client, {
        orgId: auth.orgId,
        identityId: target.identityId,
        primaryRepId: target.primaryRepId,
        operators,
        backups,
        actorRepId: auth.repId,
        targets: effectiveLanes.map((lane) => ({ activityType: lane.activityKey as never, targetCount: lane.targetCount })),
        allocations,
      })
      if (!save.ok) {
        results.push({ identityId: target.identityId, ok: false, error: save.error, targetsWritten: 0, allocationsWritten: 0, reviewTasksCreated: 0 })
        continue
      }

      // A review requirement materializes as a real REVIEW task on the lane's
      // assignee. The open-review uniqueness index makes a second apply a no-op.
      let reviewTasksCreated = 0
      const lanesNeedingReview = effectiveLanes.filter((lane) => lane.reviewPolicy === 'manager_review' && lane.targetCount > 0)
      if (lanesNeedingReview.length > 0) {
        const { data: identity } = await client
          .from('revenue_identities')
          .select('id, identity_name')
          .eq('id', target.identityId)
          .eq('organization_id', auth.orgId)
          .maybeSingle()
        const identityName = (identity?.identity_name as string | null) ?? 'account'
        for (const lane of lanesNeedingReview) {
          try {
            await createAssignedTask(client, auth, {
              assigneeRepId: target.primaryRepId,
              kind: 'REVIEW',
              title: `Review ${lane.activityKey.replaceAll('_', ' ')} — ${identityName}`,
              description: `Review requirement from the ${template.name} work template.`,
              revenueIdentityId: target.identityId,
            })
            reviewTasksCreated += 1
          } catch (error) {
            // 23505 is the open-review uniqueness index: the requirement already
            // exists, which is the idempotent outcome we want. A provider error
            // is an object with a message, so String(error) would miss it.
            const message = error && typeof error === 'object'
              ? String((error as { message?: unknown }).message ?? '')
              : String(error)
            if (!/23505|duplicate key|assigned_tasks_open_review_key/i.test(message)) throw error
          }
        }
      }

      results.push({
        identityId: target.identityId,
        ok: true,
        targetsWritten: save.targetsWritten,
        allocationsWritten: save.allocationsWritten,
        reviewTasksCreated,
      })
    } catch (error) {
      results.push({ identityId: target.identityId, ok: false, error: error instanceof Error ? error.message : 'Apply failed', targetsWritten: 0, allocationsWritten: 0, reviewTasksCreated: 0 })
    }
  }

  return { ok: results.every((row) => row.ok), results }
}

/** Template lanes that name an activity the target channel does not enable are reported, never silently dropped. */
export function laneActivityWarnings(lanes: WorkTemplateLane[], enabledKeys: ReadonlySet<string>): string[] {
  const warnings: string[] = []
  const seen = new Set<string>()
  for (const lane of lanes) {
    if (lane.targetCount > 0 && !enabledKeys.has(lane.activityKey) && !seen.has(lane.activityKey)) {
      seen.add(lane.activityKey)
      warnings.push(`${lane.activityKey} is not an enabled activity on the target channel`)
    }
  }
  return warnings
}
