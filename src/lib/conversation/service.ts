import { displayContactName } from '@/lib/prospect/paste-normalize'
import type { LeadDetail, LeadReadScope, ScoutStore } from '@/lib/store/types'
import type { MessageType } from '@/lib/domain/types'
import { deriveNextLeadAction, type LeadActionResult } from '@/lib/relay/lead-state-machine'
import { computeEditDelta, classifySendDisposition, inferFeedbackReasons } from '@/lib/relay/edit-learning'
import type { ComposeIntent, ComposerDraft, ConversationMemory, ConversationTurn } from './types'
import { awaitingOurReply, buildThread } from './thread'
import { refreshMemory } from './memory'
import { composeMessage, loadComposeContext, claimableText, assessMessageQuality, type ComposeInput, type ComposeResult } from './composer'
import { DEAL_STAGE_LABEL } from './stage'
import { isExplicitOptOut } from '@/lib/sales/relationship-intelligence'
import { resolveConversationIntent } from '@/lib/conversation/intent'
import type { Profile, ProofItem } from '@/lib/domain/types'
import type { MessageClassification } from './composer'
import { notifyForEvent } from '@/lib/notifications/deliver'
import { resolveRecipientIdentity } from '@/lib/identity/contract'
import { validateRecipientGreeting } from '@/lib/identity/greeting'
import { classifyContactName, type ContactNameAudit } from '@/lib/identity/audit'
import { detectIdentityCorrection, type IdentityCorrectionProposal } from '@/lib/identity/correction'
import { conversationStateAfterMessage, ensureUsableConversationState, isUsableConversationState } from './forward-path'

export interface SentMessageAssessment {
  classification: MessageClassification
  blocked: boolean
  reasons: string[]
}

/**
 * Re-run the fabrication gate on the text a rep is about to log. The compose
 * step already blocks its own drafts; this is the enforcement point on the
 * send path, where a draft may have been edited or arrive from another route.
 */
export async function assessSentMessage(store: ScoutStore, leadId: string, text: string): Promise<SentMessageAssessment> {
  const lead = await store.getLead(leadId).catch(() => null)
  if (!lead || !text.trim()) return { classification: 'SALES_READY', blocked: false, reasons: [] }
  try {
    const profiles = await store.listProfiles().catch(() => [] as Profile[])
    const profile = profiles.find((p) => p.id === lead.senderProfileId) ?? profiles[0] ?? null
    const proof = await store.matchProofItems(lead.tags ?? [], 3, profile?.id ?? null).catch(() => [] as ProofItem[])
    const claimable = `${claimableText({ profile, proof })}\n${lead.company}\n${lead.contactName ?? ''}`
    const assessment = assessMessageQuality({ text, issues: [], claimable })
    // Final outbound identity guard: a greeting that names someone other than
    // the recipient is never logged as a clean send. A shared first name is a
    // match, not a failure.
    const greeting = validateRecipientGreeting(text, resolveRecipientIdentity({ contactName: lead.contactName }))
    if (!greeting.ok && greeting.reason === 'wrong_recipient_name') {
      return {
        classification: 'FABRICATED',
        blocked: true,
        reasons: [`Greeting does not name the recipient ${lead.contactName ?? ''}`.trim()],
      }
    }
    return assessment
  } catch {
    // Never block a send because the check itself failed.
    return { classification: 'SALES_READY', blocked: false, reasons: [] }
  }
}

export interface ConversationView {
  leadId: string
  contactName: string | null
  contactTitle: string | null
  company: string
  url: string | null
  status: LeadDetail['status']
  thread: ConversationTurn[]
  memory: ConversationMemory
  stageLabel: string
  draft: ComposerDraft | null
  /** Canonical recipient-greeting check on a cached draft, so a reopened draft is re-validated. */
  draftIdentity: { ok: boolean; reason: string; salutation: string | null } | null
  /** Audit of the stored recipient name: person, company, email, handle, headline, sender-name or ambiguous. */
  contactIdentity: ContactNameAudit | null
  /** A client correction of the stored identity, for a human to review and apply. */
  identityCorrection: IdentityCorrectionProposal | null
  nextAction: LeadActionResult
  suggestedIntent: ComposeIntent
  awaitingReply: boolean
  /** Organization timezone (IANA). All wall-clock rendering uses this, never the browser's. */
  timezone: string
}

export function suggestedIntentFor(action: LeadActionResult['action']): ComposeIntent {
  switch (action) {
    case 'SEND_CONNECTION': return 'connection'
    case 'SEND_DM': return 'dm'
    case 'SEND_FOLLOWUP': return 'followup'
    case 'SEND_REPLY': return 'reply'
    default: return 'custom'
  }
}

/**
 * Process-local copy of memory, used when the database has no memory column
 * yet (migration not applied) so a page load does not re-pay for analysis.
 */
const memoryCache = new Map<string, ConversationMemory>()
const MEMORY_CACHE_MAX = 500

function cacheMemory(leadId: string, memory: ConversationMemory) {
  if (memoryCache.size >= MEMORY_CACHE_MAX) memoryCache.delete(memoryCache.keys().next().value as string)
  memoryCache.set(leadId, memory)
}

/** Drop the process-local memory for a lead whose identity was corrected. */
export function clearConversationMemoryCache(leadId: string): void {
  memoryCache.delete(leadId)
}

/**
 * Meeting / proposal requests come from the canonical client-turn analysis
 * (memory.lastClientAnalysis.intent), never from UI keyword matching. Only a
 * newly analysed turn emits, and the dedupe key is that turn, so reloading the
 * thread never notifies twice. The owner is not told about a turn they are
 * looking at themselves (self-skip in the rule).
 */
export async function notifyRequestIntent(
  store: ScoutStore,
  lead: LeadDetail,
  previousTurnId: string | null,
  memory: ConversationMemory,
): Promise<void> {
  const analysis = memory.lastClientAnalysis
  if (!analysis || analysis.turnId === previousTurnId) return
  if (analysis.intent !== 'meeting_request' && analysis.intent !== 'pricing') return
  try {
    await notifyForEvent(store.getSupabaseClient(), store.organizationId, {
      kind: analysis.intent === 'meeting_request' ? 'MEETING_REQUESTED' : 'PROPOSAL_REQUESTED',
      leadId: lead.id,
      messageId: analysis.turnId,
      ownerRepId: lead.ownerRepId,
      actorRepId: store.getCurrentRepId(),
      person: displayContactName(lead.contactName) || 'A client',
    })
  } catch {
    // Demo store has no client; a notification never blocks the thread.
  }
}

/** Load the conversation and bring its memory up to date (cheap when nothing changed). */
export async function loadConversation(store: ScoutStore, leadId: string, scope?: LeadReadScope | null): Promise<{ view: ConversationView; lead: LeadDetail } | null> {
  const lead = await store.getLead(leadId, scope)
  if (!lead) return null
  const state = await store.getConversationState(leadId).catch(() => null)
  // Forward-path backstop for inbound replies: `recordProspectReply` writes the
  // projection best-effort, so a client message can commit with no usable state
  // and the lead vanishes from every conversation list. Repair it from the
  // thread's own latest message; idempotent, and never for a terminal lead.
  if (!isUsableConversationState(state)) {
    const latest = (lead.messages ?? [])
      .filter((message) => message.sentAt ?? message.createdAt)
      .sort((a, b) => (a.sentAt ?? a.createdAt ?? '').localeCompare(b.sentAt ?? b.createdAt ?? ''))
      .at(-1)
    const patch = latest
      ? conversationStateAfterMessage(state, {
          id: latest.id,
          direction: latest.direction === 'inbound' ? 'inbound' : 'outbound',
          sentAt: latest.sentAt ?? latest.createdAt,
          type: latest.type,
        }, lead.status)
      : null
    if (patch) {
      try {
        await store.upsertConversationState({ leadId, ...patch })
      } catch {
        // The read fallback keeps the thread discoverable even if this fails.
      }
    }
  }
  // Sender names/verification travel with the thread so every bubble can show
  // who actually sent it. Fault-tolerant: a failed lookup must never take down
  // the conversation, it only leaves the identity unresolved.
  const [profiles, reps, operating, assignments, coverage] = await Promise.all([
    // Org-wide read: a message's sending profile may belong to a colleague
    // (admin working a shared lead, historical assignment). A rep-scoped read
    // would leave those identities unresolved and mislabel them unverified.
    store.listAllProfiles().catch(() => [] as Profile[]),
    store.listAllReps().catch(() => [] as Array<{ id: string; name: string }>),
    (store as Partial<ScoutStore>).getOperatingPolicy?.().catch(() => null),
    // Delegation seats: without them a legitimate delegated send is flagged as a
    // conflict. Reads are RLS-scoped, so a caller only ever sees seats it may.
    store.listIdentityAssignments?.().catch(() => [] as Array<{ revenueIdentityId: string; repId: string }>),
    store.listActiveCoverage?.().catch(() => [] as Array<{ profileId: string; repId: string }>),
  ])
  const thread = buildThread(lead, {
    profiles,
    reps,
    assignments,
    coverage: coverage.map((c) => ({ ...c, active: true })),
  })
  const latestClient = [...thread].reverse().find((turn) => turn.role === 'client') ?? null
  const identityCorrection = latestClient
    ? detectIdentityCorrection(latestClient.text, lead, latestClient.id)
    : null
  // A corrected identity makes the cached memory stale; re-analyze this load.
  if (identityCorrection) memoryCache.delete(leadId)
  const stored = state?.memory ?? memoryCache.get(leadId) ?? null
  const { memory, changed } = await refreshMemory(lead, thread, stored, state?.stage ?? null)
  cacheMemory(leadId, memory)
  if (changed) {
    try {
      await store.upsertConversationState({ leadId, memory })
    } catch {
      // Memory persistence is best-effort; the view still uses the fresh copy.
    }
  }
  await notifyRequestIntent(store, lead, stored?.lastClientAnalysis?.turnId ?? null, memory)
  const nextAction = deriveNextLeadAction(lead)
  const senderProfile = profiles.find((p) => p.id === lead.senderProfileId) ?? null
  const contactIdentity = classifyContactName(lead.contactName, {
    senderName: senderProfile?.displayName ?? senderProfile?.fullName ?? senderProfile?.label ?? null,
    company: lead.company,
  })
  return {
    lead,
    view: {
      leadId,
      contactName: displayContactName(lead.contactName),
      contactTitle: lead.contactTitle,
      company: lead.company,
      url: lead.url,
      status: lead.status,
      thread,
      memory,
      stageLabel: DEAL_STAGE_LABEL[memory.stage],
      draft: state?.composerDraft ?? null,
      draftIdentity: state?.composerDraft
        ? validateRecipientGreeting(state.composerDraft.text, resolveRecipientIdentity({ contactName: lead.contactName }))
        : null,
      contactIdentity,
      identityCorrection,
      nextAction,
      suggestedIntent: suggestedIntentFor(nextAction.action),
      awaitingReply: awaitingOurReply(thread),
      timezone: operating?.timezone ?? 'UTC',
    },
  }
}

export async function composeForLead(
  store: ScoutStore,
  leadId: string,
  input: ComposeInput & { profileId?: string | null },
  scope?: LeadReadScope | null,
): Promise<{ result: ComposeResult; draft: ComposerDraft } | null> {
  const loaded = await loadConversation(store, leadId, scope)
  if (!loaded) return null
  const ctx = await loadComposeContext(store, loaded.lead, loaded.view.thread, loaded.view.memory, input.profileId)
  const result = await composeMessage(ctx, input)
  const previous = loaded.view.draft
  const draft: ComposerDraft = {
    intent: input.intent,
    text: result.text,
    // Keep the first AI text of this draft session as the learning baseline
    // when the rep is refining, so "refine" rounds aren't counted as edits.
    originalText: input.previousText && previous?.originalText ? previous.originalText : result.text,
    rationale: result.rationale,
    updatedAt: new Date().toISOString(),
  }
  try {
    await store.upsertConversationState({ leadId, composerDraft: draft })
  } catch {
    // Draft persistence is best-effort.
  }
  return { result, draft }
}

export async function saveDraft(store: ScoutStore, leadId: string, text: string, intent: ComposeIntent): Promise<ComposerDraft | null> {
  const state = await store.getConversationState(leadId).catch(() => null)
  const existing = state?.composerDraft ?? null
  if (!text.trim()) {
    await store.upsertConversationState({ leadId, composerDraft: null })
    return null
  }
  const draft: ComposerDraft = {
    intent,
    text,
    originalText: existing?.originalText ?? null,
    rationale: existing?.rationale ?? null,
    updatedAt: new Date().toISOString(),
  }
  await store.upsertConversationState({ leadId, composerDraft: draft })
  return draft
}

/** Which logged message type a composed message is, given where the thread is. */
export function messageTypeFor(intent: ComposeIntent, thread: ConversationTurn[]): MessageType {
  if (intent !== 'custom') return intent
  if (awaitingOurReply(thread) || thread.some((t) => t.role === 'client')) return 'reply'
  return 'dm'
}

export interface SendOutcome {
  ok: boolean
  error?: string
  status?: number
  messageId?: string | null
}

/**
 * Log a message the rep sent on LinkedIn. Same pipeline as the contact route
 * (limits, locks, events, accountability) plus edit learning against the
 * AI's original text, and the draft is cleared.
 */
export async function logSentMessage(
  store: ScoutStore,
  leadId: string,
  text: string,
  intent: ComposeIntent,
  idempotencyKey?: string | null,
  scope?: LeadReadScope | null,
): Promise<SendOutcome> {
  const lead = await store.getLead(leadId, scope)
  if (!lead) return { ok: false, error: 'Lead not found.', status: 404 }
  const sentText = text.trim()
  const type = messageTypeFor(intent, buildThread(lead))
  if (!sentText && type !== 'connection') return { ok: false, error: 'Write the message you sent.', status: 400 }

  // Permission gate: an explicit opt-out blocks every outbound message,
  // including a "reply" (a reply is still outreach once they asked us to stop).
  // A plain decline does not: one human reply is allowed, but no follow-up
  // sequence is created automatically.
  const clientTexts = (lead.messages ?? [])
    .filter((m) => m.direction === 'inbound' && (m.sentText ?? '').trim())
    .sort((a, b) => (a.sentAt ?? '').localeCompare(b.sentAt ?? ''))
    .map((m) => m.sentText ?? '')
  const conversationIntent = resolveConversationIntent(clientTexts)
  if (isExplicitOptOut(conversationIntent.decidingText)) {
    return { ok: false, error: 'This contact asked not to be contacted. No message was sent.', status: 409 }
  }
  try {
    const suppressed = await store.getSuppressedLeadIds()
    if (suppressed.has(leadId)) {
      return { ok: false, error: 'Outreach is suppressed for this lead. No message was sent.', status: 409 }
    }
  } catch {
    // A failed suppression read must not silently allow outreach.
    return { ok: false, error: 'Could not verify contact permission. No message was sent.', status: 500 }
  }

  const state = await store.getConversationState(leadId).catch(() => null)
  const originalDraft = state?.composerDraft?.originalText?.trim() || sentText
  const disposition = classifySendDisposition(originalDraft, sentText, false)
  const rejectReasons = inferFeedbackReasons(originalDraft, sentText, disposition)

  const result = await store.markContacted(leadId, sentText, type, {
    originalDraft,
    sendDisposition: disposition,
    rejectReasons,
    idempotencyKey: idempotencyKey?.trim() || null,
  }, scope)
  if (!result.allowed) return { ok: false, error: result.message ?? 'Send limit reached.', status: 429 }

  if (!result.idempotent && state?.composerDraft?.originalText) {
    try {
      const delta = computeEditDelta(originalDraft, sentText)
      await store.logEditLearning({
        messageId: result.messageId ?? null,
        originalText: originalDraft,
        editedText: sentText,
        editDistance: delta.editDistance,
        lengthDelta: delta.lengthDelta,
        greetingChanged: delta.greetingChanged,
        ctaChanged: delta.ctaChanged,
        proofRemoved: delta.proofRemoved,
        madeShorter: delta.madeShorter,
        madeLonger: delta.madeLonger,
        formalityShift: delta.formalityShift,
        sendDisposition: disposition,
        rejectReasons,
      })
    } catch {
      // Learning must never block the send.
    }
  }

  // Forward-path guard: `markContacted` writes the projection best-effort and
  // swallows its own failure, so a committed message can still leave a lead
  // unusable. This is the canonical second attempt; it never blocks the send.
  try {
    await ensureUsableConversationState(
      store,
      leadId,
      { id: result.messageId ?? null, direction: 'outbound', sentAt: new Date().toISOString(), type },
      lead.status,
    )
  } catch {
    // The read fallback keeps the conversation discoverable even if this fails.
  }

  try {
    await store.upsertConversationState({ leadId, composerDraft: null })
  } catch {
    // ignore
  }
  return { ok: true, messageId: result.messageId ?? null }
}
