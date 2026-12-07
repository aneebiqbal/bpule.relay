import { NextResponse } from 'next/server'
import { createScoutStore } from '@/lib/store'
import { getCurrentUser } from '@/lib/auth/current'
import { buildRoleContext } from '@/lib/relay/role-intelligence'
import { buildRelayQueue } from '@/lib/relay/queue-engine'
import { rankNextActions } from '@/lib/relay/next-best-action'

export const dynamic = 'force-dynamic'

/**
 * GET /api/relay/next-action
 *
 * The copilot's single answer: the one commercially useful next action, plus
 * the short ranked list behind it. Read-only, same authorities as the queue
 * (suppression included) — never a bypass.
 */
export async function GET() {
  const user = await getCurrentUser()
  if (!user) return NextResponse.json({ error: 'Not authenticated.' }, { status: 401 })

  const store = await createScoutStore()
  store.beginReadOnlySnapshot()
  const roleContext = buildRoleContext(user.rep, user.organization)

  const [dash, relayData, allLeads, suppressedLeadIds] = await Promise.all([
    store.getTodayDashboard(),
    store.getRelayQueueData(),
    store.fetchLeadsAll(),
    store.getSuppressedLeadIds(),
  ])

  const queue = buildRelayQueue({
    roleContext,
    queueData: dash.mine,
    followupsDue: dash.followupsDue,
    upwork: dash.upwork,
    conversations: relayData.conversations,
    messagesByLead: relayData.messagesByLead,
    messagesByJob: relayData.messagesByJob,
    assignedProfiles: relayData.assignedProfiles,
    allLeads,
    suppressedLeadIds,
  })

  const actions = rankNextActions({
    queue,
    leads: allLeads,
    messagesByLead: relayData.messagesByLead,
    suppressedLeadIds,
  })

  return NextResponse.json({ action: actions[0] ?? null, actions: actions.slice(0, 5) })
}
