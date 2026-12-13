import type { ConversationState } from '@/lib/domain/types'
import type { ScoutStore } from '@/lib/store/types'

/**
 * Forward-path conversation guard.
 *
 * `conversation_states` is a projection of `messages`, written best-effort.
 * Every writer swallows its own failure so a send is never blocked, which means
 * a message can commit while its state row is missing or has null timestamps.
 * `deriveConversationRow` returns null for such a row, so the lead silently
 * vanishes from `/chats`, Rep 360, Accounts and every stage report.
 *
 * This module is the second, canonical attempt: after a message is persisted,
 * guarantee the projection is usable. It never changes `leads.status`, never
 * clears a terminal marker, and never demotes a stage a human or the AI set.
 */

export interface ForwardPathMessage {
  id?: string | null
  direction: 'inbound' | 'outbound'
  /** The message's own `sent_at`. A message without one cannot make a row usable. */
  sentAt?: string | null
  type?: string | null
}

export type ForwardPathStatePatch = Pick<
  ConversationState,
  'stage' | 'lastSentAt' | 'lastReplyAt' | 'lastSentMessageId' | 'followupCount'
>

const TERMINAL_LEAD_STATUSES: ReadonlySet<string> = new Set(['won', 'lost', 'dead', 'no'])

/** A projection is usable only when at least one side's timestamp is present. */
export function isUsableConversationState(
  state: Pick<ConversationState, 'lastSentAt' | 'lastReplyAt'> | null | undefined,
): boolean {
  return Boolean(state?.lastSentAt || state?.lastReplyAt)
}

/** A terminal lead is never reconstructed into a live conversation. */
export function isTerminalConversation(
  leadStatus: string | null | undefined,
  state?: Pick<ConversationState, 'wonAt' | 'lostAt'> | null,
): boolean {
  if (leadStatus != null && TERMINAL_LEAD_STATUSES.has(leadStatus)) return true
  return Boolean(state?.wonAt || state?.lostAt)
}

/**
 * The state patch that guarantees a freshly persisted message leaves a usable
 * projection. Pure: the caller decides whether to write it.
 *
 * Returns null when the message cannot make the row usable (no `sent_at`) or
 * when the conversation is terminal. Existing timestamps, stage and follow-up
 * count are preserved; only the side the message belongs to moves forward.
 */
export function conversationStateAfterMessage(
  existing: Pick<
    ConversationState,
    'stage' | 'lastSentAt' | 'lastReplyAt' | 'lastSentMessageId' | 'followupCount' | 'wonAt' | 'lostAt'
  > | null,
  message: ForwardPathMessage,
  leadStatus?: string | null,
): ForwardPathStatePatch | null {
  if (!message.sentAt) return null
  if (isTerminalConversation(leadStatus, existing)) return null

  const outbound = message.direction === 'outbound'
  const patch: ForwardPathStatePatch = {
    stage: existing?.stage ?? (outbound ? 'contacted' : 'replied'),
    lastSentAt: outbound ? message.sentAt : (existing?.lastSentAt ?? null),
    lastReplyAt: outbound ? (existing?.lastReplyAt ?? null) : message.sentAt,
    lastSentMessageId: outbound ? (message.id ?? existing?.lastSentMessageId ?? null) : (existing?.lastSentMessageId ?? null),
    followupCount: existing?.followupCount ?? 0,
  }
  // A follow-up send is the one message type that carries a count. The store's
  // own writer increments it; the guard must not leave it behind.
  if (outbound && message.type === 'followup') patch.followupCount += 1
  return patch
}

/**
 * Canonical second write after a message is persisted. Reads the projection and,
 * only when it is unusable, writes the derived patch. Idempotent: a healthy row
 * is returned untouched, so calling it on every send costs one narrow read.
 *
 * Best-effort by design — a failure here must never fail the send. The read
 * fallback in `loadConversationRows` is the safety net when even this write
 * fails.
 */
export async function ensureUsableConversationState(
  store: ScoutStore,
  leadId: string,
  message: ForwardPathMessage,
  leadStatus?: string | null,
): Promise<ConversationState | null> {
  const existing = await store.getConversationState(leadId).catch(() => null)
  if (isUsableConversationState(existing)) return existing ?? null
  const patch = conversationStateAfterMessage(existing, message, leadStatus)
  if (!patch) return existing ?? null
  return store.upsertConversationState({ leadId, ...patch }).catch(() => existing ?? null)
}
