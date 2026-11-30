'use client'

/**
 * DraftReviewPanel — reviewer assignment, submission and approval for one
 * Studio draft.
 *
 * Soft Structuralism / Editorial Split: a bone canvas, hairline structure,
 * cobalt signal for review state, one orange action. Controls sit left, the
 * attribution history right; below 768px it collapses to a single column.
 */
import { useCallback, useEffect, useState } from 'react'
import {
  CheckCircle2,
  ChevronRight,
  History,
  Loader2,
  RefreshCw,
  Send,
  UserCheck,
  XCircle,
} from 'lucide-react'

type ReviewStatus = 'none' | 'in_review' | 'changes_requested' | 'approved'
type ReviewAction = 'assign' | 'submit' | 'approve' | 'request_changes'

interface DraftReviewState {
  draftId: string
  organizationId: string
  ownerRepId: string
  reviewerId: string | null
  reviewStatus: ReviewStatus
  reviewNote: string | null
  submittedForReviewAt: string | null
  reviewedAt: string | null
  updatedAt: string | null
}

interface DraftReviewEvent {
  id: string
  organizationId: string
  draftId: string
  actorId: string
  action: ReviewAction
  note: string | null
  createdAt: string
}

interface ReviewerSummary {
  repId: string
  name: string
  role: string
}

const STATUS_META: Record<ReviewStatus, { label: string; className: string }> = {
  none: { label: 'Not submitted', className: 'bg-line/60 text-graphite' },
  in_review: { label: 'In review', className: 'bg-cobalt-faint text-cobalt-ink' },
  changes_requested: { label: 'Changes requested', className: 'bg-status-warning/15 text-status-warning' },
  approved: { label: 'Approved', className: 'bg-status-success/15 text-status-success' },
}

const ACTION_LABEL: Record<ReviewAction, string> = {
  assign: 'Reviewer assigned',
  submit: 'Submitted for review',
  approve: 'Approved',
  request_changes: 'Changes requested',
}

function shortId(id: string): string {
  return id.length > 8 ? `${id.slice(0, 8)}…` : id
}

function formatTime(iso: string | null): string {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export function DraftReviewPanel({
  draftId,
  personaId,
  canReview,
  viewerRepId,
}: {
  draftId: string
  personaId: string
  canReview: boolean
  /** Signed-in rep; when known, owner-only and reviewer-only actions are separated. */
  viewerRepId?: string
}) {
  const [state, setState] = useState<DraftReviewState | null>(null)
  const [events, setEvents] = useState<DraftReviewEvent[]>([])
  const [reviewers, setReviewers] = useState<ReviewerSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [reviewerId, setReviewerId] = useState('')
  const [note, setNote] = useState('')
  const [noteOpen, setNoteOpen] = useState(false)
  const [entered, setEntered] = useState(false)

  useEffect(() => {
    const frame = requestAnimationFrame(() => setEntered(true))
    return () => cancelAnimationFrame(frame)
  }, [])

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/content/drafts/${draftId}/review`, { cache: 'no-store' })
      const data = (await res.json()) as {
        state?: DraftReviewState
        events?: DraftReviewEvent[]
        reviewers?: ReviewerSummary[]
        error?: string
      }
      if (!res.ok) {
        setError(data.error ?? 'Could not load review state')
        return
      }
      setState(data.state ?? null)
      setEvents(data.events ?? [])
      setReviewers(data.reviewers ?? [])
      setError(null)
    } catch {
      setError('Could not load review state')
    } finally {
      setLoading(false)
    }
  }, [draftId])

  useEffect(() => {
    void load()
  }, [load])

  async function act(action: ReviewAction, extra: Record<string, unknown> = {}): Promise<void> {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/content/drafts/${draftId}/review`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action, ...extra }),
      })
      const data = (await res.json()) as { state?: DraftReviewState; error?: string }
      if (!res.ok) {
        setError(data.error ?? 'Request failed')
        await load()
        return
      }
      setState(data.state ?? null)
      setNote('')
      setNoteOpen(false)
      await load()
    } catch {
      setError('Request failed')
    } finally {
      setBusy(false)
    }
  }

  const status = state?.reviewStatus ?? 'none'
  const meta = STATUS_META[status]
  const isOwner = viewerRepId != null && state?.ownerRepId === viewerRepId
  const canSubmit = (viewerRepId == null || isOwner) && (status === 'none' || status === 'changes_requested')
  const canDecide = (canReview || viewerRepId == null) && !isOwner && status === 'in_review'

  return (
    <section
      aria-label="Draft review"
      className={`rounded-[2rem] border border-line bg-bone-raised p-1.5 shadow-[0_32px_80px_-40px_rgba(15,15,15,0.35)] transition-all duration-[900ms] [transition-timing-function:cubic-bezier(0.16,1,0.3,1)] ${
        entered ? 'translate-y-0 opacity-100 blur-0' : 'translate-y-16 opacity-0 blur-md'
      }`}
    >
      <div className="rounded-[calc(2rem-0.375rem)] border border-line-soft bg-surface px-5 py-6 sm:px-7 sm:py-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-cobalt-faint px-3 py-1 text-[10px] font-medium uppercase tracking-[0.2em] text-cobalt-ink">
              <History className="size-3" aria-hidden="true" />
              Review
            </span>
            <span className={`rounded-full px-3 py-1 text-[10px] font-medium uppercase tracking-[0.2em] ${meta.className}`}>
              {meta.label}
            </span>
          </div>
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-medium text-graphite transition-colors duration-300 [transition-timing-function:cubic-bezier(0.16,1,0.3,1)] hover:text-ink active:scale-[0.98]"
          >
            <RefreshCw className="size-3.5" aria-hidden="true" />
            Refresh
          </button>
        </div>

        {loading ? (
          <div className="flex items-center gap-2 py-10 text-[13px] text-stone">
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            Loading review state…
          </div>
        ) : (
          <div className="mt-6 grid gap-6 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            <div className="space-y-5">
              <div>
                <label htmlFor="reviewer" className="text-[11px] font-medium uppercase tracking-[0.16em] text-stone">
                  Reviewer
                </label>
                <div className="mt-2 flex items-center gap-2">
                  <select
                    id="reviewer"
                    value={reviewerId}
                    onChange={(event) => setReviewerId(event.target.value)}
                    className="min-w-0 flex-1 rounded-full border border-line bg-bone px-3 py-2 text-[13px] text-ink outline-none transition-colors duration-300 focus:border-cobalt"
                  >
                    <option value="">Unassigned</option>
                    {reviewers.map((reviewer) => (
                      <option key={reviewer.repId} value={reviewer.repId}>
                        {reviewer.name} · {reviewer.role}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void act('assign', { reviewerId: reviewerId || null })}
                    className="inline-flex items-center gap-1.5 rounded-full border border-line bg-bone px-3 py-2 text-[12px] font-medium text-ink transition-all duration-300 [transition-timing-function:cubic-bezier(0.16,1,0.3,1)] hover:border-cobalt hover:text-cobalt-ink active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50"
                  >
                    <UserCheck className="size-3.5" aria-hidden="true" />
                    Assign
                  </button>
                </div>
              </div>

              {state?.reviewNote ? (
                <p className="rounded-2xl border border-status-warning/30 bg-status-warning/10 px-4 py-3 text-[13px] text-ink">
                  {state.reviewNote}
                </p>
              ) : null}

              <div className="flex flex-wrap items-center gap-2">
                {canSubmit ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void act('submit')}
                    className="group inline-flex items-center gap-2 rounded-full bg-orange px-4 py-2 text-[12px] font-semibold text-on-orange transition-all duration-300 [transition-timing-function:cubic-bezier(0.16,1,0.3,1)] hover:-translate-y-0.5 active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50"
                  >
                    {status === 'changes_requested' ? 'Resubmit for review' : 'Submit for review'}
                    <span className="inline-flex size-5 items-center justify-center rounded-full bg-black/10 transition-transform duration-300 group-hover:translate-x-0.5">
                      <Send className="size-3" aria-hidden="true" />
                    </span>
                  </button>
                ) : null}

                {canDecide ? (
                  <>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void act('approve', { expectedUpdatedAt: state?.updatedAt ?? undefined })}
                      className="group inline-flex items-center gap-2 rounded-full bg-cobalt px-4 py-2 text-[12px] font-semibold text-on-accent transition-all duration-300 [transition-timing-function:cubic-bezier(0.16,1,0.3,1)] hover:-translate-y-0.5 active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50"
                    >
                      Approve
                      <span className="inline-flex size-5 items-center justify-center rounded-full bg-black/10 transition-transform duration-300 group-hover:translate-x-0.5">
                        <CheckCircle2 className="size-3" aria-hidden="true" />
                      </span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setNoteOpen((open) => !open)}
                      className="inline-flex items-center gap-1.5 rounded-full border border-line bg-bone px-4 py-2 text-[12px] font-medium text-ink transition-all duration-300 [transition-timing-function:cubic-bezier(0.16,1,0.3,1)] hover:border-status-warning hover:text-status-warning active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50"
                    >
                      <XCircle className="size-3.5" aria-hidden="true" />
                      Request changes
                    </button>
                  </>
                ) : null}
              </div>

              {canDecide && noteOpen ? (
                <div className="space-y-2">
                  <textarea
                    value={note}
                    onChange={(event) => setNote(event.target.value)}
                    rows={3}
                    placeholder="What needs to change?"
                    className="w-full resize-none rounded-2xl border border-line bg-bone px-4 py-3 text-[13px] text-ink outline-none transition-colors duration-300 focus:border-cobalt"
                  />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void act('request_changes', { note: note || null })}
                    className="inline-flex items-center gap-1.5 rounded-full bg-status-warning px-4 py-2 text-[12px] font-semibold text-on-warning transition-all duration-300 [transition-timing-function:cubic-bezier(0.16,1,0.3,1)] hover:-translate-y-0.5 active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50"
                  >
                    Send changes request
                    <ChevronRight className="size-3.5" aria-hidden="true" />
                  </button>
                </div>
              ) : null}

              {error ? (
                <p role="alert" className="rounded-2xl border border-status-danger/30 bg-status-danger/10 px-4 py-3 text-[12px] text-status-danger">
                  {error}
                </p>
              ) : null}

              <p className="text-[11px] text-stone">
                <a
                  href={`/studio/drafts/${draftId}?personaId=${personaId}`}
                  className="text-cobalt-ink underline-offset-4 transition-colors duration-300 hover:underline"
                >
                  Open draft in Studio
                </a>
              </p>
            </div>

            <div>
              <h3 className="text-[11px] font-medium uppercase tracking-[0.16em] text-stone">History</h3>
              {events.length === 0 ? (
                <p className="mt-3 text-[12px] text-stone">No review activity yet.</p>
              ) : (
                <ol className="mt-3 space-y-2">
                  {[...events].reverse().map((event) => (
                    <li
                      key={event.id}
                      className="rounded-2xl border border-line-soft bg-bone px-4 py-3 transition-colors duration-300 hover:border-line"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <span className="text-[12px] font-medium text-ink">{ACTION_LABEL[event.action]}</span>
                        <span className="text-[10px] text-stone">{formatTime(event.createdAt)}</span>
                      </div>
                      <p className="mt-1 text-[11px] text-stone">by {shortId(event.actorId)}</p>
                      {event.note ? <p className="mt-1 text-[12px] text-graphite">{event.note}</p> : null}
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  )
}
