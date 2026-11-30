'use client'

/**
 * Deploy progress banner.
 *
 * Polls /api/deploy-status and, while a deploy is active, shows a slim bar with
 * an indeterminate progress animation and the commit being deployed. When the
 * deploy finishes it confirms briefly and fades. Hidden otherwise.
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

function timeLabel(iso: string | null): string {
  if (!iso) return ''
  const time = new Date(iso).getTime()
  if (Number.isNaN(time)) return ''
  return new Date(time).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
}

export function DeployStatusBanner() {
  const [status, setStatus] = useState<DeployStatus>(IDLE)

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

  if (status.state === 'failed') {
    return (
      <div role="alert" className="fixed inset-x-0 top-0 z-[60] bg-status-danger text-bone">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-2 px-4 py-2">
          <span className="text-[12px] font-medium">
            Deploy failed for {shortSha(status.sha)}
            {status.error ? ` · ${status.error}` : ''}
          </span>
          <button
            type="button"
            onClick={() => setStatus(IDLE)}
            className="rounded-md border border-bone/40 px-2 py-0.5 text-[11px] font-medium"
          >
            Dismiss
          </button>
        </div>
      </div>
    )
  }

  if (status.state === 'live' && status.finishedAt) {
    const age = Date.now() - new Date(status.finishedAt).getTime()
    if (age >= 0 && age < 10 * 60_000) {
      return (
        <div role="status" aria-live="polite" className="fixed inset-x-0 top-0 z-[60] bg-status-success text-bone">
          <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-1.5">
            <span className="text-[12px] font-medium">
              Updated to {shortSha(status.sha)} · {timeLabel(status.finishedAt)}
            </span>
            {status.error ? <span className="text-[11px]">deploy finished with warnings</span> : null}
          </div>
        </div>
      )
    }
  }

  return null
}
