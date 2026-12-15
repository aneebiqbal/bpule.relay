'use client'

/**
 * Ranked daily shortlist — the genuinely relevant opportunities first, with the
 * reasons for the ranking. Manager/admin only (the API gates the same roles).
 */
import { useEffect, useState } from 'react'
import Link from 'next/link'

interface ShortlistItem {
  dossier: { id: string; title: string | null; company_name: string | null }
  score: number
  intent: string
  rank_reasons: string[]
}

interface ShortlistPayload {
  items: ShortlistItem[]
  counts: { considered: number; returned: number }
  qualified_yield?: number | null
}

export function ShortlistPanel() {
  const [data, setData] = useState<ShortlistPayload | null>(null)

  useEffect(() => {
    let alive = true
    fetch('/api/opportunities/shortlist?limit=8', { credentials: 'include' })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error('failed'))))
      .then((payload: ShortlistPayload) => {
        if (alive) setData(payload)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])

  if (!data || data.items.length === 0) return null

  return (
    <section aria-label="Ranked shortlist" className="mb-6 rounded-2xl bg-bone p-4 ring-1 ring-line">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-[13px] font-medium text-ink">Top shortlist</h2>
        <span className="text-[11px] text-stone">
          {data.counts.considered} considered
          {data.qualified_yield != null
            ? ` · ${(data.qualified_yield * 100).toFixed(1)}% qualified yield`
            : ' · no qualified yield yet'}
          {' · ranked by intent, ICP fit, freshness and real source yield'}
        </span>
      </div>
      <ul className="divide-y divide-line/70">
        {data.items.map((item) => (
          <li key={item.dossier.id}>
            <Link
              href={`/opportunities/${item.dossier.id}`}
              className="flex items-center gap-3 py-2 text-ink transition-colors hover:text-orange-ink"
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-medium">{item.dossier.company_name ?? 'Unknown company'}</span>
                <span className="block truncate text-[11px] text-stone">
                  {item.dossier.title ?? 'No title'} · {item.intent.replace(/_/g, ' ')}
                </span>
              </span>
              <span className="shrink-0 text-[11px] text-graphite">{Math.round(item.score * 100)}%</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}
