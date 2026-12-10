import { NextResponse } from 'next/server'
import { createScoutStore } from '@/lib/store'
import { safeErrorResponse } from '@/lib/errors'
import { getAuthContext } from '@/lib/auth/organization'
import { canOpenLead, resolveOperationalScope } from '@/lib/operations/scope'
import {
  isCommercialCurrency,
  recordOutcome,
  revenueErrorStatus,
  updateCollected,
  updateInvoiced,
} from '@/lib/revenue/service'
import {
  commercialEventRecord,
  isCommercialLifecycleEvent,
  recordCommercialEvent,
  type RecorderCommercialEvent,
} from '@/lib/sales/commercial-lifecycle'

export const maxDuration = 30

/**
 * Record one canonical commercial lifecycle event for a lead.
 *
 * Authorization is the Lead 360 rule (owner, manager of the owner, or org
 * admin). Money events — agreed, invoiced, collected — are manager-gated and
 * always require an explicit value; a positive reply never creates a contract
 * and an agreed value never becomes an invoice or a collection.
 *
 * Contract won/lost stay on the outcome route, which is the only path that
 * changes lead status. This route records the events around them.
 */
const VALUE_EVENTS = new Set(['contract_value', 'contract_invoiced', 'revenue_collected'])

function isRecorderEvent(value: string): value is RecorderCommercialEvent {
  return isCommercialLifecycleEvent(value) && value !== 'contract_won' && value !== 'contract_lost'
}

function parseInstant(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null
  const parsed = Date.parse(String(value))
  return Number.isNaN(parsed) ? null : new Date(parsed).toISOString()
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params

  let body: Record<string, unknown>
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 })
  }

  const rawEvent = typeof body.event === 'string' ? body.event : ''
  if (!isRecorderEvent(rawEvent) && !VALUE_EVENTS.has(rawEvent)) {
    return NextResponse.json({ error: 'Unknown commercial event.' }, { status: 400 })
  }
  const event: string = rawEvent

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
  const detail = await store.getLead(id, { repIds: scope.repIds }).catch(() => null)
  if (!detail || !canOpenLead(auth, scope, detail)) {
    return NextResponse.json({ error: 'Lead not found.' }, { status: 404 })
  }

  const rawOccurredAt = body.occurredAt
  if (rawOccurredAt != null && rawOccurredAt !== '' && parseInstant(rawOccurredAt) === null) {
    return NextResponse.json({ error: 'occurredAt is not a valid timestamp.' }, { status: 400 })
  }
  const occurredAt = parseInstant(rawOccurredAt) ?? new Date().toISOString()
  const evidence = Array.isArray(body.evidence)
    ? body.evidence.map((item) => String(item).trim()).filter(Boolean).slice(0, 10)
    : []
  const source = typeof body.source === 'string' && body.source.trim() ? body.source.trim().slice(0, 120) : null

  // ── Money events: explicit values only, manager-gated ──────────────────────
  if (VALUE_EVENTS.has(event)) {
    if (!(auth.isOwner || auth.isAdmin || auth.isManager)) {
      return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
    }
    const amount = Number(body.amount)
    if (!Number.isFinite(amount) || amount < 0) {
      return NextResponse.json({ error: 'A non-negative amount is required.' }, { status: 400 })
    }
    const currency = typeof body.currency === 'string' && body.currency.trim()
      ? body.currency.trim().toUpperCase()
      : 'USD'
    if (!isCommercialCurrency(currency)) {
      return NextResponse.json({ error: 'Unknown currency.' }, { status: 400 })
    }
    const note = typeof body.note === 'string' && body.note.trim() ? body.note.trim().slice(0, 500) : null

    try {
      if (event === 'contract_value') {
        const outcome = await recordOutcome(client, { orgId: detail.organizationId, repId: auth.repId }, {
          leadId: id,
          contractValue: amount,
          currency,
          note,
          ownerRepId: detail.ownerRepId,
          source,
        })
        return NextResponse.json({ ok: true, event, outcome })
      }

      // Invoiced / collected attach to the lead's one commercial outcome.
      const { data: contract, error: contractError } = await client
        .from('client_contracts')
        .select('id')
        .eq('lead_id', id)
        .eq('organization_id', detail.organizationId)
        .maybeSingle()
      if (contractError) throw contractError
      if (!contract) {
        return NextResponse.json({ error: 'Record the agreed contract value first.' }, { status: 409 })
      }

      const outcome = event === 'contract_invoiced'
        ? await updateInvoiced(client, { orgId: detail.organizationId, repId: auth.repId }, {
            id: contract.id as string, amount, currency, at: body.at ? String(body.at) : null, note,
          })
        : await updateCollected(client, { orgId: detail.organizationId, repId: auth.repId }, {
            id: contract.id as string, amount, currency, at: body.at ? String(body.at) : null, note,
          })

      await recordCommercialEvent(client, {
        organizationId: detail.organizationId,
        leadId: id,
        event: event as RecorderCommercialEvent,
        occurredAt,
        actorType: 'rep',
        actorId: auth.repId,
        senderProfileId: detail.senderProfileId,
        evidence,
        source,
        metadata: { contractId: contract.id, amount, currency },
      })
      return NextResponse.json({ ok: true, event, outcome })
    } catch (err) {
      const status = revenueErrorStatus(err)
      console.error('[commercial] value event failed', err)
      return NextResponse.json({ error: 'The commercial value could not be recorded.' }, { status })
    }
  }

  // ── Lifecycle events: action trail + canonical stage ────────────────────────
  try {
    const recorded = await recordCommercialEvent(client, {
      organizationId: detail.organizationId,
      leadId: id,
      event: event as RecorderCommercialEvent,
      occurredAt,
      actorType: 'rep',
      actorId: auth.repId,
      senderProfileId: detail.senderProfileId,
      evidence,
      source,
    })
    const record = commercialEventRecord(event as RecorderCommercialEvent)
    if (record.conversationStage) {
      await store.upsertConversationState({ leadId: id, stage: record.conversationStage })
    }
    return NextResponse.json({
      ok: true,
      event,
      actionType: recorded.actionType,
      outcomeStage: recorded.outcomeStage,
      occurredAt: recorded.occurredAt,
    })
  } catch (err) {
    return safeErrorResponse(err, 500, 'The commercial event could not be recorded.', 'leads/[id]/commercial')
  }
}
