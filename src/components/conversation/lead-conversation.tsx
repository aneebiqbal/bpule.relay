'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import {
  AlertTriangle,
  Check,
  ClipboardPaste,
  Copy,
  ExternalLink,
  RefreshCw,
  Send,
  Sparkles,
  Wand2,
} from 'lucide-react'
import { cn } from 'cn'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { useTabsKeyboard } from '@/components/ui/tabs'
import { Collapsible } from '@/components/chats/collapsible'
import { notifyError, notifySuccess } from '@/lib/ui/notify'
import { MessageFlagControl, useLeadFeedback, type LeadFeedbackItem } from '@/components/conversation/message-flag'
import type { ConversationView } from '@/lib/conversation/service'
import type { ComposeIntent, ComposerDraft, ConversationTurn } from '@/lib/conversation/types'
import { CONNECTION_NOTE_LIMIT } from '@/lib/conversation/limits'
import { sendIdempotencyKey } from '@/lib/conversation/canonical-message'
import { VERIFICATION_META } from '@/lib/sales/sender-provenance'
import { formatFullTimestamp } from '@/lib/ui/time'
import { REPLY_STRATEGY_META, type ReplyStrategy } from '@/lib/conversation/types'
import { PERMISSION_LABEL } from '@/lib/sales/relationship-intelligence'

const INTENT_LABEL: Record<ComposeIntent, string> = {
  connection: 'Connection note',
  dm: 'First message',
  followup: 'Follow-up',
  reply: 'Reply',
  custom: 'Message',
}

const THREAD_INTENTS: ComposeIntent[] = ['connection', 'dm', 'followup', 'reply', 'custom']

const REFINEMENTS: Array<{ label: string; instruction: string }> = [
  { label: 'Shorter', instruction: 'Make it shorter and tighter. Keep the same job.' },
  { label: 'Warmer', instruction: 'Make it warmer and more personal, still concise.' },
  { label: 'More direct', instruction: 'Make it more direct and confident. Cut any hedging.' },
  { label: 'Propose a call', instruction: 'End by proposing a short 15-20 minute call with two concrete time options this week.' },
  { label: 'Answer their question', instruction: 'Answer the client\'s latest question fully and concretely first.' },
  { label: 'Add a relevant example', instruction: 'Add one short, relevant example from what I can claim, only if it fits.' },
]

type Mode = 'write' | 'client'

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}), 'X-Relay-Handle-Error': '1' } })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error((data as { error?: string }).error || 'Request failed.')
  return data as T
}

function formatTime(iso: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

function formatDay(iso: string | null): string {
  if (!iso) return 'Earlier'
  const d = new Date(iso)
  const today = new Date()
  const yesterday = new Date(Date.now() - 86_400_000)
  if (d.toDateString() === today.toDateString()) return 'Today'
  if (d.toDateString() === yesterday.toDateString()) return 'Yesterday'
  return d.toLocaleDateString([], { month: 'short', day: 'numeric', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' })
}


/** Canonical next action → one short CTA label. No state change, just focus. */
function ctaLabel(action: string): string {
  switch (action) {
    case 'SEND_REPLY':
      return 'Reply now'
    case 'SEND_FOLLOWUP':
      return 'Follow up'
    case 'SEND_CONNECTION':
      return 'Send connection'
    case 'SEND_DM':
      return 'Send first message'
    default:
      return 'Continue'
  }
}

function toLocalInput(date: Date): string {
  const off = date.getTimezoneOffset()
  return new Date(date.getTime() - off * 60_000).toISOString().slice(0, 16)
}

/**
 * The sending identity for this thread, chosen from the profiles the rep can
 * actually operate. The lead's stored sender is the preselect; the rep may
 * switch, and the choice is persisted so attribution stays correct.
 */
function SendingProfileControl({
  leadId,
  sendingProfile,
}: {
  leadId: string
  sendingProfile?: string | null
}) {
  const [options, setOptions] = useState<Array<{ id: string; name: string }>>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    fetch(`/api/leads/${leadId}/sender-profiles`, { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled) return
        setOptions(data?.options ?? [])
        setSelectedId(data?.selectedId ?? null)
        setLoaded(true)
      })
      .catch(() => {
        if (!cancelled) setLoaded(true)
      })
    return () => {
      cancelled = true
    }
  }, [leadId])

  async function change(event: React.ChangeEvent<HTMLSelectElement>) {
    const next = event.target.value || null
    const previous = selectedId
    setSelectedId(next)
    setError(null)
    setBusy(true)
    try {
      const res = await fetch(`/api/leads/${leadId}/sender-profiles`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ senderProfileId: next }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error ?? 'Could not update the sending profile.')
    } catch (err) {
      setSelectedId(previous)
      setError(err instanceof Error ? err.message : 'Could not update the sending profile.')
    } finally {
      setBusy(false)
    }
  }

  if (options.length === 0) {
    // No operable profile: keep the honest state and the canonical assign path.
    if (!loaded || sendingProfile) {
      return (
        <span className="inline-flex min-w-0 items-center gap-1 text-[11px] text-stone">
          Sending as{' '}
          <span className="truncate font-medium text-graphite">{sendingProfile ?? 'No sending profile'}</span>
        </span>
      )
    }
    return (
      <span className="inline-flex min-w-0 items-center gap-1 text-[11px] text-stone">
        Sending as{' '}
        <span className="text-status-warning">No sending profile</span>
        <Link href="/team/profiles" className="text-cobalt-ink hover:underline">Assign profile</Link>
      </span>
    )
  }

  return (
    <label className="inline-flex min-w-0 items-center gap-1 text-[11px] text-stone">
      Sending as
      <select
        value={selectedId ?? ''}
        onChange={(event) => void change(event)}
        disabled={busy}
        className="max-w-[180px] truncate rounded-md border border-line bg-bone px-1.5 py-0.5 text-[11px] font-medium text-ink transition-colors hover:bg-bone-raised focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange/40 disabled:opacity-60"
      >
        {selectedId === null && <option value="">Choose a profile</option>}
        {options.map((option) => (
          <option key={option.id} value={option.id}>{option.name}</option>
        ))}
      </select>
      {busy && <span className="text-[11px] text-stone">Saving…</span>}
      {error && <span role="alert" className="text-[11px] text-status-danger">{error}</span>}
    </label>
  )
}

/**
 * Chat-style conversation for one lead: the thread, the AI composer under it,
 * and (full variant) what Relay knows about the deal on the right.
 * Sending stays manual (LinkedIn): copy the message, send it there, log it.
 *
 * The `thread` variant is the Inbox workspace: the page owns the identity
 * header, so the thread is just the scrolling timeline plus a pinned,
 * progressively-disclosed composer.
 */
export function LeadConversation({
  leadId,
  onChanged,
  variant = 'full',
  sendingProfile = null,
}: {
  leadId: string
  onChanged?: () => void
  /** 'thread' drops the deal sidebar — /chats renders its own intelligence pane. */
  variant?: 'full' | 'thread'
  /** Sending identity shown next to the composer so a rep never logs under an unclear profile. */
  sendingProfile?: string | null
}) {
  const [view, setView] = useState<ConversationView | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [mode, setMode] = useState<Mode>('write')
  const modeTabs = useTabsKeyboard<Mode>(['write', 'client'], mode, setMode)
  const [intent, setIntent] = useState<ComposeIntent>('custom')
  const [text, setText] = useState('')
  const [draft, setDraft] = useState<ComposerDraft | null>(null)
  const [issues, setIssues] = useState<string[]>([])
  const [composing, setComposing] = useState(false)
  // BUG-65: synchronous guard against a double-click opening two compose calls.
  const composingRef = useRef(false)
  const [sending, setSending] = useState(false)
  // Set when a send fails: the optimistic turn is rolled back and the composer
  // offers an inline retry with the draft preserved.
  const [sendError, setSendError] = useState<string | null>(null)
  // Identifies this compose for the send idempotency key. One id per compose:
  // a double-submit or a retry reuses it (deduped), a fresh compose gets a new
  // one. Cleared after a successful send so the next message is a new action.
  const composeIdRef = useRef('')
  const [applyingCorrection, setApplyingCorrection] = useState(false)
  const [instruction, setInstruction] = useState('')
  // How to handle a decline. Null = Relay chooses from the conversation state.
  const [strategy, setStrategy] = useState<ReplyStrategy | null>(null)
  const [clientText, setClientText] = useState('')
  // Blank = "now". A default captured at page load went stale and could
  // date the client's message before our own latest message.
  const [clientAt, setClientAt] = useState('')
  const [savingClient, setSavingClient] = useState(false)
  const [copied, setCopied] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  // Rep weak-message flags for this lead, keyed by message id. One request for
  // the whole thread; a flag renders its own reviewed state in place.
  const { byMessage: feedbackByMessage, reload: reloadFeedback } = useLeadFeedback(leadId)
  const moreRef = useRef<HTMLDivElement | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const bottomRef = useRef<HTMLDivElement | null>(null)
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const hydrated = useRef(false)

  const applyView = useCallback((v: ConversationView, { keepComposer = false } = {}) => {
    setView(v)
    if (!keepComposer) {
      setDraft(v.draft)
      setText(v.draft?.text ?? '')
      setIntent(v.draft?.intent ?? v.suggestedIntent)
      setIssues([])
    }
  }, [])

  const load = useCallback(async () => {
    try {
      const v = await api<ConversationView>(`/api/leads/${leadId}/conversation`)
      applyView(v)
      setLoadError(null)
      hydrated.current = true
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Could not load the conversation.')
    }
  }, [leadId, applyView])

  useEffect(() => { void load() }, [load])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: 'end' })
  }, [view?.thread.length])

  // The composer's "More" panel: Escape closes it, focus returns to the trigger.
  useEffect(() => {
    if (!moreOpen) return
    const previouslyFocused = document.activeElement as HTMLElement | null
    const onDown = (event: MouseEvent) => {
      if (moreRef.current && !moreRef.current.contains(event.target as Node)) setMoreOpen(false)
    }
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && setMoreOpen(false)
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
      previouslyFocused?.focus?.()
    }
  }, [moreOpen])

  // Autosave the composer so a draft survives navigation.
  useEffect(() => {
    if (!hydrated.current) return
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(() => {
      if ((draft?.text ?? '') === text) return
      void api(`/api/leads/${leadId}/conversation/draft`, { method: 'PUT', body: JSON.stringify({ text, intent }) }).catch(() => {})
    }, 900)
    return () => { if (saveTimer.current) clearTimeout(saveTimer.current) }
  }, [text, intent, leadId, draft?.text])

  const compose = useCallback(async (opts: { instruction?: string; refine?: boolean } = {}) => {
    if (composingRef.current) return
    composingRef.current = true
    setComposing(true)
    try {
      const res = await api<{ draft: ComposerDraft; issues: string[]; fallback: boolean }>(`/api/leads/${leadId}/conversation/compose`, {
        method: 'POST',
        body: JSON.stringify({
          intent,
          instruction: opts.instruction ?? null,
          previousText: opts.refine && text.trim() ? text : null,
          strategy,
        }),
      })
      setDraft(res.draft)
      setText(res.draft.text)
      setIssues(res.issues)
      setInstruction('')
      // The composer runs the canonical greeting guard, so the new draft is
      // safe; the cached-draft warning no longer applies to it.
      setView((v) => (v ? { ...v, draftIdentity: null } : v))
      if (res.fallback) notifyError('AI is unavailable right now. A plain template was filled in.', 'AI unavailable')
    } catch (err) {
      notifyError(err instanceof Error ? err.message : 'Could not write the message.', 'Could not write the message')
    } finally {
      composingRef.current = false
      setComposing(false)
    }
  }, [leadId, intent, text, strategy])

  const copy = useCallback(async () => {
    if (!text.trim()) return false
    try {
      await navigator.clipboard.writeText(text.trim())
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
      return true
    } catch {
      notifyError('Copy failed. Select the text and copy it manually.', 'Copy failed')
      return false
    }
  }, [text])

  const logSent = useCallback(async ({ copyFirst }: { copyFirst: boolean }) => {
    if (!text.trim() && intent !== 'connection') return
    // Server-side guard is authoritative; this keeps a stale cached click from
    // logging a draft the UI is warning about.
    if (view?.draftIdentity && !view.draftIdentity.ok && draft?.text === text) {
      notifyError('Resolve the greeting warning before logging this as sent.', 'Not logged')
      return
    }
    const snapshot = view
    const message = text.trim()
    if (copyFirst) await copy()
    setSendError(null)
    if (!composeIdRef.current) composeIdRef.current = crypto.randomUUID()
    // Optimistic: the rep sees their message immediately. The server response
    // replaces it; a failure rolls it back and offers an inline retry.
    const optimistic: ConversationTurn = {
      id: `pending-${Date.now()}`,
      role: 'me',
      kind: intent === 'connection' ? 'connection' : intent === 'followup' ? 'followup' : intent === 'dm' ? 'dm' : 'reply',
      text: message,
      at: new Date().toISOString(),
    }
    setView((v) => (v ? { ...v, thread: [...v.thread, optimistic] } : v))
    setSending(true)
    try {
      const v = await api<ConversationView>(`/api/leads/${leadId}/conversation/send`, {
        method: 'POST',
        body: JSON.stringify({ text, intent, idempotencyKey: sendIdempotencyKey(leadId, intent, composeIdRef.current) }),
      })
      applyView(v)
      notifySuccess('Logged as sent. Relay will track the reply and follow-up.', 'Logged')
      onChanged?.()
      composeIdRef.current = ''
      textareaRef.current?.focus()
    } catch (err) {
      if (snapshot) setView(snapshot)
      const msg = err instanceof Error ? err.message : 'Could not log the message.'
      // The inline banner is the notification; a second toast for the same
      // cause is a repeated error notification.
      setSendError(msg)
    } finally {
      setSending(false)
    }
  }, [text, intent, leadId, draft, view, copy, applyView, onChanged])

  const applyCorrection = useCallback(async () => {
    const correction = view?.identityCorrection
    if (!correction || !correction.appliable) return
    setApplyingCorrection(true)
    try {
      await api(`/api/leads/${leadId}/identity-correction`, {
        method: 'POST',
        body: JSON.stringify({
          field: correction.field,
          action: correction.action === 'clear' ? 'clear' : 'replace',
          proposed: correction.proposed,
        }),
      })
      await load()
      onChanged?.()
      notifySuccess('Identity updated. Research, scores and cached drafts were invalidated.', 'Identity updated')
    } catch (err) {
      notifyError(err instanceof Error ? err.message : 'Could not apply the correction.', 'Not updated')
    } finally {
      setApplyingCorrection(false)
    }
  }, [view?.identityCorrection, leadId, load, onChanged])

  const addClientMessage = useCallback(async () => {
    if (!clientText.trim()) return
    setSavingClient(true)
    try {
      const receivedAt = clientAt ? new Date(clientAt).toISOString() : null
      const v = await api<ConversationView>(`/api/leads/${leadId}/conversation/inbound`, {
        method: 'POST',
        body: JSON.stringify({ text: clientText, receivedAt }),
      })
      applyView(v, { keepComposer: Boolean(text.trim()) })
      if (!text.trim()) setIntent(v.suggestedIntent)
      setClientText('')
      setClientAt('')
      setMode('write')
      onChanged?.()
    } catch (err) {
      notifyError(err instanceof Error ? err.message : 'Could not add the message.', 'Not added')
    } finally {
      setSavingClient(false)
    }
  }, [clientText, clientAt, leadId, applyView, text, onChanged])

  const groups = useMemo(() => {
    const out: Array<{ day: string; turns: ConversationTurn[] }> = []
    for (const turn of view?.thread ?? []) {
      const day = formatDay(turn.at)
      const last = out.at(-1)
      if (last && last.day === day) last.turns.push(turn)
      else out.push({ day, turns: [turn] })
    }
    return out
  }, [view?.thread])

  if (loadError) {
    return (
      <div className="rounded-2xl border border-line bg-bone-raised/20 p-6 text-center">
        <p className="text-[13px] text-ink">{loadError}</p>
        <Button variant="secondary" size="sm" className="mt-3" onClick={() => void load()}>
          <RefreshCw className="size-3" aria-hidden="true" /> Retry
        </Button>
      </div>
    )
  }
  if (!view) {
    return <div className="h-64 animate-pulse rounded-2xl border border-line bg-bone-raised/30" role="status" aria-label="Loading conversation" />
  }

  const memory = view.memory
  const facts = memory.facts
  const firstName = view.contactName?.split(/\s+/)[0] ?? 'Client'
  const charCount = text.trim().length
  const overLimit = intent === 'connection' && charCount > CONNECTION_NOTE_LIMIT
  const lastTurn = view.thread.at(-1) ?? null
  const systemEvent =
    memory.stage === 'lost' ? { label: 'Client declined', at: lastTurn?.at ?? null }
    : memory.stage === 'won' ? { label: 'Deal won', at: lastTurn?.at ?? null }
    : null
  // Strategy choices only appear when there is a refusal to handle; otherwise
  // they are noise and an opt-out must never see a "collaboration" pitch.
  const declined =
    view.nextAction.closedReason === 'client_declined' ||
    memory.lastClientAnalysis?.intent === 'not_interested' ||
    memory.lastClientAnalysis?.intent === 'not_now'
  const optedOut = view.nextAction.relationship?.communicationPermission === 'opted_out'
  // A cached draft that greets the wrong person is reviewable: send stays
  // blocked until the rep edits it or generates a fresh draft.
  const cachedDraftIsActive = Boolean(view.draft && draft?.text === text)
  const identityWarning =
    cachedDraftIsActive && view.draftIdentity && !view.draftIdentity.ok ? view.draftIdentity : null
  const sendBlocked = Boolean(identityWarning)
  // A stored name that is a company/email/handle/headline, or that matches the
  // sending profile, is flagged for the rep. It never blocks a send: the
  // greeting guard already omits an unreadable salutation.
  const contaminatedIdentity =
    view.contactIdentity && ['company', 'email', 'handle', 'headline', 'sender-name'].includes(view.contactIdentity.kind)
      ? view.contactIdentity
      : null
  // The canonical relationship carries the communication permission; it is shown
  // before the composer so a restricted conversation is never prepared blindly.
  const relationshipPermission = view.nextAction.relationship ?? null

  return (
    // Thread variant sits under the page's ThreadHeader: flex-1 fills only the
    // remaining height. h-full here would add the header's height on top and
    // clip the composer at the bottom of the overflow-hidden workspace.
    <div className={cn('grid gap-4', variant === 'full' ? 'h-full lg:grid-cols-[minmax(0,1fr)_300px]' : 'min-h-0 flex-1')}>
      {/* h-full + internal scroll: the thread must fill the workspace instead of
          stopping at a fixed 520px and leaving a dead band above the composer. */}
      <section className="flex h-full min-h-0 flex-col overflow-hidden rounded-2xl border border-line bg-bone-raised" aria-label="Conversation">
        {variant === 'full' && (
          <header className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
            <span className="rounded-full bg-cobalt/10 px-2 py-0.5 text-[11px] font-medium text-cobalt-ink">{view.stageLabel}</span>
            <Link href={`/leads/${leadId}?tab=overview`} className="text-[11px] text-cobalt-ink hover:underline">Move stage →</Link>
            <span className={cn('text-[12px] font-medium', view.nextAction.requiresAction ? 'text-orange-ink' : 'text-graphite')}>
              {view.nextAction.primaryLabel}
            </span>
            <span className="text-[11px] text-graphite">{view.nextAction.reason}</span>
            {/* The full variant is the lead workspace's Conversation tab. It
                owns no page header, so it must state the sending identity —
                otherwise a draft can be written under an unintended profile. */}
            <SendingProfileControl leadId={leadId} sendingProfile={sendingProfile} />
            {view.url && (
              <a href={view.url} target="_blank" rel="noopener" className="ml-auto inline-flex items-center gap-1 text-[11px] text-cobalt-ink hover:underline">
                Open on LinkedIn <ExternalLink className="size-3" aria-hidden="true" />
              </a>
            )}
          </header>
        )}

        <div
          className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4"
          tabIndex={0}
          aria-label="Message list"
        >
          {view.thread.length === 0 && (
            <p className="py-10 text-center text-[12px] text-stone">
              No messages yet. Write the first one below, or paste a message {firstName} sent you.
            </p>
          )}
          {groups.map((g) => (
            <div key={g.day} className="space-y-2.5">
              <p className="text-center text-[10px] uppercase tracking-[0.12em] text-stone">{g.day}</p>
              {g.turns.map((turn) => (
                <Bubble
                  key={turn.id}
                  turn={turn}
                  leadId={leadId}
                  name={turn.role === 'me' ? 'You' : view.contactName ?? 'Client'}
                  timezone={view.timezone}
                  feedback={turn.role === 'me' ? feedbackByMessage.get(turn.id) ?? null : null}
                  onFlagged={reloadFeedback}
                />
              ))}
            </div>
          ))}
          {systemEvent && (
            <div className="flex items-center gap-3 py-1" aria-label={`${systemEvent.label}${systemEvent.at ? ` at ${formatTime(systemEvent.at)}` : ''}`}>
              <span className="h-px flex-1 bg-line" aria-hidden="true" />
              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-stone">
                <span className="size-1 rounded-full bg-stone/60" aria-hidden="true" />
                {systemEvent.label}
                {systemEvent.at && ` · ${formatTime(systemEvent.at)}`}
              </span>
              <span className="h-px flex-1 bg-line" aria-hidden="true" />
            </div>
          )}
          <div ref={bottomRef} />
        </div>

        {identityWarning && (
          <div role="alert" className="border-t border-status-warning/30 bg-status-warning/5 px-4 py-2.5 text-[12px] text-status-warning">
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              <div className="min-w-0 space-y-1.5">
                <p className="font-medium">
                  This saved draft greets someone other than {view.contactName ?? 'the recipient'}.
                </p>
                <p className="text-[11px] text-graphite">
                  Edit the greeting or rewrite the draft before logging it as sent. Relay blocks the send until this is resolved.
                </p>
                <Button variant="secondary" size="sm" onClick={() => void compose({ refine: Boolean(text.trim()) })} disabled={composing}>
                  <Sparkles className="size-3" aria-hidden="true" /> Rewrite with AI
                </Button>
              </div>
            </div>
          </div>
        )}

        {contaminatedIdentity && !identityWarning && (
          <div role="status" className="border-t border-line bg-bone-raised/40 px-4 py-2.5 text-[12px] text-graphite">
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-stone" aria-hidden="true" />
              <p>
                {contaminatedIdentity.kind === 'sender-name' ? (
                  <>
                    The stored name matches the sending profile’s own name. Confirm this is really the recipient
                    before sending.
                  </>
                ) : (
                  <>
                    The stored name looks like a {contaminatedIdentity.kind}, not a person’s name. Relay omits the
                    salutation until the identity is corrected.
                  </>
                )}
              </p>
            </div>
          </div>
        )}

        {view.identityCorrection && (
          <div role="alert" className="border-t border-cobalt/20 bg-cobalt-faint px-4 py-2.5 text-[12px] text-ink">
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-cobalt-ink" aria-hidden="true" />
              <div className="min-w-0 space-y-1.5">
                <p className="font-medium">Identity correction to review</p>
                <p className="text-[11px] text-graphite">
                  {view.identityCorrection.field === 'company'
                    ? `The client says ${view.identityCorrection.current ?? 'the stored company'} is not their startup.`
                    : view.identityCorrection.field === 'contactName'
                      ? `The client says their name is ${view.identityCorrection.proposed}.`
                      : `The client corrected their role${view.identityCorrection.proposed ? ` to ${view.identityCorrection.proposed}` : ''}.`}
                  {' '}Evidence: {view.identityCorrection.evidence.phrase}
                </p>
                {view.identityCorrection.appliable ? (
                  <Button variant="secondary" size="sm" onClick={() => void applyCorrection()} disabled={applyingCorrection}>
                    Apply correction
                  </Button>
                ) : (
                  <p className="text-[11px] text-status-warning">
                    Needs a human decision — no change was made.
                  </p>
                )}
              </div>
            </div>
          </div>
        )}

        {relationshipPermission && relationshipPermission.communicationPermission !== 'permitted' && (
          <div
            role="alert"
            className="border-t border-status-warning/30 bg-status-warning/5 px-4 py-2.5 text-[12px] text-graphite"
          >
            <span className="font-medium text-ink">
              {PERMISSION_LABEL[relationshipPermission.communicationPermission]}.
            </span>{' '}
            {relationshipPermission.summary}
          </div>
        )}

        {variant === 'thread' ? (
          <div className="border-t border-line bg-bone p-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-bone-raised px-2.5 py-1 text-[12px] font-medium text-ink ring-1 ring-line">
                {INTENT_LABEL[intent]}
                {intent === view.suggestedIntent && <span className="text-[10px] font-normal text-orange-ink">suggested</span>}
              </span>
              <SendingProfileControl leadId={leadId} sendingProfile={sendingProfile} />
              <div className="ml-auto flex items-center gap-1.5">
                {view.nextAction.requiresAction && (
                  <button
                    type="button"
                    onClick={() => {
                      // The next action is one gesture: focus the reply box and
                      // adopt the suggested intent, not just move focus.
                      if (intent === 'custom' && view.suggestedIntent) setIntent(view.suggestedIntent)
                      textareaRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' })
                      textareaRef.current?.focus()
                    }}
                    className="inline-flex h-8 items-center rounded-lg bg-orange px-2.5 text-[12px] font-medium text-on-orange transition-opacity hover:opacity-90"
                  >
                    {ctaLabel(view.nextAction.action)}
                  </button>
                )}
                <div ref={moreRef} className="relative">
                  <button
                    type="button"
                    aria-haspopup="menu"
                    aria-expanded={moreOpen}
                    onClick={() => setMoreOpen((v) => !v)}
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-line bg-bone px-2.5 text-[12px] font-medium text-ink transition-colors hover:bg-bone-raised"
                  >
                    More
                    <svg width="10" height="6" viewBox="0 0 10 6" fill="none" aria-hidden="true">
                      <path d="M1 1l4 4 4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                    </svg>
                  </button>
                  {moreOpen && (
                    <div role="menu" aria-label="Composer options" className="absolute bottom-full right-0 z-30 mb-1 max-h-[70dvh] overflow-y-auto w-56 rounded-lg border border-line bg-bone-raised p-1 shadow-lg">
                      {THREAD_INTENTS.map((i) => (
                        <button
                          key={i}
                          type="button"
                          role="menuitemradio"
                          aria-checked={intent === i}
                          onClick={() => { setIntent(i); setMoreOpen(false) }}
                          className={cn(
                            'block w-full rounded-md px-2.5 py-1.5 text-left text-[13px] hover:bg-bone focus-visible:bg-bone focus-visible:outline-none',
                            intent === i ? 'font-medium text-ink' : 'text-graphite',
                          )}
                        >
                          {INTENT_LABEL[i]}
                          {i === view.suggestedIntent && intent !== i && <span className="ml-1 text-[11px] text-orange-ink">suggested</span>}
                        </button>
                      ))}
                      <div className="my-1 border-t border-line" />
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => { setMode('client'); setMoreOpen(false) }}
                        className="block w-full rounded-md px-2.5 py-1.5 text-left text-[13px] text-graphite hover:bg-bone focus-visible:bg-bone focus-visible:outline-none"
                      >
                        Paste {firstName}&apos;s reply
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        disabled={composing}
                        onClick={() => { setMoreOpen(false); void compose({ refine: Boolean(text.trim()) }) }}
                        className="block w-full rounded-md px-2.5 py-1.5 text-left text-[13px] text-graphite hover:bg-bone focus-visible:bg-bone focus-visible:outline-none disabled:opacity-50"
                      >
                        Rewrite with AI
                      </button>
                      {REFINEMENTS.slice(0, 3).map((r) => (
                        <button
                          key={r.label}
                          type="button"
                          role="menuitem"
                          disabled={composing}
                          onClick={() => { setMoreOpen(false); void compose({ instruction: r.instruction, refine: true }) }}
                          className="block w-full rounded-md px-2.5 py-1.5 text-left text-[13px] text-graphite hover:bg-bone focus-visible:bg-bone focus-visible:outline-none disabled:opacity-50"
                        >
                          {r.label}
                        </button>
                      ))}
                      <div className="my-1 border-t border-line" />
                      <button
                        type="button"
                        role="menuitem"
                        disabled={!text.trim() || overLimit || sendBlocked}
                        onClick={() => { setMoreOpen(false); void logSent({ copyFirst: true }) }}
                        className="block w-full rounded-md px-2.5 py-1.5 text-left text-[13px] text-graphite hover:bg-bone focus-visible:bg-bone focus-visible:outline-none disabled:opacity-50"
                      >
                        Copy &amp; log as sent
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {mode === 'client' ? (
              <div className="mt-2 space-y-2">
                <Textarea
                  value={clientText}
                  onChange={(e) => setClientText(e.target.value)}
                  placeholder={`Paste ${firstName}'s message from LinkedIn...`}
                  rows={3}
                  className="text-[13px]"
                  aria-label={`${firstName}'s message`}
                />
                <div className="flex flex-wrap items-center gap-2">
                  <label className="flex items-center gap-1.5 text-[11px] text-graphite">
                    When they sent it (optional)
                    <input
                      type="datetime-local"
                      value={clientAt}
                      max={toLocalInput(new Date())}
                      onChange={(e) => setClientAt(e.target.value)}
                      className="rounded-md border border-line bg-bone px-2 py-1 text-[11px] text-ink"
                    />
                  </label>
                  <Button variant="orange" size="sm" className="ml-auto" onClick={() => void addClientMessage()} loading={savingClient} disabled={!clientText.trim()}>
                    Add to conversation
                  </Button>
                </div>
                <button type="button" onClick={() => setMode('write')} className="text-[12px] text-graphite hover:text-ink">
                  ← Back to reply
                </button>
              </div>
            ) : (
              <div className="mt-2 space-y-2">
                <Textarea
                  ref={textareaRef}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                      e.preventDefault()
                      void logSent({ copyFirst: false })
                    }
                  }}
                  placeholder={view.awaitingReply ? `Reply to ${firstName}, or click "Generate with AI".` : 'Write your message, or click "Generate with AI".'}
                  rows={4}
                  className="text-[13px]"
                  aria-label="Your message"
                  aria-describedby={sendError ? 'composer-send-error' : undefined}
                />

                {draft?.rationale && text.trim() && (
                  <Collapsible label="Why this reply?">
                    <div className="rounded-md border border-line/70 bg-bone-raised/50 p-2 text-[11px] text-graphite">
                      <p><span className="font-medium text-ink">Goal:</span> {draft.rationale.goal}</p>
                      {facts.need && <p><span className="font-medium text-ink">Known facts:</span> {facts.need}</p>}
                      {draft.rationale.answers.length > 0 && (
                        <ul className="mt-1 space-y-0.5">
                          {draft.rationale.answers.map((a) => (
                            <li key={a} className="flex items-start gap-1.5"><Check className="mt-0.5 size-3 shrink-0 text-status-success" aria-hidden="true" />Question answered: {a}</li>
                          ))}
                        </ul>
                      )}
                      {draft.rationale.why && <p className="mt-1 text-stone">Evidence used: {draft.rationale.why}</p>}
                    </div>
                  </Collapsible>
                )}

                {issues.length > 0 && (
                  <ul className="space-y-0.5" aria-label="Things to check">
                    {issues.map((i) => (
                      <li key={i} className="flex items-start gap-1.5 text-[11px] text-status-warning">
                        <AlertTriangle className="mt-0.5 size-3 shrink-0" aria-hidden="true" />{i}
                      </li>
                    ))}
                  </ul>
                )}

                <form
                  className="flex gap-2"
                  onSubmit={(e) => {
                    e.preventDefault()
                    if (instruction.trim()) void compose({ instruction, refine: Boolean(text.trim()) })
                  }}
                >
                  <input
                    value={instruction}
                    onChange={(e) => setInstruction(e.target.value)}
                    placeholder='Ask AI to change it, e.g. "propose Thursday 3pm"'
                    className="min-w-0 flex-1 rounded-md border border-line bg-bone px-2.5 py-1.5 text-[12px] text-ink placeholder:text-stone"
                    aria-label="Instruction for the AI"
                  />
                  <Button type="submit" variant="ghost" size="sm" disabled={!instruction.trim() || composing}>
                    <Wand2 className="size-3" aria-hidden="true" /> Apply
                  </Button>
                </form>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <Button variant="secondary" size="sm" onClick={() => void compose({ refine: Boolean(text.trim()) })} loading={composing}>
                    <Sparkles className="size-3" aria-hidden="true" />
                    {text.trim() ? 'Improve with AI' : 'Generate with AI'}
                  </Button>
                  <Button variant="secondary" size="sm" onClick={() => void logSent({ copyFirst: false })} loading={sending} disabled={(!text.trim() && intent !== 'connection') || overLimit || sendBlocked}>
                    Log as sent
                  </Button>
                  <span className={cn('ml-auto font-mono text-[11px]', overLimit ? 'text-status-danger' : 'text-stone')}>
                    {intent === 'connection' ? `${charCount}/${CONNECTION_NOTE_LIMIT}` : `${text.trim() ? text.trim().split(/\s+/).length : 0} words`}
                  </span>
                  <span className="text-[11px] text-stone">⌘↵ sends</span>
                </div>
                {sendError && (
                  <div id="composer-send-error" role="alert" className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-status-danger/30 bg-status-danger/5 px-3 py-2 text-[12px] text-status-danger">
                    <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />
                    <span className="min-w-0 flex-1">Not sent: {sendError} Your draft is preserved.</span>
                    <Button type="button" variant="secondary" size="sm" onClick={() => void logSent({ copyFirst: false })} loading={sending}>Retry</Button>
                    <button type="button" onClick={() => setSendError(null)} className="text-[12px] text-graphite hover:text-ink">Dismiss</button>
                  </div>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="border-t border-line bg-bone/60 p-3">
            <div role="tablist" aria-label="Message mode" data-tab-list onKeyDown={modeTabs.onKeyDown} className="mb-2 flex gap-1">
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'write'}
                data-tab-value="write"
                tabIndex={mode === 'write' ? 0 : -1}
                onClick={() => setMode('write')}
                className={cn('rounded-md px-2.5 py-1 text-[12px] font-medium', mode === 'write' ? 'bg-solid text-on-solid' : 'text-graphite hover:bg-bone-raised')}
              >
                Your message
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'client'}
                data-tab-value="client"
                tabIndex={mode === 'client' ? 0 : -1}
                onClick={() => setMode('client')}
                className={cn('inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[12px] font-medium', mode === 'client' ? 'bg-solid text-on-solid' : 'text-graphite hover:bg-bone-raised')}
              >
                <ClipboardPaste className="size-3" aria-hidden="true" /> {firstName} replied
              </button>
            </div>

            {mode === 'client' ? (
              <div className="space-y-2">
                <Textarea
                  value={clientText}
                  onChange={(e) => setClientText(e.target.value)}
                  placeholder={`Paste ${firstName}'s message from LinkedIn...`}
                  rows={4}
                  className="text-[13px]"
                  aria-label={`${firstName}'s message`}
                />
                <div className="flex flex-wrap items-center gap-2">
                  <label className="flex items-center gap-1.5 text-[11px] text-graphite">
                    When they sent it (optional)
                    <input
                      type="datetime-local"
                      value={clientAt}
                      max={toLocalInput(new Date())}
                      onChange={(e) => setClientAt(e.target.value)}
                      className="rounded-md border border-line bg-bone px-2 py-1 text-[11px] text-ink"
                    />
                  </label>
                  <Button variant="orange" size="sm" className="ml-auto" onClick={() => void addClientMessage()} loading={savingClient} disabled={!clientText.trim()}>
                    Add to conversation
                  </Button>
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                {declined && !optedOut && (
                  <div className="flex flex-wrap items-center gap-1.5" aria-label="Response strategy">
                    <span className="text-[10px] font-medium uppercase tracking-[0.14em] text-stone">Strategy</span>
                    {(Object.keys(REPLY_STRATEGY_META) as ReplyStrategy[]).map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => setStrategy(strategy === s ? null : s)}
                        aria-pressed={strategy === s}
                        title={REPLY_STRATEGY_META[s].instruction}
                        className={cn(
                          'rounded-full border px-2 py-0.5 text-[11px] transition-colors',
                          strategy === s
                            ? 'border-cobalt bg-cobalt-faint text-cobalt-ink'
                            : 'border-line text-graphite hover:text-ink',
                        )}
                      >
                        {REPLY_STRATEGY_META[s].label}
                      </button>
                    ))}
                  </div>
                )}
                {declined && optedOut && (
                  <p className="rounded-md border border-status-danger/30 bg-status-danger/5 px-2.5 py-1.5 text-[11px] text-status-danger">
                    They asked not to be contacted. Relay will not draft outreach for this lead.
                  </p>
                )}
                <div className="flex flex-wrap items-center gap-1.5">
                  {(['connection', 'dm', 'followup', 'reply', 'custom'] as ComposeIntent[]).map((i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => setIntent(i)}
                      aria-pressed={intent === i}
                      className={cn(
                        'rounded-full border px-2 py-0.5 text-[11px]',
                        intent === i ? 'border-orange bg-orange/10 text-orange-ink' : 'border-line text-graphite hover:text-ink',
                        i === view.suggestedIntent && intent !== i && 'border-orange/40',
                      )}
                    >
                      {INTENT_LABEL[i]}{i === view.suggestedIntent ? ' · suggested' : ''}
                    </button>
                  ))}
                  <Button variant="secondary" size="sm" className="ml-auto" onClick={() => void compose()} loading={composing}>
                    <Sparkles className="size-3" aria-hidden="true" /> {text.trim() ? 'Rewrite with AI' : 'Write with AI'}
                  </Button>
                </div>

                <Textarea
                  ref={textareaRef}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                      e.preventDefault()
                      void logSent({ copyFirst: false })
                    }
                  }}
                  placeholder={view.awaitingReply ? `Reply to ${firstName}, or click "Write with AI".` : 'Write your message, or click "Write with AI".'}
                  rows={6}
                  className="text-[13px]"
                  aria-label="Your message"
                />

                {draft?.rationale && text.trim() && (
                  <div className="rounded-md border border-line/70 bg-bone-raised/50 p-2 text-[11px] text-graphite">
                    <p><span className="font-medium text-ink">Goal:</span> {draft.rationale.goal}</p>
                    {draft.rationale.answers.length > 0 && (
                      <ul className="mt-1 space-y-0.5">
                        {draft.rationale.answers.map((a) => (
                          <li key={a} className="flex items-start gap-1.5"><Check className="mt-0.5 size-3 shrink-0 text-status-success" aria-hidden="true" />Answers: {a}</li>
                        ))}
                      </ul>
                    )}
                    {draft.rationale.why && <p className="mt-1 text-stone">{draft.rationale.why}</p>}
                  </div>
                )}

                {issues.length > 0 && (
                  <ul className="space-y-0.5" aria-label="Things to check">
                    {issues.map((i) => (
                      <li key={i} className="flex items-start gap-1.5 text-[11px] text-status-warning">
                        <AlertTriangle className="mt-0.5 size-3 shrink-0" aria-hidden="true" />{i}
                      </li>
                    ))}
                  </ul>
                )}

                {text.trim() && (
                  <div className="flex flex-wrap gap-1.5" aria-label="Refine with AI">
                    {REFINEMENTS.map((r) => (
                      <button
                        key={r.label}
                        type="button"
                        disabled={composing}
                        onClick={() => void compose({ instruction: r.instruction, refine: true })}
                        className="rounded-full border border-line px-2 py-0.5 text-[11px] text-graphite hover:border-cobalt/40 hover:text-ink disabled:opacity-50"
                      >
                        {r.label}
                      </button>
                    ))}
                  </div>
                )}

                <form
                  className="flex gap-2"
                  onSubmit={(e) => {
                    e.preventDefault()
                    if (instruction.trim()) void compose({ instruction, refine: Boolean(text.trim()) })
                  }}
                >
                  <input
                    value={instruction}
                    onChange={(e) => setInstruction(e.target.value)}
                    placeholder='Tell Relay what to change, e.g. "propose Thursday 3pm" or "mention the Shopify project"'
                    className="min-w-0 flex-1 rounded-md border border-line bg-bone px-2.5 py-1.5 text-[12px] text-ink placeholder:text-stone"
                    aria-label="Instruction for the AI"
                  />
                  <Button type="submit" variant="ghost" size="sm" disabled={!instruction.trim() || composing}>
                    <Wand2 className="size-3" aria-hidden="true" /> Apply
                  </Button>
                </form>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <span className={cn('font-mono text-[11px]', overLimit ? 'text-status-danger' : 'text-stone')}>
                    {intent === 'connection' ? `${charCount}/${CONNECTION_NOTE_LIMIT}` : `${text.trim() ? text.trim().split(/\s+/).length : 0} words`}
                  </span>
                  <div className="ml-auto flex flex-wrap gap-2">
                    <Button variant="ghost" size="sm" onClick={() => void copy()} disabled={!text.trim()}>
                      {copied ? <Check className="size-3" aria-hidden="true" /> : <Copy className="size-3" aria-hidden="true" />}
                      {copied ? 'Copied' : 'Copy'}
                    </Button>
                    <Button variant="secondary" size="sm" onClick={() => void logSent({ copyFirst: false })} loading={sending} disabled={(!text.trim() && intent !== 'connection') || overLimit || sendBlocked}>
                      Log as sent
                    </Button>
                    <Button variant="orange" size="sm" onClick={() => void logSent({ copyFirst: true })} loading={sending} disabled={!text.trim() || overLimit || sendBlocked}>
                      <Send className="size-3" aria-hidden="true" /> Copy &amp; log as sent
                    </Button>
                  </div>
                </div>
                <p className="text-[10px] text-graphite">⌘↵ sends · send the message on LinkedIn yourself, then log it here so Relay keeps the thread and timing right.</p>
                {sendError && (
                  <div id="composer-send-error" role="alert" className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-status-danger/30 bg-status-danger/5 px-3 py-2 text-[12px] text-status-danger">
                    <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />
                    <span className="min-w-0 flex-1">Not sent: {sendError} Your draft is preserved.</span>
                    <Button type="button" variant="secondary" size="sm" onClick={() => void logSent({ copyFirst: false })} loading={sending}>Retry</Button>
                    <button type="button" onClick={() => setSendError(null)} className="text-[12px] text-graphite hover:text-ink">Dismiss</button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </section>

      {variant === 'full' && (
      <aside className="space-y-3" aria-label="Deal context">
        <div className="rounded-2xl border border-line bg-bone-raised/20 p-4">
          <p className="text-[10px] font-medium uppercase tracking-wider text-stone">Deal</p>
          <p className="mt-1 text-[14px] font-medium text-ink">{view.contactName ?? 'Unnamed'} · {view.company}</p>
          {view.contactTitle && <p className="text-[12px] text-graphite">{view.contactTitle}</p>}
          <dl className="mt-3 space-y-1.5 text-[12px]">
            <Fact label="Stage" value={view.stageLabel} />
            <Fact label="Need" value={facts.need} />
            <Fact label="Timeline" value={facts.timeline} />
            <Fact label="Budget" value={facts.budget} />
            <Fact label="Decision maker" value={facts.decisionMaker} />
            <Fact label="Next step" value={facts.nextStepNotes} />
          </dl>
        </div>

        {(facts.openQuestions.length > 0 || facts.objections.length > 0 || facts.buyingSignals.length > 0) && (
          <div className="rounded-2xl border border-line bg-bone-raised/20 p-4 text-[12px]">
            {facts.openQuestions.length > 0 && (
              <div>
                <p className="text-[10px] font-medium uppercase tracking-wider text-orange-ink">Waiting for your answer</p>
                <ul className="mt-1 space-y-0.5 text-ink">{facts.openQuestions.map((q) => <li key={q}>{q}</li>)}</ul>
              </div>
            )}
            {facts.buyingSignals.length > 0 && (
              <div className="mt-3">
                <p className="text-[10px] font-medium uppercase tracking-wider text-status-success">Buying signals</p>
                <ul className="mt-1 space-y-0.5 text-graphite">{facts.buyingSignals.map((q) => <li key={q}>{q}</li>)}</ul>
              </div>
            )}
            {facts.objections.length > 0 && (
              <div className="mt-3">
                <p className="text-[10px] font-medium uppercase tracking-wider text-status-warning">Objections</p>
                <ul className="mt-1 space-y-0.5 text-graphite">{facts.objections.map((q) => <li key={q}>{q}</li>)}</ul>
              </div>
            )}
          </div>
        )}

        {memory.lastClientAnalysis && (
          <div className="rounded-2xl border border-line bg-bone-raised/20 p-4 text-[12px]">
            <p className="text-[10px] font-medium uppercase tracking-wider text-stone">Their last message</p>
            <p className="mt-1 text-ink">{memory.lastClientAnalysis.summary}</p>
            <p className="mt-1 text-[11px] text-stone">Intent: {memory.lastClientAnalysis.intent.replaceAll('_', ' ')} · {memory.lastClientAnalysis.sentiment}</p>
          </div>
        )}

        {memory.rollingSummary && (
          <div className="rounded-2xl border border-line bg-bone-raised/20 p-4 text-[12px]">
            <p className="text-[10px] font-medium uppercase tracking-wider text-stone">Earlier in the conversation</p>
            <p className="mt-1 text-graphite">{memory.rollingSummary}</p>
          </div>
        )}
      </aside>
      )}
    </div>
  )
}

function Fact({ label, value }: { label: string; value: string | null }) {
  return (
    <div className="flex gap-2">
      <dt className="w-24 shrink-0 text-stone">{label}</dt>
      <dd className={cn('min-w-0', value ? 'text-ink' : 'text-stone')}>{value ?? 'Unknown'}</dd>
    </div>
  )
}

const VERIFICATION_DOT: Record<string, string> = {
  VERIFIED: 'bg-status-success',
  PARTIALLY_VERIFIED: 'bg-status-warning',
  UNVERIFIED: 'bg-stone',
  CONFLICTING: 'bg-status-danger',
}

function Bubble({
  turn,
  leadId,
  name,
  timezone,
  feedback,
  onFlagged,
}: {
  turn: ConversationTurn
  leadId: string
  name: string
  timezone: string
  feedback: LeadFeedbackItem | null
  onFlagged: () => void
}) {
  const mine = turn.role === 'me'
  const kind = turn.kind === 'connection' ? 'Connection note' : turn.kind === 'followup' ? 'Follow-up' : turn.kind === 'inbound_first' ? 'First message' : null
  const sender = turn.sender ?? null
  const fullAt = formatFullTimestamp(turn.at, timezone)
  const verificationLabel = sender ? VERIFICATION_META[sender.verification].label : null
  return (
    <div className={cn('message-entrance flex', mine ? 'justify-end' : 'justify-start')}>
      <div className="max-w-[85%] min-w-0">
        <div className={cn(
          'rounded-2xl px-3.5 py-2.5',
          // A solid tint, not an alpha: axe resolves bg-cobalt/10 against an
          // unknown parent and reports a phantom contrast failure.
          mine ? 'rounded-br-md bg-cobalt-faint border border-cobalt/20' : 'rounded-bl-md bg-bone border border-line',
        )}>
          <p className="whitespace-pre-wrap text-[13px] leading-relaxed text-ink">{turn.text}</p>
        </div>
        {/* Sender identity first: profile, actor, platform, verification, then
            the exact time. An unresolved identity says so, never "Unknown". */}
        <div className={cn('mt-1 space-y-0.5 px-1 text-[10px] text-graphite', mine ? 'text-right' : 'text-left')}>
          <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
            <span className="font-medium text-graphite">{name}</span>
            {sender?.profileName && <span>· as {sender.profileName}</span>}
            {sender?.actorName && <span>· sent by {sender.actorName}</span>}
            {sender?.platform && <span>· {sender.platform}</span>}
            {verificationLabel && (
              <span className="inline-flex items-center gap-1">
                <span className={cn('size-1.5 rounded-full', VERIFICATION_DOT[sender!.verification])} aria-hidden="true" />
                {verificationLabel}
              </span>
            )}
            {kind && <span>· {kind}</span>}
          </p>
          {fullAt && (
            <p className="text-stone">
              <span className="sr-only">{mine ? 'Sent' : 'Received'} at </span>
              {fullAt}
            </p>
          )}
          {mine && (
            <div className="mt-1 text-right">
              <MessageFlagControl
                leadId={leadId}
                messageId={turn.id}
                item={feedback}
                onFlagged={onFlagged}
                align="right"
              />
            </div>
          )}
          {sender && sender.explanation && (sender.verification === 'UNVERIFIED' || sender.verification === 'CONFLICTING') && (
            <p className="text-stone">{sender.explanation}</p>
          )}
        </div>
      </div>
    </div>
  )
}
