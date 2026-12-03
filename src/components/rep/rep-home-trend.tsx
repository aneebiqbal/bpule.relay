'use client'

/**
 * Rep Home — trend and activity evidence.
 *
 * Consumes the canonical payloads the dashboard already computes
 * (`trendPoints`, `targetWindows`, `outcomeEvents`, `tasksCompletedToday`)
 * instead of recalculating anything. Weekly/monthly goals are derived from the
 * stored daily target × elapsed working days, exactly as loadRepTargetWindows
 * labels them.
 */
import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import { cn } from 'cn'
import { V4Empty, V4Panel, V4PanelHeader } from '@/components/v4/primitives'
import type { ActivityTrendPoint } from '@/lib/performance/activity-model'

export interface RepHomeTrendProps {
  trendPoints?: ActivityTrendPoint[] | null
  targetWindows?: {
    dailyDone: number
    dailyTarget: number
    weeklyDone: number | null
    weeklyWorkingDays: number
    monthlyDone: number | null
    monthlyWorkingDays: number
  } | null
  outcomeEvents?: {
    meetings: number
    wins: number
    connections?: number
    repliesSent?: number
    proposals?: number
  } | null
  tasksCompletedToday?: number | null
  isWorkingDay: boolean
}

/** Weekly/monthly goal from the stored daily target × elapsed working days. */
export function deriveWindows(targetWindows: RepHomeTrendProps['targetWindows']): {
  weeklyDone: number | null
  weeklyTarget: number | null
  monthlyDone: number | null
  monthlyTarget: number | null
} {
  if (!targetWindows) {
    return { weeklyDone: null, weeklyTarget: null, monthlyDone: null, monthlyTarget: null }
  }
  const { dailyTarget, weeklyDone, weeklyWorkingDays, monthlyDone, monthlyWorkingDays } = targetWindows
  return {
    weeklyDone,
    weeklyTarget: dailyTarget > 0 && weeklyWorkingDays > 0 ? dailyTarget * weeklyWorkingDays : null,
    monthlyDone,
    monthlyTarget: dailyTarget > 0 && monthlyWorkingDays > 0 ? dailyTarget * monthlyWorkingDays : null,
  }
}

function percent(done: number | null, target: number | null): number | null {
  if (done == null || target == null || target <= 0) return null
  return Math.min(100, Math.round((done / target) * 100))
}

function WindowRow({
  label,
  done,
  target,
}: {
  label: string
  done: number | null
  target: number | null
}) {
  const pct = percent(done, target)
  return (
    <div className="mt-3">
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-[12px] text-graphite">{label}</p>
        <p className="shrink-0 text-[12px] tabular-nums text-ink">
          <span className="font-semibold">{done ?? '—'}</span>
          <span className="text-stone"> / {target ?? '—'}</span>
          {pct != null && <span className="ml-1 text-stone">· {pct}%</span>}
        </p>
      </div>
      <div
        className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-bone ring-1 ring-line/70"
        role="progressbar"
        aria-valuenow={pct ?? 0}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={label}
      >
        <div
          className="h-full rounded-full bg-orange transition-[width] duration-700 ease-[cubic-bezier(0.22,1,0.36,1)]"
          style={{ width: `${pct ?? 0}%` }}
        />
      </div>
    </div>
  )
}

export function RepHomeTrend({
  trendPoints,
  targetWindows,
  outcomeEvents,
  tasksCompletedToday,
  isWorkingDay,
}: RepHomeTrendProps) {
  const windows = deriveWindows(targetWindows)
  const days = (trendPoints ?? []).slice(-14)
  const totals = days.map((point) =>
    Number(point.replies ?? 0) + Number(point.meetings ?? 0) + Number(point.tasks ?? 0),
  )
  const max = Math.max(1, ...totals)
  const hasTrend = days.length > 0 && totals.some((total) => total > 0)
  const evidence = outcomeEvents
    ? [
        { label: 'Replies sent', value: outcomeEvents.repliesSent ?? 0 },
        { label: 'Connections', value: outcomeEvents.connections ?? 0 },
        { label: 'Meetings', value: outcomeEvents.meetings },
        { label: 'Wins', value: outcomeEvents.wins },
        { label: 'Proposals', value: outcomeEvents.proposals ?? 0 },
      ]
    : []
  const hasEvidence = evidence.some((item) => item.value > 0) || (tasksCompletedToday ?? 0) > 0

  return (
    <div aria-label="Recent activity and history" className="grid grid-cols-1 gap-5 lg:grid-cols-2">
      <V4Panel>
        <V4PanelHeader
          eyebrow="History"
          title="Progress over time"
          hint="Weekly and monthly goals are derived from your daily target"
          action={
            <Link
              href="/reports/activity"
              className="inline-flex items-center gap-1 text-[12px] font-medium text-graphite transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange/40"
            >
              Activity report <ChevronRight className="size-3.5" aria-hidden />
            </Link>
          }
        />
        {windows.weeklyTarget == null ? (
          <p className="mt-4 text-[13px] text-graphite">
            {isWorkingDay ? 'No daily target set, so no weekly goal yet.' : 'Numbers are not due today.'}
          </p>
        ) : (
          <>
            <WindowRow label="This week" done={windows.weeklyDone} target={windows.weeklyTarget} />
            <WindowRow label="This month" done={windows.monthlyDone} target={windows.monthlyTarget} />
          </>
        )}
        {hasTrend ? (
          <div className="mt-4">
            <p className="text-[11px] text-stone">Last {days.length} days · replies, meetings and tasks</p>
            <div
              className="mt-2 flex h-16 items-end gap-1"
              role="img"
              aria-label={`Activity for the last ${days.length} days`}
            >
              {days.map((point, index) => (
                <div
                  key={point.date}
                  className={cn(
                    'flex-1 rounded-sm transition-[height] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]',
                    totals[index] > 0 ? 'bg-orange' : 'bg-line',
                  )}
                  style={{ height: `${Math.max(6, Math.round((totals[index] / max) * 100))}%` }}
                  title={`${point.date}: ${totals[index]}`}
                />
              ))}
            </div>
          </div>
        ) : (
          <p className="mt-4 text-[13px] text-graphite">Not enough activity yet to draw a trend.</p>
        )}
      </V4Panel>

      <V4Panel>
        <V4PanelHeader
          eyebrow="Today"
          title="Credited work today"
          hint="Counted with the same rule as Team Performance and Reports"
          action={
            <Link
              href="/reports/activity"
              className="inline-flex items-center gap-1 text-[12px] font-medium text-graphite transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange/40"
            >
              View report <ChevronRight className="size-3.5" aria-hidden />
            </Link>
          }
        />
        {hasEvidence ? (
          <ul className="mt-4 grid grid-cols-2 gap-2">
            {evidence.map((item) => (
              <li key={item.label} className="rounded-xl bg-bone px-3 py-2.5 ring-1 ring-line/70">
                <p className="text-[11px] text-graphite">{item.label}</p>
                <p className="mt-1 text-[18px] font-semibold leading-none tabular-nums text-ink">{item.value}</p>
              </li>
            ))}
            <li className="rounded-xl bg-bone px-3 py-2.5 ring-1 ring-line/70">
              <p className="text-[11px] text-graphite">Tasks completed</p>
              <p className="mt-1 text-[18px] font-semibold leading-none tabular-nums text-ink">
                {tasksCompletedToday ?? 0}
              </p>
            </li>
          </ul>
        ) : (
          <div className="mt-4">
            <V4Empty
              title="No credited activity yet today"
              body="Replies, connections, meetings, wins, proposals and completed tasks will appear here as they are credited."
            />
          </div>
        )}
      </V4Panel>
    </div>
  )
}
