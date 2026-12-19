import { getCurrentUser } from '@/lib/auth/current'
import { createScoutStore } from '@/lib/store'
import { getDailyWorkspace } from '@/lib/auth/workspace'
import { resolveActiveWorkspace } from '@/lib/workspace/resolve-active-identity'
import { buildRoleContext } from '@/lib/relay/role-intelligence'
import { buildRelayQueue, filterQueueByRole } from '@/lib/relay/queue-engine'
import { rankNextActions, type NextBestAction } from '@/lib/relay/next-best-action'
import { evaluateLiveOpportunity } from '@/lib/relay/live-opportunity'
import { filterActionsByWorkspace, filterLeadsByWorkspace } from '@/lib/rep-home/profile-scope'
import { actionDeepLink } from '@/lib/rep-home/action-presentation'
import type { RelayTodayAction } from '@/lib/tasks/relay-today-action'
import type { RelayTaskKind } from '@/lib/domain/types'

/**
 * The one canonical "what do I do now" pipeline.
 *
 * Today, /tasks and Sales all answer the same question, so they share this
 * loader instead of re-deriving the queue, the ranking and the live-conversation
 * override. No new state model: this maps the existing NextBestAction ranking
 * into the RelayTodayAction shape every surface already renders.
 */
export async function loadRelayTodayActions(): Promise<RelayTodayAction[]> {
  const user = await getCurrentUser()
  if (!user) return []

  const store = await createScoutStore()
  store.beginReadOnlySnapshot()
  const [workspace, activeWorkspace, dash, relayData] = await Promise.all([
    getDailyWorkspace(),
    resolveActiveWorkspace(),
    store.getTodayDashboard(),
    store.getRelayQueueData().catch(() => ({
      conversations: new Map(),
      messagesByLead: new Map(),
      messagesByJob: new Map(),
      assignedProfiles: [],
    })),
  ])

  // Work is the rep's whole day, not one sending profile — the same scope rule
  // on every surface, so an action cannot appear here and not on Today.
  const scopedLeads = filterLeadsByWorkspace(dash.mine?.queue ?? [], null)
  const scopedFollowups = dash.followupsDue.filter((row) =>
    filterLeadsByWorkspace([row.lead], null).length > 0,
  )
  const leadsById = new Map(scopedLeads.map((lead) => [lead.id, lead]))

  const roleContext = buildRoleContext(user.rep, user.organization)
  const suppressedLeadIds = await store.getSuppressedLeadIds().catch(() => new Set<string>())
  const queue = buildRelayQueue({
    roleContext,
    queueData: dash.mine ? { ...dash.mine, queue: scopedLeads } : dash.mine,
    followupsDue: scopedFollowups,
    upwork: dash.upwork,
    conversations: relayData.conversations,
    messagesByLead: relayData.messagesByLead,
    messagesByJob: relayData.messagesByJob,
    assignedProfiles: relayData.assignedProfiles,
    allReps: undefined,
    allLeads: [],
    suppressedLeadIds,
  })

  const visibleTasks = filterQueueByRole(queue, roleContext.role)
  const filteredQueue = {
    ...queue,
    tasks: visibleTasks,
    summary: {
      total: visibleTasks.length,
      urgent: visibleTasks.filter((task) => task.priority === 'urgent').length,
      byKind: queue.summary.byKind,
    },
  }

  const rankedActions = rankNextActions({
    queue: filteredQueue,
    leads: scopedLeads,
    messagesByLead: relayData.messagesByLead,
    suppressedLeadIds,
  })

  const map = nbaToRelayAction(nbaToActionKind, workspace, activeWorkspace)
  const raw = rankedActions.map((nba) => {
    const action = map(nba)
    const leadId = action.id.replace(/^(reply-|followup-|highfit-|opportunity-|connection-dm-)/, '')
    const messages = (relayData.messagesByLead.get(leadId) ?? []).map((m: {
      direction?: 'inbound' | 'outbound' | null
      sentText?: string | null
      sentAt?: string | null
    }) => ({ direction: m.direction ?? 'outbound', sentText: m.sentText, sentAt: m.sentAt }))
    const lead = scopedLeads.find((row) => row.id === leadId)
    if (lead && messages.length > 0) {
      const liveState = evaluateLiveOpportunity({
        leadId,
        messages,
        initialAction: action.humanAction,
        initialScore: lead.canonicalScore ?? lead.score ?? 0,
      })
      const isProgression =
        action.humanAction === 'MEETING_COORDINATION' || action.humanAction === 'OPPORTUNITY_ASSESSMENT'
      if (!isProgression && liveState.supersedesInitialScore && liveState.liveAction === 'REPLY_NOW') {
        action.priority = 'urgent'
        action.humanAction = 'REPLY_NOW'
        action.whatHappened = liveState.reason
      }
    }
    return action
  })

  return filterActionsByWorkspace(raw, leadsById, null).map((action) => ({
    ...action,
    href: actionDeepLink(action),
  }))
}

function nbaToActionKind(action: NextBestAction['action']): RelayTaskKind {
  switch (action) {
    case 'REPLY_NOW':
      return 'reply_needed'
    case 'SEND_CONNECTION':
    case 'SEND_FIRST_DM':
      return 'connection_dm_due'
    case 'SEND_FOLLOWUP':
      return 'followup_due'
    case 'RESEARCH':
      return 'high_fit_lead'
    case 'REVIEW_REFERRAL':
      return 'admin_review'
    case 'APPLY_UPWORK':
      return 'job_worth_apply'
    case 'RESUME_DRAFT':
      return 'proposal_ready'
    case 'MEETING_COORDINATION':
      return 'meeting_coordination'
    case 'OPPORTUNITY_ASSESSMENT':
      return 'opportunity_assessment'
    case 'WAIT':
      return 'lead_going_cold'
    default:
      return 'new_opportunity'
  }
}

function nbaToRelayAction(
  toKind: typeof nbaToActionKind,
  workspace: { identities: Array<{ identityName: string; title: string | null; channel: string | null }> },
  activeWorkspace: { id: string; identityName: string; title: string | null; channel: string } | null,
) {
  return (nba: NextBestAction): RelayTodayAction => ({
    id: nba.leadId ?? nba.jobId ?? 'unknown',
    kind: toKind(nba.action),
    priority:
      nba.priority >= 80
        ? ('urgent' as const)
        : nba.priority >= 60
          ? ('high' as const)
          : nba.priority >= 40
            ? ('medium' as const)
            : ('low' as const),
    title: nba.title,
    subtitle: nba.subtitle,
    href: nba.leadId ? `/leads/${nba.leadId}` : nba.jobId ? `/upwork/${nba.jobId}` : '/dashboard',
    whatHappened: nba.reason,
    whyItMatters: nba.reason,
    whyLines: [nba.reason],
    prepared: null,
    humanAction: nba.action,
    createdAt: nba.dueAt ?? new Date().toISOString(),
    fitScore: null,
    identity: {
      id: activeWorkspace?.id ?? null,
      name: activeWorkspace?.identityName ?? workspace.identities[0]?.identityName ?? '',
      title: activeWorkspace?.title ?? workspace.identities[0]?.title ?? null,
      channel: activeWorkspace?.channel ?? workspace.identities[0]?.channel ?? null,
    },
    proof: null,
    inbound: nba.channel === 'INBOUND',
  })
}
