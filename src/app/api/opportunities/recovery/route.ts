import { NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { createScoutStore } from '@/lib/store'
import { buildRecoveryQueue } from '@/lib/opportunities/recovery'
import {
  deriveExecutionState,
  listRecoveryExecutionTasks,
  partitionRecoveryQueue,
  planRecoveryExecution,
  recoveryDedupeKey,
  resolveApprovedCapabilityFamilies,
  type RecoveryExecutionPlan,
} from '@/lib/opportunities/execution'

export const dynamic = 'force-dynamic'

interface ExecutionView {
  state: ReturnType<typeof deriveExecutionState>
  dedupeKey: string
  taskId: string | null
  plan: RecoveryExecutionPlan | null
}

/**
 * GET /api/opportunities/recovery — discovery plus execution state.
 *
 * Read-only projection over stored inbound signals. A rep sees their own
 * leads; a manager/admin sees the whole organisation. Protected leads
 * (suppressed, terminal, or client-declined) come back as review entries only,
 * never as actions. Same suppression authority as Today.
 *
 * Every actionable row carries its execution plan (owner, objective, next
 * action, approved capabilities, due date, preparation, human-review gate).
 * Rows whose task is resolved, deferred or dismissed are removed from the
 * urgent queue — an opportunity leaves only through one of those decisions.
 */
export async function GET() {
  const auth = await getAuthContext()
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const store = await createScoutStore()
    store.beginReadOnlySnapshot()
    const orgWide = auth.isAdmin || auth.isManager
    const client = store.getSupabaseClient()

    const leads = await store.fetchLeadsAll(!orgWide)
    const suppressedLeadIds = await store.getSuppressedLeadIds()
    const snapshots = await store.listConversationSnapshots(leads.map((lead) => lead.id))
    const messages = Array.from(snapshots.values()).flatMap((snapshot) => snapshot.messages)

    const discovered = buildRecoveryQueue({
      leads,
      messages,
      suppressedLeadIds,
    })

    const companyByLeadId = new Map(leads.map((lead) => [lead.id, lead.company]))
    const approvedCapabilityFamilies = await resolveApprovedCapabilityFamilies(client, auth.orgId)
    const context = {
      companyByLeadId: Object.fromEntries(companyByLeadId),
      approvedCapabilityFamilies,
    }

    // Execution state is derived from the canonical assigned-task rows; no
    // second store exists. Closed rows still count for dedupe and removal.
    const tasks = await listRecoveryExecutionTasks(client, auth.orgId)
    const statesByKey = new Map<string, ReturnType<typeof deriveExecutionState>>()
    const taskByKey = new Map<string, { id: string }>()
    for (const task of tasks) {
      statesByKey.set(task.dedupeKey, deriveExecutionState(task.status))
      taskByKey.set(task.dedupeKey, { id: task.id })
    }

    const { opportunities, removed } = partitionRecoveryQueue(discovered, statesByKey)

    return NextResponse.json({
      generated_at: new Date().toISOString(),
      scope: orgWide ? 'organization' : 'mine',
      counts: {
        total: opportunities.length,
        actions: opportunities.filter((row) => !row.review).length,
        reviews: opportunities.filter((row) => row.review).length,
        removed: removed.length,
      },
      opportunities: opportunities.map((row) => {
        const plan = planRecoveryExecution(row, context)
        const key = plan?.dedupeKey ?? recoveryDedupeKey(row)
        const execution: ExecutionView = {
          state: statesByKey.get(key) ?? 'DISCOVERED',
          dedupeKey: key,
          taskId: taskByKey.get(key)?.id ?? null,
          plan,
        }
        return { ...row, execution }
      }),
    })
  } catch (error) {
    console.error('opportunity recovery failed:', error)
    return NextResponse.json({ error: 'Could not build the recovery queue.' }, { status: 500 })
  }
}
