import type { DbClient } from '@/lib/db/types'
/**
 * Conversation oversight rows (Phase 8.6 / 8.19).
 *
 * Built from `conversation_states` timestamps — never from message bodies —
 * so a manager list costs two narrow reads regardless of thread length. The
 * canonical thread opens in the conversation workspace (`/chats?lead=[id]`).
 */
import { chunkedIn } from '@/lib/supabase/chunked-in'
import { leadLabel } from '@/lib/operations/labels'
import { MEETING_OR_LATER_STAGES } from '@/lib/sales/stage-vocabulary'
import { evaluateFollowUpPolicy, followupDueInDays } from '@/lib/conversation/follow-up-policy'
import { resolveConversationIntent, type ConversationIntent } from '@/lib/conversation/intent'
import { ageLabel } from '@/components/operations/ops-primitives'

export type ConversationState = 'waiting_on_rep' | 'waiting_on_prospect' | 'follow_up_due' | 'meeting' | 'closed'

export const CONVERSATION_STATE_LABEL: Record<ConversationState, string> = {
  waiting_on_rep: 'Waiting on rep',
  waiting_on_prospect: 'Waiting on prospect',
  follow_up_due: 'Follow-up due',
  meeting: 'Meeting',
  closed: 'Closed',
}

export const CONVERSATION_VIEWS = [
  { value: 'all', label: 'All' },
  { value: 'waiting_me', label: 'Waiting on rep' },
  { value: 'waiting_them', label: 'Waiting on prospect' },
  { value: 'followups', label: 'Follow-ups' },
  { value: 'meetings', label: 'Meetings' },
  { value: 'closed', label: 'Closed' },
  { value: 'over4h', label: 'Waiting > 4h' },
  { value: 'over12h', label: 'Waiting > 12h' },
] as const

export type ConversationView = (typeof CONVERSATION_VIEWS)[number]['value']

export interface ConversationLeadInput {
  id: string
  contactName: string | null
  company: string | null
  companyKey: string | null
  ownerRepId: string | null
  profileName: string | null
  status: string | null
}

export interface ConversationStateInput {
  stage: string | null
  lastSentAt: string | null
  lastReplyAt: string | null
  nextFollowupAt: string | null
  /** Live count from conversation_states; the snapshot alone can go stale. */
  followupCount?: number | null
  wonAt: string | null
  lostAt: string | null
}

export interface ConversationRow {
  leadId: string
  person: string
  company: string | null
  companyKey: string | null
  ownerRepId: string | null
  ownerName: string | null
  profileName: string | null
  state: ConversationState
  stageLabel: string | null
  lastInboundAt: string | null
  lastOutboundAt: string | null
  waitingOn: 'Rep' | 'Prospect' | null
  /** Hours since the side we are waiting on last moved. null when closed. */
  ageHours: number | null
  /**
   * The scheduled follow-up rendered against the clock, e.g. "Overdue by 2d"
   * or "Due in 3d". null when no follow-up is scheduled. Derived from the same
   * `next_followup_at` the state derivation already reads — not a new source.
   * Optional so existing fixture and fallback rows stay valid.
   */
  followUpLabel?: string | null
  nextAction: string
  href: string
}

const DAY_MS = 1000 * 60 * 60 * 24
const HOUR_MS = 3_600_000

const CLOSED_STATUSES = new Set(['won', 'lost', 'dead', 'no'])
const MEETING_STAGES = new Set<string>(MEETING_OR_LATER_STAGES)

/**
 * A follow-up older than this many days since the last outbound is historical.
 * Presentation threshold, not a policy change: the follow-up cadence itself is
 * `evaluateFollowUpPolicy`. Single-sourced here so the queue, the counts and
 * the drill-down cannot disagree.
 */
export const STALE_FOLLOWUP_DAYS = 14

/** True when a follow-up row's age puts it in the historical backlog. */
export function isStaleFollowUpAge(ageHours: number | null): boolean {
  return (ageHours ?? 0) > STALE_FOLLOWUP_DAYS * 24
}

function hoursSince(iso: string | null, now: number): number | null {
  if (!iso) return null
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return null
  return Math.max(0, Math.floor((now - t) / HOUR_MS))
}

/**
 * Renders a scheduled follow-up against the clock. `next_followup_at` is
 * already fetched and used to derive the conversation state; this only makes
 * the lateness legible instead of dropping it from the projection.
 */
export function followUpWhenLabel(dueIso: string | null, now: number): string | null {
  if (!dueIso) return null
  const due = Date.parse(dueIso)
  if (Number.isNaN(due)) return null
  const diffHours = Math.round((due - now) / 3_600_000)
  if (diffHours <= 0) {
    const over = -diffHours
    if (over < 1) return 'Overdue · due today'
    if (over < 24) return `Overdue by ${over}h`
    return `Overdue by ${Math.floor(over / 24)}d`
  }
  if (diffHours < 1) return 'Due within the hour'
  if (diffHours < 24) return `Due in ${diffHours}h`
  return `Due in ${Math.round(diffHours / 24)}d`
}

/**
 * The canonical client-intent decision for many leads at once — the same
 * `resolveConversationIntent` the send path, the follow-up engine and the
 * recovery queue already use, over each lead's inbound messages oldest first.
 *
 * Read once per loader and passed into `deriveConversationRow`, so the queue
 * presentation cannot disagree with the action boundary. A later genuine
 * question reopens a thread, so only a confirmed negative/deferred state is
 * returned as silent.
 */
export async function loadConversationIntents(
  client: DbClient,
  orgId: string,
  leadIds: readonly string[],
): Promise<Map<string, ConversationIntent>> {
  const out = new Map<string, ConversationIntent>()
  if (leadIds.length === 0) return out
  const wanted = new Set(leadIds)
  // One bounded read for the whole organization rather than one query per lead
  // chunk: the candidate set can be thousands of leads, and only threads with
  // an inbound message can be silent. `resolveConversationIntent` needs every
  // inbound message oldest-first, so rows are ordered in SQL.
  const { data, error } = await client
    .from('messages')
    .select('lead_id, sent_text, sent_at')
    .eq('organization_id', orgId)
    .eq('direction', 'inbound')
    .not('sent_at', 'is', null)
    .order('sent_at', { ascending: true })
    .limit(20000)
  if (error) throw error
  const byLead = new Map<string, string[]>()
  for (const row of (data ?? []) as Array<{ lead_id: string; sent_text: string | null; sent_at: string | null }>) {
    if (!wanted.has(row.lead_id)) continue
    const text = (row.sent_text ?? '').trim()
    if (!text) continue
    const list = byLead.get(row.lead_id) ?? []
    list.push(text)
    byLead.set(row.lead_id, list)
  }
  for (const [leadId, texts] of byLead) out.set(leadId, resolveConversationIntent(texts))
  return out
}

/** Pure. Returns null when there is no conversation yet (nothing sent or received). */
export function deriveConversationRow(
  lead: ConversationLeadInput,
  state: ConversationStateInput | null,
  ownerName: string | null,
  now: number,
  intent?: ConversationIntent | null,
): ConversationRow | null {
  const lastIn = state?.lastReplyAt ?? null
  const lastOut = state?.lastSentAt ?? null
  if (!lastIn && !lastOut) return null

  // A confirmed silent outcome is never an actionable sales follow-up. The
  // authority is the same `resolveConversationIntent` the send path uses: a
  // later genuine question reopens the thread, so only a confirmed state lands
  // here. A decline/opt-out/closure is closed for outreach; a deferral stays
  // visible as "waiting on prospect" — no pitch until the client reopens.
  const silent = intent?.recommendSilence ?? false
  const closed =
    CLOSED_STATUSES.has(lead.status ?? '') ||
    state?.stage === 'won' ||
    state?.stage === 'lost' ||
    Boolean(state?.wonAt || state?.lostAt) ||
    (silent && !intent?.deferred)
  const inboundIsLatest = Boolean(lastIn && (!lastOut || Date.parse(lastIn) > Date.parse(lastOut)))
  let followUpDue = Boolean(
    !inboundIsLatest && state?.nextFollowupAt && Date.parse(state.nextFollowupAt) <= now,
  )
  // The schedule rendered in the UI. Always the live policy's clock, never the
  // stored snapshot: a snapshot written by an older cadence (or before a
  // correction) must not make a 6-day follow-up read as 5 days.
  let followUpSchedule = state?.nextFollowupAt ?? null
  // BUG-46: the stored next_followup_at is a snapshot and can outlive its
  // meaning (e.g. all follow-ups already used, later status changes). Re-decide
  // from the canonical policy using live count + timestamps; a stale "past"
  // snapshot must never resurrect a follow-up with no send behind it.
  if (!inboundIsLatest && state) {
    const policy = evaluateFollowUpPolicy({
      leadStatus: lead.status,
      lastOutboundAt: lastOut,
      lastInboundAt: lastIn,
      followupCount: state.followupCount ?? 0,
      channel: 'linkedin',
      now: new Date(now),
    })
    if (policy.eligible) {
      followUpDue = true
      followUpSchedule = lastOut
        ? new Date(Date.parse(lastOut) + followupDueInDays(state.followupCount ?? 0) * DAY_MS).toISOString()
        : state.nextFollowupAt
    } else if (policy.nextFollowupAt) {
      followUpDue = Date.parse(policy.nextFollowupAt) <= now
      followUpSchedule = policy.nextFollowupAt
    } else {
      followUpDue = false
      followUpSchedule = null
    }
  }

  if (silent) {
    followUpDue = false
    followUpSchedule = null
  }

  let conv: ConversationState
  if (closed) conv = 'closed'
  else if (silent) conv = 'waiting_on_prospect'
  else if (inboundIsLatest) conv = 'waiting_on_rep'
  else if (state?.stage && MEETING_STAGES.has(state.stage)) conv = 'meeting'
  else if (followUpDue) conv = 'follow_up_due'
  else conv = 'waiting_on_prospect'

  const waitingOn = conv === 'closed' ? null : inboundIsLatest ? 'Rep' : 'Prospect'
  const ageHours = conv === 'closed' ? null : hoursSince(inboundIsLatest ? lastIn : lastOut, now)

  const nextAction =
    conv === 'waiting_on_rep'
      ? 'Reply'
      : conv === 'follow_up_due'
        ? 'Send follow-up'
        : conv === 'meeting'
          ? 'Prepare for meeting'
          : conv === 'closed'
            ? 'None'
            : 'Wait for reply'

  return {
    leadId: lead.id,
    person: leadLabel(lead.contactName, null),
    company: lead.company,
    companyKey: lead.companyKey,
    ownerRepId: lead.ownerRepId,
    ownerName,
    profileName: lead.profileName,
    state: conv,
    stageLabel: state?.stage ?? null,
    lastInboundAt: lastIn,
    lastOutboundAt: lastOut,
    waitingOn,
    ageHours,
    followUpLabel: followUpWhenLabel(followUpSchedule, now),
    nextAction,
    href: `/chats?lead=${lead.id}`,
  }
}

/**
 * Why this conversation is in the Inbox, in one canonical sentence. Derived
 * only from the waiting state and its age — never from AI reasoning, and never
 * invented when the state is closed.
 */
export function attentionReason(row: Pick<ConversationRow, 'state' | 'ageHours' | 'followUpLabel'>): string {
  const age = ageLabel(row.ageHours)
  switch (row.state) {
    case 'waiting_on_rep':
      return `Client replied ${age} ago. No reply has been sent since.`
    case 'follow_up_due':
      return row.followUpLabel
        ? `${row.followUpLabel}. Last outbound was ${age} ago.`
        : `Follow-up due. Last outbound was ${age} ago.`
    case 'waiting_on_prospect':
      return `Waiting on the client. Last outbound was ${age} ago.`
    case 'meeting':
      return `Meeting scheduled. Last client message was ${age} ago.`
    case 'closed':
      return 'This conversation is closed. No action needed.'
  }
}

/** Compact queue-row form of the same canonical reason. */
export function attentionShort(row: Pick<ConversationRow, 'state' | 'ageHours' | 'followUpLabel'>): string {
  const age = ageLabel(row.ageHours)
  switch (row.state) {
    case 'waiting_on_rep':
      return `Client replied ${age} ago`
    case 'follow_up_due':
      return row.followUpLabel ?? `Follow-up due · ${age}`
    case 'waiting_on_prospect':
      return `Waiting on client · ${age}`
    case 'meeting':
      return `Meeting · ${age}`
    case 'closed':
      return 'Closed'
  }
}

export function filterConversationRows(rows: readonly ConversationRow[], view: string | null): ConversationRow[] {
  switch (view) {
    case 'waiting_me':
      return rows.filter((r) => r.state === 'waiting_on_rep')
    case 'waiting_them':
      return rows.filter((r) => r.state === 'waiting_on_prospect')
    case 'followups':
      return rows.filter((r) => r.state === 'follow_up_due')
    case 'meetings':
      return rows.filter((r) => r.state === 'meeting')
    case 'closed':
      return rows.filter((r) => r.state === 'closed')
    case 'over4h':
      return rows.filter((r) => r.state === 'waiting_on_rep' && (r.ageHours ?? 0) >= 4)
    case 'over12h':
      return rows.filter((r) => r.state === 'waiting_on_rep' && (r.ageHours ?? 0) >= 12)
    default:
      return [...rows]
  }
}

const STATE_ORDER: Record<ConversationState, number> = {
  waiting_on_rep: 0,
  follow_up_due: 1,
  meeting: 2,
  waiting_on_prospect: 3,
  closed: 4,
}

/** Waiting-on-rep first, oldest wait first within a state. */
export function sortConversationRows(rows: ConversationRow[]): ConversationRow[] {
  return rows.sort((a, b) => {
    const s = STATE_ORDER[a.state] - STATE_ORDER[b.state]
    if (s !== 0) return s
    return (b.ageHours ?? -1) - (a.ageHours ?? -1)
  })
}

export function countConversationViews(rows: readonly ConversationRow[]): Record<ConversationView, number> {
  const out = {} as Record<ConversationView, number>
  for (const v of CONVERSATION_VIEWS) out[v.value] = filterConversationRows(rows, v.value).length
  return out
}

// ─── Loader ──────────────────────────────────────────────────────────────────

export interface ConversationQuery {
  orgId: string
  repIds: string[] | null
  companyKey?: string | null
  profileId?: string | null
  limit?: number
}

const LEAD_CAP = 1500

export interface ConversationStateFallback {
  lastSentAt: string | null
  lastReplyAt: string | null
  lastSentMessageId: string | null
  followupCount: number
}

/**
 * Read fallback for an incomplete `conversation_states` projection.
 *
 * The state writer is best-effort: a message can commit while its row is
 * missing or both timestamps are null, and `deriveConversationRow` then returns
 * null, hiding a real conversation. This derives the same scalar state from the
 * authoritative `messages` table, so the lead stays discoverable. It writes
 * nothing and is only called for leads whose projection is already unusable.
 */
export async function loadConversationStateFallback(
  client: DbClient,
  orgId: string,
  leadIds: readonly string[],
): Promise<Map<string, ConversationStateFallback>> {
  const out = new Map<string, ConversationStateFallback>()
  if (leadIds.length === 0) return out
  const rows = await chunkedIn<{
    lead_id: string
    direction: string | null
    sent_at: string | null
    id: string
    type: string | null
  }>(leadIds, (chunk) =>
    client
      .from('messages')
      .select('lead_id, direction, sent_at, id, type')
      .eq('organization_id', orgId)
      .in('lead_id', chunk)
      .not('sent_at', 'is', null)
      .order('sent_at', { ascending: false })
      .limit(chunk.length * 100),
  )
  for (const row of rows) {
    const current = out.get(row.lead_id) ?? {
      lastSentAt: null,
      lastReplyAt: null,
      lastSentMessageId: null,
      followupCount: 0,
    }
    if (row.direction === 'inbound') {
      if (!current.lastReplyAt) current.lastReplyAt = row.sent_at
    } else {
      if (!current.lastSentAt) {
        current.lastSentAt = row.sent_at
        current.lastSentMessageId = row.id
      }
      if (row.type === 'followup') current.followupCount += 1
    }
    out.set(row.lead_id, current)
  }
  return out
}

export async function loadConversationRows(
  client: DbClient,
  query: ConversationQuery,
  now = Date.now(),
): Promise<ConversationRow[]> {
  if (query.repIds && query.repIds.length === 0) return []
  let leadsQ = client
    .from('leads')
    .select('id, contact_name, company, company_key, owner_rep_id, revenue_identity_id, status')
    .eq('organization_id', query.orgId)
    .eq('archived', false)
    .eq('is_test', false)
    .order('created_at', { ascending: false })
    .limit(LEAD_CAP)
  if (query.repIds) leadsQ = leadsQ.in('owner_rep_id', query.repIds)
  if (query.companyKey) leadsQ = leadsQ.eq('company_key', query.companyKey)
  if (query.profileId) leadsQ = leadsQ.eq('revenue_identity_id', query.profileId)
  const { data: leadRows, error } = await leadsQ
  if (error) throw error
  const leads = (leadRows ?? []) as Array<{
    id: string
    contact_name: string | null
    company: string | null
    company_key: string | null
    owner_rep_id: string | null
    revenue_identity_id: string | null
    status: string | null
  }>
  if (leads.length === 0) return []

  const identityIds = [...new Set(leads.map((l) => l.revenue_identity_id).filter(Boolean))] as string[]
  const ownerIds = [...new Set(leads.map((l) => l.owner_rep_id).filter(Boolean))] as string[]
  const [states, identities, reps] = await Promise.all([
    chunkedIn<{
      lead_id: string
      stage: string | null
      last_sent_at: string | null
      last_reply_at: string | null
      next_followup_at: string | null
      followup_count: number | null
      won_at: string | null
      lost_at: string | null
    }>(leads.map((l) => l.id), (chunk) =>
      client
        .from('conversation_states')
        .select('lead_id, stage, last_sent_at, last_reply_at, next_followup_at, followup_count, won_at, lost_at')
        .eq('organization_id', query.orgId)
        .in('lead_id', chunk),
    ),
    chunkedIn<{ id: string; identity_name: string }>(identityIds, (chunk) =>
      client.from('revenue_identities').select('id, identity_name').eq('organization_id', query.orgId).in('id', chunk),
    ).catch(() => []),
    chunkedIn<{ id: string; name: string }>(ownerIds, (chunk) =>
      client.from('reps').select('id, name').eq('organization_id', query.orgId).in('id', chunk),
    ),
  ])
  const stateByLead = new Map(states.map((s) => [s.lead_id, s]))
  const identityName = new Map(identities.map((i) => [i.id, i.identity_name]))
  const repName = new Map(reps.map((r) => [r.id, r.name]))

  // Only leads whose projection is missing or unusable pay for the fallback
  // read; a healthy row never triggers a second query.
  const fallbackLeadIds = leads
    .filter((lead) => {
      const s = stateByLead.get(lead.id)
      return !s || (!s.last_sent_at && !s.last_reply_at)
    })
    .map((lead) => lead.id)
  const fallbackByLead = await loadConversationStateFallback(client, query.orgId, fallbackLeadIds)
  const intents = await loadConversationIntents(client, query.orgId, leads.map((lead) => lead.id))

  const rows: ConversationRow[] = []
  for (const lead of leads) {
    const s = stateByLead.get(lead.id)
    const fallback = fallbackByLead.get(lead.id)
    const row = deriveConversationRow(
      {
        id: lead.id,
        contactName: lead.contact_name,
        company: lead.company,
        companyKey: lead.company_key,
        ownerRepId: lead.owner_rep_id,
        profileName: lead.revenue_identity_id ? identityName.get(lead.revenue_identity_id) ?? null : null,
        status: lead.status,
      },
      s && (s.last_sent_at || s.last_reply_at)
        ? {
            stage: s.stage,
            lastSentAt: s.last_sent_at,
            lastReplyAt: s.last_reply_at,
            nextFollowupAt: s.next_followup_at,
            followupCount: s.followup_count,
            wonAt: s.won_at,
            lostAt: s.lost_at,
          }
        : fallback
          ? {
              // The projection is unusable; the message timeline is the truth.
              // The stored stage and terminal markers survive; `nextFollowupAt`
              // stays null so the live policy decides cadence.
              stage: s?.stage ?? null,
              lastSentAt: fallback.lastSentAt,
              lastReplyAt: fallback.lastReplyAt,
              nextFollowupAt: null,
              followupCount: fallback.followupCount,
              wonAt: s?.won_at ?? null,
              lostAt: s?.lost_at ?? null,
            }
          : null,
      lead.owner_rep_id ? repName.get(lead.owner_rep_id) ?? null : null,
      now,
      intents.get(lead.id),
    )
    if (row) rows.push(row)
  }
  return sortConversationRows(rows).slice(0, Math.min(query.limit ?? 300, 500))
}
