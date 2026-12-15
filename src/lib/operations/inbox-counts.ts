import type { DbClient } from '@/lib/db/types'
import { loadChatQueue } from './chat-queue'
import { deriveConversationRow, isStaleFollowUpAge, loadConversationIntents, loadConversationStateFallback, STALE_FOLLOWUP_DAYS } from './conversations'
export { STALE_FOLLOWUP_DAYS }
import { isCoverageActiveOn } from '@/lib/coverage/access'
import { chunkedIn } from '@/lib/supabase/chunked-in'

/**
 * The canonical Inbox counts for one rep.
 *
 * Rep Home and `/chats` read this same authority over the rep's executable
 * profiles (primary assignments plus active coverage), so a visible count
 * always equals the number of rows in its destination filter.
 */
export interface InboxCounts {
  needsReply: number
  waitingOnClient: number
  followups: number
  all: number
  /**
   * Follow-ups whose last outbound is older than `STALE_FOLLOWUP_DAYS`.
   * Reported separately so a historical backlog is never presented as work
   * that is actionable today. 0 when the caller does not request the split.
   */
  staleFollowups: number
}


export async function getInboxCountsForRep(
  client: DbClient,
  input: {
    orgId: string
    repId: string
    executableIdentities?: ReadonlyArray<{ id: string; profileId?: string | null }>
    coveredIdentityIds?: readonly string[]
  },
  now = Date.now(),
): Promise<InboxCounts> {
  const queue = await loadChatQueue(
    client,
    {
      orgId: input.orgId,
      repIds: [input.repId],
      executableIdentities: input.executableIdentities,
      coveredIdentityIds: input.coveredIdentityIds,
      view: 'all',
      managerViews: false,
      limit: 1,
      countOnly: true,
    },
    now,
  )
  return {
    needsReply: queue.counts.waiting_me ?? 0,
    waitingOnClient: queue.counts.waiting_them ?? 0,
    followups: queue.counts.followups ?? 0,
    all: queue.counts.all ?? 0,
    staleFollowups: queue.staleFollowups,
  }
}

/**
 * Batched canonical counts for many reps — the Team surfaces' one authority.
 *
 * Same semantic authority as `loadChatQueue` (`deriveConversationRow`), but the
 * leads, conversation states and coverage are read in a handful of batched
 * queries instead of one `loadChatQueue` per rep. No second predicate.
 */
export async function getInboxCountsForRepIds(
  client: DbClient,
  input: { orgId: string; repIds: string[]; businessDate: string; now?: number; recoverStates?: boolean },
): Promise<Map<string, InboxCounts>> {
  const nowMs = input.now ?? Date.now()
  const repIdSet = new Set(input.repIds)
  const empty = (): InboxCounts => ({ needsReply: 0, waitingOnClient: 0, followups: 0, all: 0, staleFollowups: 0 })
  const counts = new Map<string, InboxCounts>()
  for (const repId of input.repIds) counts.set(repId, empty())
  if (input.repIds.length === 0) return counts

  // Same candidate set as loadChatQueue: open, non-test leads.
  const { data: leads, error } = await client
    .from('leads')
    .select('id, owner_rep_id, revenue_identity_id, status')
    .eq('organization_id', input.orgId)
    .eq('archived', false)
    .eq('is_test', false)
    .limit(1500)
  if (error) throw error

  // Same canonical intent decision as `/chats`, so the batched Team counts and
  // the per-rep Inbox can never disagree about a declined/deferred thread.
  const intents = await loadConversationIntents(client, input.orgId, (leads ?? []).map((lead) => lead.id as string))

  const stateRows = await chunkedIn<{
    lead_id: string
    stage: string | null
    last_sent_at: string | null
    last_reply_at: string | null
    next_followup_at: string | null
    followup_count: number | null
    won_at: string | null
    lost_at: string | null
  }>(
    (leads ?? []).map((lead) => lead.id as string),
    (chunk) =>
      client
        .from('conversation_states')
        .select('lead_id, stage, last_sent_at, last_reply_at, next_followup_at, followup_count, won_at, lost_at')
        .eq('organization_id', input.orgId)
        .in('lead_id', chunk),
  )
  const stateBy = new Map(stateRows.map((row) => [row.lead_id, row]))

  // Same recovery as `loadChatQueue`: a real conversation with a missing or
  // unusable projection row is still visible. Without this the batched Team
  // authority undercounted real follow-ups against `/chats`.
  let fallback: Map<string, { lastSentAt: string | null; lastReplyAt: string | null; followupCount: number }> | null = null
  if (input.recoverStates) {
    const unusable = (leads ?? [])
      .filter((lead) => {
        const row = stateBy.get(lead.id as string)
        return !row || (row.last_sent_at == null && row.last_reply_at == null)
      })
      .map((lead) => lead.id as string)
    fallback = await loadConversationStateFallback(client, input.orgId, unusable)
  }

  // Active, non-expired coverage for these reps.
  const { data: coverageRows } = await client
    .from('coverage_assignments')
    .select('profile_id, covering_rep_id, effective_from, effective_until')
    .eq('organization_id', input.orgId)
    .eq('status', 'ACTIVE')
    .in('covering_rep_id', input.repIds)
    .limit(500)
  const activeCoverage = (coverageRows ?? []).filter((row) =>
    isCoverageActiveOn(
      { effectiveFrom: row.effective_from as string, effectiveUntil: (row.effective_until as string | null) ?? null },
      input.businessDate,
    ),
  )
  const coveringRepByProfile = new Map(activeCoverage.map((row) => [row.profile_id as string, row.covering_rep_id as string]))
  const coveredProfileIds = new Set(coveringRepByProfile.keys())

  const { data: identityRows } = coveredProfileIds.size
    ? await client
        .from('revenue_identities')
        .select('id, profile_id')
        .eq('organization_id', input.orgId)
        .eq('status', 'active')
        .in('profile_id', [...coveredProfileIds])
        .limit(500)
    : { data: [] as Array<{ id: string; profile_id: string | null }> }
  const coveringRepByIdentity = new Map<string, string>()
  for (const identity of identityRows ?? []) {
    if (!identity.profile_id) continue
    const repId = coveringRepByProfile.get(identity.profile_id)
    if (repId) coveringRepByIdentity.set(identity.id as string, repId)
  }

  for (const lead of leads ?? []) {
    const state = stateBy.get(lead.id as string)
    const recovered = !state || (state.last_sent_at == null && state.last_reply_at == null)
    const fb = recovered && fallback ? fallback.get(lead.id as string) : undefined
    const lastSentAt = fb?.lastSentAt ?? state?.last_sent_at ?? null
    const lastReplyAt = fb?.lastReplyAt ?? state?.last_reply_at ?? null
    const followupCount = fb?.followupCount ?? state?.followup_count ?? 0
    const derived = deriveConversationRow(
      {
        id: lead.id as string,
        contactName: null,
        company: null,
        companyKey: null,
        ownerRepId: lead.owner_rep_id as string | null,
        profileName: null,
        status: lead.status as string | null,
      },
      {
        stage: state?.stage ?? null,
        lastSentAt,
        lastReplyAt,
        nextFollowupAt: state?.next_followup_at ?? null,
        followupCount,
        wonAt: state?.won_at ?? null,
        lostAt: state?.lost_at ?? null,
      },
      null,
      nowMs,
      intents.get(lead.id as string),
    )
    if (!derived) continue

    const viewers = new Set<string>()
    if (lead.owner_rep_id && repIdSet.has(lead.owner_rep_id as string)) viewers.add(lead.owner_rep_id as string)
    if (lead.revenue_identity_id) {
      const coveringRepId = coveringRepByIdentity.get(lead.revenue_identity_id as string)
      if (coveringRepId && repIdSet.has(coveringRepId)) viewers.add(coveringRepId)
    }
    if (viewers.size === 0) continue

    // Same hour-floor boundary as `loadChatQueue`'s staleness, so the batched
    // Team authority and the per-rep Inbox cannot differ by one row.
    const ageHours = lastSentAt
      ? Math.max(0, Math.floor((nowMs - Date.parse(lastSentAt)) / 3_600_000))
      : null
    const stale = derived.state === 'follow_up_due' && isStaleFollowUpAge(ageHours)
    for (const repId of viewers) {
      const entry = counts.get(repId) ?? empty()
      if (derived.state === 'waiting_on_rep') entry.needsReply += 1
      else if (derived.state === 'waiting_on_prospect' || derived.state === 'meeting') entry.waitingOnClient += 1
      else if (derived.state === 'follow_up_due') {
        entry.followups += 1
        if (stale) entry.staleFollowups += 1
      }
      if (derived.state !== 'closed') entry.all += 1
      counts.set(repId, entry)
    }
  }

  return counts
}

export interface InboxCommitmentRow {
  leadId: string
  company: string
  repId: string | null
  repName: string | null
  lastSentAt: string | null
  /** Canonical follow-up label, e.g. "Overdue by 5d". */
  followUpLabel: string | null
  ageDays: number | null
  stale: boolean
  href: string
}

/**
 * Drill-down rows behind the follow-up count. Same predicate and recovery as
 * `getInboxCountsForRepIds`; this is the record reader for that metric, not a
 * second authority. Bounded and capped.
 */
export interface InboxCommitmentScope {
  repId: string
  repName: string
  executableIdentities: ReadonlyArray<{ id: string; profileId?: string | null }>
  coveredIdentityIds: readonly string[]
}

/**
 * Drill-down rows behind the follow-up count. Reads the same canonical
 * `loadChatQueue` authority as `getInboxCountsForRep`, so the drawer can never
 * disagree with the metric. Bounded and capped.
 */
export async function getInboxCommitmentRows(
  client: DbClient,
  input: { orgId: string; scopes: InboxCommitmentScope[]; now?: number; limit?: number },
): Promise<{ rows: InboxCommitmentRow[]; total: number; stale: number }> {
  const nowMs = input.now ?? Date.now()
  const limit = Math.min(Math.max(input.limit ?? 100, 1), 300)
  const rows: InboxCommitmentRow[] = []
  // Staleness is summed from each scope's full follow-up population, not the
  // capped page: a rep with more follow-ups than the page size would otherwise
  // have its unfetched backlog subtracted into "recently due".
  let staleTotal = 0
  let totalTotal = 0
  for (const scope of input.scopes) {
    const queue = await loadChatQueue(
      client,
      {
        orgId: input.orgId,
        repIds: [scope.repId],
        executableIdentities: scope.executableIdentities,
        coveredIdentityIds: scope.coveredIdentityIds,
        view: 'followups',
        managerViews: false,
        limit: 1000,
      },
      nowMs,
    )
    staleTotal += queue.staleFollowups
    totalTotal += queue.total
    for (const row of queue.rows) {
      const ageDays = row.ageHours != null ? Math.floor(row.ageHours / 24) : null
      rows.push({
        leadId: row.leadId,
        company: row.company ?? row.person ?? 'Untitled company',
        repId: scope.repId,
        repName: scope.repName,
        lastSentAt: row.lastOutboundAt ?? null,
        followUpLabel: row.followUpLabel ?? null,
        ageDays,
        stale: isStaleFollowUpAge(row.ageHours),
        href: row.href,
      })
    }
  }
  rows.sort((a, b) => (b.ageDays ?? 0) - (a.ageDays ?? 0))
  return { rows: rows.slice(0, limit), total: totalTotal, stale: staleTotal }
}

/**
 * The canonical Inbox counts for the whole organization — Admin Home's
 * org-wide "Replies waiting". Same authority and predicates as the Rep Home
 * counts, with `repIds: null` so the scope is the organization, never one
 * rep's executable set.
 */
export async function getInboxCountsForOrg(
  client: DbClient,
  input: { orgId: string },
  now = Date.now(),
): Promise<InboxCounts> {
  const queue = await loadChatQueue(
    client,
    {
      orgId: input.orgId,
      repIds: null,
      view: 'all',
      managerViews: false,
      limit: 1,
      countOnly: true,
    },
    now,
  )
  return {
    needsReply: queue.counts.waiting_me ?? 0,
    waitingOnClient: queue.counts.waiting_them ?? 0,
    followups: queue.counts.followups ?? 0,
    all: queue.counts.all ?? 0,
    staleFollowups: queue.staleFollowups,
  }
}
