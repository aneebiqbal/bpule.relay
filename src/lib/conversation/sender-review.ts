/**
 * Sender identity review — the rep-facing workflow behind the trust strip.
 *
 * Three manual decisions, all audited in `sender_confirmations`:
 *   - CONFIRMED_PARTICIPANT: this inbound message is from the lead's contact.
 *   - CORRECTED_ATTRIBUTION: the recorded sender profile/account was wrong.
 *   - MARKED_UNRESOLVED: the identity conflict is acknowledged, not resolved.
 *
 * A manual decision is never a provider receipt. It is recorded as
 * `evidenceSource: 'manual_confirmation'` and the provenance resolver labels it
 * accordingly, so a human assertion can never be mistaken for provider proof.
 */
import type { AuthContext } from '@/lib/auth/organization'
import type { DbClient } from '@/lib/db/types'
import type { LeadDetail, LeadReadScope } from '@/lib/store/types'
import type { Profile } from '@/lib/domain/types'
import { resolveMessageProvenance, type MessageProvenance } from '@/lib/sales/sender-provenance'

export type SenderConfirmationAction =
  | 'CONFIRMED_PARTICIPANT'
  | 'CORRECTED_ATTRIBUTION'
  | 'MARKED_UNRESOLVED'

/**
 * The store surface this workflow needs. `ScoutStore` satisfies it; the narrow
 * shape keeps the service unit-testable without a database.
 */
export interface SenderReviewStore {
  getSupabaseClient(): DbClient
  getLead(id: string, scope?: LeadReadScope | null): Promise<LeadDetail | null>
  listAllProfiles?(): Promise<Profile[]>
  listAllReps?(): Promise<Array<{ id: string; name: string }>>
}

export interface SenderConfirmationRow {
  id: string
  messageId: string
  leadId: string
  action: SenderConfirmationAction
  actorRepId: string
  actorName: string | null
  evidence: Record<string, unknown>
  note: string | null
  createdAt: string
}

export interface SenderReviewMessage {
  id: string
  direction: 'inbound' | 'outbound'
  type: string
  sentText: string | null
  sentAt: string | null
  threadStatus: string | null
  senderAttributionStatus: string | null
  senderProfileId: string | null
  revenueIdentityId: string | null
  senderConfirmedAt: string | null
  senderConfirmedBy: string | null
  provenance: MessageProvenance
  evidence: {
    profile: { id: string; name: string; platform: string; repId: string } | null
    account: { id: string; label: string; channel: string } | null
    leadContact: { name: string | null; title: string | null; url: string | null; company: string | null }
    conflicts: string[]
  }
  confirmations: SenderConfirmationRow[]
}

export interface SenderReviewData {
  lead: {
    id: string
    company: string | null
    contactName: string | null
    contactTitle: string | null
    url: string | null
    ownerRepId: string | null
  }
  messages: SenderReviewMessage[]
  unverifiedCount: number
  profiles: Array<{ id: string; name: string; platform: string; repId: string }>
  confirmations: SenderConfirmationRow[]
}

export interface SenderReviewResult {
  ok: boolean
  status?: number
  error?: string
  idempotent?: boolean
  messageId?: string
}

/**
 * Read authority for sender review: the lead's owner, or a manager/admin.
 * Tenant scope is enforced by `getLead` (organization boundary) and by the
 * explicit `organization_id` filter on every query below.
 */
export async function authorizeSenderReview(
  store: SenderReviewStore,
  leadId: string,
  actor: AuthContext,
): Promise<LeadDetail | null> {
  const privileged = actor.isOwner || actor.isAdmin || actor.isManager
  const scope: LeadReadScope = privileged
    ? { repIds: null, identityIds: null }
    : { repIds: [actor.repId], identityIds: null }
  let lead: LeadDetail | null
  try {
    lead = await store.getLead(leadId, scope)
  } catch {
    return null
  }
  if (!lead) return null
  const isOwner = lead.ownerRepId === actor.repId
  if (!isOwner && !privileged) return null
  return lead
}

interface RawMessage {
  id: string
  lead_id: string
  direction: string | null
  type: string | null
  sent_text: string | null
  sent_at: string | null
  thread_status: string | null
  sender_attribution_status: string | null
  sender_profile_id: string | null
  revenue_identity_id: string | null
  rep_id: string | null
  sender_confirmed_at: string | null
  sender_confirmed_by: string | null
}

async function loadReviewMessage(
  client: DbClient,
  actor: AuthContext,
  leadId: string,
  messageId: string,
): Promise<RawMessage | null> {
  const { data, error } = await client
    .from('messages')
    .select('*')
    .eq('id', messageId)
    .eq('lead_id', leadId)
    .eq('organization_id', actor.orgId)
    .maybeSingle()
  if (error) throw error
  return (data as RawMessage | null) ?? null
}

/** Thread messages with resolved provenance, evidence and the audit history. */
export async function loadSenderReview(
  store: SenderReviewStore,
  leadId: string,
  actor: AuthContext,
): Promise<SenderReviewData | null> {
  const lead = await authorizeSenderReview(store, leadId, actor)
  if (!lead) return null
  const client = store.getSupabaseClient()

  const [messageResult, confirmationResult, profileRows, repRows, identityResult] = await Promise.all([
    client
      .from('messages')
      .select('*')
      .eq('lead_id', leadId)
      .eq('organization_id', actor.orgId)
      .order('created_at', { ascending: true }),
    client
      .from('sender_confirmations')
      .select('*')
      .eq('lead_id', leadId)
      .eq('organization_id', actor.orgId)
      .order('created_at', { ascending: false }),
    store.listAllProfiles?.().catch(() => [] as Profile[]) ?? Promise.resolve([] as Profile[]),
    store.listAllReps?.().catch(() => [] as Array<{ id: string; name: string }>) ?? Promise.resolve([]),
    (async () => {
      try {
        return await client
          .from('revenue_identities')
          .select('id, identity_name, channel')
          .eq('organization_id', actor.orgId)
      } catch {
        return { data: [], error: null }
      }
    })(),
  ])
  if (messageResult.error) throw messageResult.error
  if (confirmationResult.error) throw confirmationResult.error

  // The thread is the sent conversation; unsent drafts are not reviewable turns.
  const messages = ((messageResult.data ?? []) as RawMessage[]).filter((m) => m.sent_at !== null)
  const confirmationRows = (confirmationResult.data ?? []) as Array<Record<string, unknown>>
  const identities = ((identityResult as { data?: Array<Record<string, unknown>> }).data ?? [])
  const reps = await repRows
  const profiles = await profileRows

  const repName = new Map(reps.map((r) => [r.id, r.name]))
  const confirmations: SenderConfirmationRow[] = confirmationRows.map((row) => ({
    id: String(row.id),
    messageId: String(row.message_id),
    leadId: String(row.lead_id),
    action: row.action as SenderConfirmationAction,
    actorRepId: String(row.actor_rep_id),
    actorName: repName.get(String(row.actor_rep_id)) ?? null,
    evidence: (row.evidence as Record<string, unknown>) ?? {},
    note: (row.note as string | null) ?? null,
    createdAt: String(row.created_at),
  }))

  const byMessage = new Map<string, SenderConfirmationRow[]>()
  for (const confirmation of confirmations) {
    const list = byMessage.get(confirmation.messageId) ?? []
    list.push(confirmation)
    byMessage.set(confirmation.messageId, list)
  }

  const profileName = new Map(profiles.map((p) => [p.id, p.displayName ?? p.fullName ?? p.label ?? p.id]))
  const identityName = new Map(identities.map((i) => [String(i.id), String(i.identity_name)]))
  const identityChannel = new Map(identities.map((i) => [String(i.id), String(i.channel)]))

  const ctx = {
    profiles: profiles.map((p) => ({
      id: p.id,
      repId: p.repId,
      platform: p.platform,
      displayName: p.displayName,
      fullName: p.fullName,
      label: p.label,
    })),
    reps,
    identities: identities.map((i) => ({
      id: String(i.id),
      identityName: String(i.identity_name),
      channel: String(i.channel),
    })),
  }

  const leadContact = {
    name: lead.contactName ?? null,
    title: lead.contactTitle ?? null,
    url: lead.url ?? null,
    company: lead.company ?? null,
  }

  const reviewed: SenderReviewMessage[] = messages.map((message) => {
    const provenance = resolveMessageProvenance(
      {
        id: message.id,
        direction: (message.direction === 'inbound' ? 'inbound' : 'outbound') as 'inbound' | 'outbound',
        leadId: message.lead_id,
        sentAt: message.sent_at,
        senderProfileId: message.sender_profile_id,
        revenueIdentityId: message.revenue_identity_id,
        senderAttributionStatus: message.sender_attribution_status as 'KNOWN' | 'UNKNOWN' | null,
        threadStatus: message.thread_status as 'UNVERIFIED' | 'VERIFIED' | 'DISMISSED' | null,
        // The message row carries the acting rep; passing null hid the actor
        // in admin sender review even though the data was present.
        repId: message.rep_id ?? null,
        senderConfirmedAt: message.sender_confirmed_at,
        senderConfirmedBy: message.sender_confirmed_by,
      },
      ctx,
    )
    return {
      id: message.id,
      direction: message.direction === 'inbound' ? 'inbound' : 'outbound',
      type: message.type ?? 'dm',
      sentText: message.sent_text,
      sentAt: message.sent_at,
      threadStatus: message.thread_status,
      senderAttributionStatus: message.sender_attribution_status,
      senderProfileId: message.sender_profile_id,
      revenueIdentityId: message.revenue_identity_id,
      senderConfirmedAt: message.sender_confirmed_at,
      senderConfirmedBy: message.sender_confirmed_by,
      provenance,
      evidence: {
        profile: message.sender_profile_id
          ? {
              id: message.sender_profile_id,
              name: profileName.get(message.sender_profile_id) ?? 'Unknown profile',
              platform: ctx.profiles.find((p) => p.id === message.sender_profile_id)?.platform ?? 'unknown',
              repId: ctx.profiles.find((p) => p.id === message.sender_profile_id)?.repId ?? '',
            }
          : null,
        account: message.revenue_identity_id
          ? {
              id: message.revenue_identity_id,
              label: identityName.get(message.revenue_identity_id) ?? 'Unknown account',
              channel: identityChannel.get(message.revenue_identity_id) ?? 'unknown',
            }
          : null,
        leadContact,
        conflicts: provenance.conflicts,
      },
      confirmations: byMessage.get(message.id) ?? [],
    }
  })

  return {
    lead: {
      id: lead.id,
      company: lead.company ?? null,
      contactName: lead.contactName ?? null,
      contactTitle: lead.contactTitle ?? null,
      url: lead.url ?? null,
      ownerRepId: lead.ownerRepId ?? null,
    },
    messages: reviewed,
    unverifiedCount: reviewed.filter((m) => m.direction === 'inbound' && m.threadStatus === 'UNVERIFIED').length,
    profiles: profiles.map((p) => ({
      id: p.id,
      name: p.displayName ?? p.fullName ?? p.label ?? p.id,
      platform: p.platform,
      repId: p.repId,
    })),
    confirmations,
  }
}

/**
 * Confirm the participant on an inbound message. Idempotent: the first
 * confirmation writes the audit row and sets VERIFIED; a repeat is a no-op.
 */
export async function confirmSenderParticipant(
  store: SenderReviewStore,
  leadId: string,
  messageId: string,
  actor: AuthContext,
  note?: string | null,
): Promise<SenderReviewResult> {
  const lead = await authorizeSenderReview(store, leadId, actor)
  if (!lead) return { ok: false, status: 404, error: 'Lead not found.' }
  const client = store.getSupabaseClient()
  const message = await loadReviewMessage(client, actor, leadId, messageId)
  if (!message) return { ok: false, status: 404, error: 'Message not found.' }
  if (message.direction !== 'inbound') {
    return { ok: false, status: 400, error: 'Only an inbound message has a participant to confirm.' }
  }

  // A provider/thread verification already stands: a manual confirm would
  // overwrite the stronger evidence label, so it is a no-op.
  if (message.thread_status === 'VERIFIED' && !message.sender_confirmed_at) {
    return { ok: true, idempotent: true, messageId }
  }

  const { data: existing } = await client
    .from('sender_confirmations')
    .select('id')
    .eq('organization_id', actor.orgId)
    .eq('message_id', messageId)
    .eq('action', 'CONFIRMED_PARTICIPANT')
    .maybeSingle()

  const trimmedNote = normalizedNote(note)
  const idempotent = Boolean(existing) || Boolean(message.sender_confirmed_at)
  if (!idempotent) {
    const evidence = {
      source: 'manual_confirmation',
      basis: 'participant',
      previousThreadStatus: message.thread_status,
      note: trimmedNote,
    }
    const { error } = await client.from('sender_confirmations').insert({
      organization_id: actor.orgId,
      message_id: messageId,
      lead_id: leadId,
      action: 'CONFIRMED_PARTICIPANT',
      actor_rep_id: actor.repId,
      evidence,
      note: trimmedNote,
    })
    if (error) throw error
  }

  const now = new Date().toISOString()
  const { error } = await client
    .from('messages')
    .update({
      thread_status: 'VERIFIED',
      sender_confirmed_at: message.sender_confirmed_at ?? now,
      sender_confirmed_by: message.sender_confirmed_by ?? actor.repId,
    })
    .eq('id', messageId)
    .eq('lead_id', leadId)
    .eq('organization_id', actor.orgId)
  if (error) throw error

  return { ok: true, idempotent, messageId }
}

/**
 * Correct a recorded sender attribution. The audit stores the before/after
 * values; the message is marked as manually corrected, never provider-verified.
 */
export async function correctSenderAttribution(
  store: SenderReviewStore,
  leadId: string,
  messageId: string,
  actor: AuthContext,
  correction: { senderProfileId?: string | null; revenueIdentityId?: string | null; note?: string | null },
): Promise<SenderReviewResult> {
  const lead = await authorizeSenderReview(store, leadId, actor)
  if (!lead) return { ok: false, status: 404, error: 'Lead not found.' }
  const client = store.getSupabaseClient()
  const message = await loadReviewMessage(client, actor, leadId, messageId)
  if (!message) return { ok: false, status: 404, error: 'Message not found.' }

  const nextProfileId = correction.senderProfileId !== undefined ? correction.senderProfileId : message.sender_profile_id
  const nextIdentityId = correction.revenueIdentityId !== undefined ? correction.revenueIdentityId : message.revenue_identity_id

  if (nextProfileId) {
    const { data: profile, error } = await client
      .from('profiles')
      .select('id')
      .eq('id', nextProfileId)
      .eq('organization_id', actor.orgId)
      .maybeSingle()
    if (error) throw error
    if (!profile) return { ok: false, status: 400, error: 'Unknown sender profile.' }
  }

  const from = {
    senderProfileId: message.sender_profile_id ?? null,
    revenueIdentityId: message.revenue_identity_id ?? null,
    senderAttributionStatus: message.sender_attribution_status ?? null,
  }
  const to = {
    senderProfileId: nextProfileId ?? null,
    revenueIdentityId: nextIdentityId ?? null,
    senderAttributionStatus: nextProfileId ? 'KNOWN' : 'UNKNOWN',
  }
  const trimmedNote = normalizedNote(correction.note)

  const { error: auditError } = await client.from('sender_confirmations').insert({
    organization_id: actor.orgId,
    message_id: messageId,
    lead_id: leadId,
    action: 'CORRECTED_ATTRIBUTION',
    actor_rep_id: actor.repId,
    evidence: { source: 'manual_confirmation', basis: 'attribution', from, to, note: trimmedNote },
    note: trimmedNote,
  })
  if (auditError) throw auditError

  const now = new Date().toISOString()
  const { error } = await client
    .from('messages')
    .update({
      sender_profile_id: to.senderProfileId,
      revenue_identity_id: to.revenueIdentityId,
      sender_attribution_status: to.senderAttributionStatus,
      sender_confirmed_at: message.sender_confirmed_at ?? now,
      sender_confirmed_by: message.sender_confirmed_by ?? actor.repId,
    })
    .eq('id', messageId)
    .eq('lead_id', leadId)
    .eq('organization_id', actor.orgId)
  if (error) throw error

  return { ok: true, messageId }
}

/**
 * Mark an identity conflict as unresolved. The thread goes back to UNVERIFIED
 * and any manual confirmation is cleared; the audit row preserves the decision.
 */
export async function markSenderUnresolved(
  store: SenderReviewStore,
  leadId: string,
  messageId: string,
  actor: AuthContext,
  note?: string | null,
): Promise<SenderReviewResult> {
  const lead = await authorizeSenderReview(store, leadId, actor)
  if (!lead) return { ok: false, status: 404, error: 'Lead not found.' }
  const client = store.getSupabaseClient()
  const message = await loadReviewMessage(client, actor, leadId, messageId)
  if (!message) return { ok: false, status: 404, error: 'Message not found.' }

  const trimmedNote = normalizedNote(note)
  const { error: auditError } = await client.from('sender_confirmations').insert({
    organization_id: actor.orgId,
    message_id: messageId,
    lead_id: leadId,
    action: 'MARKED_UNRESOLVED',
    actor_rep_id: actor.repId,
    evidence: {
      source: 'manual_confirmation',
      basis: 'unresolved',
      previousThreadStatus: message.thread_status,
      note: trimmedNote,
    },
    note: trimmedNote,
  })
  if (auditError) throw auditError

  const { error } = await client
    .from('messages')
    .update({
      thread_status: 'UNVERIFIED',
      sender_confirmed_at: null,
      sender_confirmed_by: null,
    })
    .eq('id', messageId)
    .eq('lead_id', leadId)
    .eq('organization_id', actor.orgId)
  if (error) throw error

  return { ok: true, messageId }
}

function normalizedNote(value?: string | null): string | null {
  const trimmed = value?.trim()
  return trimmed ? trimmed.slice(0, 1000) : null
}
