'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from 'cn'

type FeedbackState = 'accepted' | 'edited' | 'dismissed' | 'rejected'

interface ActionFeedbackProps {
  recommendationKey: string
  subjectType?: string | null
  subjectId?: string | null
  /** Payload shown before the rep's change — stored as evidence, never sent. */
  before?: unknown
  /** The rep's edited payload, attached to the `edited` state. */
  after?: unknown
  className?: string
}

const LABEL: Record<FeedbackState, string> = {
  accepted: 'Accept',
  edited: 'Edit',
  dismissed: 'Dismiss',
  rejected: 'Reject',
}

/**
 * Feedback controls for one displayed recommendation.
 *
 * Posts to /api/brain/feedback only. The event is evidence: it never rewrites
 * communication policy on its own (see src/lib/brain/feedback.ts).
 */
export function ActionFeedback({
  recommendationKey,
  subjectType,
  subjectId,
  before,
  after,
  className,
}: ActionFeedbackProps) {
  const [pending, setPending] = useState<FeedbackState | null>(null)
  const [done, setDone] = useState<FeedbackState | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function send(state: FeedbackState) {
    if (pending) return
    setPending(state)
    setError(null)
    try {
      const response = await fetch('/api/brain/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          recommendationKey,
          subjectType: subjectType ?? null,
          subjectId: subjectId ?? null,
          state,
          before: before ?? null,
          after: state === 'edited' ? (after ?? before ?? null) : null,
        }),
      })
      const data = (await response.json().catch(() => null)) as { error?: string } | null
      if (!response.ok) throw new Error(data?.error ?? 'Could not save feedback.')
      setDone(state)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save feedback.')
    } finally {
      setPending(null)
    }
  }

  if (done) {
    return (
      <p className={cn('text-xs text-graphite', className)}>
        Recorded as {LABEL[done]}. It informs the daily digest — policy changes stay reversible.
      </p>
    )
  }

  return (
    <div className={cn('flex flex-wrap items-center gap-2', className)}>
      {(['accepted', 'edited', 'dismissed', 'rejected'] as const).map((state) => (
        <Button
          key={state}
          type="button"
          size="xs"
          variant={state === 'accepted' ? 'default' : state === 'rejected' ? 'destructive' : 'outline'}
          loading={pending === state}
          disabled={pending !== null}
          onClick={() => send(state)}
        >
          {LABEL[state]}
        </Button>
      ))}
      {error ? <span className="text-xs text-status-danger">{error}</span> : null}
    </div>
  )
}
