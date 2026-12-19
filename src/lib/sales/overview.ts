import type { AuthContext } from '@/lib/auth/organization'
import type { DbClient } from '@/lib/db/types'
import { createScoutStore } from '@/lib/store'
import { loadRelayTodayActions } from '@/lib/relay/today-actions'
import { loadUnifiedTasks } from '@/lib/tasks/load-unified-tasks'
import { getInboxCountsForRep, getInboxCountsForOrg } from '@/lib/operations/inbox-counts'
import { listDossiers } from '@/lib/opportunities/service'
import { getRepDailySummary, getOrganizationDailySummary } from '@/lib/execution/accountability'
import { loadOperatingPolicy } from '@/lib/org-clock/load'
import { DEFAULT_POLICY, orgToday } from '@/lib/org-clock'
import { primaryCtaLabel } from '@/lib/rep-home/action-presentation'
import type { RelayTodayAction } from '@/lib/tasks/relay-today-action'
import type { UnifiedTask } from '@/lib/tasks/types'

/**
 * Sales overview — the answer to "what should happen next".
 *
 * Every figure is read from a canonical authority already used elsewhere:
 * the Relay ranking pipeline, the Inbox counts, the opportunity dossiers, the
 * application tables and the accountability ledger. This surface adds no new
 * counters and no second queue.
 */

export type SalesSignalKey =
  | 'opportunities'
  | 'replies'
  | 'prepared'
  | 'applications'
  | 'interviews'
  | 'assigned'
  | 'commitments'

export interface SalesSignal {
  key: SalesSignalKey
  label: string
  count: number
  href: string
  /** The canonical freshness/verification note, when the signal has one. */
  hint?: string
}

export interface SalesQueueItem {
  id: string
  title: string
  subtitle: string
  href: string
  actionLabel: string
  priority: 'urgent' | 'high' | 'medium' | 'low'
  signal: SalesSignalKey
  meta?: string | null
}

export interface SalesOverview {
  scope: 'rep' | 'org'
  signals: SalesSignal[]
  next: SalesQueueItem | null
  queue: SalesQueueItem[]
}

const SIGNAL_LABELS: Record<SalesSignalKey, string> = {
  opportunities: 'Fresh qualified opportunities',
  replies: 'Client replies',
  prepared: 'Prepared work awaiting review',
  applications: 'Active applications',
  interviews: 'Interviews',
  assigned: 'Assigned activities',
  commitments: 'Commercial commitments',
}

const ACTIVE_APPLICATION_STATUSES = ['APPLIED', 'CLIENT_REPLIED', 'INTERVIEW', 'WON']
const ACTIVE_DIRECT_APPLY_STATUSES = ['applied', 'replied', 'interview', 'offer', 'hired']

export async function loadSalesOverview(auth: AuthContext): Promise<SalesOverview> {
  const store = await createScoutStore()
  const client: DbClient = store.getSupabaseClient()
  const orgId = auth.orgId
  const isOrgScope = auth.isManager || auth.isAdmin || auth.isOwner

  const [actions, tasks, dossiers, policy] = await Promise.all([
    isOrgScope
      ? Promise.resolve([] as RelayTodayAction[])
      : loadRelayTodayActions().catch(() => [] as RelayTodayAction[]),
    loadUnifiedTasks({ auth, derivedActions: [], includeCompleted: false }).catch(() => []),
    listDossiers(client, orgId, { status: 'QUALIFIED', limit: 200 }).catch(() => []),
    loadOperatingPolicy(orgId).catch(() => null),
  ])

  const businessDate = orgToday(policy ?? DEFAULT_POLICY)
  const [inbox, summary, upworkApps, directApps] = await Promise.all([
    isOrgScope
      ? getInboxCountsForOrg(client, { orgId }).catch(() => null)
      : getInboxCountsForRep(client, { orgId, repId: auth.repId }).catch(() => null),
    isOrgScope
      ? getOrganizationDailySummary(client, { orgId, businessDate }).catch(() => null)
      : getRepDailySummary(client, { orgId, repId: auth.repId, businessDate }).catch(() => null),
    store
      .listUpworkApplications(isOrgScope ? {} : { repIds: [auth.repId] })
      .catch(() => []),
    countDirectApplications(client, orgId, isOrgScope ? null : auth.repId).catch(() => null),
  ])

  const queue = isOrgScope ? queueFromTasks(tasks) : queueFromActions(actions)
  const counts = signalCounts({
    actions,
    tasks,
    dossiers,
    inbox,
    upworkApps,
    directApps,
    remaining: summary?.remaining ?? 0,
  })

  const signals: SalesSignal[] = [
    {
      key: 'opportunities',
      label: SIGNAL_LABELS.opportunities,
      count: counts.opportunities,
      href: '/opportunities',
    },
    {
      key: 'replies',
      label: SIGNAL_LABELS.replies,
      count: counts.replies,
      href: '/chats?view=needs-reply',
    },
    {
      key: 'prepared',
      label: SIGNAL_LABELS.prepared,
      count: counts.prepared,
      href: '/tasks',
    },
    {
      key: 'applications',
      label: SIGNAL_LABELS.applications,
      count: counts.applications,
      href: '/upwork/applications',
    },
    {
      key: 'interviews',
      label: SIGNAL_LABELS.interviews,
      count: counts.interviews,
      href: '/upwork/conversations',
    },
    {
      key: 'assigned',
      label: SIGNAL_LABELS.assigned,
      count: counts.assigned,
      href: '/tasks',
    },
    {
      key: 'commitments',
      label: SIGNAL_LABELS.commitments,
      count: counts.commitments,
      href: '/tasks?view=today',
    },
  ]

  return {
    scope: isOrgScope ? 'org' : 'rep',
    signals,
    next: queue[0] ?? null,
    queue: queue.slice(0, 8),
  }
}

function queueFromActions(actions: RelayTodayAction[]): SalesQueueItem[] {
  return actions.map((action) => ({
    id: action.id,
    title: action.title,
    subtitle: action.subtitle,
    href: action.href,
    actionLabel: primaryCtaLabel(action),
    priority: action.priority,
    signal: signalForAction(action),
    meta: action.identity?.name ?? null,
  }))
}

function queueFromTasks(tasks: UnifiedTask[]): SalesQueueItem[] {
  return tasks
    .filter((task) => task.status === 'OPEN' || task.status === 'IN_PROGRESS' || task.status === 'WAITING')
    .map((task) => ({
      id: task.id,
      title: task.title,
      subtitle: [task.companyName, task.profileName].filter(Boolean).join(' · ') || task.reason,
      href: task.action.href,
      actionLabel: task.action.label,
      priority: task.priority === 'CRITICAL' ? 'urgent' : task.priority === 'HIGH' ? 'high' : task.priority === 'NORMAL' ? 'medium' : 'low',
      signal: signalForTask(task),
      meta: task.assigneeRepId ?? null,
    }))
}

function signalForAction(action: RelayTodayAction): SalesSignalKey {
  switch (action.kind) {
    case 'reply_needed':
    case 'inbound_opportunity':
      return 'replies'
    case 'followup_due':
    case 'lead_going_cold':
      return 'commitments'
    case 'new_opportunity':
    case 'high_fit_lead':
    case 'opportunity_assessment':
      return 'opportunities'
    case 'job_worth_apply':
      return 'applications'
    case 'proposal_ready':
      return 'prepared'
    case 'meeting_coordination':
      return 'interviews'
    default:
      return 'assigned'
  }
}

function signalForTask(task: UnifiedTask): SalesSignalKey {
  switch (task.kind) {
    case 'REPLY':
      return 'replies'
    case 'FOLLOW_UP':
      return 'commitments'
    case 'PROPOSAL':
      return 'prepared'
    case 'MEETING':
      return 'interviews'
    case 'REVIEW':
      return 'prepared'
    case 'RESEARCH':
      return 'opportunities'
    default:
      return 'assigned'
  }
}

function signalCounts(input: {
  actions: RelayTodayAction[]
  tasks: UnifiedTask[]
  dossiers: Array<{ freshness: { overall: string } }>
  inbox: { needsReply: number; followups: number } | null
  upworkApps: Array<{ status: string | null }>
  directApps: { active: number; interviews: number } | null
  remaining: number
}): Record<SalesSignalKey, number> {
  const preparedFromTasks = input.tasks.filter(
    (task) => (task.kind === 'PROPOSAL' || task.kind === 'REVIEW') && task.status !== 'DONE' && task.status !== 'CANCELLED',
  ).length
  const assignedFromTasks = input.tasks.filter(
    (task) => task.status === 'OPEN' || task.status === 'IN_PROGRESS' || task.status === 'WAITING',
  ).length

  return {
    opportunities: input.dossiers.filter((d) => d.freshness.overall === 'FRESH' || d.freshness.overall === 'RECENT').length,
    replies: input.inbox?.needsReply ?? 0,
    prepared: preparedFromTasks,
    applications: input.upworkApps.filter((a) => ACTIVE_APPLICATION_STATUSES.includes(a.status ?? '')).length + (input.directApps?.active ?? 0),
    interviews:
      input.upworkApps.filter((a) => (a.status ?? '') === 'INTERVIEW').length + (input.directApps?.interviews ?? 0),
    assigned: assignedFromTasks,
    commitments: input.remaining,
  }
}

/** Direct Apply applications live in their own table; count only real activity. */
async function countDirectApplications(
  client: DbClient,
  orgId: string,
  repId: string | null,
): Promise<{ active: number; interviews: number }> {
  let query = client
    .from('applications')
    .select('status', { count: 'exact', head: true })
    .eq('organization_id', orgId)
    .in('status', ACTIVE_DIRECT_APPLY_STATUSES)
  if (repId) query = query.eq('rep_id', repId)
  const { count, error } = await query
  if (error) throw error

  let interviewQuery = client
    .from('applications')
    .select('status', { count: 'exact', head: true })
    .eq('organization_id', orgId)
    .eq('status', 'interview')
  if (repId) interviewQuery = interviewQuery.eq('rep_id', repId)
  const interview = await interviewQuery

  return {
    active: count ?? 0,
    interviews: interview.count ?? 0,
  }
}
