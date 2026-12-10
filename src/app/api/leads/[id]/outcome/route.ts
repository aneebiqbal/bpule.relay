import { NextResponse } from 'next/server'
import { createScoutStore } from '@/lib/store'
import { sseStream } from '@/lib/sse/sse'
import { emitAction } from '@/lib/action-ledger'
import { getAuthContext } from '@/lib/auth/organization'
import { canOpenLead, resolveOperationalScope } from '@/lib/operations/scope'
import { recordLeadOutcomeLearning } from '@/lib/brain/outcomes'
import { maybeOpenCoachingFromOutcome } from '@/lib/training/coaching'
import { recordOutcomeEvent } from '@/lib/sales/outcome-events'

export const maxDuration = 30

/**
 * Record a won/lost outcome for a lead.
 *
 * Authorization is the same Lead 360 rule as the record page: the actor must be
 * the lead's owner, a manager of that owner, or an org admin. The previous route
 * only checked "signed in", so any rep in the organization could mark any lead
 * won or lost.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params

  let body: { outcome: 'won' | 'lost'; reason?: string }
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 })
  }

  if (!['won', 'lost'].includes(body.outcome)) {
    return NextResponse.json({ error: 'Outcome must be "won" or "lost".' }, { status: 400 })
  }

  const auth = await getAuthContext().catch(() => null)
  if (!auth) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })

  let store
  try {
    store = await createScoutStore()
  } catch {
    return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  }

  const client = store.getSupabaseClient()
  const scope = await resolveOperationalScope(client, auth)
  // A denial is indistinguishable from a missing lead — the same 404, no leak.
  const detail = await store.getLead(id, { repIds: scope.repIds }).catch(() => null)
  if (!detail || !canOpenLead(auth, scope, detail)) {
    return NextResponse.json({ error: 'Lead not found.' }, { status: 404 })
  }

  const ownerRepId = detail.ownerRepId ?? auth.repId

  const result = await sseStream(async (emit) => {
    emit({ type: 'status', message: `Marking as ${body.outcome}` })

    const now = new Date().toISOString()
    const stage = body.outcome === 'won' ? 'won' : 'lost'

    // Upsert creates the conversation state when a converted lead has none, so
    // a won/lost outcome is always recordable (the old existence guard made the
    // route return 200 without recording anything).
    await store.upsertConversationState({
      leadId: id,
      stage,
      // A terminal outcome clears any scheduled follow-up: the lead is decided.
      nextFollowupAt: null,
      wonAt: body.outcome === 'won' ? now : undefined,
      lostAt: body.outcome === 'lost' ? now : undefined,
      lostReason: body.reason?.trim() || null,
    })

    // Attribution is the lead owner, so a manager/admin action still transitions
    // the rep's lead instead of silently matching zero rows.
    await store.updateLeadStatus(id, body.outcome, ownerRepId)

    // Canonical outcome row (idempotent per lead/stage/day). The route is the
    // only path that records a win or a loss as an outcome.
    try {
      await recordOutcomeEvent(client, {
        organizationId: detail.organizationId,
        leadId: id,
        stage,
        occurredAt: now,
      })
    } catch (error) {
      console.error('outcome event failed:', error)
    }

    // Bounded, reversible learning from the real outcome. Never breaks the
    // outcome write; a cross-rep manager action records the decision but may
    // skip the preference proposal (policy is never mutated under another rep).
    try {
      await recordLeadOutcomeLearning(
        client,
        { orgId: detail.organizationId, repId: ownerRepId },
        { leadId: id, outcome: body.outcome, actorRepId: auth.repId },
      )
    } catch (error) {
      console.error('outcome learning failed:', error)
    }

    // Repeated lost-no-reply outcomes open one idempotent coaching task.
    try {
      await maybeOpenCoachingFromOutcome(client, detail.organizationId, ownerRepId, auth.repId)
    } catch (error) {
      console.error('outcome coaching failed:', error)
    }

    try {
      await emitAction({
        orgId: detail.organizationId,
        actionType: body.outcome === 'won' ? 'CLIENT_WON' : 'LEAD_LOST',
        actorType: 'rep',
        actorId: ownerRepId,
        leadId: id,
        senderProfileId: detail.senderProfileId,
        metadata: { source: 'outcome_update', reason: body.reason ?? null, actorId: auth.repId },
        // Stable per lead, so a retried request cannot double-record the outcome.
        idempotencyKey: `${body.outcome === 'won' ? 'client_won' : 'lead_lost'}:${id}`,
        client,
      })
    } catch {
      // Ledger must never break domain operations
    }

    emit({ type: 'status', message: `Outcome recorded: ${body.outcome}` })
    emit({ type: 'done', outcome: body.outcome, stage })
  })

  return result
}
