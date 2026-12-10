import type { DbClient } from '@/lib/db/types'
/**
 * Action Ledger Service — append-only commercial execution history.
 *
 * Single source of truth for "what did the team actually do?"
 * Every meaningful action emits an immutable ActionEvent.
 */

import { createServerSupabase } from '@/lib/supabase/server'
export type ActionEventType =
  | 'LEAD_EXTRACTED'
  | 'CONNECTION_PREPARED'
  | 'CONNECTION_SENT'
  | 'DM_PREPARED'
  | 'DM_SENT'
  | 'FOLLOWUP_SENT'
  | 'REPLY_SENT'
  | 'REPLY_RECEIVED'
  | 'LEAD_REFERRED'
  | 'PROFILE_RECOMMENDED'
  | 'UPWORK_JOB_EXTRACTED'
  | 'UPWORK_JOB_SAVED'
  | 'UPWORK_PROPOSAL_PREPARED'
  | 'UPWORK_APPLIED'
  | 'UPWORK_APPLICATION_SUBMITTED'
  | 'UPWORK_FOLLOWUP_SENT'
  | 'UPWORK_CLIENT_REPLIED'
  | 'UPWORK_INTERVIEW'
  | 'UPWORK_WON'
  | 'UPWORK_LOST'
  | 'UPWORK_ARCHIVED'
  | 'UPWORK_DELETED'
  | 'OPPORTUNITY_CREATED'
  | 'MEETING_PROPOSED'
  | 'MEETING_BOOKED'
  | 'MEETING_RESCHEDULED'
  | 'MEETING_COMPLETED'
  | 'MEETING_CANCELLED'
  | 'MEETING_NO_SHOW'
  | 'PROPOSAL_PREPARED'
  | 'PROPOSAL_SENT'
  | 'NEGOTIATION_STARTED'
  | 'OPPORTUNITY_DEFERRED'
  | 'CLIENT_WON'
  | 'CONTRACT_INVOICED'
  | 'REVENUE_COLLECTED'
  | 'LEAD_LOST'
  | 'LEAD_REOPENED'
  | 'LEAD_ARCHIVED'
  | 'RECOMMENDATION_SHOWN'
  | 'RECOMMENDATION_ACTED'
  | 'PROSPECT_DISCOVERED'
  | 'PROSPECT_QUALIFIED'
  | 'EMAIL_ENRICHED'
  | 'EMAIL_VERIFIED'
  | 'EMAIL_SENT'
  | 'LEAD_PROFILE_ASSIGNED'
  | 'LEAD_PROFILE_CHANGED'
  | 'LEAD_REASSIGNED'
  // Inbound email uses the canonical REPLY_RECEIVED + channel=email (one authority, §21).
  // EMAIL_REPLY_RECEIVED is intentionally not an event type.

interface EmitActionParams {
  orgId: string
  actionType: ActionEventType
  actorType?: 'rep' | 'admin' | 'system' | 'integration'
  actorId?: string | null
  senderProfileId?: string | null
  leadId?: string | null
  jobId?: string | null
  executionStatus?: 'generated' | 'sent' | 'delivered' | 'failed'
  channel?: 'linkedin' | 'email' | 'dm' | 'upwork'
  referredToRepId?: string | null
  referredToProfileId?: string | null
  referralReason?: string | null
  messageId?: string | null
  metadata?: Record<string, unknown>
  /** Event time. Defaults to the database clock when omitted. */
  occurredAt?: string | null
  /** Deterministic idempotency key. Same key = same event, no duplicates. */
  idempotencyKey?: string | null
  /**
   * Request-scoped RLS client. Required for normal requests — the ledger never
   * silently falls back to service authority. Cron/scripts pass the service
   * client explicitly.
   */
  client?: DbClient
}

interface DailySummary {
  date: string
  repId: string | null
  repName: string | null
  connectionsSent: number
  dmsSent: number
  followupsSent: number
  repliesSent: number
  repliesReceived: number
  leadsExtracted: number
  upworkProposals: number
  upworkApplications: number
  opportunities: number
  referrals: number
  totalActions: number
}

interface ActionLogEntry {
  id: string
  actionType: string
  executionStatus: string
  channel: string | null
  occurredAt: string
  actorName: string | null
  senderProfileName: string | null
  leadCompany: string | null
  leadName: string | null
  jobTitle: string | null
  metadata: Record<string, unknown>
}

let supabase: DbClient | null = null

async function getClient() {
  // Static import, not a runtime require: the alias resolves under vitest, so
  // the ledger can be unit-tested with a stubbed client.
  // Default is the authenticated RLS client — never the service role.
  if (!supabase) supabase = await createServerSupabase()
  return supabase!
}

/**
 * Emit an action event. Append-only — never updates or deletes.
 *
 * Idempotency: if `idempotencyKey` is provided, uses ON CONFLICT DO NOTHING
 * so the same business action can be retried safely without creating duplicates.
 */
export async function emitAction(params: EmitActionParams): Promise<string | null> {
  const client = params.client ?? (await getClient())
  const payload: Record<string, unknown> = {
    organization_id: params.orgId,
    action_type: params.actionType,
    actor_type: params.actorType || 'system',
    actor_id: params.actorId || null,
    sender_profile_id: params.senderProfileId || null,
    lead_id: params.leadId || null,
    job_id: params.jobId || null,
    execution_status: params.executionStatus || 'generated',
    channel: params.channel || null,
    referred_to_rep_id: params.referredToRepId || null,
    referred_to_profile_id: params.referredToProfileId || null,
    referral_reason: params.referralReason || null,
    message_id: params.messageId || null,
    metadata: params.metadata || {},
  }
  if (params.occurredAt) payload.occurred_at = params.occurredAt
  if (params.idempotencyKey) {
    payload.idempotency_key = params.idempotencyKey
  }

  // The unique index is PARTIAL — `(organization_id, idempotency_key) where
  // idempotency_key is not null` — so PostgREST's
  // `ON CONFLICT (organization_id, idempotency_key)` cannot infer it and the
  // upsert always fails with 42P10. The old code treated that failure as
  // "migration not applied" and re-inserted WITHOUT the key, so every event was
  // written with a NULL idempotency_key and the exactly-once guarantee did not
  // exist at all. Select-then-insert instead, and let the unique index arbitrate
  // the race — the same pattern markContacted() uses for messages.
  if (params.idempotencyKey) {
    const { data: existing } = await client
      .from('action_events')
      .select('id')
      .eq('organization_id', params.orgId)
      .eq('idempotency_key', params.idempotencyKey)
      .maybeSingle()
    if (existing?.id) return existing.id
  }

  const { data, error } = await client
    .from('action_events')
    .insert(payload)
    .select('id')
    .single()

  // A concurrent writer committed the same key between our SELECT and INSERT.
  // The unique index rejected ours; return the row it won with rather than
  // surfacing a raw constraint violation to the caller.
  if (error && (error as { code?: string }).code === '23505' && params.idempotencyKey) {
    const { data: winner } = await client
      .from('action_events')
      .select('id')
      .eq('organization_id', params.orgId)
      .eq('idempotency_key', params.idempotencyKey)
      .maybeSingle()
    if (winner?.id) return winner.id
  }

  if (error) {
    console.error('[Action Ledger] Failed to emit:', error.message)
    return null
  }
  return data?.id ?? null
}

/**
 * Log a recommendation shown to a rep. Used for observability:
 * track whether recommendations lead to action.
 */
export async function logRecommendation(params: {
  orgId: string
  repId: string
  leadId: string | null
  action: string
  priority: number
  reason: string
  acted?: boolean
}): Promise<void> {
  await emitAction({
    orgId: params.orgId,
    actionType: params.acted ? 'RECOMMENDATION_ACTED' : 'RECOMMENDATION_SHOWN',
    actorType: 'rep',
    actorId: params.repId,
    leadId: params.leadId,
    metadata: {
      action: params.action,
      priority: params.priority,
      reason: params.reason,
    },
    idempotencyKey: params.acted
      ? `rec-acted-${params.leadId}-${params.action}-${Date.now()}`
      : `rec-shown-${params.leadId}-${params.action}`,
  })
}

/**
 * Get daily summary for admin operating view.
 */
export async function getDailySummary(
  orgId: string,
  date: string,
  timezone: string = 'UTC',
  client?: DbClient,
): Promise<DailySummary[]> {
  const db = client ?? (await getClient())
  const { start: startOfDay, end: endOfDay } = tzDateRange(date, timezone)

  const { data, error } = await db
    .from('action_events')
    .select('actor_id, action_type, occurred_at')
    .eq('organization_id', orgId)
    .gte('occurred_at', startOfDay)
    .lt('occurred_at', endOfDay)
    .order('occurred_at', { ascending: false })

  if (error || !data) return []

  // The rep name is a second read rather than a PostgREST embed
  // (`reps:actor_id`), which the Neon adapter cannot translate.
  const actorIds = [...new Set(data.map((e) => e.actor_id).filter((x): x is string => Boolean(x)))]
  const repNameById = new Map<string, string>()
  if (actorIds.length > 0) {
    const { data: reps } = await db.from('reps').select('id, name').in('id', actorIds)
    for (const rep of reps ?? []) repNameById.set(rep.id as string, rep.name as string)
  }

  // Aggregate by rep
  const byRep = new Map<string, DailySummary>()

  for (const event of data) {
    const repId = event.actor_id || 'system'
    const repName = (repId === 'system' ? undefined : repNameById.get(repId)) || 'System'

    if (!byRep.has(repId)) {
      byRep.set(repId, {
        date,
        repId: repId === 'system' ? null : repId,
        repName,
        connectionsSent: 0,
        dmsSent: 0,
        followupsSent: 0,
        repliesSent: 0,
        repliesReceived: 0,
        leadsExtracted: 0,
        upworkProposals: 0,
        upworkApplications: 0,
        opportunities: 0,
        referrals: 0,
        totalActions: 0,
      })
    }

    const summary = byRep.get(repId)!
    summary.totalActions++

    switch (event.action_type) {
      case 'CONNECTION_SENT':
        summary.connectionsSent++
        break
      case 'DM_SENT':
        summary.dmsSent++
        break
      case 'FOLLOWUP_SENT':
        summary.followupsSent++
        break
      case 'REPLY_SENT':
        summary.repliesSent++
        break
      case 'REPLY_RECEIVED':
        summary.repliesReceived++
        break
      case 'LEAD_EXTRACTED':
        summary.leadsExtracted++
        break
      case 'UPWORK_PROPOSAL_PREPARED':
        summary.upworkProposals++
        break
      case 'UPWORK_APPLIED':
      case 'UPWORK_APPLICATION_SUBMITTED':
        summary.upworkApplications++
        break
      case 'UPWORK_JOB_EXTRACTED':
        summary.leadsExtracted++
        break
      case 'OPPORTUNITY_CREATED':
      case 'CLIENT_WON':
        summary.opportunities++
        break
      case 'LEAD_REFERRED':
        summary.referrals++
        break
      case 'LEAD_ARCHIVED':
        break
    }
  }

  return [...byRep.values()].sort((a, b) => b.totalActions - a.totalActions)
}

/**
 * Get action log for a specific rep on a specific day.
 */
export async function getRepDailyLog(
  orgId: string,
  repId: string,
  date: string,
  limit: number = 100,
  timezone: string = 'UTC',
  client?: DbClient,
): Promise<ActionLogEntry[]> {
  const db = client ?? (await getClient())
  const { start: startOfDay, end: endOfDay } = tzDateRange(date, timezone)

  const { data, error } = await db
    .from('action_events')
    .select(`
      id,
      actor_id,
      action_type,
      execution_status,
      channel,
      occurred_at,
      metadata,
      sender_profile_id,
      lead_id,
      job_id
    `)
    .eq('organization_id', orgId)
    .eq('actor_id', repId)
    .gte('occurred_at', startOfDay)
    .lt('occurred_at', endOfDay)
    .order('occurred_at', { ascending: false })
    .limit(limit)

  if (error || !data) return []

  // Embed targets are second reads rather than PostgREST embeds
  // (`reps:actor_id`, `leads:lead_id`), which the Neon adapter cannot translate.
  const unique = (values: unknown[]) =>
    [...new Set(values.filter((x): x is string => Boolean(x)))]
  const [repRows, profileRows, leadRows, jobRows] = await Promise.all([
    db.from('reps').select('id, name').in('id', unique(data.map((e) => e.actor_id))),
    db.from('sender_profiles').select('id, identity_name').in('id', unique(data.map((e) => e.sender_profile_id))),
    db.from('leads').select('id, company, contact_name').in('id', unique(data.map((e) => e.lead_id))),
    db.from('upwork_jobs').select('id, title').in('id', unique(data.map((e) => e.job_id))),
  ])
  const repNameById = new Map((repRows.data ?? []).map((r) => [r.id as string, r.name as string]))
  const profileNameById = new Map((profileRows.data ?? []).map((p) => [p.id as string, p.identity_name as string]))
  const leadById = new Map((leadRows.data ?? []).map((l) => [l.id as string, l as Record<string, unknown>]))
  const jobTitleById = new Map((jobRows.data ?? []).map((j) => [j.id as string, j.title as string]))

  return data.map(event => ({
    id: event.id,
    actionType: event.action_type,
    executionStatus: event.execution_status,
    channel: event.channel,
    occurredAt: event.occurred_at,
    actorName: repNameById.get(event.actor_id as string) || null,
    senderProfileName: profileNameById.get(event.sender_profile_id as string) || null,
    leadCompany: (leadById.get(event.lead_id as string)?.company as string) || null,
    leadName: (leadById.get(event.lead_id as string)?.contact_name as string) || null,
    jobTitle: jobTitleById.get(event.job_id as string) || null,
    metadata: (event.metadata as Record<string, unknown>) || {},
  }))
}

/**
 * Get today's action counts for dashboard header.
 */
export async function getTodayCounts(orgId: string, client?: DbClient): Promise<Record<string, number>> {
  const today = new Date().toISOString().split('T')[0]
  const summary = await getDailySummary(orgId, today, 'UTC', client)

  const totals: Record<string, number> = {
    connectionsSent: 0,
    dmsSent: 0,
    followupsSent: 0,
    repliesSent: 0,
    repliesReceived: 0,
    leadsExtracted: 0,
    upworkProposals: 0,
    upworkApplications: 0,
    opportunities: 0,
  }

  for (const rep of summary) {
    totals.connectionsSent += rep.connectionsSent
    totals.dmsSent += rep.dmsSent
    totals.followupsSent += rep.followupsSent
    totals.repliesSent += rep.repliesSent
    totals.repliesReceived += rep.repliesReceived
    totals.leadsExtracted += rep.leadsExtracted
    totals.upworkProposals += rep.upworkProposals
    totals.upworkApplications += rep.upworkApplications
    totals.opportunities += rep.opportunities
  }

  return totals
}

/**
 * Get pending actions for a rep (leads assigned but no outbound sent today).
 */
export async function getPendingForRep(orgId: string, repId: string, client?: DbClient): Promise<number> {
  const { count, error } = await (client ?? (await getClient()))
    .from('leads')
    .select('id', { count: 'exact', head: true })
    .eq('organization_id', orgId)
    .eq('owner_rep_id', repId)
    .in('status', ['new', 'contacted', 'followed_up'])

  if (error) return 0
  return count || 0
}

/**
 * Compute UTC timestamps for a local-date boundary in a given timezone.
 * Ensures "2026-10-08" means the business's full day, not UTC's day.
 */
function tzDateRange(date: string, timezone: string): { start: string; end: string } {
  if (timezone === 'UTC') {
    return { start: `${date}T00:00:00.000Z`, end: `${date}T23:59:59.999Z` }
  }
  try {
    const startLocal = new Date(`${date}T00:00:00`)
    const endLocal = new Date(`${date}T23:59:59.999`)

    const startUtc = new Date(startLocal.toLocaleString('en-US', { timeZone: timezone })).toISOString()
    const endUtc = new Date(endLocal.toLocaleString('en-US', { timeZone: timezone })).toISOString()

    if (startUtc.split('T')[0] !== date) {
      const offsetMs = new Date(endUtc.split('T')[0]).getTime() - new Date(date).getTime()
      return {
        start: new Date(startLocal.getTime() - offsetMs).toISOString(),
        end: new Date(endLocal.getTime() - offsetMs).toISOString(),
      }
    }
    return { start: startUtc, end: endUtc }
  } catch {
    return { start: `${date}T00:00:00.000Z`, end: `${date}T23:59:59.999Z` }
  }
}
