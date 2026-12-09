'use client'

/**
 * Deploy progress banner.
 *
 * Polls /api/deploy-status and, while a deploy is active, shows a slim bar with
 * an indeterminate progress animation and the commit being deployed. A failed
 * deploy stays until dismissed; a healthy/live state is hidden.
 */
import { useEffect, useState } from 'react'

interface DeployStatus {
  state: 'idle' | 'deploying' | 'live' | 'failed'
  sha: string | null
  startedAt: string | null
  finishedAt: string | null
  error: string | null
}

const IDLE: DeployStatus = { state: 'idle', sha: null, startedAt: null, finishedAt: null, error: null }

function shortSha(sha: string | null): string {
  return sha ? sha.slice(0, 7) : '—'
}

export function DeployStatusBanner() {
  const [status, setStatus] = useState<DeployStatus>(IDLE)
  // Dismissal must survive the next poll, or a failed deploy reappears in <4s.
  const [dismissedKey, setDismissedKey] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    async function poll() {
      try {
        const res = await fetch('/api/deploy-status', { cache: 'no-store' })
        if (!res.ok) return
        const body = (await res.json()) as DeployStatus
        if (!cancelled) setStatus(body)
      } catch {
        // A transient network error must not flash the banner.
      }
    }
    void poll()
    const timer = setInterval(() => void poll(), 4000)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [])

  if (status.state === 'deploying') {
    return (
      <div role="status" aria-live="polite" className="fixed inset-x-0 top-0 z-[60] bg-orange text-ink">
        <div className="mx-auto flex max-w-5xl items-center gap-3 px-4 py-2">
          <span className="relative h-1.5 flex-1 overflow-hidden rounded-full bg-ink/15">
            <span className="absolute inset-y-0 left-0 w-1/3 rounded-full bg-ink/70 deploy-progress" />
          </span>
          <span className="shrink-0 text-[12px] font-medium">
            Deploying {shortSha(status.sha)}…
          </span>
        </div>
      </div>
    )
  }

  const dismissKey = status.sha && status.startedAt ? `${status.sha}:${status.startedAt}` : null

  if (status.state === 'failed' && dismissKey !== null && dismissedKey !== dismissKey) {
    return (
      <div role="alert" className="fixed inset-x-0 top-0 z-[60] bg-status-danger text-bone">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-2 px-4 py-2">
          <span className="text-[12px] font-medium">
            Deploy failed for {shortSha(status.sha)}
            {status.error ? ` · ${status.error}` : ''}
          </span>
          <button
            type="button"
            onClick={() => {
              setDismissedKey(dismissKey)
              setStatus(IDLE)
            }}
            className="rounded-md border border-bone/40 px-2 py-0.5 text-[11px] font-medium"
          >
            Dismiss
          </button>
        </div>
      </div>
    )
  }

  return null
}
