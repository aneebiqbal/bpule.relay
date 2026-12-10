import { NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { createScoutStore } from '@/lib/store'
import { buildRecoveryQueue } from '@/lib/opportunities/recovery'

export const dynamic = 'force-dynamic'

/**
 * GET /api/opportunities/recovery — the canonical recovery queue.
 *
 * Read-only projection over stored inbound signals. A rep sees their own
 * leads; a manager/admin sees the whole organisation. Protected leads
 * (suppressed, terminal, or client-declined) come back as review entries only,
 * never as actions. Same suppression authority as Today.
 */
export async function GET() {
  const auth = await getAuthContext()
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const store = await createScoutStore()
    store.beginReadOnlySnapshot()
    const orgWide = auth.isAdmin || auth.isManager

    const leads = await store.fetchLeadsAll(!orgWide)
    const suppressedLeadIds = await store.getSuppressedLeadIds()
    const snapshots = await store.listConversationSnapshots(leads.map((lead) => lead.id))
    const messages = Array.from(snapshots.values()).flatMap((snapshot) => snapshot.messages)

    const opportunities = buildRecoveryQueue({
      leads,
      messages,
      suppressedLeadIds,
    })

    return NextResponse.json({
      generated_at: new Date().toISOString(),
      scope: orgWide ? 'organization' : 'mine',
      counts: {
        total: opportunities.length,
        actions: opportunities.filter((row) => !row.review).length,
        reviews: opportunities.filter((row) => row.review).length,
      },
      opportunities,
    })
  } catch (error) {
    console.error('opportunity recovery failed:', error)
    return NextResponse.json({ error: 'Could not build the recovery queue.' }, { status: 500 })
  }
}
