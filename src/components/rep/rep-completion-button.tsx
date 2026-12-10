'use client'

/**
 * The one contextual completion action.
 *
 * Every task offers exactly one completion control, routed to the canonical
 * writer: assigned tasks go to the task API (`task_events`), target lanes go to
 * the accountability event (`action_events` + `daily_accountability`). There is
 * no second completion path on another page.
 */
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import type { RepCompletionAction } from '@/lib/rep-day/surface'

const BUTTON =
  'inline-flex items-center gap-1 rounded-full bg-ink px-2.5 py-1 text-[11px] font-medium text-bone transition-colors hover:bg-cobalt-ink active:scale-[0.98] disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange/40'

export function RepCompletionButton({
  action,
  makeAction,
  onDone,
  className,
}: {
  action: RepCompletionAction
  /** Invoke at click time when the idempotency key must be unique per log. */
  makeAction?: () => RepCompletionAction
  onDone?: () => void
  className?: string
}) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function run() {
    const target = makeAction ? makeAction() : action
    setBusy(true)
    setError(null)
    try {
      const response = await fetch(target.endpoint, {
        method: target.method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(target.body),
      })
      const payload = (await response.json().catch(() => ({}))) as { error?: string }
      if (!response.ok) throw new Error(payload.error ?? 'Could not save. Try again.')
      onDone?.()
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <span className={className}>
      <button type="button" disabled={busy} onClick={() => void run()} className={BUTTON}>
        {busy ? 'Saving…' : action.label}
      </button>
      {error && (
        <span role="alert" className="ml-1 text-[11px] text-status-danger">
          {error}
        </span>
      )}
    </span>
  )
}
