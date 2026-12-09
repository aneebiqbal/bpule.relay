'use client'

/**
 * Manager communication audit — review rep weak-message flags.
 *
 * A flag is a human preference, never a business outcome: the real won/lost
 * result is shown as its own chip, derived from lead status. The queue shows the
 * original message, the rep's reason and category; approving records the
 * manager's better alternative and an optional coaching note, which opens one
 * idempotent REVIEW task through the canonical task writer. Reviewed flags move
 * to an append-only history — a review is never edited or erased.
 */
import { useCallback, useState } from 'react'
import { useRouter } from 'next/navigation'
import { V4Chip } from '@/components/v4/primitives'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { FEEDBACK_CATEGORY_LABELS, type FeedbackCategory } from '@/lib/relay/feedback-categories'

export interface ManagerFeedbackItem {
  id: string
  leadId: string
  messageId: string
  repId: string
  repName: string
  leadCompany: string
  messageType: string
  messageSnippet: string
  messageText: string
  category: FeedbackCategory | null
  reason: string
  signalType: 'HUMAN_PREFERENCE' | 'BUSINESS_OUTCOME'
  status: 'OPEN' | 'APPROVED' | 'DISMISSED'
  approvedText: string | null
  coachingNote: string | null
  reviewedBy: string | null
  createdAt: string
  reviewedAt: string | null
  businessOutcome: 'won' | 'lost' | 'replied' | 'open'
}

const STATUS_TONE: Record<ManagerFeedbackItem['status'], 'warning' | 'success' | 'neutral'> = {
  OPEN: 'warning',
  APPROVED: 'success',
  DISMISSED: 'neutral',
}

const OUTCOME_TONE: Record<ManagerFeedbackItem['businessOutcome'], 'success' | 'danger' | 'info' | 'neutral'> = {
  won: 'success',
  lost: 'danger',
  replied: 'info',
  open: 'neutral',
}

const OUTCOME_LABEL: Record<ManagerFeedbackItem['businessOutcome'], string> = {
  won: 'Won',
  lost: 'Lost',
  replied: 'Replied',
  open: 'Open',
}

interface Draft {
  approvedText: string
  coachingNote: string
}

function CategoryChip({ category }: { category: FeedbackCategory | null }) {
  if (!category) return null
  return <V4Chip tone="info">{FEEDBACK_CATEGORY_LABELS[category] ?? category}</V4Chip>
}

export function ManagerFeedbackReview({ items }: { items: ManagerFeedbackItem[] }) {
  const router = useRouter()
  const [drafts, setDrafts] = useState<Record<string, Draft>>({})
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const review = useCallback(
    async (item: ManagerFeedbackItem, action: 'approve' | 'dismiss') => {
      setBusy(item.id)
      setError(null)
      const draft = drafts[item.id]
      try {
        const response = await fetch(`/api/leads/${item.leadId}/feedback/review`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            feedbackId: item.id,
            action,
            approvedText: draft?.approvedText,
            coachingNote: draft?.coachingNote,
          }),
        })
        if (!response.ok) {
          const body = (await response.json().catch(() => null)) as { error?: string } | null
          throw new Error(body?.error ?? 'Could not record the review.')
        }
        setDrafts((prev) => {
          const next = { ...prev }
          delete next[item.id]
          return next
        })
        router.refresh()
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not record the review.')
      } finally {
        setBusy(null)
      }
    },
    [drafts, router],
  )

  const open = items.filter((item) => item.status === 'OPEN')
  const history = items.filter((item) => item.status !== 'OPEN')

  if (items.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-line bg-bone-raised/50 px-6 py-10 text-center">
        <p className="text-[15px] font-medium text-ink">No weak-message flags</p>
        <p className="mt-1 text-[13px] text-graphite">
          When a rep flags a generated or sent message as weak, it appears here for review.
        </p>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {error && (
        <p role="alert" className="rounded-lg bg-status-danger/10 px-3 py-2 text-[13px] text-status-danger">
          {error}
        </p>
      )}

      <section aria-label="Flags awaiting review" className="space-y-3">
        <p className="text-[10px] font-medium uppercase tracking-[0.14em] text-stone">
          Needs review · {open.length}
        </p>
        {open.length === 0 && (
          <p className="rounded-lg border border-dashed border-line px-4 py-6 text-center text-[13px] text-graphite">
            Nothing awaiting review.
          </p>
        )}
        {open.map((item) => {
          const draft = drafts[item.id] ?? { approvedText: '', coachingNote: '' }
          return (
            <article key={item.id} className="rounded-xl bg-bone-raised p-4 ring-1 ring-line/70">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[13px] font-medium text-ink">{item.repName}</span>
                <span className="text-[12px] text-stone">·</span>
                <span className="text-[12px] text-graphite">{item.leadCompany || 'Unknown lead'}</span>
                <span className="text-[12px] text-stone">· {item.messageType || 'message'}</span>
                <span className="ml-auto flex flex-wrap items-center gap-1.5">
                  <CategoryChip category={item.category} />
                  <V4Chip tone={STATUS_TONE[item.status]}>{item.status}</V4Chip>
                  <V4Chip tone={OUTCOME_TONE[item.businessOutcome]}>
                    {OUTCOME_LABEL[item.businessOutcome]}
                  </V4Chip>
                </span>
              </div>

              <div className="mt-3 space-y-2 text-[13px]">
                <p className="text-graphite">
                  <span className="font-medium text-ink">Reason:</span> {item.reason}
                </p>
                {item.messageText && (
                  <blockquote className="border-l-2 border-line pl-3 text-stone whitespace-pre-wrap">
                    {item.messageText}
                  </blockquote>
                )}
              </div>

              <div className="mt-4 space-y-2 border-t border-line/70 pt-3">
                <Textarea
                  aria-label="Approved alternative"
                  placeholder="The better alternative you approve…"
                  value={draft.approvedText}
                  onChange={(event) =>
                    setDrafts((prev) => ({
                      ...prev,
                      [item.id]: { ...draft, approvedText: event.target.value },
                    }))
                  }
                />
                <Textarea
                  aria-label="Coaching note"
                  placeholder="Concise coaching note for the rep (optional)…"
                  value={draft.coachingNote}
                  onChange={(event) =>
                    setDrafts((prev) => ({
                      ...prev,
                      [item.id]: { ...draft, coachingNote: event.target.value },
                    }))
                  }
                />
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="orange"
                    disabled={busy === item.id || !draft.approvedText.trim()}
                    loading={busy === item.id}
                    onClick={() => review(item, 'approve')}
                  >
                    Approve alternative
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy === item.id}
                    onClick={() => review(item, 'dismiss')}
                  >
                    Dismiss
                  </Button>
                </div>
              </div>
            </article>
          )
        })}
      </section>

      <section aria-label="Review history" className="space-y-3">
        <p className="text-[10px] font-medium uppercase tracking-[0.14em] text-stone">
          Review history · {history.length}
        </p>
        {history.length === 0 && (
          <p className="rounded-lg border border-dashed border-line px-4 py-6 text-center text-[13px] text-graphite">
            No reviews recorded yet.
          </p>
        )}
        {history.map((item) => (
          <article key={item.id} className="rounded-xl bg-bone-raised/60 p-4 ring-1 ring-line/50">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[13px] font-medium text-ink">{item.repName}</span>
              <span className="text-[12px] text-stone">·</span>
              <span className="text-[12px] text-graphite">{item.leadCompany || 'Unknown lead'}</span>
              <span className="ml-auto flex flex-wrap items-center gap-1.5">
                <CategoryChip category={item.category} />
                <V4Chip tone={STATUS_TONE[item.status]}>{item.status}</V4Chip>
                <V4Chip tone={OUTCOME_TONE[item.businessOutcome]}>
                  {OUTCOME_LABEL[item.businessOutcome]}
                </V4Chip>
              </span>
            </div>
            <div className="mt-3 space-y-2 text-[13px]">
              <p className="text-graphite">
                <span className="font-medium text-ink">Reason:</span> {item.reason}
              </p>
              {item.messageText && (
                <blockquote className="border-l-2 border-line pl-3 text-stone whitespace-pre-wrap">
                  {item.messageText}
                </blockquote>
              )}
              {item.approvedText && (
                <p className="text-graphite">
                  <span className="font-medium text-status-success">Approved alternative:</span>{' '}
                  {item.approvedText}
                </p>
              )}
              {item.coachingNote && (
                <p className="text-graphite">
                  <span className="font-medium text-ink">Coaching:</span> {item.coachingNote}
                </p>
              )}
              <p className="text-[11px] text-stone">
                Reviewed by {item.reviewedBy ?? 'a manager'}
                {item.reviewedAt ? ` · ${new Date(item.reviewedAt).toLocaleString()}` : ''}
              </p>
            </div>
          </article>
        ))}
      </section>
    </div>
  )
}
