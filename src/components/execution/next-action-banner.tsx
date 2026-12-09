'use client'

/**
 * Next best action — read-only mount of `/api/relay/next-action`.
 *
 * The endpoint already applies the same suppression and role scope as the
 * copilot queue; this surface only renders the answer and links to it. It
 * never sends a message and never writes.
 */
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import type { NextBestAction } from '@/lib/relay/next-best-action'

export function NextActionBanner() {
  const [action, setAction] = useState<NextBestAction | null>(null)

  useEffect(() => {
    let cancelled = false
    fetch('/api/relay/next-action', { cache: 'no-store' })
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        if (!cancelled) setAction(data?.action ?? null)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  if (!action) return null

  const href = action.leadId
    ? `/leads/${action.leadId}${
        action.action === 'REPLY_NOW' ||
        action.action === 'SEND_FOLLOWUP' ||
        action.action === 'SEND_FIRST_DM' ||
        action.action === 'SEND_CONNECTION'
          ? '?tab=conversation'
          : ''
      }`
    : action.jobId
      ? `/upwork/${action.jobId}`
      : '/dashboard'

  return (
    <section aria-label="Next best action" className="rounded-2xl bg-bone p-4 ring-1 ring-line">
      <p className="text-[10px] font-medium uppercase tracking-[0.16em] text-stone">Next best action</p>
      <Link
        href={href}
        className="mt-2 flex items-start justify-between gap-3 rounded-xl bg-bone-raised px-4 py-3 ring-1 ring-line transition-colors hover:bg-bone focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange/40"
      >
        <div className="min-w-0">
          <p className="text-[14px] font-medium text-ink">{action.title}</p>
          {action.subtitle ? <p className="mt-0.5 text-[12px] text-graphite">{action.subtitle}</p> : null}
          <p className="mt-1 text-[12px] text-graphite">{action.reason}</p>
        </div>
        <ChevronRight className="mt-1 size-4 shrink-0 text-stone" aria-hidden />
      </Link>
      <p className="mt-2 text-[11px] text-stone">Read-only · same suppressed queue as the copilot</p>
    </section>
  )
}
