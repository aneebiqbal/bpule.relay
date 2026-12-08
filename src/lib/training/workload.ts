/**
 * Team workload, overdue work, ownership gaps and the daily plan.
 *
 * Every number is a deterministic projection over canonical facts:
 *   workload  = open assigned tasks per rep vs the ONE capacity projection
 *   overdue   = overdue assigned tasks + follow-ups the canonical conversation
 *               projection marks `follow_up_due`
 *   ownership = open tasks whose assignee is missing or no longer an active rep
 *   plan      = the canonical daily accountability summary + training readiness
 *
 * No new table and no second clock. Overload is the capacity engine's band,
 * never a rep-facing productivity score.
 */
import type { DbClient } from '@/lib/db/types'
import { businessDateForOrg } from '@/lib/org-clock/load'
import {
  loadRepCapacity,
  projectRepCapacity,
  type RepCapacityProjection,
} from '@/lib/execution/capacity-projection'
import { getOrganizationDailySummary } from '@/lib/execution/accountability'
import { listTeamTraining } from '@/lib/training/service'
import { loadConversationRows } from '@/lib/operations/conversations'

const OPEN_STATUSES = ['OPEN', 'IN_PROGRESS', 'WAITING'] as const
const DAY_MS = 86_400_000

export interface WorkloadRow {
  repId: string
  repName: string
  openTasks: number
  overdueTasks: number
  waitingTasks: number
  capacity: RepCapacityProjection
  /** True only when the capacity engine says the plan exceeds available minutes. */
  overloaded: boolean
}

export interface OverdueTaskItem {
  taskId: string
  repId: string
  repName: string
  title: string
  kind: string
  dueAt: string
  daysOverdue: number
}

export interface DueFollowUpItem {
  leadId: string
  repId: string
  repName: string
  company: string | null
  person: string
  followUpLabel: string | null
  href: string
}

export interface OverdueWork {
  tasks: OverdueTaskItem[]
  followUps: DueFollowUpItem[]
}

export interface UnassignedTaskItem {
  taskId: string
  title: string
  kind: string
  status: string
  dueAt: string | null
  assigneeRepId: string | null
}

export interface DailyPlanRow {
  repId: string
  repName: string
  businessDate: string
  assigned: number
  completed: number
  remaining: number
  openTasks: number
  overdueTasks: number
  readinessPct: number
  weakDays: number[]
}

interface TaskCount {
  open: number
  overdue: number
  waiting: number
}

function emptyCount(): TaskCount {
  return { open: 0, overdue: 0, waiting: 0 }
}

function countTasks(
  rows: ReadonlyArray<Record<string, unknown>>,
  now: number,
): Map<string, TaskCount> {
  const counts = new Map<string, TaskCount>()
  for (const row of rows) {
    const repId = row.assignee_rep_id as string | null
    if (!repId) continue
    const entry = counts.get(repId) ?? emptyCount()
    entry.open += 1
    if (row.status === 'WAITING') entry.waiting += 1
    const dueMs = parseTime(row.due_at)
    if (dueMs !== null && dueMs < now) entry.overdue += 1
    counts.set(repId, entry)
  }
  return counts
}

function parseTime(value: unknown): number | null {
  if (typeof value !== 'string' || !value) return null
  const ms = Date.parse(value)
  return Number.isFinite(ms) ? ms : null
}

function daysOverdue(dueMs: number, now: number): number {
  return Math.max(0, Math.floor((now - dueMs) / DAY_MS))
}

/** Open assigned tasks per rep against the ONE capacity projection. */
export async function workloadSummary(
  client: DbClient,
  orgId: string,
  opts?: { businessDate?: string; now?: Date },
): Promise<WorkloadRow[]> {
  const now = opts?.now ?? new Date()
  const businessDate = opts?.businessDate ?? (await businessDateForOrg(orgId, client))
  const [capacityByRep, repRows, taskRows] = await Promise.all([
    loadRepCapacity(client, { orgId, businessDate }) as Promise<Record<string, RepCapacityProjection>>,
    client.from('reps').select('id, name').eq('organization_id', orgId).limit(500),
    client
      .from('assigned_tasks')
      .select('assignee_rep_id, status, due_at')
      .eq('organization_id', orgId)
      .in('status', [...OPEN_STATUSES])
      .limit(5000),
  ])
  if (repRows.error) throw repRows.error
  if (taskRows.error) throw taskRows.error

  const counts = countTasks((taskRows.data ?? []) as Array<Record<string, unknown>>, now.getTime())
  return ((repRows.data ?? []) as Array<{ id: string; name: string }>)
    .map((rep) => {
      const capacity =
        capacityByRep[rep.id] ??
        projectRepCapacity({ repId: rep.id, availableMinutes: null, activities: [] })
      const count = counts.get(rep.id) ?? emptyCount()
      return {
        repId: rep.id,
        repName: rep.name,
        openTasks: count.open,
        overdueTasks: count.overdue,
        waitingTasks: count.waiting,
        capacity,
        overloaded: capacity.status === 'overloaded',
      }
    })
    .sort((a, b) => a.repName.localeCompare(b.repName))
}

/** Overdue assigned tasks and follow-ups due, oldest first, rep name attached. */
export async function listOverdueWork(
  client: DbClient,
  orgId: string,
  now: Date = new Date(),
): Promise<OverdueWork> {
  const nowMs = now.getTime()
  const [taskRows, repRows, conversationRows] = await Promise.all([
    client
      .from('assigned_tasks')
      .select('id, assignee_rep_id, title, kind, due_at')
      .eq('organization_id', orgId)
      .in('status', ['OPEN', 'IN_PROGRESS'])
      .lt('due_at', now.toISOString())
      .order('due_at', { ascending: true })
      .limit(500),
    client.from('reps').select('id, name').eq('organization_id', orgId).limit(500),
    loadConversationRows(client, { orgId, repIds: null, limit: 500 }, nowMs),
  ])
  if (taskRows.error) throw taskRows.error
  if (repRows.error) throw repRows.error

  const nameById = new Map(
    ((repRows.data ?? []) as Array<{ id: string; name: string }>).map((rep) => [rep.id, rep.name]),
  )
  const repName = (repId: string | null): string => (repId ? nameById.get(repId) ?? 'Unknown rep' : 'Unassigned')

  const tasks: OverdueTaskItem[] = ((taskRows.data ?? []) as Array<Record<string, unknown>>)
    .map((row) => {
      const dueAt = typeof row.due_at === 'string' ? row.due_at : ''
      const dueMs = parseTime(dueAt)
      return {
        taskId: row.id as string,
        repId: (row.assignee_rep_id as string | null) ?? '',
        repName: repName((row.assignee_rep_id as string | null) ?? null),
        title: (row.title as string) ?? 'Untitled task',
        kind: (row.kind as string) ?? 'CUSTOM',
        dueAt,
        daysOverdue: dueMs === null ? 0 : daysOverdue(dueMs, nowMs),
      }
    })
    .sort(
      (a, b) =>
        a.dueAt.localeCompare(b.dueAt) ||
        a.repName.localeCompare(b.repName) ||
        a.taskId.localeCompare(b.taskId),
    )

  const followUps: DueFollowUpItem[] = conversationRows
    .filter((row) => row.state === 'follow_up_due' && row.ownerRepId)
    .map((row) => ({
      leadId: row.leadId,
      repId: row.ownerRepId as string,
      repName: repName(row.ownerRepId),
      company: row.company,
      person: row.person,
      followUpLabel: row.followUpLabel ?? null,
      href: row.href,
    }))
    .sort(
      (a, b) =>
        a.repName.localeCompare(b.repName) ||
        a.company?.localeCompare(b.company ?? '') ||
        a.leadId.localeCompare(b.leadId),
    )

  return { tasks, followUps }
}

/**
 * Open actionable work with no owner. `assigned_tasks.assignee_rep_id` is
 * NOT NULL, so the real gap is an assignee who is no longer an active rep (or
 * a null in a legacy/defensive read). Surfaced as a decision, never auto-fixed.
 */
export async function listUnassignedWork(
  client: DbClient,
  orgId: string,
): Promise<UnassignedTaskItem[]> {
  const [taskRows, repRows] = await Promise.all([
    client
      .from('assigned_tasks')
      .select('id, assignee_rep_id, title, kind, status, due_at')
      .eq('organization_id', orgId)
      .in('status', [...OPEN_STATUSES])
      .order('due_at', { ascending: true, nullsFirst: false })
      .limit(500),
    client.from('reps').select('id').eq('organization_id', orgId).limit(500),
  ])
  if (taskRows.error) throw taskRows.error
  if (repRows.error) throw repRows.error

  const active = new Set(((repRows.data ?? []) as Array<{ id: string }>).map((rep) => rep.id))
  return ((taskRows.data ?? []) as Array<Record<string, unknown>>)
    .filter((row) => {
      const assignee = row.assignee_rep_id as string | null
      return !assignee || !active.has(assignee)
    })
    .map((row) => ({
      taskId: row.id as string,
      title: (row.title as string) ?? 'Untitled task',
      kind: (row.kind as string) ?? 'CUSTOM',
      status: (row.status as string) ?? 'OPEN',
      dueAt: (row.due_at as string | null) ?? null,
      assigneeRepId: (row.assignee_rep_id as string | null) ?? null,
    }))
}

/** The deterministic per-rep day: canonical target progress + training readiness. */
export async function dailyPlan(
  client: DbClient,
  orgId: string,
  opts?: { businessDate?: string; now?: Date },
): Promise<DailyPlanRow[]> {
  const now = opts?.now ?? new Date()
  const businessDate = opts?.businessDate ?? (await businessDateForOrg(orgId, client))
  const [summary, team, taskRows] = await Promise.all([
    getOrganizationDailySummary(client, { orgId, businessDate }),
    listTeamTraining(client, orgId),
    client
      .from('assigned_tasks')
      .select('assignee_rep_id, status, due_at')
      .eq('organization_id', orgId)
      .in('status', [...OPEN_STATUSES])
      .limit(5000),
  ])
  if (taskRows.error) throw taskRows.error

  const counts = countTasks((taskRows.data ?? []) as Array<Record<string, unknown>>, now.getTime())
  const summaryByRep = new Map(summary.reps.map((rep) => [rep.repId, rep]))

  return team
    .map((row) => {
      const rep = summaryByRep.get(row.repId)
      const count = counts.get(row.repId) ?? emptyCount()
      return {
        repId: row.repId,
        repName: row.name,
        businessDate,
        assigned: rep?.assigned ?? 0,
        completed: rep?.completed ?? 0,
        remaining: rep?.remaining ?? 0,
        openTasks: count.open,
        overdueTasks: count.overdue,
        readinessPct: row.readiness.pct,
        weakDays: [...row.readiness.weakDays],
      }
    })
    .sort((a, b) => a.repName.localeCompare(b.repName))
}
