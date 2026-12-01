'use client'

/**
 * Relay V3 shared primitives — one visual language for Home surfaces.
 *
 * Restraint over decoration: composition carries hierarchy, not stacked cards.
 * Every surface uses the same hairline border, 8px radius, 4/8 spacing scale
 * and semantic status colors from globals.css.
 */
import type { ReactNode } from 'react'
import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import { cn } from 'cn'

export function V3PageHeader({
  title,
  subtitle,
  meta,
  actions,
}: {
  title: ReactNode
  subtitle?: ReactNode
  meta?: ReactNode
  actions?: ReactNode
}) {
  return (
    <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0 space-y-1.5">
        {/* Greeting depends on the viewer's clock; suppress the server/client text mismatch. */}
        <h1 suppressHydrationWarning className="text-[24px] font-light leading-tight tracking-[-0.02em] text-ink">
          {title}
        </h1>
        {subtitle && <p suppressHydrationWarning className="text-[13px] text-graphite">{subtitle}</p>}
        {meta && <div suppressHydrationWarning className="pt-1">{meta}</div>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  )
}

export function V3StageStrip({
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

export function V3ActivityRow({
  time,
  label,
  detail,
  href,
}: {
  time: string
  label: string
  detail?: string
  href?: string
}) {
  const body = (
    <>
      {/* Client-local clock: suppress the server/client text mismatch. */}
      <span
        suppressHydrationWarning
        className="w-10 shrink-0 pt-0.5 text-right text-mono-medium text-[11px] tabular-nums text-stone"
      >
        {time}
      </span>
      <span className="flex w-3 shrink-0 flex-col items-center" aria-hidden>
        <span className="mt-1 size-1.5 rounded-full bg-orange" />
        <span className="w-px flex-1 bg-line" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] text-ink">{label}</span>
        {detail && <span className="block truncate text-[11px] text-graphite">{detail}</span>}
      </span>
      {href && <ChevronRight className="size-3.5 shrink-0 self-center text-stone" aria-hidden />}
    </>
  )
  if (href) {
    return (
      <li>
        <Link href={href} className="flex gap-3 px-4 py-2.5 transition-colors hover:bg-bone/60">
          {body}
        </Link>
      </li>
    )
  }
  return <li className="flex gap-3 px-4 py-2.5">{body}</li>
}
