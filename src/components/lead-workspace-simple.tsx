'use client'

import { useState, useCallback, useEffect, useRef } from 'react'
import { hasUnfilledValues, UNFILLED_VALUES_MESSAGE } from '@/lib/relay/unfilled-values'
import { useRouter } from 'next/navigation'
import {
  Send, Reply, MessageSquare, X, Copy, Check, Trophy, Clock,
  Building2, ExternalLink, AlertTriangle, Sparkles,
  XCircle, Target, CalendarDays, Flame,
  ChevronDown, ChevronUp, Mail, Archive, RefreshCw, FileText, ChevronRight,
} from 'lucide-react'
import type { StoredTranscriptContext, TranscriptContextKind } from '@/lib/relay/transcript-context'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { LeadScoreRing } from '@/components/score-ring'
import { cn } from 'cn'
import Link from 'next/link'
import type { LeadDetail } from '@/lib/store/types'
import { computeRelationshipState } from '@/lib/relay/relationship-state'
import { deriveNextLeadAction } from '@/lib/relay/lead-state-machine'
import { deriveLeadOperatingState } from '@/lib/leads/lead-operating-state'
import type { Message, ProofItem } from '@/lib/domain/types'
import { getLeadDisplayScore, normalizeScoreDimensions, scoreExplanation } from '@/lib/scoring/display-score'
import { calendarDaysBetween, followupDueInDays } from '@/lib/leads/followup'
import { formatRoleLine, stripEmployerFromTitle } from '@/lib/leads/role-line'
import { hasCanonicalOpeningMessage, sendIdempotencyKey } from '@/lib/conversation/canonical-message'
import { resolveRecipientIdentity } from '@/lib/identity/contract'
import {
  resolveDraftGenerationState,
  canGenerateDraft,
  draftStateMessage,
  SKIP_POLICY_MESSAGE,
} from '@/lib/relay/draft-generation-state'
import { logClientViolation } from '@/lib/relay/violation-kinds'
import { ScoreBreakdown } from '@/components/score-breakdown'
import { MessageFlagControl, useLeadFeedback } from '@/components/conversation/message-flag'
import { DecisionExplainability } from '@/components/leads/decision-explain'
import { DecisionTraceView } from '@/components/leads/decision-trace-view'
import { buildDecisionTrace } from '@/lib/relay/decision-trace'
import { LeadDecisionContextCard, type DecisionContext } from '@/components/lead-decision-context-card'
import { LeadTrustAndThesis } from '@/components/leads/lead-trust-and-thesis'
import {
  COMMERCIAL_OBJECTIVE_LABEL,
  recommendedActionForObjective,
  type CommercialObjective,
  type CommunicationMode,
} from '@/lib/sales/relationship-intelligence'
import {
  contactPermission,
  excludedContextNote,
  partitionTrustedMessages,
  replyDraftDecision,
  resolveGenerationBlocks,
  type ScoringGenerationBlock,
} from '@/components/leads/draft-gating'

type Mode = 'connection' | 'dm' | 'reply' | 'followup' | null

/** The parts of the streamed draft result the workspace surfaces to the rep. */
interface DraftMeta {
  modelUsed?: string
  attempts?: number
  pickReason?: string
  /** Per-call cost rows returned by the draft API; absent on older responses. */
  callLog?: Array<{ costTier?: string; host?: string; estimatedCostUsd?: number }>
  selfCheck?: { qualityGateReasons?: string[]; test1Note?: string; test2Note?: string }
  qualityState?: {
    status?: 'PASS' | 'REGENERATE' | 'REVIEW'
    passed?: boolean
    unsafe?: boolean
    action?: string | null
    actionHint?: string | null
    reasons?: string[]
  } | null
}

interface Props {
  lead: LeadDetail
  dailyLimit: number
  todaySends: number
  /** Display clock. Server and client must agree or hydration fails. */
  now?: number
  /** Display name of the lead's sender profile, or null when none is assigned. */
  senderProfileName?: string | null
  /** Scoring agent's generation-block contract. Derived locally when absent. */
  generationBlocks?: readonly ScoringGenerationBlock[] | null
  /** Active suppression row for this lead (Agent 1/2 contract). */
  suppressed?: boolean | null
  /** Where the identity-unresolved action links (Agent 2's review panel). */
  senderReviewHref?: string | null
}

export function LeadWorkspace({
  lead: initialLead,
  dailyLimit,
  todaySends,
  now = Date.now(),
  senderProfileName,
  generationBlocks = null,
  suppressed = null,
  senderReviewHref = null,
}: Props) {
  const router = useRouter()
  const [lead, setLead] = useState(initialLead)
  const [leadVersion, setLeadVersion] = useState(0)
  const [mode, setMode] = useState<Mode>(null)
  const [draftText, setDraftText] = useState('')
  const [sentText, setSentText] = useState('')
  const [generating, setGenerating] = useState(false)
  const [sending, setSending] = useState(false)
  // One id per compose: a double-click or retry reuses it (deduped); a fresh
  // compose gets a new one. Cleared after a successful log.
  const composeIdRef = useRef('')
  const [generationStatus, setGenerationStatus] = useState<string | null>(null)
  // Stream metadata for the generation-context panel: explanation, model and
  // measured speed. Kept separate from the draft text.
  const [draftMeta, setDraftMeta] = useState<DraftMeta | null>(null)
  const [generationMs, setGenerationMs] = useState<number | null>(null)
  // The proof the generator actually matched, so the preparation surface can
  // show what evidence the draft may cite (top 1-2). No extra fetch: these come
  // from the same draft stream.
  const [proofItems, setProofItems] = useState<ProofItem[] | null>(null)
  // Rep-supplied transcript/document context (Workstream 8). The form stays
  // collapsed so the composer is unchanged by default.
  const [storedContext, setStoredContext] = useState<StoredTranscriptContext | null>(null)
  const [contextKind, setContextKind] = useState<TranscriptContextKind>('transcript')
  const [contextText, setContextText] = useState('')
  const [contextAttribution, setContextAttribution] = useState('')
  const [contextApproved, setContextApproved] = useState(false)
  const [contextSaving, setContextSaving] = useState(false)
  const [contextError, setContextError] = useState<string | null>(null)
  // The explicit draft lifecycle: a policy skip and a generator failure must
  // never look the same (QA BUG-012).
  const [needsRescoring, setNeedsRescoring] = useState(false)
  // Server-authoritative draft gate (V10.2): a hard block ends the stream, a
  // notice is non-terminal and drafting continues.
  const [serverBlock, setServerBlock] = useState<{ kind?: string; reason?: string | null; actionable?: boolean; rescore?: boolean } | null>(null)
  const [serverNotice, setServerNotice] = useState<{ kind?: string; reason?: string | null; rescore?: boolean } | null>(null)
  const [draftFailed, setDraftFailed] = useState(false)
  // BUG-65: a synchronous guard — `generating` flips a render later, so two
  // clicks in the same tick could open two generation streams.
  const generateInFlightRef = useRef(false)
  // BUG-65: snapshot the editable buffer so a failed generation restores the
  // rep's unsaved edits instead of leaving a blank box.
  const draftBufferRef = useRef<{ draft: string; sent: string }>({ draft: '', sent: '' })
  useEffect(() => {
    draftBufferRef.current = { draft: draftText, sent: sentText }
  }, [draftText, sentText])
  const [markingAccepted, setMarkingAccepted] = useState(false)
  const [archiving, setArchiving] = useState(false)
  const [reopening, setReopening] = useState(false)
  const [reopenOpen, setReopenOpen] = useState(false)
  const [reopenObjective, setReopenObjective] = useState<CommercialObjective>('technical_collaboration')
  // Draft objective/mode selection. Automatic is the default and lets the
  // server derive both from the trusted thread.
  const [objective, setObjective] = useState<CommercialObjective | 'automatic'>('automatic')
  const [commMode, setCommMode] = useState<CommunicationMode>('auto')
  // Marketing mode product selection. Empty = no product, so no pitch is made.
  const [productId, setProductId] = useState('')
  const [products, setProducts] = useState<Array<{ id: string; name: string }>>([])
  const [reopenEvidence, setReopenEvidence] = useState('')
  const [reopenNextAction, setReopenNextAction] = useState('')

  const relationshipState = computeRelationshipState(lead)
  const nextAction = deriveNextLeadAction(lead)
  const messages = lead.messages ?? []
  const lastInbound = messages.filter((m) => m.direction === 'inbound').at(0) ?? null
  const [decisionCtx, setDecisionCtx] = useState<DecisionContext | null>(null)
  // Rep weak-message flags, keyed by message id — the Overview history flags
  // generated/sent outbound messages in place, no separate page.
  const { byMessage: feedbackByMessage, reload: reloadFeedback } = useLeadFeedback(lead.id)

  // Published products for marketing mode. A failure leaves the list empty,
  // which means no product pitch — never a broken composer.
  useEffect(() => {
    let cancelled = false
    fetch('/api/products')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (cancelled || !data || !Array.isArray(data.products)) return
        setProducts(data.products.map((p: { id: string; name: string }) => ({ id: p.id, name: p.name })))
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [])

  // Stored user context is read-only here; a failure leaves it absent, which
  // means the draft is generated without extra context — never a broken panel.
  useEffect(() => {
    let cancelled = false
    fetch(`/api/leads/${lead.id}/context`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => { if (!cancelled) setStoredContext(data?.context ?? null) })
      .catch(() => {})
    return () => { cancelled = true }
  }, [lead.id])

  useEffect(() => {
    let cancelled = false
    async function load() {
      try {
        const res = await fetch(`/api/leads/${lead.id}/decision-context`)
        if (res.ok && !cancelled) {
          const json = await res.json()
          setDecisionCtx(json as DecisionContext)
        }
      } catch { /* non-fatal */ }
    }
    load()
    return () => { cancelled = true }
  }, [lead.id])
  const phase = relationshipState.phase
  const displayLabel = relationshipState.displayLabel
  // The server refuses contact actions on a no/dead lead. Do not offer them.
  const leadLocked = lead.status === 'no' || lead.status === 'dead'
  // A SKIP verdict never recommends outreach; connecting is a manual override.
  const skipVerdict = lead.verdict === 'skip'
  // The explicit draft lifecycle (QA BUG-012): a policy skip is never a silent
  // empty result, and a failure is never mistaken for a policy decision.
  const draftState = resolveDraftGenerationState({
    verdict: lead.verdict,
    generating,
    draftText,
    needsRescoring,
    failed: draftFailed,
  })
  const draftMessage = draftStateMessage(draftState)
  const canGenerate = canGenerateDraft(draftState)
  const isTheirMove = relationshipState.kind === 'their_move' && phase !== 'replied'
  const isTerminal = relationshipState.kind === 'won' || relationshipState.kind === 'lost'
  // BUG-18: an unanswered inbound exists when the newest inbound is newer than
  // the newest outbound reply — covers follow-up messages after the first reply.
  const lastOutboundReply = messages
    .filter((m) => m.type === 'reply' && m.direction !== 'inbound' && m.sentAt)
    .sort((a, b) => (b.sentAt ?? '').localeCompare(a.sentAt ?? ''))[0] ?? null
  const hasUnansweredInbound = lastInbound && (!lastOutboundReply || (lastInbound.sentAt ?? '') > (lastOutboundReply.sentAt ?? ''))

  // Draft gating: every warning maps to an action, and contact is hard-blocked
  // when suppression, an opt-out or a closed status says so.
  const gateLead = (suppressed != null ? { ...lead, suppressed } : lead) as LeadDetail
  const generationGate = resolveGenerationBlocks({
    lead: gateLead,
    scoringBlocks: generationBlocks,
    senderReviewHref: `/leads/${lead.id}?senderReview=1`,
  })
  const contact = contactPermission(gateLead)
  const trustedContext = partitionTrustedMessages(messages, {
    inboundFirst: lead.direction === 'inbound' ? lead.inboundMessage : null,
  })
  const excludedCount = trustedContext.excluded.length + (trustedContext.inboundFirstExcluded ? 1 : 0)
  const replyDraft = replyDraftDecision(lead)
  const lastTrustedInbound = [...trustedContext.trusted]
    .filter((m) => m.direction === 'inbound')
    .sort((a, b) => (b.sentAt ?? '').localeCompare(a.sentAt ?? ''))[0] ?? null

  const refreshLead = useCallback(async () => {
    try {
      const res = await fetch(`/api/leads/${lead.id}`)
      if (res.ok) {
        const json = await res.json()
        // API returns { lead: {...} }, extract the lead object
        const fresh = json.lead ?? json
        // Merge: keep existing arrays if the fresh response omits them
        setLead((prev) => ({
          ...fresh,
          messages: fresh.messages ?? prev.messages ?? [],
          outcomes: fresh.outcomes ?? prev.outcomes ?? [],
          tags: fresh.tags ?? prev.tags ?? [],
        }))
      }
    } catch { /* ignore */ }
  }, [lead.id])

  useEffect(() => { if (leadVersion > 0) refreshLead() }, [leadVersion, refreshLead])

  // One research action for every warning that asks for it (stale score,
  // missing research). Reuses stored research; never a name/title stub.
  const [refreshingSignals, setRefreshingSignals] = useState(false)
  const runIntelligenceRefresh = useCallback(async () => {
    if (refreshingSignals) return
    setRefreshingSignals(true)
    try {
      const res = await fetch(`/api/leads/${lead.id}/refresh-intelligence`, {
        method: 'POST',
        headers: { 'x-force-refresh': 'true' },
      })
      if (res.ok) {
        const json = await res.json()
        if (json.refreshed) window.location.reload()
      }
    } catch { /* non-fatal */ }
    finally { setRefreshingSignals(false) }
  }, [lead.id, refreshingSignals])

  const saveContext = useCallback(async () => {
    if (contextSaving) return
    setContextError(null)
    if (!contextText.trim()) {
      setContextError('Paste a transcript or document excerpt first.')
      return
    }
    setContextSaving(true)
    try {
      const res = await fetch(`/api/leads/${lead.id}/context`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: contextKind,
          excerpt: contextText,
          attribution: contextAttribution,
          approved: contextApproved,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error((data as { error?: string }).error || 'Could not save context.')
      setStoredContext(data.context ?? null)
      setContextText(''); setContextAttribution(''); setContextApproved(false)
    } catch (err) {
      setContextError(err instanceof Error ? err.message : 'Could not save context.')
    } finally {
      setContextSaving(false)
    }
  }, [lead.id, contextSaving, contextKind, contextText, contextAttribution, contextApproved])

  const generateDraft = useCallback(async (type: Mode) => {
    if (!type) return
    if (generateInFlightRef.current) return
    // Suppression/opt-out is one authority with no surface bypass: never open
    // a generator stream for a lead that must not be contacted.
    if (!contact.allowed) {
      setGenerationStatus(contact.reason)
      return
    }
    // Telemetry guard (Contract 9): outreach generated for a SKIP lead. The
    // policy refuses it, so this should never fire — if it does, a surface
    // offered Generate against policy.
    if (lead.verdict === 'skip') {
      logClientViolation(
        'SKIP_WITH_GENERATED_DRAFT',
        `a ${type} draft was requested for a skip-verdict lead`,
        ['verdict', 'draft'],
        'lead_detail',
      )
    }
    const streamStartedAt = Date.now()
    generateInFlightRef.current = true
    const previousBuffer = draftBufferRef.current
    // A fresh generation replaces the editable buffer; otherwise the old edit
    // would mask the new draft (`sentText || draftText`). The previous buffer is
    // restored if the stream fails, so an unsaved edit is never lost.
    setMode(type); setGenerating(true); setDraftText(''); setSentText(''); setGenerationStatus(null)
    setNeedsRescoring(false); setDraftFailed(false); setServerBlock(null); setServerNotice(null)
    setDraftMeta(null); setGenerationMs(null); setProofItems(null)
    try {
      // Only a verified inbound turn may drive a reply. An unverified sender is
      // not conversation history, so its text never reaches the generator.
      const replyText = type === 'reply' ? (lastTrustedInbound?.sentText || '') : undefined
      const replyToMessageId = type === 'reply' ? (lastTrustedInbound?.id || undefined) : undefined
      const res = await fetch(`/api/leads/${lead.id}/draft`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Relay-Handle-Error': '1' },
        body: JSON.stringify({
          type,
          replyText,
          replyToMessageId,
          // 'automatic' is omitted so the server derives the objective; the mode
          // is always sent and defaults to 'auto'.
          objective: objective === 'automatic' ? undefined : objective,
          mode: commMode,
          productId: commMode === 'commercial' && productId ? productId : undefined,
        }),
      })
      if (!res.ok) { const err = await res.json().catch(() => ({})); throw new Error(err.error || `Generation failed (${res.status})`) }
      let buffer = ''
      let sawTerminal = false
      const reader = res.body?.getReader()
      if (!reader) throw new Error('No response stream')
      const decoder = new TextDecoder()
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        for (const line of decoder.decode(value).split('\n\n')) {
          if (!line.startsWith('data: ')) continue
          try {
            const json = JSON.parse(line.slice(6))
            if (json.type === 'draft') { buffer += json.chunk ?? ''; setDraftText(buffer) }
            else if (json.type === 'proof') {
              const items = Array.isArray(json.items) ? (json.items as ProofItem[]) : []
              if (items.length > 0) setProofItems(items.slice(0, 2))
            }
            else if (json.type === 'done' && json.draft) {
              sawTerminal = true
              setDraftText(json.draft.draftText)
              setDraftMeta(json.draft as DraftMeta)
              setGenerationMs(Date.now() - streamStartedAt)
              const matched = (json as { matchedProof?: ProofItem | null }).matchedProof
              if (matched) setProofItems((prev) => prev?.length ? prev : [matched])
            }
            else if (json.type === 'generation_block') {
              // Hard prerequisite block: terminal, no silent blank (QA RQA-012).
              sawTerminal = true
              const block = (json.block ?? {}) as { kind?: string; reason?: string | null; actionable?: boolean; rescore?: boolean }
              setServerBlock(block)
              setGenerationStatus(block.reason || 'This lead is blocked from drafting.')
              return
            }
            else if (json.type === 'generation_notice') {
              // Soft block: drafting continues; surface the reason + a rescore.
              const block = (json.block ?? {}) as { kind?: string; reason?: string | null; rescore?: boolean }
              setServerNotice(block)
              setGenerationStatus(block.reason || 'Score stale — verify before sending.')
            }
            else if (json.type === 'needs_rescoring') {
              // Back-compat: older servers. Say so instead of a blank note.
              sawTerminal = true
              setNeedsRescoring(true)
              setGenerationStatus(json.reason || 'This lead needs rescoring before a message can be written.')
              return
            }
            else if (json.type === 'error') { sawTerminal = true; setDraftFailed(true); setGenerationStatus(json.message || 'Generation failed'); return }
          } catch { /* skip */ }
        }
      }
      // A stream that ends without a terminal event must not look like a
      // silent success — the rep sees nothing and cannot tell what happened.
      if (!sawTerminal) { setDraftFailed(true); setDraftText(previousBuffer.draft); setSentText(previousBuffer.sent); setGenerationStatus('Generation ended without a result. Please try again.') }
    } catch (err) {
      setDraftFailed(true)
      setDraftText(previousBuffer.draft)
      setSentText(previousBuffer.sent)
      setGenerationStatus(err instanceof Error ? err.message : 'Generation failed. Retry.')
    } finally {
      generateInFlightRef.current = false
      setGenerating(false)
    }
  }, [lead.id, lastInbound, lastTrustedInbound, contact.allowed, contact.reason, objective, commMode])

  // "Send without note" logs a connection with no text. It must surface
  // server refusals (daily ceiling, lock, ownership) instead of failing
  // silently, and cannot be double-submitted.
  const [loggingConnection, setLoggingConnection] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const sendWithoutNote = useCallback(async () => {
    if (loggingConnection || !contact.allowed) return
    setLoggingConnection(true)
    setActionError(null)
    setDraftText(''); setMode(null)
    try {
      const res = await fetch(`/api/leads/${lead.id}/contact`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Relay-Handle-Error': '1' },
        body: JSON.stringify({ type: 'connection', sentText: '', sendWithoutNote: true, idempotencyKey: `${lead.id}:connection:no-note` }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error((data as { error?: string }).error || 'Could not log the connection request.')
      setLeadVersion((v) => v + 1); router.refresh()
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not log the connection request.')
    } finally {
      setLoggingConnection(false)
    }
  }, [lead.id, loggingConnection, contact.allowed, router])

  const logSend = useCallback(async (text: string, type: Mode) => {
    if (!text.trim() || !type || !contact.allowed) return
    setSending(true)
    if (!composeIdRef.current) composeIdRef.current = crypto.randomUUID()
    try {
      const res = await fetch(`/api/leads/${lead.id}/contact`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Relay-Handle-Error': '1' },
        // originalDraft lets the server learn from the rep's edits; the key
        // makes a double-click log the send once while still giving a fresh
        // compose (even with identical text) its own message.
        body: JSON.stringify({
          sentText: text.trim(),
          type,
          originalDraft: draftText.trim() || null,
          idempotencyKey: sendIdempotencyKey(lead.id, type, composeIdRef.current),
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Failed to log send.')
      composeIdRef.current = ''
      setDraftText(''); setSentText(''); setMode(null); setLeadVersion((v) => v + 1); router.refresh()
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to log send.'
      setGenerationStatus(message)
      setActionError(message)
    } finally { setSending(false) }
  }, [lead.id, draftText, contact.allowed, router])

  const markAccepted = useCallback(async () => {
    setMarkingAccepted(true)
    try { await fetch(`/api/leads/${lead.id}/connection-accepted`, { method: 'POST', headers: { 'X-Relay-Handle-Error': '1' } }); setLeadVersion((v) => v + 1); router.refresh() }
    catch (err) { setActionError(err instanceof Error ? err.message : 'Could not mark the connection accepted.') }
    finally { setMarkingAccepted(false) }
  }, [lead.id, router])

  const logInboundReply = useCallback(async (text: string) => {
    try {
      const res = await fetch(`/api/leads/${lead.id}/reply`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Relay-Handle-Error': '1' }, body: JSON.stringify({ text: text.trim() }) })
      if (!res.ok) { const data = await res.json().catch(() => ({})); throw new Error((data as { error?: string }).error || 'Could not log the reply.') }
      setLeadVersion((v) => v + 1); router.refresh()
    } catch (err) { setActionError(err instanceof Error ? err.message : 'Could not log the reply.') }
  }, [lead.id, router])

  // A connection logged without a note has no text but still happened.
  const visibleMessages = messages.filter((m) => m.sentText || m.direction === 'inbound' || (m.type === 'connection' && m.sentAt)).sort((a, b) => (a.sentAt ?? '').localeCompare(b.sentAt ?? ''))

  // Inbound leads store the opening message on the lead itself (lead.inboundMessage)
  // rather than as a message row. Surface it as the first timeline entry ONLY
  // when no canonical row represents it, so the opening is never shown twice
  // (QA BUG-004).
  const inboundFirstEntry = lead.inboundMessage?.trim() && !hasCanonicalOpeningMessage(lead.messages ?? [], lead.id, lead.inboundMessage.trim())
    ? {
        id: 'inbound-first',
        type: 'inbound_first' as const,
        direction: 'inbound' as const,
        sentText: lead.inboundMessage.trim(),
        sentAt: lead.createdAt ?? null,
      }
    : null
  const timelineEntries = inboundFirstEntry
    ? [inboundFirstEntry, ...visibleMessages]
    : visibleMessages

  // The Won/Lost outcome is an event, not a message; show it as its own timeline
  // row so History records the outcome (QA RQA-015).
  const outcomeEntry = lead.status === 'won'
    ? { id: 'outcome-won', type: 'won', sentText: 'Opportunity won', sentAt: lead.wonAt ?? null }
    : lead.status === 'lost'
      ? { id: 'outcome-lost', type: 'lost', sentText: 'Opportunity lost', sentAt: lead.lostAt ?? null }
      : null

  // canonicalIntelligence may arrive as a JSON string from the DB — parse it
  let canonicalObj: Record<string, unknown> | null = null
  const ci = lead.canonicalIntelligence
  if (ci && typeof ci === 'object') canonicalObj = ci as Record<string, unknown>
  else if (typeof ci === 'string') { try { canonicalObj = JSON.parse(ci) } catch { /* ignore */ } }
  const scoreBreakdown = canonicalObj?.scoreBreakdown as Record<string, unknown> | null
  const rawDimensions = Array.isArray(scoreBreakdown?.dimensions) ? scoreBreakdown.dimensions : []
  const dimensions = normalizeScoreDimensions(rawDimensions)
  const qualification = typeof canonicalObj?.qualification === 'string' ? canonicalObj.qualification : null
  // Same policy as the pipeline and dashboard.
  const leadScore = getLeadDisplayScore(lead)
  // One authority for "what is this lead and what happens next" (§13/§14) —
  // the header shows the three states separately so a lead can be Contacted,
  // Waiting on client and Needs profile at the same time.
  // The header must reflect the real thread, not just `status`. Without these
  // timestamps it fell through to "No active conversation" on a lead that has
  // both an outbound and a later inbound message.
  const lastOutboundAt = messages
    .filter((m) => m.direction !== 'inbound' && m.sentAt)
    .reduce<string | null>((best, m) => (best && best > (m.sentAt ?? '') ? best : (m.sentAt ?? null)), null)
  const lastInboundAt = messages
    .filter((m) => m.direction === 'inbound' && m.sentAt)
    .reduce<string | null>((best, m) => (best && best > (m.sentAt ?? '') ? best : (m.sentAt ?? null)), null)
  const operatingState = deriveLeadOperatingState({
    lead: { ...lead, lastOutboundAt, lastInboundAt },
    clientDeclined: nextAction.threadDeclined === true,
    attribution: { profileName: senderProfileName },
  })
  const displayScore = leadScore.max === 10 ? leadScore.value : null
  const reasons = Array.isArray(scoreBreakdown?.reasons) ? scoreBreakdown.reasons.map(String) : []
  const watchOut = Array.isArray(scoreBreakdown?.watchOut) ? scoreBreakdown.watchOut.map(String) : []
  const missingInfo = Array.isArray(scoreBreakdown?.missingInfo) ? scoreBreakdown.missingInfo.map(String) : []
  const lastConversationAt = messages
    .filter((m) => m.direction !== 'inbound' && (m.type === 'dm' || m.type === 'followup') && m.sentAt)
    .sort((a, b) => (a.sentAt ?? '').localeCompare(b.sentAt ?? ''))
    .at(-1)?.sentAt ?? null
  const followupDueIn = followupDueInDays(lead.followupCount ?? 0)
  const daysSinceConversation = lastConversationAt ? calendarDaysBetween(new Date(lastConversationAt), new Date(now)) : 0
  const followupDueOn = lastConversationAt
    ? new Date(new Date(lastConversationAt).getTime() + followupDueIn * 24 * 60 * 60 * 1000)
    : null
  const followupDueLabel = followupDueOn
    ? followupDueOn.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
    : null

  // Generation context for the composer panel: recipient, current objective and
  // latest client intent come from stored lead state, never guesses.
  const recipient = resolveRecipientIdentity({
    contactName: lead.contactName,
    contactTitle: lead.contactTitle,
    company: lead.company,
  })
  const commercialState = lead.commercialState ?? null
  const objectiveKey = typeof commercialState?.objective === 'string' ? commercialState.objective : null
  const objectiveLabel = objectiveKey && objectiveKey in COMMERCIAL_OBJECTIVE_LABEL
    ? COMMERCIAL_OBJECTIVE_LABEL[objectiveKey as CommercialObjective]
    : null
  const latestIntentRaw = typeof commercialState?.lastAngle === 'string' ? commercialState.lastAngle.trim() : ''
  const latestIntent = latestIntentRaw ? latestIntentRaw.replace(/_/g, ' ') : null
  const draftExplanation = draftMeta?.pickReason
    || (draftMeta?.selfCheck?.qualityGateReasons?.filter(Boolean).join('; ') ?? '')
    || draftMeta?.selfCheck?.test2Note
    || null
  // The preparation surface reads stored lead state only; a proof row arrives
  // from the draft stream and is never re-derived here. A captioned transcript
  // or document excerpt enters separately, as labelled user context (Workstream
  // 8) — never as an evidence row.
  const selectedEvidence = (proofItems ?? []).slice(0, 2)
  const senderLine = senderProfileName ?? 'No sending profile assigned'
  const costSummary = draftCostSummary(draftMeta?.callLog)

  return (
    <div className="space-y-6">
      {/* Back navigation lives in the detail shell (lead-workspace-async), so it
          is present on every tab and returns to the list the lead came from. */}
      {/* Contact Header */}
      <div className="rounded-2xl border border-line bg-bone-raised/20 p-5">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-3">
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-cobalt/10 text-lg font-semibold text-cobalt-ink">
                {(lead.contactName ?? lead.company ?? '?').charAt(0).toUpperCase()}
              </div>
              <div className="min-w-0">
                <h1 className="text-[18px] font-medium text-ink truncate">{lead.contactName ?? 'Unnamed prospect'}</h1>
                <p className="text-[13px] text-graphite truncate flex items-center gap-1">
                  <Building2 className="size-3 shrink-0" /><span className="truncate">{formatRoleLine(lead.contactTitle, lead.company)}</span>
                  {lead.companyKey && (
                    <Link href={`/account?companyKey=${encodeURIComponent(lead.companyKey)}`} className="ml-1 text-[10px] text-cobalt-ink hover:underline shrink-0">
                      Account 360 →
                    </Link>
                  )}
                </p>
                {/* Source profile attribution. A lead with no sender says so
                    plainly — never silently omitted, never guessed (BUG-29). */}
                <p className="mt-0.5 flex items-center gap-1 text-[11px]">
                  <span className={senderProfileName ? 'text-graphite' : 'font-medium text-status-warning'}>
                    {senderProfileName ? `Profile: ${senderProfileName}` : 'Profile not assigned'}
                  </span>
                </p>
              </div>
            </div>
            <div className="mt-3 flex items-center gap-4">
              <LeadScoreRing lead={lead} size={44} />
              <div>
                <div className="flex items-center gap-2">
                   <span className="text-[13px] font-medium text-ink">{leadScore.text}</span>
                  {leadScore.qualification && (
                    <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-medium',
                      leadScore.qualification === 'STRONG' || leadScore.qualification === 'WORTH_PURSUING' ? 'bg-status-success/10 text-status-success' :
                      leadScore.qualification === 'MAYBE' ? 'bg-orange/10 text-orange-ink' : 'bg-bone-raised text-stone'
                    )}>{leadScore.label}</span>
                  )}
                </div>
                {lead.verdict && <p className="text-[11px] text-stone">Verdict: {lead.verdict}</p>}
              </div>
            </div>
          </div>
          <div className="shrink-0 sm:text-right">
            <StatusPill label={displayLabel} />
            <p className="mt-1 text-[11px] text-graphite">{operatingState.summary}</p>
            {lead.url && <a href={lead.url} target="_blank" rel="noopener" className="mt-1 inline-block text-[10px] text-cobalt-ink hover:underline">LinkedIn ↗</a>}
            {(leadScore.qualification === 'STRONG' || leadScore.qualification === 'WORTH_PURSUING') && (
              <button
                onClick={runIntelligenceRefresh}
                disabled={refreshingSignals}
                className="mt-1 inline-flex items-center gap-1 text-[10px] text-graphite hover:text-ink disabled:opacity-50"
                title="Refresh intelligence signals"
              >
                <Target className="size-3" /> {refreshingSignals ? 'Refreshing…' : 'Refresh signals'}
              </button>
            )}

            {/* Manual soft-archive / restore — distinct from the automatic
                stale sweep and the Won/Lost conversation archive (QA RQA-019). */}
            <button
              disabled={archiving}
              onClick={async () => {
                setArchiving(true)
                try {
                  await fetch(`/api/leads/${lead.id}/archive`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ action: lead.archived ? 'restore' : 'archive' }),
                  })
                  await refreshLead()
                  router.refresh()
                } finally {
                  setArchiving(false)
                }
              }}
              className="mt-1 inline-flex items-center gap-1 text-[10px] text-graphite hover:text-ink disabled:opacity-50"
              title={lead.archived ? 'Restore this lead' : 'Archive this lead'}
            >
              <Archive className="size-3" /> {archiving ? 'Working…' : lead.archived ? 'Restore' : 'Archive'}
            </button>
            {/* Reopening keeps the conversation and history; it only moves the
                opportunity state back to live under an explicit objective.
                Never offered on opt-outs ('no'/'dead'). */}
            {lead.status === 'lost' && (
              <button
                onClick={() => {
                  setReopenOpen((v) => !v)
                  if (!reopenOpen) {
                    setReopenObjective('technical_collaboration')
                    setReopenEvidence(nextAction.relationship?.evidence.join(' ') ?? '')
                    setReopenNextAction(recommendedActionForObjective('technical_collaboration'))
                  }
                }}
                className="mt-1 inline-flex items-center gap-1 text-[10px] text-cobalt-ink hover:underline"
                title="Reopen under a new commercial objective (history is preserved)"
              >
                <Flame className="size-3" /> Reopen
              </button>
            )}
          </div>
        </div>
      </div>

      {reopenOpen && lead.status === 'lost' && (
        <div className="rounded-2xl border border-cobalt/30 bg-bone-raised/40 p-5" aria-label="Reopen under a new objective">
          <p className="text-[13px] font-medium text-ink">Reopen under a new commercial objective</p>
          <p className="mt-0.5 text-[12px] text-graphite">
            The original decline, messages, suppression and history are preserved. Only the opportunity state changes.
          </p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <label className="block text-[11px] text-stone">
              Objective
              <select
                value={reopenObjective}
                onChange={(e) => {
                  const next = e.target.value as CommercialObjective
                  setReopenObjective(next)
                  setReopenNextAction(recommendedActionForObjective(next))
                }}
                className="mt-1 w-full rounded-md border border-line bg-bone px-2 py-1.5 text-[12px] text-ink"
              >
                {(Object.keys(COMMERCIAL_OBJECTIVE_LABEL) as CommercialObjective[]).map((key) => (
                  <option key={key} value={key}>{COMMERCIAL_OBJECTIVE_LABEL[key]}</option>
                ))}
              </select>
            </label>
            <label className="block text-[11px] text-stone">
              Next action
              <input
                value={reopenNextAction}
                onChange={(e) => setReopenNextAction(e.target.value)}
                className="mt-1 w-full rounded-md border border-line bg-bone px-2 py-1.5 text-[12px] text-ink"
              />
            </label>
          </div>
          <label className="mt-3 block text-[11px] text-stone">
            Supporting evidence
            <textarea
              value={reopenEvidence}
              onChange={(e) => setReopenEvidence(e.target.value)}
              rows={3}
              placeholder="What supports this objective? Use stored facts only."
              className="mt-1 w-full rounded-md border border-line bg-bone px-2 py-1.5 text-[12px] text-ink"
            />
          </label>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button
              variant="orange"
              size="sm"
              loading={reopening}
              onClick={async () => {
                setReopening(true)
                try {
                  const res = await fetch(`/api/leads/${lead.id}/status`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      status_type: 'reopened',
                      objective: reopenObjective,
                      evidence: reopenEvidence.split('\n').map((s) => s.trim()).filter(Boolean),
                      nextAction: reopenNextAction,
                    }),
                  })
                  if (!res.ok) throw new Error('reopen failed')
                  setReopenOpen(false)
                  await refreshLead()
                  router.refresh()
                } finally {
                  setReopening(false)
                }
              }}
            >
              Reopen opportunity
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setReopenOpen(false)} disabled={reopening}>
              Cancel
            </Button>
          </div>
        </div>
      )}

      {/* Decision Context: Sender Routing + Conversation Override */}
      {!isTerminal && decisionCtx && (
        <LeadDecisionContextCard context={decisionCtx} reopenActive={Boolean(lead.commercialState?.reopen)} />
      )}

      {/* Latest conversation — the two most recent turns, up front. The full
          history stays one disclosure below, so the rep never scrolls past the
          decision to find out what the client last said. */}
      {timelineEntries.length > 0 && (
        <div className="rounded-2xl border border-line bg-bone-raised/20 p-5">
          <div className="flex items-center justify-between gap-3">
            <p className="text-[10px] font-medium uppercase tracking-[0.16em] text-stone">Latest conversation</p>
            <Link
              href={`/leads/${lead.id}?tab=conversation`}
              className="inline-flex items-center gap-1 text-[12px] font-medium text-cobalt-ink transition-colors hover:text-ink"
            >
              Open conversation <ChevronRight className="size-3.5" aria-hidden />
            </Link>
          </div>
          <ul className="mt-3 space-y-2.5">
            {timelineEntries.slice(-2).reverse().map((msg) => (
              <li key={msg.id} className="flex items-start gap-2.5">
                <span
                  className={cn(
                    'mt-0.5 shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide',
                    msg.direction === 'inbound' ? 'bg-orange/10 text-orange-ink' : 'bg-cobalt/10 text-cobalt-ink',
                  )}
                >
                  {msg.direction === 'inbound' ? 'Client' : 'You'}
                </span>
                <div className="min-w-0">
                  <p className="whitespace-pre-wrap text-[13px] text-ink">{msg.sentText || '(empty)'}</p>
                  {msg.sentAt && <p className="mt-0.5 text-[11px] text-stone">{timeAgo(msg.sentAt, now)}</p>}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Thread trust, score staleness and the sales thesis */}
      <LeadTrustAndThesis lead={lead} />

      {/* Draft readiness: every unmet precondition with its action. A warning
          without a next step is a dead end, so each block carries one. */}
      {(generationGate.blocks.length > 0 || excludedCount > 0) && (
        <section aria-label="Draft readiness" className="space-y-3 rounded-2xl border border-line bg-bone-raised/20 p-5">
          <p className="text-[10px] font-medium uppercase tracking-[0.14em] text-stone">Before you write</p>
          {generationGate.blocks.map((block) => (
            <div key={block.kind} className="flex items-start gap-3">
              {block.tone === 'danger'
                ? <XCircle className="mt-0.5 size-4 shrink-0 text-status-danger" aria-hidden="true" />
                : <AlertTriangle className="mt-0.5 size-4 shrink-0 text-status-warning" aria-hidden="true" />}
              <div className="min-w-0 flex-1">
                <p className="text-[13px] font-medium text-ink">{block.title}</p>
                <p className="text-[12px] text-graphite">{block.reason}</p>
                {block.action?.href ? (
                  <Link
                    href={block.action.href}
                    className="mt-1.5 inline-flex items-center gap-1 rounded-md bg-solid px-2 py-1 text-[11px] font-medium text-on-solid hover:opacity-90"
                  >
                    {block.action.label}
                  </Link>
                ) : block.action ? (
                  <button
                    onClick={block.action.kind === 'review_identity' ? undefined : runIntelligenceRefresh}
                    disabled={refreshingSignals}
                    className="mt-1.5 inline-flex items-center gap-1 rounded-md border border-line px-2 py-1 text-[11px] font-medium text-graphite transition-opacity hover:text-ink disabled:opacity-50"
                  >
                    <RefreshCw className="size-3" aria-hidden="true" />
                    {refreshingSignals ? 'Working…' : block.action.label}
                  </button>
                ) : null}
              </div>
            </div>
          ))}
          {serverBlock ? (
            <div className="flex items-start gap-3 border-t border-line/60 pt-3">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-status-warning" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <p className="text-[13px] font-medium text-ink">{serverBlock.reason}</p>
                {(serverBlock.rescore || serverBlock.kind === 'stale_score') ? (
                  <button
                    onClick={runIntelligenceRefresh}
                    disabled={refreshingSignals}
                    className="mt-1.5 inline-flex items-center gap-1 rounded-md border border-line px-2 py-1 text-[11px] font-medium text-graphite transition-opacity hover:text-ink disabled:opacity-50"
                  >
                    <RefreshCw className="size-3" aria-hidden="true" />
                    {refreshingSignals ? 'Working…' : 'Rescore'}
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}
          {serverNotice ? (
            <div className="flex items-start gap-3 border-t border-line/60 pt-3">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-status-warning" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <p className="text-[12px] text-graphite">{serverNotice.reason}</p>
                {serverNotice.rescore ? (
                  <button
                    onClick={runIntelligenceRefresh}
                    disabled={refreshingSignals}
                    className="mt-1.5 inline-flex items-center gap-1 rounded-md border border-line px-2 py-1 text-[11px] font-medium text-graphite transition-opacity hover:text-ink disabled:opacity-50"
                  >
                    <RefreshCw className="size-3" aria-hidden="true" />
                    {refreshingSignals ? 'Working…' : 'Rescore'}
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}
          {excludedCount > 0 && (
            <p role="status" className="border-t border-line/60 pt-3 text-[12px] text-graphite">
              {excludedContextNote(excludedCount)}
            </p>
          )}
        </section>
      )}

      {/* Lead Status Control */}
      {!isTerminal && (
        <div className="rounded-2xl border border-line bg-bone-raised/20 px-5 py-3 flex items-center justify-between">
          <span className="text-[12px] text-stone">Mark lead as:</span>
          <div className="flex items-center gap-2">
            <button
              disabled={markingAccepted}
              onClick={async () => {
                setMarkingAccepted(true)
                try {
                  await fetch(`/api/leads/${lead.id}/status`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status_type: 'meeting_booked' }) })
                  await refreshLead()
                } finally { setMarkingAccepted(false) }
              }}
              className="rounded-lg bg-status-success/10 px-2.5 py-1 text-[11px] font-medium text-status-success hover:bg-status-success/20 transition-colors disabled:opacity-50"
            >{markingAccepted ? "..." : "Meeting"}</button>
            <button
              disabled={markingAccepted}
              onClick={async () => {
                setMarkingAccepted(true)
                try {
                  await fetch(`/api/leads/${lead.id}/status`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status_type: 'not_interested' }) })
                  await refreshLead()
                } finally { setMarkingAccepted(false) }
              }}
              className="rounded-lg bg-status-danger/10 px-2.5 py-1 text-[11px] font-medium text-status-danger hover:bg-status-danger/20 transition-colors disabled:opacity-50"
            >{markingAccepted ? "..." : "Lost"}</button>
          </div>
        </div>
      )}

      {/* Score Breakdown */}
      {dimensions.length > 0 && (
        <details className="group rounded-2xl border border-line bg-bone-raised/20 overflow-hidden">
          <summary className="px-5 py-3 cursor-pointer flex items-center gap-2 select-none hover:bg-bone-raised/40 transition-colors">
            <Target className="size-4 text-cobalt-ink" />
            <span className="text-sm font-medium text-ink">Score Breakdown</span>
            <span className="ml-auto text-stone group-open:hidden"><ChevronDown className="size-4" /></span>
            <span className="ml-auto text-stone hidden group-open:inline"><ChevronUp className="size-4" /></span>
          </summary>
          <div className="space-y-3 border-t border-line/40 p-5">
            <div>
              <p className="text-[12px] text-graphite">
                {scoreExplanation({
                  displayScore,
                  canonicalScore: lead.canonicalScore ?? null,
                  qualification,
                })}
              </p>
              {reasons.length > 0 && (
                <ul className="mt-2 space-y-0.5">
                  {reasons.slice(0, 4).map((reason) => (
                    <li key={reason} className="text-[11px] text-ink">Strongest evidence: {reason}</li>
                  ))}
                </ul>
              )}
              {[...watchOut, ...missingInfo].length > 0 && (
                <ul className="mt-1 space-y-0.5">
                  {[...watchOut, ...missingInfo].slice(0, 4).map((gap) => (
                    <li key={gap} className="text-[11px] text-stone">Missing: {gap}</li>
                  ))}
                </ul>
              )}
            </div>
            <ScoreBreakdown
              dimensions={rawDimensions}
              calculation={scoreBreakdown?.calculation}
              decisionAdjustments={Array.isArray(scoreBreakdown?.decisionAdjustments) ? scoreBreakdown.decisionAdjustments.map(String) : []}
              canonicalScore={lead.canonicalScore ?? null}
              layout="grid"
            />
          </div>
        </details>
      )}

      {/* Decision Explainability — why this lead, why now */}
      {!isTerminal && lead.canonicalScore != null && (
        <DecisionExplainability
          title="Signals Relay weighed"
          positiveSignals={buildPositiveSignals(lead)}
          negativeSignals={buildNegativeSignals(lead, now)}
          recommendation={nextAction.reason}
          score={lead.canonicalScore}
          confidence={null}
          details={buildScoreDetails(lead)}
        />
      )}

      {/* Decision Trace — full lineage */}
      {!isTerminal && (
        <DecisionTraceView trace={buildDecisionTrace(lead.id, lead.company, lead.canonicalIntelligence as Record<string, unknown>)} />
      )}

      {/* Relationship State + Actions */}
      {!isTerminal && (
        <div className={cn('rounded-2xl border overflow-hidden', isTheirMove ? 'border-line/60 bg-bone-raised/30' : 'border-orange/20 bg-orange/[0.03]')}>
          <div className="px-5 py-3 border-b border-line flex items-center justify-between">
            <div className="flex items-center gap-2">
              {!isTheirMove && <span className="size-2 rounded-full bg-orange animate-pulse" />}
              {isTheirMove && <Clock className="size-3.5 text-stone" />}
              <span className="text-[13px] font-medium text-ink">{relationshipState.detail}</span>
            </div>
            {relationshipState.lastActionAt && <span className="text-[11px] text-stone">{timeAgo(relationshipState.lastActionAt, now)}</span>}
          </div>

          {draftMessage && (
            <p role="status" className="px-5 py-3 text-[12px] text-ink-muted">
              {draftMessage}
            </p>
          )}

          {/* Conversation preparation: recipient, sending profile, latest client
              intent, recommended objective, best next action and the top evidence
              a draft may cite. All stored/streamed state — never a second call. */}
          <div className="border-t border-line/40 px-5 py-3" aria-label="Conversation preparation">
            <p className="text-[10px] font-medium uppercase tracking-[0.14em] text-stone">Preparation</p>
            <div className="mt-2 grid gap-x-4 gap-y-1 text-[12px] text-graphite sm:grid-cols-2">
              <p><span className="font-medium text-ink">Recipient:</span> {recipient.fullName ?? 'Unknown'}{recipient.role ? ` · ${recipient.role}` : ''}{recipient.company ? ` · ${recipient.company}` : ''}</p>
              <p><span className="font-medium text-ink">Sending profile:</span> {senderLine}</p>
              {objectiveLabel && <p><span className="font-medium text-ink">Objective:</span> {objectiveLabel}</p>}
              {latestIntent && <p className="sm:col-span-2"><span className="font-medium text-ink">Latest intent:</span> {latestIntent}</p>}
              <p><span className="font-medium text-ink">Best next action:</span> {nextAction.primaryLabel}</p>
              {selectedEvidence.map((item) => (
                <p key={item.id} className="sm:col-span-2"><span className="font-medium text-ink">Evidence:</span> {clipProof(item.projectSummary)}</p>
              ))}
              {draftExplanation && <p className="sm:col-span-2"><span className="font-medium text-ink">Why:</span> {draftExplanation}</p>}
              {(generationMs != null || draftMeta) && (
                <p><span className="font-medium text-ink">Speed:</span> {generationMs != null ? `${generationMs} ms` : '—'}{draftMeta?.modelUsed ? ` · ${draftMeta.modelUsed}` : ''}{typeof draftMeta?.attempts === 'number' ? ` · ${draftMeta.attempts} attempt(s)` : ''}</p>
              )}
              {storedContext && (
                <p className="sm:col-span-2">
                  <span className="font-medium text-ink">User context:</span> {storedContext.kind} · {storedContext.attribution || 'rep-provided'} ·{' '}
                  {storedContext.approved ? 'approved' : 'not approved as evidence'} · “{clipProof(storedContext.excerpt, 120)}”
                </p>
              )}
            </div>

            {/* Details: full evidence attribution, routing mode/model and cost.
                Collapsed by default so the preparation view stays concise. */}
            <details className="mt-3 border-t border-line/40 pt-3">
              <summary className="cursor-pointer select-none text-[11px] font-medium text-cobalt-ink hover:underline">Details</summary>
              <div className="mt-2 space-y-1 text-[11px] text-graphite">
                {selectedEvidence.length > 0
                  ? selectedEvidence.map((item) => (
                      <p key={item.id}>Evidence: {clipProof(item.projectSummary)} · {evidenceAttribution(item, senderLine)}</p>
                    ))
                  : <p>Evidence: none matched.</p>}
                <p>Routing: {objectiveLabel ?? 'Automatic'} · {commMode} mode · model {draftMeta?.modelUsed ?? '—'}{typeof draftMeta?.attempts === 'number' ? ` · ${draftMeta.attempts} attempt(s)` : ''}</p>
                {costSummary && <p>Generation cost: {costSummary}</p>}
                {storedContext && (
                  <p>User context: {storedContext.attribution || 'rep-provided'} · {storedContext.approved ? 'approved as evidence' : 'not approved as evidence'}</p>
                )}
              </div>
            </details>

            {/* Rep-supplied transcript/document context. Text only; no media is
                read. Collapsed so the composer stays concise. */}
            <details className="mt-3 border-t border-line/40 pt-3">
              <summary className="cursor-pointer select-none text-[11px] font-medium text-cobalt-ink hover:underline">
                <span className="inline-flex items-center gap-1"><FileText className="size-3" /> Transcript / document context</span>
              </summary>
              <div className="mt-2 space-y-2">
                <p className="text-[11px] text-graphite">
                  Paste a transcript or document excerpt to ground the next draft. It is injected as clearly-labelled user context — never as approved evidence unless you approve it. No media is read or processed.
                </p>
                <div className="flex items-end gap-2">
                  <label className="text-[11px] text-stone">
                    Type
                    <select
                      value={contextKind}
                      onChange={(e) => setContextKind(e.target.value as TranscriptContextKind)}
                      className="ml-1 rounded-md border border-line bg-bone px-2 py-1 text-[12px] text-ink"
                    >
                      <option value="transcript">Transcript</option>
                      <option value="document">Document</option>
                    </select>
                  </label>
                  <label className="flex-1 text-[11px] text-stone">
                    Source attribution (optional)
                    <input
                      value={contextAttribution}
                      onChange={(e) => setContextAttribution(e.target.value)}
                      placeholder="e.g. Upwork interview transcript"
                      className="mt-1 w-full rounded-md border border-line bg-bone px-2 py-1.5 text-[12px] text-ink"
                    />
                  </label>
                </div>
                <textarea
                  value={contextText}
                  onChange={(e) => setContextText(e.target.value)}
                  rows={4}
                  placeholder="Paste the excerpt (text only)…"
                  className="w-full rounded-md border border-line bg-bone px-2 py-1.5 text-[12px] text-ink"
                />
                <label className="flex items-center gap-1.5 text-[11px] text-graphite">
                  <input type="checkbox" checked={contextApproved} onChange={(e) => setContextApproved(e.target.checked)} />
                  Approve as evidence (optional — otherwise context only)
                </label>
                {contextError && <p role="alert" className="text-[11px] text-status-danger">{contextError}</p>}
                <div className="flex items-center gap-2">
                  <Button size="sm" onClick={saveContext} loading={contextSaving} disabled={contextSaving || !contextText.trim()}>
                    <Check className="size-3" /> Save context
                  </Button>
                  {storedContext && <span className="text-[11px] text-graphite">Saved · {storedContext.kind}</span>}
                </div>
              </div>
            </details>
          </div>

          {generating && !draftText && (
            <div className="px-5 py-4 flex items-center gap-3">
              <div className="size-5 animate-spin rounded-full border-2 border-orange/30 border-t-orange" />
              <span className="text-[13px] text-ink">{generationStatus ?? 'Generating...'}</span>
            </div>
          )}

          {/* BUG-65: one visible, actionable error for one failed generation.
              It must render even when the failed attempt produced no draft. */}
          {!generating && draftFailed && generationStatus && (
            <div className="px-5 py-4">
              <div role="alert" className="flex items-center gap-2 rounded-lg bg-status-danger/5 px-3 py-2 text-[12px] text-status-danger">
                <AlertTriangle className="size-3 shrink-0" aria-hidden="true" />
                <span>{generationStatus}</span>
                <button onClick={() => generateDraft(mode)} className="ml-auto font-medium underline">Retry</button>
              </div>
            </div>
          )}

          {!generating && mode && draftText && (
            <div className="px-5 py-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-stone">
                  {mode === 'connection' ? 'Connection note' : mode === 'dm' ? 'Your message' : mode === 'reply' ? 'Reply' : 'Follow-up'}
                </span>
                <button onClick={() => { setMode(null); setDraftText('') }} className="text-stone hover:text-ink"><XCircle className="size-4" /></button>
              </div>
              <Textarea value={sentText || draftText} onChange={(e) => setSentText(e.target.value)} rows={5} className="text-[13px]" placeholder="Edit before sending..." />
              {hasUnfilledValues(sentText || draftText) && (
                <p role="alert" className="flex items-start gap-1.5 text-[12px] text-status-danger">
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" /> {UNFILLED_VALUES_MESSAGE}
                </p>
              )}
              {draftMeta?.qualityState && draftMeta.qualityState.status !== 'PASS' && (
                <div
                  role="status"
                  className={`flex items-start gap-2 rounded-lg px-3 py-2 text-[11px] ${
                    draftMeta.qualityState.unsafe
                      ? 'bg-status-danger/5 text-status-danger'
                      : 'bg-status-warning/5 text-graphite'
                  }`}
                >
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                  <span>
                    {draftMeta.qualityState.action || 'Review this draft before sending.'}
                    {draftMeta.qualityState.reasons?.length ? (
                      <span className="block text-graphite">{draftMeta.qualityState.reasons.slice(0, 2).join(' · ')}</span>
                    ) : null}
                  </span>
                </div>
              )}
              <div className="flex gap-2">
                <Button size="sm" onClick={() => logSend(sentText || draftText, mode)} disabled={sending || generationGate.hardBlocked || !(sentText || draftText).trim() || hasUnfilledValues(sentText || draftText)}>
                  <Send className="size-3" /> {sending ? 'Sending...' : 'Log as sent'}
                </Button>
                <Button size="sm" variant="ghost" disabled={hasUnfilledValues(sentText || draftText)} onClick={() => navigator.clipboard.writeText((sentText || draftText).trim())}>
                  <Copy className="size-3" /> Copy
                </Button>
                {/* One regeneration path — the same generator, no extra AI call. */}
                <Button size="sm" variant="ghost" loading={generating} onClick={() => generateDraft(mode)}>
                  <RefreshCw className="size-3" /> Regenerate
                </Button>
              </div>
              {dailyLimit > 0 && <p className="text-[10px] text-graphite">{todaySends}/{dailyLimit} sends used today</p>}
            </div>
          )}

          {!generating && !(mode && draftText) && (
            <div className="px-5 py-4 space-y-3">
              {/* Objective + communication mode. Selection is passed to the draft
                  request; Automatic lets the server derive it. A blocked lead
                  cannot be drafted, so both controls are disabled. */}
              <div className="space-y-2 border-b border-line/30 pb-3" aria-label="Objective and mode">
                <label className="block text-[11px] text-stone">
                  Objective
                  <select
                    value={objective}
                    disabled={!contact.allowed}
                    onChange={(e) => setObjective(e.target.value === 'automatic' ? 'automatic' : e.target.value as CommercialObjective)}
                    className="mt-1 w-full rounded-md border border-line bg-bone px-2 py-1.5 text-[12px] text-ink disabled:opacity-50"
                  >
                    <option value="automatic">Automatic</option>
                    {(Object.keys(COMMERCIAL_OBJECTIVE_LABEL) as CommercialObjective[]).map((key) => (
                      <option key={key} value={key}>{COMMERCIAL_OBJECTIVE_LABEL[key]}</option>
                    ))}
                  </select>
                </label>
                <div className="flex items-center gap-1" role="group" aria-label="Communication mode">
                  <span className="mr-1 text-[11px] text-stone">Mode</span>
                  {([
                    ['personal', 'Personal'],
                    ['commercial', 'Marketing'],
                    ['auto', 'Automatic'],
                  ] as const).map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      disabled={!contact.allowed}
                      aria-pressed={commMode === value}
                      onClick={() => setCommMode(value)}
                      className={cn(
                        'rounded-md px-2 py-1 text-[11px] font-medium transition-colors disabled:opacity-50',
                        commMode === value ? 'bg-solid text-on-solid' : 'bg-bone-raised/60 text-graphite hover:text-ink',
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {commMode === 'commercial' && (
                  <label className="block text-[11px] text-stone">
                    Product
                    <select
                      value={productId}
                      disabled={!contact.allowed}
                      onChange={(e) => setProductId(e.target.value)}
                      className="mt-1 w-full rounded-md border border-line bg-bone px-2 py-1.5 text-[12px] text-ink disabled:opacity-50"
                    >
                      <option value="">No product (no pitch)</option>
                      {products.map((p) => (
                        <option key={p.id} value={p.id}>{p.name}</option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
              {phase === 'connection_due' && !lead.connectionAcceptedAt && !leadLocked && (
                <div className="space-y-2">
                  {draftState === 'SKIPPED_BY_POLICY' && (
                    <p role="status" className="text-[11px] text-ink-muted">
                      {SKIP_POLICY_MESSAGE}
                    </p>
                  )}
                  {skipVerdict && draftState !== 'SKIPPED_BY_POLICY' && (
                    <p className="text-[11px] text-ink-muted">
                      Verdict is skip. Outreach is not recommended; the actions below are a manual override.
                    </p>
                  )}
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <Button size="sm" variant={skipVerdict ? 'outline' : undefined} onClick={() => generateDraft('connection')} disabled={loggingConnection || !canGenerate || generationGate.hardBlocked} className="w-full justify-center sm:flex-1">
                      <Send className="size-3.5" /> {skipVerdict ? 'Connect anyway (override)' : 'Generate connection note'}
                    </Button>
                    <Button size="sm" variant="outline" className="w-full justify-center sm:w-auto" loading={loggingConnection} disabled={loggingConnection || generationGate.hardBlocked} onClick={() => void sendWithoutNote()}>
                      Send without note
                    </Button>
                  </div>
                </div>
              )}
              {actionError && (
                <p role="alert" className="flex items-start gap-1.5 text-[12px] text-status-danger">
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" /> {actionError}
                </p>
              )}
              {hasUnansweredInbound && replyDraft.draftable && (
                <Button size="sm" onClick={() => generateDraft('reply')} disabled={generationGate.hardBlocked} className="w-full justify-center">
                  <MessageSquare className="size-3.5" /> {lastTrustedInbound ? `Reply to "${lastTrustedInbound.sentText?.slice(0, 40)}..."` : 'Generate reply'}
                </Button>
              )}
              {hasUnansweredInbound && !replyDraft.draftable && (
                <p role="status" className="text-[12px] text-graphite">{replyDraft.reason}</p>
              )}
              {(phase === 'connection_accepted' || phase === 'dm_due') && !messages.some((m) => m.type === 'dm' && m.sentText) && (
                <Button size="sm" onClick={() => generateDraft('dm')} disabled={generationGate.hardBlocked} className="w-full justify-center">
                  <MessageSquare className="size-3.5" /> Send first message
                </Button>
              )}
              {phase === 'connection_sent' && !lead.connectionAcceptedAt && (
                <p className="text-[12px] text-graphite">
                  Waiting for acceptance. The sent note and date stay in history. A follow-up is not due until they accept, you send the first message, and {followupDueIn} calendar days pass.
                </p>
              )}
              {phase === 'dm_sent' && !hasUnansweredInbound && lastConversationAt && (
                <p className="text-[12px] text-graphite">
                  Waiting for a reply. Follow-up is due <span suppressHydrationWarning>{followupDueLabel}</span> ({daysSinceConversation} of {followupDueIn} calendar days so far). Reason: no reply yet.
                </p>
              )}
              {phase === 'follow_up_due' && !hasUnansweredInbound && (
                <div className="space-y-2">
                  <p className="text-[12px] text-graphite">
                    Follow-up is due{followupDueLabel ? ` ${followupDueLabel}` : ''}. Reason: no reply after {followupDueIn} calendar days.
                  </p>
                  <Button size="sm" onClick={() => generateDraft('followup')} disabled={generationGate.hardBlocked} className="w-full justify-center">
                    <Send className="size-3.5" /> Send follow-up
                  </Button>
                </div>
              )}
              <div className="flex flex-wrap gap-2 pt-2 border-t border-line/30">
                {phase === 'connection_sent' && !lead.connectionAcceptedAt && (
                  leadLocked ? (
                    <p className="text-[11px] text-ink-muted">
                      Lead is closed ({lead.status}). The connection can&apos;t be marked accepted while it is locked.
                    </p>
                  ) : (
                    <Button size="sm" variant="outline" onClick={markAccepted} loading={markingAccepted}>
                      <Trophy className="size-3" /> Mark accepted
                    </Button>
                  )
                )}
                {phase === 'follow_up_due' && !hasUnansweredInbound && (
                  <Button size="sm" variant="outline" onClick={() => generateDraft('followup')} disabled={generationGate.hardBlocked}>
                    <Clock className="size-3" /> Follow up
                  </Button>
                )}
                <QuickReplyInput onSave={logInboundReply} />
              </div>
            </div>
          )}
        </div>
      )}

      {isTerminal && (
        <div className="rounded-2xl border border-line bg-bone-raised/30 px-5 py-3">
          <p className="text-[13px] text-graphite">{relationshipState.title}</p>
        </div>
      )}

      {/* Timeline — collapsed by default: the latest conversation and the next
          action lead the page; the full history is one disclosure away. */}
      <details className="group rounded-2xl border border-line bg-bone-raised/20 overflow-hidden">
        <summary className="px-5 py-3 cursor-pointer flex items-center gap-2 select-none hover:bg-bone-raised/40 transition-colors">
          <MessageSquare className="size-4 text-cobalt-ink" />
          <span className="text-sm font-medium text-ink">History</span>
          <span className="rounded-full bg-line/60 px-1.5 py-0.5 text-[10px] font-medium text-graphite">{timelineEntries.length}</span>
          <span className="ml-auto text-stone group-open:hidden"><ChevronDown className="size-4" /></span>
          <span className="ml-auto text-stone hidden group-open:inline"><ChevronUp className="size-4" /></span>
        </summary>
        <div className="border-t border-line/40">
          {/* The Won/Lost outcome is an event, not a message — without this row
              the History tab showed only the connection and no outcome
              (QA RQA-015). */}
          {outcomeEntry && (
            <div className="border-b border-line/30 bg-status-success/5 px-5 py-3">
              <div className="mb-1 flex items-center gap-2 text-[10px] text-graphite">
                <span className="rounded bg-status-success/10 px-1 py-0.5 text-[9px] font-medium uppercase text-status-success">Outcome</span>
                <span className="capitalize">{outcomeEntry.type}</span>
                {outcomeEntry.sentAt && <span>· {timeAgo(outcomeEntry.sentAt, now)}</span>}
              </div>
              <p className="text-[13px] text-ink">{outcomeEntry.sentText}</p>
            </div>
          )}
          {timelineEntries.length === 0 ? (
            <p className="py-8 text-center text-[13px] text-stone">No messages yet. Generate one above.</p>
          ) : (
            <div className="divide-y divide-line/30">
              {timelineEntries.map((msg) => (
                <div key={msg.id} className="px-5 py-3">
                  <div className="flex items-center gap-2 text-[10px] text-graphite mb-1">
                    <span className={cn('rounded px-1 py-0.5 text-[9px] font-medium uppercase',
                      msg.direction === 'inbound' ? 'bg-orange/10 text-orange-ink' : 'bg-cobalt/10 text-cobalt-ink'
                    )}>
                      {msg.direction === 'inbound' ? '← Received' : '→ Sent'}
                    </span>
                    <span className="capitalize">{msg.type === 'inbound_first' ? 'Received' : msg.type}</span>
                    {msg.sentAt && <span>· {timeAgo(msg.sentAt, now)}</span>}
                  </div>
                  <p className="text-[13px] text-ink whitespace-pre-wrap">{msg.sentText || (msg.type === 'connection' ? 'Connection request sent (no note).' : '(empty)')}</p>
                  {msg.direction !== 'inbound' && (msg.sentText || msg.type !== 'connection') && (
                    <div className="mt-1">
                      <MessageFlagControl
                        leadId={lead.id}
                        messageId={msg.id}
                        item={feedbackByMessage.get(msg.id) ?? null}
                        onFlagged={reloadFeedback}
                      />
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </details>

      {/* Context */}
      {(lead.company || lead.contactTitle || lead.signalEvidence || lead.rawInput || (lead.tags?.length ?? 0) > 0) && (
        <details className="group rounded-2xl border border-line bg-bone-raised/20 overflow-hidden">
          <summary className="px-5 py-3 cursor-pointer flex items-center gap-2 select-none hover:bg-bone-raised/40 transition-colors">
            <Sparkles className="size-4 text-cobalt-ink" />
            <span className="text-sm font-medium text-ink">Context</span>
            <span className="ml-auto text-stone group-open:hidden"><ChevronDown className="size-4" /></span>
            <span className="ml-auto text-stone hidden group-open:inline"><ChevronUp className="size-4" /></span>
          </summary>
          <div className="grid gap-3 p-5 border-t border-line/40 sm:grid-cols-2">
            <div className="rounded-lg border border-line/50 bg-bone p-3">
              <p className="text-[10px] font-medium uppercase tracking-wider text-stone mb-1">Company</p>
              <p className="text-[13px] text-ink">{lead.company?.trim() && lead.company !== 'Unknown company' ? lead.company : 'Unknown'}</p>
            </div>
            <div className="rounded-lg border border-line/50 bg-bone p-3">
              <p className="text-[10px] font-medium uppercase tracking-wider text-stone mb-1">Title</p>
              <p className="text-[13px] text-ink">{stripEmployerFromTitle(lead.contactTitle, lead.company) || 'Unknown'}</p>
            </div>
            {lead.signalEvidence && (
              <div className="rounded-lg border border-line/50 bg-bone p-3 sm:col-span-2">
                <p className="text-[10px] font-medium uppercase tracking-wider text-stone mb-1">Signal evidence</p>
                <p className="text-[12px] text-ink whitespace-pre-wrap">{lead.signalEvidence}</p>
              </div>
            )}
            {lead.rawInput?.trim() && (
              <details className="group/raw rounded-lg border border-line/50 bg-bone p-3 sm:col-span-2">
                <summary className="cursor-pointer select-none text-[11px] font-medium text-cobalt-ink hover:underline">
                  View original pasted evidence
                </summary>
                <p className="mt-1 text-[10px] text-graphite">Exactly what was pasted when this lead was analyzed.</p>
                <pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-md bg-bone-raised/60 p-2 font-mono text-[11px] text-ink">{lead.rawInput}</pre>
              </details>
            )}
            {(lead.tags?.length ?? 0) > 0 && (
              <div className="rounded-lg border border-line/50 bg-bone p-3 sm:col-span-2">
                <p className="text-[10px] font-medium uppercase tracking-wider text-stone mb-1">Tags</p>
                <div className="flex flex-wrap gap-1">
                  {(lead.tags ?? []).map((tag) => (
                    <span key={tag} className="rounded-full bg-line/40 px-2 py-0.5 text-[10px] text-ink/70">{tag}</span>
                  ))}
                </div>
              </div>
            )}
          </div>
        </details>
      )}
    </div>
  )
}

function QuickReplyInput({ onSave }: { onSave: (text: string) => Promise<void> }) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [saving, setSaving] = useState(false)
  if (!open) {
    return (
      <button onClick={() => setOpen(true)} className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-xs text-graphite hover:border-orange/30 hover:text-ink transition-colors">
        <Reply className="size-3" /> They replied
      </button>
    )
  }
  return (
    <div className="flex-1 min-w-[200px] space-y-2">
      <Textarea value={text} onChange={(e) => setText(e.target.value)} rows={2} className="text-[12px]" placeholder="Paste their reply..." />
      <div className="flex gap-2">
        <Button size="sm" disabled={!text.trim() || saving} onClick={() => { setSaving(true); onSave(text).finally(() => { setSaving(false); setText(''); setOpen(false); }) }}>
          <Check className="size-3" /> Log reply
        </Button>
        <Button size="sm" variant="ghost" onClick={() => { setOpen(false); setText('') }}>Cancel</Button>
      </div>
    </div>
  )
}

/**
 * Renders the canonical display label from `computeRelationshipState`. The
 * internal `phase` is never shown raw: a lead the rep owes a reply to reads
 * "Needs reply", not "Replied" (REL-QA-005).
 */
function StatusPill({ label }: { label: string }) {
  const tone = /needs reply|follow-up|overdue/i.test(label)
    ? 'bg-orange/10 text-orange-ink'
    : /waiting|pending|accepted/i.test(label)
      ? 'bg-cobalt/10 text-cobalt-ink'
      : /connected|closed/i.test(label)
        ? 'bg-status-success/10 text-status-success'
        : 'bg-bone-raised text-graphite'
  return <span className={cn('rounded-full px-2.5 py-1 text-[11px] font-medium', tone)}>{label}</span>
}

function clipProof(text: string | null | undefined, max = 180): string {
  const t = (text ?? '').replace(/\s+/g, ' ').trim()
  return t.length > max ? `${t.slice(0, max - 1)}…` : t
}

/** Source attribution for one evidence row: who sent it, which proof, and
 * whether the client may be named. Pure — unit-tested without a DOM. */
export function evidenceAttribution(item: ProofItem, senderLine: string): string {
  const client = item.clientName ? `client ${item.clientName}` : 'client not nameable'
  return `Source: ${senderLine} · proof ${item.id} · ${client}`
}

/** Total estimated cost from the draft API's call log; null when absent/zero. */
export function draftCostSummary(
  callLog: Array<{ costTier?: string; host?: string; estimatedCostUsd?: number }> | undefined,
): string | null {
  if (!callLog || callLog.length === 0) return null
  const total = callLog.reduce((sum, call) => sum + (typeof call.estimatedCostUsd === 'number' ? call.estimatedCostUsd : 0), 0)
  if (total <= 0) return null
  const hosts = [...new Set(callLog.map((call) => call.host).filter((h): h is string => Boolean(h)))].join(', ')
  return `$${total.toFixed(4)}${hosts ? ` · ${hosts}` : ''}`
}

function timeAgo(iso: string | null, now: number = Date.now()): string {
  if (!iso) return ''
  const diff = now - new Date(iso).getTime()
  // A clock skew or a stale `now` must never render "-1122527m ago".
  if (diff < 60_000) return 'just now'
  const days = Math.floor(diff / 86_400_000)
  if (days > 0) return `${days}d ago`
  const hrs = Math.floor(diff / 3_600_000)
  if (hrs > 0) return `${hrs}h ago`
  return `${Math.floor(diff / 60_000)}m ago`
}

/** Stored score rows for a lead, normalized once. Each row's share of its own maximum (0-1). */
function leadDimensionShares(lead: LeadDetail): Map<string, { share: number; label: string; points: number | null; max: number | null }> {
  let ci = lead.canonicalIntelligence as Record<string, unknown> | string | null | undefined
  if (typeof ci === 'string') { try { ci = JSON.parse(ci) as Record<string, unknown> } catch { ci = null } }
  const breakdown = (ci && typeof ci === 'object' ? (ci as Record<string, unknown>).scoreBreakdown : null) as Record<string, unknown> | null
  const dims = normalizeScoreDimensions(Array.isArray(breakdown?.dimensions) ? breakdown.dimensions : [])
  const out = new Map<string, { share: number; label: string; points: number | null; max: number | null }>()
  for (const d of dims) {
    const share = d.points != null && d.max != null && d.max > 0 ? d.points / d.max : 0
    out.set(d.key, { share, label: d.label, points: d.points, max: d.max })
  }
  return out
}

function canonicalBuyerIntent(lead: LeadDetail): { level: string | null; verified: boolean } {
  const intent = (lead.buyerIntent ?? {}) as Record<string, unknown>
  return {
    level: typeof intent.buyerIntentLevel === 'string' ? intent.buyerIntentLevel : null,
    verified: intent.verifiedBuyerRequest === true,
  }
}

export function buildPositiveSignals(lead: LeadDetail): string[] {
  const signals: string[] = []
  const byKey = leadDimensionShares(lead)
  const display = getLeadDisplayScore(lead)
  const intent = canonicalBuyerIntent(lead)

  if ((byKey.get('fit')?.share ?? 0) >= 0.7) signals.push('Strong capability fit — matches what you deliver')
  if (intent.verified) signals.push('Verified request for outside help')
  else if (intent.level === 'HIGH') signals.push('High buyer intent')
  else if ((byKey.get('buyerIntent')?.share ?? 0) >= 0.6) signals.push('Verified request for outside help')
  if ((byKey.get('timing')?.share ?? 0) >= 0.6) signals.push('Current buyer timing or recent activity')
  if ((byKey.get('commercialPotential')?.share ?? 0) >= 0.5) signals.push('High commercial potential')
  if ((byKey.get('authority')?.share ?? 0) >= 0.75) signals.push(`Decision maker${lead.contactTitle ? ` (${lead.contactTitle})` : ''}`)
  if (display.qualification === 'STRONG' || display.qualification === 'WORTH_PURSUING') signals.push(`Scored ${display.label.toLowerCase()}`)

  return signals
}

export function buildNegativeSignals(lead: LeadDetail, now: number = Date.now()): string[] {
  const signals: string[] = []
  const byKey = leadDimensionShares(lead)
  const display = getLeadDisplayScore(lead)
  const intent = canonicalBuyerIntent(lead)

  // Never contradict the canonical decision: a HIGH / verified request is not
  // "no verified buyer request", whatever the dimension share says.
  if (!intent.verified && intent.level !== 'HIGH' && (byKey.get('buyerIntent')?.share ?? 1) < 0.3) {
    signals.push('No verified buyer request')
  }
  if ((byKey.get('timing')?.share ?? 1) < 0.4) signals.push('No current buyer timing')
  if ((byKey.get('access')?.share ?? 1) < 0.4) signals.push('May be hard to reach or engage')
  if ((byKey.get('evidenceQuality')?.share ?? 1) < 0.4) signals.push('Limited evidence — research before acting')
  if (display.qualification === 'SKIP' || display.qualification === 'LOW') signals.push(`Scored ${display.label.toLowerCase()}`)
  if (lead.status === 'new' && lead.createdAt) {
    const days = (now - new Date(lead.createdAt).getTime()) / 86_400_000
    if (days > 14) signals.push(`Aging lead (${Math.round(days)} days) — signal may be stale`)
  }

  return signals
}

function buildScoreDetails(lead: LeadDetail): { label: string; value: string }[] {
  const byKey = leadDimensionShares(lead)
  const details = [...byKey.values()].map((d) => ({
    label: d.label,
    value: d.points != null && d.max != null ? `${Math.round(d.points * 10) / 10}/${d.max}` : '—',
  }))
  const display = getLeadDisplayScore(lead)
  details.push({ label: 'Total', value: display.canonical != null ? `${display.canonical}/100 · ${display.text}` : display.text })
  return details
}
