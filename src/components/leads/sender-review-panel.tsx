'use client'

/**
 * Sender identity review — the rep-facing workflow behind the trust strip.
 *
 * Lists the lead's unverified inbound messages, shows the evidence the
 * provenance resolver used, and offers the three manual decisions:
 * confirm the participant, correct the attribution, or mark the conflict
 * unresolved. A manual decision is always labelled as such; it is never
 * rendered as provider verification.
 */
import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronUp, Loader2, ShieldAlert } from 'lucide-react'
import { cn } from 'cn'
import { VERIFICATION_META } from '@/lib/sales/sender-provenance'
import { formatFullTimestamp } from '@/lib/ui/time'
import type { SenderReviewData } from '@/lib/conversation/sender-review'

export interface SenderReviewPanelProps {
  leadId: string
  /** Lead context for the evidence panel; the GET response also carries it. */
  lead?: {
    company?: string | null
    contactName?: string | null
    contactTitle?: string | null
    url?: string | null
    ownerRepId?: string | null
  } | null
  /** Prefetched GET /api/leads/[id]/sender payload; the panel fetches when omitted. */
  initialData?: SenderReviewData | null
  /** Start expanded (e.g. the ?senderReview=1 deep link from QA). */
  defaultOpen?: boolean
  /** Called after a successful review action so the host can refresh the thread. */
  onReviewed?: () => void
  /** Organization timezone (IANA) for wall-clock rendering. Defaults to UTC. */
  timezone?: string
  className?: string
}

const TONE_TEXT = {
  success: 'text-status-success',
  warning: 'text-status-warning',
  danger: 'text-status-danger',
  neutral: 'text-stone',
} as const

const ACTION_LABEL: Record<string, string> = {
  CONFIRMED_PARTICIPANT: 'Confirmed participant',
  CORRECTED_ATTRIBUTION: 'Corrected attribution',
  MARKED_UNRESOLVED: 'Marked unresolved',
}

export function SenderReviewPanel({
  leadId,
  lead,
  initialData = null,
  defaultOpen = false,
  onReviewed,
  timezone = 'UTC',
  className,
}: SenderReviewPanelProps) {
  const router = useRouter()
  // The panel is client-only (the workspace gates it on mount), so reading the
  // deep-link param here is safe and needs no Suspense boundary.
  const [open, setOpen] = useState(
    () => Boolean(defaultOpen) || (typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('senderReview') === '1'),
  )
  const [data, setData] = useState<SenderReviewData | null>(initialData)
  const [loading, setLoading] = useState(!initialData)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [status, setStatus] = useState<string | null>(null)
  const [correctingId, setCorrectingId] = useState<string | null>(null)
  const [correctProfileId, setCorrectProfileId] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/leads/${leadId}/sender`, { cache: 'no-store' })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      setData((await res.json()) as SenderReviewData)
    } catch {
      setError('Could not load the sender review.')
    } finally {
      setLoading(false)
    }
  }, [leadId])

  useEffect(() => {
    void load()
  }, [load])

  async function act(action: 'confirm' | 'correct' | 'unresolved', messageId: string) {
    if (busy) return
    setBusy(`${action}:${messageId}`)
    setStatus(null)
    setError(null)
    try {
      const res = await fetch(`/api/leads/${leadId}/sender/${action}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messageId,
          note: note.trim() || undefined,
          ...(action === 'correct' ? { senderProfileId: correctProfileId || null } : {}),
        }),
      })
      const body = (await res.json().catch(() => ({}))) as { error?: string; idempotent?: boolean }
      if (!res.ok) throw new Error(body.error ?? 'The review could not be saved.')
      setStatus(
        action === 'confirm' && body.idempotent
          ? 'Already confirmed — no duplicate record written.'
          : 'Review saved.',
      )
      setCorrectingId(null)
      setCorrectProfileId('')
      await load()
      onReviewed?.()
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The review could not be saved.')
    } finally {
      setBusy(null)
    }
  }

  const unverified = (data?.messages ?? []).filter(
    (m) => m.direction === 'inbound' && m.threadStatus === 'UNVERIFIED',
  )
  const reviewed = (data?.messages ?? []).filter(
    (m) => !(m.direction === 'inbound' && m.threadStatus === 'UNVERIFIED'),
  )
  const leadInfo = data?.lead ?? lead ?? null

  return (
    <div className={cn('rounded-lg border border-line bg-bone-raised', className)}>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        className="flex w-full items-center gap-2 px-3 py-2 text-left"
      >
        <AlertTriangle className="size-3.5 shrink-0 text-status-warning" aria-hidden="true" />
        <span className="text-[12px] font-medium text-ink">Review sender identity</span>
        {data && (
          <span className="rounded-full bg-status-warning/10 px-1.5 py-0.5 text-[10px] font-medium text-status-warning">
            {unverified.length} unverified
          </span>
        )}
        <span className="ml-auto text-stone">
          {open ? <ChevronUp className="size-3.5" aria-hidden="true" /> : <ChevronDown className="size-3.5" aria-hidden="true" />}
        </span>
      </button>

      {open && (
        <div className="space-y-3 border-t border-line/60 px-3 py-3">
          {loading && (
            <p className="flex items-center gap-2 text-[12px] text-graphite">
              <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> Loading sender evidence…
            </p>
          )}
          {error && (
            <p role="alert" className="rounded-md border border-status-danger/30 bg-status-danger/5 px-2 py-1.5 text-[12px] text-status-danger">
              {error}
            </p>
          )}
          {status && (
            <p role="status" className="text-[12px] text-status-success">{status}</p>
          )}

          {!loading && data && unverified.length === 0 && (
            <p className="flex items-center gap-2 text-[12px] text-graphite">
              <CheckCircle2 className="size-3.5 text-status-success" aria-hidden="true" />
              Every inbound message has a verified sender.
            </p>
          )}

          {unverified.map((message) => {
            const meta = VERIFICATION_META[message.provenance.verification]
            const manual = message.provenance.evidenceSource === 'manual_confirmation'
            return (
              <article key={message.id} className="space-y-2 rounded-md border border-line bg-bone p-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={cn('inline-flex items-center gap-1 text-[11px] font-medium', TONE_TEXT[meta.tone])}>
                    {meta.tone === 'danger' ? <ShieldAlert className="size-3" aria-hidden="true" /> : <AlertTriangle className="size-3" aria-hidden="true" />}
                    {meta.label}
                  </span>
                  {manual && (
                    <span className="rounded-full bg-cobalt/10 px-1.5 py-0.5 text-[9px] font-medium uppercase tracking-wide text-cobalt-ink">
                      Manual decision
                    </span>
                  )}
                  <span className="ml-auto text-[10px] text-stone">
                    {formatFullTimestamp(message.sentAt, timezone) ?? '—'}
                  </span>
                </div>

                <p className="whitespace-pre-wrap text-[12px] text-ink">{message.sentText ?? '—'}</p>
                <p className="text-[11px] text-graphite">{message.provenance.explanation}</p>

                <dl className="grid gap-1 text-[11px] sm:grid-cols-2">
                  <Evidence label="Lead contact" value={leadInfo?.contactName ?? null} hint={leadInfo?.contactTitle ?? null} />
                  <Evidence label="Company" value={leadInfo?.company ?? null} hint={leadInfo?.url ?? null} />
                  <Evidence
                    label="Recorded profile"
                    value={message.evidence.profile?.name ?? null}
                    hint={message.evidence.profile?.platform ?? null}
                  />
                  <Evidence
                    label="Account"
                    value={message.evidence.account?.label ?? null}
                    hint={message.evidence.account?.channel ?? null}
                  />
                  <Evidence label="Attribution" value={message.senderAttributionStatus ?? null} />
                  <Evidence label="Thread" value={message.threadStatus ?? null} />
                </dl>

                {message.evidence.conflicts.length > 0 && (
                  <ul className="space-y-0.5">
                    {message.evidence.conflicts.map((conflict) => (
                      <li key={conflict} className="text-[11px] text-status-danger">{conflict}</li>
                    ))}
                  </ul>
                )}

                {message.confirmations.length > 0 && (
                  <div className="space-y-1 border-t border-line/60 pt-1.5">
                    {message.confirmations.map((confirmation) => (
                      <p key={confirmation.id} className="text-[10px] text-stone">
                        {ACTION_LABEL[confirmation.action] ?? confirmation.action} · {confirmation.actorName ?? 'Unknown'} ·{' '}
                        {formatFullTimestamp(confirmation.createdAt, timezone) ?? '—'}
                        {confirmation.note ? ` — ${confirmation.note}` : ''}
                      </p>
                    ))}
                  </div>
                )}

                {correctingId === message.id ? (
                  <div className="space-y-1.5 border-t border-line/60 pt-2">
                    <label className="block text-[11px] text-stone">
                      Correct sender profile
                      <select
                        value={correctProfileId}
                        onChange={(event) => setCorrectProfileId(event.target.value)}
                        className="mt-0.5 w-full rounded-md border border-line bg-bone px-2 py-1 text-[12px] text-ink"
                      >
                        <option value="">No profile (clear)</option>
                        {(data?.profiles ?? []).map((profile) => (
                          <option key={profile.id} value={profile.id}>
                            {profile.name} · {profile.platform}
                          </option>
                        ))}
                      </select>
                    </label>
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        disabled={busy !== null}
                        onClick={() => void act('correct', message.id)}
                        className="rounded-md bg-solid px-2 py-1 text-[11px] font-medium text-on-solid hover:opacity-90 disabled:opacity-50"
                      >
                        Save correction
                      </button>
                      <button
                        type="button"
                        onClick={() => { setCorrectingId(null); setCorrectProfileId('') }}
                        className="rounded-md border border-line px-2 py-1 text-[11px] font-medium text-graphite hover:text-ink"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-1.5 border-t border-line/60 pt-2">
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => void act('confirm', message.id)}
                      className="rounded-md bg-solid px-2 py-1 text-[11px] font-medium text-on-solid hover:opacity-90 disabled:opacity-50"
                    >
                      Confirm participant
                    </button>
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => { setCorrectingId(message.id); setCorrectProfileId(message.senderProfileId ?? '') }}
                      className="rounded-md border border-line px-2 py-1 text-[11px] font-medium text-graphite hover:text-ink disabled:opacity-50"
                    >
                      Correct attribution
                    </button>
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => void act('unresolved', message.id)}
                      className="rounded-md border border-status-danger/40 px-2 py-1 text-[11px] font-medium text-status-danger hover:opacity-80 disabled:opacity-50"
                    >
                      Mark unresolved
                    </button>
                  </div>
                )}
              </article>
            )
          })}

          {data && reviewed.length > 0 && (
            <details className="rounded-md border border-line bg-bone px-2.5 py-2">
              <summary className="cursor-pointer select-none text-[11px] font-medium text-graphite">
                {reviewed.length} reviewed {reviewed.length === 1 ? 'message' : 'messages'}
              </summary>
              <ul className="mt-1.5 space-y-1">
                {reviewed.map((message) => {
                  const meta = VERIFICATION_META[message.provenance.verification]
                  return (
                    <li key={message.id} className="flex flex-wrap items-center gap-2 text-[11px] text-graphite">
                      <span className={cn('font-medium', TONE_TEXT[meta.tone])}>{meta.label}</span>
                      {message.provenance.evidenceSource === 'manual_confirmation' && (
                        <span className="rounded-full bg-cobalt/10 px-1.5 py-0.5 text-[9px] font-medium uppercase tracking-wide text-cobalt-ink">
                          Manual
                        </span>
                      )}
                      <span className="truncate">{message.sentText ?? '—'}</span>
                    </li>
                  )
                })}
              </ul>
            </details>
          )}

          <label className="block text-[11px] text-stone">
            Note (optional, audited)
            <textarea
              value={note}
              onChange={(event) => setNote(event.target.value)}
              rows={2}
              maxLength={1000}
              className="mt-0.5 w-full rounded-md border border-line bg-bone px-2 py-1 text-[12px] text-ink"
              placeholder="What did you check, and how do you know?"
            />
          </label>
        </div>
      )}
    </div>
  )
}

function Evidence({ label, value, hint }: { label: string; value?: string | null; hint?: string | null }) {
  return (
    <div className="flex gap-1.5">
      <dt className="shrink-0 text-stone">{label}:</dt>
      <dd className="min-w-0 text-graphite">
        {value ?? '—'}
        {hint ? <span className="text-stone"> · {hint}</span> : null}
      </dd>
    </div>
  )
}
