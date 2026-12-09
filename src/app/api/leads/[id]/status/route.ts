import { NextResponse } from 'next/server'
import { createScoutStore } from '@/lib/store'
import { safeErrorResponse } from '@/lib/errors'
import { emitAction } from '@/lib/action-ledger'
import { captureOutcome, findLatestSampleForLead } from '@/lib/dataset/service'
import { recommendedActionForObjective } from '@/lib/sales/relationship-intelligence'

const STATUS_TYPES = [
  'meeting_booked',
  'proposal_sent',
  'interested',
  'not_interested',
  'no_response',
  'closed',
  'reviewed',
  'reopened',
] as const

type StatusType = typeof STATUS_TYPES[number]

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params

  let body: {
    status_type?: string
    metadata?: Record<string, unknown>
    objective?: string
    evidence?: string[]
    nextAction?: string
  }
  try {
    body = await request.json()
  } catch {
    body = {}
  }

  const statusType = body.status_type?.trim() ?? ''
  if (!statusType || !STATUS_TYPES.includes(statusType as StatusType)) {
    return NextResponse.json(
      { error: `Invalid status_type. Must be one of: ${STATUS_TYPES.join(', ')}` },
      { status: 400 },
    )
  }

  let store
  try {
    store = await createScoutStore()
  } catch {
    return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  }

  const lead = await store.getLead(id)
  if (!lead) {
    return NextResponse.json({ error: 'Lead not found.' }, { status: 404 })
  }
  if (lead.status === 'no' || lead.status === 'dead') {
    return NextResponse.json({ error: 'This lead is locked.' }, { status: 409 })
  }

  try {
    // Reopening is its own transition: it only applies to a lost opportunity,
    // preserves the thread, and emits an auditable event. 'no'/'dead' are
    // rejected above because they represent an opt-out or a locked record.
    if (statusType === 'reopened') {
      const objective = (body.objective ?? 'service_opportunity') as import('@/lib/sales/relationship-intelligence').CommercialObjective
      const evidence = Array.isArray(body.evidence) ? body.evidence.map(String).filter(Boolean).slice(0, 10) : []
      const nextAction = typeof body.nextAction === 'string' && body.nextAction.trim()
        ? body.nextAction.trim().slice(0, 300)
        : recommendedActionForObjective(objective)
      const result = await store.reopenLead(id, { objective, evidence, nextAction })
      if (!result.reopened) {
        return NextResponse.json({ error: 'Only a lost lead can be reopened.' }, { status: 409 })
      }
      try {
        await emitAction({
          orgId: lead.organizationId,
          actionType: 'LEAD_REOPENED',
          actorType: 'rep',
          actorId: lead.ownerRepId,
          leadId: id,
          senderProfileId: lead.senderProfileId,
          metadata: {
            source: 'status_update',
            status_type: statusType,
            from_status: result.fromStatus,
            objective,
            evidence,
            next_action: nextAction,
          },
          // One audit row per actual reopen transition; a later loss + reopen
          // is a distinct event and must remain visible in the trail.
          idempotencyKey: `lead_reopened:${id}:${Date.now()}`,
        })
      } catch { /* audit must never block the reopen */ }
      return NextResponse.json({ ok: true, status_type: statusType, lead_status: 'replied', objective, next_action: nextAction })
    }

    let newStatus: 'won' | 'lost' | null = null
    let conversationStage: 'interested' | 'meeting' | 'proposal' | 'contacted' | 'replied' | null = null

    switch (statusType) {
      case 'meeting_booked':
        // A booked meeting is a meeting, not a won deal (src/lib/sales/meetings.ts).
        // Lead status is left alone; the stage and a MEETING_BOOKED event record it.
        conversationStage = 'meeting'
        break
      case 'interested':
        conversationStage = 'interested'
        break
      case 'not_interested':
      case 'closed':
        newStatus = 'lost'
        break
      case 'no_response':
        conversationStage = 'contacted'
        break
      case 'proposal_sent':
        conversationStage = 'proposal'
        break
    }

    if (newStatus) {
      await store.updateLeadStatus(id, newStatus)
    }
    if (conversationStage) {
      await store.upsertConversationState({
        leadId: id,
        stage: conversationStage,
      })
    }

    const actionType = statusType === 'meeting_booked' ? 'MEETING_BOOKED' as const
      : statusType === 'interested' ? 'OPPORTUNITY_CREATED' as const
      : null

    const warnings: string[] = []
    if (actionType) {
      try {
        await emitAction({
          orgId: lead.organizationId,
          actionType,
          actorType: 'rep',
          actorId: lead.ownerRepId,
          leadId: id,
          senderProfileId: lead.senderProfileId,
          metadata: { source: 'status_update', status_type: statusType },
          idempotencyKey: `${actionType.toLowerCase()}:${id}:${statusType}`,
        })
      } catch (error) {
        // The lead status is already persisted; the ledger/dataset writes are
        // secondary but must never fail silently as a reported success.
        console.error('[status] action ledger failed:', error)
        warnings.push('The status changed, but the action ledger could not be recorded.')
      }
    }

    // Dataset: capture OUTCOME (meeting/won/lost/deferred).
    if (newStatus || statusType === 'meeting_booked') {
      const sampleId = await findLatestSampleForLead(store.getSupabaseClient(), lead.organizationId, id)
      if (sampleId) {
        // A booked meeting is a meeting, not a won deal: the dataset keeps
        // the stages apart even where the lead status collapses them.
        const datasetOutcome = statusType === 'meeting_booked' ? 'meeting' : statusType === 'interested' ? 'positive_reply' : 'lost'
        try {
          await captureOutcome(store.getSupabaseClient(), sampleId, datasetOutcome)
        } catch (error) {
          console.error('[status] outcome capture failed:', error)
          warnings.push('The status changed, but the training dataset was not updated.')
        }
      }
    }

    return NextResponse.json({ ok: true, status_type: statusType, lead_status: newStatus ?? lead.status, warnings })
  } catch (err) {
    return safeErrorResponse(err, 500, 'Failed to update status.', 'leads/[id]/status')
  }
}
