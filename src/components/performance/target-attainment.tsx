'use client'

/**
 * Actual versus eligible targets across today / last 7 / last 30 days, straight
 * from the canonical target authority. A lane with no target reads "No target" —
 * it is never drawn as underperforming, and an approved leave or unavailable
 * assignment is not a missed target.
 */
import { useState } from 'react'
import Link from 'next/link'
import { V4Panel, V4PanelHeader, V4Chip } from '@/components/v4/primitives'
import type { TargetCell, TargetOwnerRow, TargetPeriod } from '@/lib/operations/targets'

const PERIODS: Array<{ value: TargetPeriod; label: string }> = [
  { value: 'DAY', label: 'Today' },
  { value: 'WEEK', label: 'Last 7 days' },
  { value: 'MONTH', label: 'Last 30 days' },
]

const STATUS_LABEL: Record<TargetCell['status'], string> = {
  met: 'Met',
  on_track: 'On track',
  at_risk: 'At risk',
  no_target: 'No target',
}

export function TargetAttainment({
  rows,
  labels,
  events,
  repId,
}: {
  rows: Record<TargetPeriod, TargetOwnerRow | null>
  /** Lane labels, supplied by the server — this component must stay client-safe. */
  labels: Record<string, string>
  /** Lane type → canonical activity event, supplied by the server. */
  events: Record<string, string>
  repId: string
}) {
  const [period, setPeriod] = useState<TargetPeriod>('DAY')
  const cells = rows[period]?.cells ?? []

  return (
    <V4Panel>
      <V4PanelHeader
        eyebrow="Targets"
        title="Actual versus eligible"
        hint="Executed events only · a lane with no target is not a shortfall"
        action={
          <div className="inline-flex rounded-lg bg-bone p-0.5 ring-1 ring-line" role="group" aria-label="Target period">
            {PERIODS.map((option) => (
              <button
                key={option.value}
                type="button"
                aria-pressed={period === option.value}
                onClick={() => setPeriod(option.value)}
                className={
                  period === option.value
                    ? 'rounded-md bg-bone-raised px-2.5 py-1 text-[11px] font-medium text-ink shadow-sm'
                    : 'rounded-md px-2.5 py-1 text-[11px] font-medium text-stone transition-colors hover:text-ink'
                }
              >
                {option.label}
              </button>
            ))}
          </div>
        }
      />
      {cells.length === 0 ? (
        <p className="px-4 py-4 text-[13px] text-graphite sm:px-5">
          No target lanes are assigned to you, so nothing here is scored against a goal.
        </p>
      ) : (
        <ul className="mt-2 divide-y divide-line/70">
          {cells.map((cell) => {
            const label = labels[cell.type] ?? cell.type
            const range = period === 'DAY' ? 'today' : period === 'WEEK' ? '7d' : '30d'
            const event = events[cell.type]
            const href = event
              ? `/reports/activity?range=${range}&rep=${encodeURIComponent(repId)}&event=${encodeURIComponent(event)}`
              : null
            const pct = cell.goal && cell.goal > 0 ? Math.min(100, Math.round((cell.progress / cell.goal) * 100)) : null
            return (
              <li key={cell.type} className="px-4 py-3 sm:px-5">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="text-[13px] font-medium text-ink">{label}</span>
                  <V4Chip tone={cell.status === 'met' ? 'success' : cell.status === 'at_risk' ? 'warning' : 'neutral'}>
                    {STATUS_LABEL[cell.status]}
                  </V4Chip>
                  <span className="ml-auto text-[12px] tabular-nums text-graphite">
                    <span className="font-medium text-ink">{cell.progress}</span>
                    {cell.goal != null && <span> / {cell.goal}</span>}
                    {pct != null && <span className="ml-1.5 text-stone">{pct}%</span>}
                  </span>
                </div>
                {cell.goal != null && cell.goal > 0 && (
                  <div
                    className="mt-2 h-1.5 overflow-hidden rounded-full bg-bone"
                    role="progressbar"
                    aria-valuenow={pct ?? 0}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-label={`${label} attainment`}
                  >
                    <div
                      className={`h-full rounded-full ${cell.status === 'at_risk' ? 'bg-status-warning' : 'bg-status-success'}`}
                      style={{ width: `${pct ?? 0}%` }}
                    />
                  </div>
                )}
                {href && (
                  <Link href={href} className="mt-1.5 inline-block text-[11px] font-medium text-orange-ink underline-offset-2 hover:underline">
                    Inspect the records →
                  </Link>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </V4Panel>
  )
}
