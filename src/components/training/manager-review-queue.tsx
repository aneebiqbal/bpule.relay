'use client'

/**
 * Manager review queue — the work a trainee has submitted and a manager owes.
 *
 * Self-fetching so the widget can show loading, empty and error states on its
 * own; a failure here degrades to a retry and never takes the page down.
 */
import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { Loader2, RefreshCw } from 'lucide-react'
import { V4Chip, V4Empty, V4Error, V4Panel, V4PanelHeader, V4Skeleton } from '@/components/v4/primitives'

interface ReviewQueueItem {
  repId: string
  repName: string
  exerciseId: string
  submittedAt: string | null
  daysWaiting: number
}

export function ManagerReviewQueue() {
  const [items, setItems] = useState<ReviewQueueItem[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const response = await fetch('/api/team/training/review-queue', { cache: 'no-store' })
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { error?: string }
        throw new Error(body.error ?? `Could not load the review queue (${response.status}).`)
      }
      const payload = (await response.json()) as { items?: ReviewQueueItem[] }
      setItems(payload.items ?? [])
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load the review queue.')
    } finally {
      setLoading(false)
    }
  }, [])

  // Data fetch on mount: the state update happens in the async callback,
  // not synchronously in the effect body.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void load() }, [load])

  const busy = loading && items === null

  return (
    <V4Panel>
      <V4PanelHeader
        eyebrow="Review queue"
        title="Submitted work awaiting review"
        hint="Oldest first. A score stays null until a manager reviews it."
        action={
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px] font-medium text-graphite ring-1 ring-line transition-colors hover:text-ink disabled:opacity-50"
          >
            {loading ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <RefreshCw className="size-3.5" aria-hidden />}
            Refresh
          </button>
        }
      />

      <div className="mt-4">
        {busy ? <V4Skeleton variant="row" /> : null}
        {error ? <V4Error message={error} onRetry={() => void load()} /> : null}

        {!loading && !error && items && items.length === 0 ? (
          <V4Empty
            title="Nothing awaiting review"
            body="When a trainee submits an exercise, it appears here with the rep and how long it has waited."
          />
        ) : null}

        {!loading && !error && items && items.length > 0 ? (
          <ul className="divide-y divide-line/70">
            {items.map((item) => (
              <li key={`${item.repId}:${item.exerciseId}`} className="flex flex-wrap items-center gap-2 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] font-medium text-ink">{item.repName}</p>
                  <p className="truncate font-mono text-[11px] text-stone">{item.exerciseId}</p>
                </div>
                <V4Chip tone={item.daysWaiting >= 2 ? 'warning' : 'neutral'}>
                  {item.submittedAt ? `${item.daysWaiting}d waiting` : 'waiting'}
                </V4Chip>
                <Link
                  href="/team/training"
                  className="inline-flex shrink-0 items-center rounded-full bg-ink px-3 py-1.5 text-[12px] font-medium text-bone transition-opacity hover:opacity-90"
                >
                  Review
                </Link>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </V4Panel>
  )
}
