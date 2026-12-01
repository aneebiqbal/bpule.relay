'use client'

import Link from 'next/link'
import { cn } from 'cn'

export function StageStrip({
  stages,
  compact = false,
}: {
  stages: Array<{ key: string; label: string; count: number; href: string; conversionPct?: number | null }>
  /** 3 columns instead of 6 — for narrow panels where 6 would truncate labels. */
  compact?: boolean
}) {
  const max = Math.max(1, ...stages.map((stage) => stage.count))
  return (
    <ul className={cn(
      'grid grid-cols-3 divide-x divide-line overflow-hidden rounded-lg border border-line bg-bone-raised',
      compact ? 'sm:grid-cols-3' : 'sm:grid-cols-6',
    )}>
      {stages.map((stage) => (
        <li key={stage.key} className="min-w-0">
          <Link
            href={stage.href}
            className="flex h-full flex-col gap-2 px-3 py-3 text-left transition-colors hover:bg-bone"
          >
            {/* Not uppercase/tracked: the six-column strip is ~90px per cell at
                desktop, where "CONVERSATION" clipped to "CONVERS…". */}
            <span
              title={stage.label}
              className="block min-w-0 truncate text-[11px] font-medium text-stone"
            >
              {stage.label}
            </span>
            <span className="text-[18px] font-medium leading-none tabular-nums text-ink">{stage.count}</span>
            <span className="h-1 w-full overflow-hidden rounded-full bg-bone">
              <span
                className="block h-1 rounded-full bg-orange transition-[width] duration-500"
                style={{ width: `${Math.round((stage.count / max) * 100)}%` }}
              />
            </span>
            {stage.conversionPct != null && (
              <span className="text-[10px] text-graphite">{stage.conversionPct}% from prior</span>
            )}
          </Link>
        </li>
      ))}
    </ul>
  )
}
