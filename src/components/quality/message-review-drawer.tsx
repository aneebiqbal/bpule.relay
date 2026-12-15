'use client'

/**
 * Message review drawer — inspect one message and act on it.
 *
 * Every action calls a canonical route: flagging goes to the rep/manager flag
 * writer, review goes to the manager review writer (approve with an approved
 * alternative + coaching, or dismiss), and preference recording goes to the
 * bounded learning writer. Historical message text is never rewritten.
 */
import { useState, type ReactNode } from 'react'
import Link from 'next/link'
import { ArrowRight, Flag } from 'lucide-react'
import { V4Drawer } from '@/components/v4/primitives'
import { OpsChip } from '@/components/ops/kit'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { FEEDBACK_CATEGORIES, FEEDBACK_CATEGORY_LABELS } from '@/lib/relay/feedback-categories'
import { CHANNEL_LABELS, provenanceLabel } from '@/lib/quality/provenance'
import type { QualityMessageRow } from '@/lib/quality/directory'

const CONTROL =
  'w-full rounded-md border border-ops-line bg-ops-surface-2 px-2 py-1.5 text-[12px] text-ops-ink outline-none transition-colors placeholder:text-ops-stone/70 focus-visible:border-orange/40 focus-visible:ring-2 focus-visible:ring-orange/15'

const OUTCOME_LABEL: Record<string, string> = { won: 'Won', lost: 'Lost', replied: 'Replied', open: 'Open' }
const STATUS_TONE: Record<string, 'warning' | 'success' | 'neutral'> = {
  OPEN: 'warning',
  APPROVED: 'success',
  DISMISSED: 'neutral',
}

export function MessageReviewDrawer({
  row,
  onClose,
  onChanged,
}: {
  row: QualityMessageRow | null
  onClose: () => void
  onChanged: () => void
}) {
  if (!row) return null
  return (
    <V4Drawer
      open={Boolean(row)}
      onClose={onClose}
      title={
        <span className="min-w-0">
          <span className="block truncate text-[15px] font-medium text-ops-ink">{row.leadCompany}</span>
          <span className="mt-0.5 block text-[12px] text-ops-stone">
            {row.leadContact ?? 'Unknown recipient'} · {CHANNEL_LABELS[row.channel]}
          </span>
        </span>
      }
    >
      <MessageReviewPanel row={row} onChanged={onChanged} />
    </V4Drawer>
  )
}

/** The review surface without the drawer chrome — used inline on desktop. */
export function MessageReviewPanel({
  row,
  onChanged,
  bare = false,
}: {
  row: QualityMessageRow
  onChanged: () => void
  bare?: boolean
}) {
  return (
    <div className={bare ? 'space-y-5' : 'space-y-5 px-5 py-4'}>
      {bare ? (
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate text-[15px] font-medium text-ops-ink">{row.leadCompany}</p>
            <p className="mt-0.5 text-[12px] text-ops-stone">
              {row.leadContact ?? 'Unknown recipient'} · {CHANNEL_LABELS[row.channel]}
            </p>
          </div>
          <OpsChip tone={row.state === 'sent' ? 'success' : 'neutral'}>{row.state === 'sent' ? 'Logged sent' : 'Draft'}</OpsChip>
        </div>
      ) : null}
        <div className="grid grid-cols-2 gap-3 text-[12px] sm:grid-cols-3">
          <Field label="Actor">{row.repName ?? 'Unknown rep'}</Field>
          <Field label="Sending profile">{row.profileName ?? 'Not recorded'}</Field>
          <Field label="State">{row.state === 'sent' ? 'Logged sent' : 'Draft'}</Field>
          <Field label="Sent">{row.sentAt ? new Date(row.sentAt).toLocaleString() : '—'}</Field>
          <Field label="Client response">{row.hasResponse ? 'Responded' : 'Awaiting'}</Field>
          <Field label="Commercial outcome">{OUTCOME_LABEL[row.outcome]}</Field>
        </div>

        <div className="rounded-xl bg-ops-surface-2/60 px-4 py-3 ring-1 ring-ops-line/70">
          <p className="text-[10px] font-medium uppercase tracking-[0.14em] text-ops-stone">Provenance · recorded only</p>
          <p className="mt-1 text-[13px] text-ops-graphite">{provenanceLabel(row.provenance) ?? 'Not recorded'}</p>
        </div>

        <div>
          <p className="text-[10px] font-medium uppercase tracking-[0.14em] text-ops-stone">Message</p>
          <blockquote className="mt-2 max-h-72 overflow-y-auto rounded-xl bg-ops-surface-2 px-4 py-3 text-[13px] whitespace-pre-wrap text-ops-ink ring-1 ring-ops-line/70">
            {row.body || '—'}
          </blockquote>
          <Link
            href={row.href}
            className="mt-2 inline-flex items-center gap-1 text-[12px] font-medium text-ops-cobalt transition-colors hover:text-ops-ink"
          >
            Open the full conversation
            <ArrowRight className="size-3.5" aria-hidden />
          </Link>
        </div>

        {row.feedback.length > 0 && (
          <div>
            <p className="text-[10px] font-medium uppercase tracking-[0.14em] text-ops-stone">Review history</p>
            <ul className="mt-2 space-y-2">
              {row.feedback.map((item) => (
                <li key={item.id} className="rounded-xl bg-ops-surface-2/60 px-4 py-3 ring-1 ring-ops-line/70">
                  <div className="flex flex-wrap items-center gap-2">
                    {item.categoryLabel && <OpsChip tone="cobalt">{item.categoryLabel}</OpsChip>}
                    <OpsChip tone={STATUS_TONE[item.status]}>{item.status}</OpsChip>
                    <span className="ml-auto text-[11px] text-ops-stone">
                      {item.reviewedAt ? `Reviewed ${new Date(item.reviewedAt).toLocaleString()}` : 'Awaiting review'}
                    </span>
                  </div>
                  <p className="mt-2 text-[13px] text-ops-graphite">
                    <span className="font-medium text-ops-ink">Reason:</span> {item.reason}
                  </p>
                  {item.approvedText && (
                    <p className="mt-2 text-[13px] text-ops-graphite">
                      <span className="font-medium text-ops-success">Approved alternative:</span> {item.approvedText}
                    </p>
                  )}
                  {item.coachingNote && (
                    <p className="mt-2 text-[13px] text-ops-graphite">
                      <span className="font-medium text-ops-ink">Coaching:</span> {item.coachingNote}
                    </p>
                  )}
                  {item.reviewedBy && <p className="mt-2 text-[11px] text-ops-stone">Reviewed by {item.reviewedBy}</p>}
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Keyed by message id so each message starts with a clean form. */}
        <ReviewActions key={row.id} row={row} onChanged={onChanged} />
    </div>
  )
}

function ReviewActions({ row, onChanged }: { row: QualityMessageRow; onChanged: () => void }) {
  const [reason, setReason] = useState('')
  const [category, setCategory] = useState('')
  const [approvedText, setApprovedText] = useState('')
  const [coachingNote, setCoachingNote] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const feedback = row.feedback[0] ?? null

  async function run(kind: string, action: () => Promise<Response>) {
    setBusy(kind)
    setError(null)
    try {
      const res = await action()
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null
        throw new Error(body?.error ?? 'The action could not be recorded.')
      }
      setReason('')
      setCategory('')
      setApprovedText('')
      setCoachingNote('')
      onChanged()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The action could not be recorded.')
    } finally {
      setBusy(null)
    }
  }

  const flag = () =>
    run('flag', () =>
      fetch(`/api/leads/${row.leadId}/feedback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messageId: row.id, reason, category: category || null }),
      }),
    )

  const review = (action: 'approve' | 'dismiss') =>
    run(`review-${action}`, () =>
      fetch(`/api/leads/${row.leadId}/feedback/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          feedbackId: feedback?.id,
          action,
          approvedText: action === 'approve' ? approvedText : undefined,
          coachingNote: action === 'approve' ? coachingNote : undefined,
        }),
      }),
    )

  const recordPreference = () =>
    run('preference', () =>
      fetch('/api/team/quality/preferences', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'record', feedbackId: feedback?.id }),
      }),
    )

  return (
    <>
      {error && (
        <p role="alert" className="rounded-lg bg-status-danger/10 px-3 py-2 text-[13px] text-ops-danger">
          {error}
        </p>
      )}

      {!feedback && (
        <div className="space-y-2 border-t border-ops-line/70 pt-4">
          <p className="flex items-center gap-1.5 text-[13px] font-medium text-ops-ink">
            <Flag className="size-3.5 text-ops-warning" aria-hidden />
            Flag this message
          </p>
          <Textarea
            aria-label="Reason"
            placeholder="What is weak about this message?"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
          <select aria-label="Category" className={CONTROL} value={category} onChange={(event) => setCategory(event.target.value)}>
            <option value="">Category (optional)</option>
            {FEEDBACK_CATEGORIES.map((value) => (
              <option key={value} value={value}>
                {FEEDBACK_CATEGORY_LABELS[value]}
              </option>
            ))}
          </select>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="orange" loading={busy === 'flag'} disabled={!reason.trim()} onClick={flag}>
              Record flag
            </Button>
          </div>
        </div>
      )}

      {feedback?.status === 'OPEN' && (
        <div className="space-y-2 border-t border-ops-line/70 pt-4">
          <p className="text-[13px] font-medium text-ops-ink">Review this flag</p>
          <Textarea
            aria-label="Approved alternative"
            placeholder="The better version you approve…"
            value={approvedText}
            onChange={(event) => setApprovedText(event.target.value)}
          />
          <Textarea
            aria-label="Coaching note"
            placeholder="Concise coaching note for the rep (optional)…"
            value={coachingNote}
            onChange={(event) => setCoachingNote(event.target.value)}
          />
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="orange"
              loading={busy === 'review-approve'}
              disabled={!approvedText.trim()}
              onClick={() => review('approve')}
            >
              Approve alternative
            </Button>
            <Button size="sm" variant="outline" loading={busy === 'review-dismiss'} onClick={() => review('dismiss')}>
              Mark reviewed
            </Button>
          </div>
          <p className="text-[11px] text-ops-stone">
            Approving records the alternative, notifies the rep, and opens one coaching task when a note is added.
          </p>
        </div>
      )}

      {feedback?.status === 'APPROVED' && (
        <div className="space-y-2 border-t border-ops-line/70 pt-4">
          <p className="text-[13px] text-ops-graphite">
            This flag was approved. The approved alternative becomes a bounded communication preference automatically; record it
            again here if the learning module was unavailable at review time.
          </p>
          <Button size="sm" variant="outline" loading={busy === 'preference'} onClick={recordPreference}>
            Record bounded preference
          </Button>
        </div>
      )}
    </>
  )
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="text-[10px] font-medium uppercase tracking-[0.14em] text-ops-stone">{label}</p>
      <p className="mt-0.5 truncate text-ops-ink">{children}</p>
    </div>
  )
}
