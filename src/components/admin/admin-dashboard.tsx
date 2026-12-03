'use client'

/**
 * Admin Dashboard V7 — org execution command center.
 *
 * Hierarchy: period header → exec summary → interventions → team execution →
 * daily matrix (+ trend) → recent activity. No customize chrome. Every figure
 * comes from loadAdminDashboard (canonical accountability + attention policy).
 */
import Link from 'next/link'
import { useMemo, useState } from 'react'
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { ChevronLeft, ChevronRight, Search } from 'lucide-react'
import { cn } from 'cn'
import {
  DashHeader,
  EmptyNote,
  Initials,
  Meter,
  Panel,
  Pill,
  Segmented,
  StatTile,
  type Tone,
} from '@/components/dashboard/kit'
import type { AdminDashboardPayload, DashboardTrendPoint } from '@/lib/admin/load-admin-dashboard'
import type { AdminV3AttentionRow, AdminV3PersonRow } from '@/lib/admin/v3-command-present'
import type { DayMatrixCell, DayMatrixRow } from '@/lib/reporting/day-matrix'
import {
  REPORTING_PRESETS,
  reportingHref,
  shiftPeriod,
  type ReportingPeriod,
} from '@/lib/reporting/period'

const SNAPSHOT_TONE: Record<AdminDashboardPayload['snapshot'][number]['tone'], Tone> = {
  neutral: 'neutral',
  danger: 'danger',
  warning: 'warning',
  success: 'success',
}

const CELL_CLASS: Record<DayMatrixCell['status'], string> = {
  off: 'bg-bone text-stone',
  empty: 'bg-bone text-stone',
  partial: 'bg-orange/25 text-ink',
  met: 'bg-status-success/20 text-status-success',
  over: 'bg-cobalt/15 text-cobalt-ink',
}

function OrgDayTruth({
  totals,
  periodLabel,
  multiDay,
}: {
  totals: AdminDashboardPayload['periodTotals']
  periodLabel: string
  multiDay: boolean
}) {
  const assigned = totals.assigned
  const completed = totals.completed
  const pct = assigned > 0 ? Math.min(100, Math.round((completed / assigned) * 100)) : completed > 0 ? 100 : 0
  const over = completed - assigned
  return (
    <div className="rounded-xl bg-bone px-4 py-3 ring-1 ring-line">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[12px] text-graphite">
        <span>
          Tracked <span className="font-semibold tabular-nums text-ink">{totals.tracked}</span>
        </span>
        <span className="text-line" aria-hidden>→</span>
        <span>
          Requirement <span className="font-semibold tabular-nums text-ink">{totals.requirement}</span>
        </span>
        <span className="text-line" aria-hidden>→</span>
        <span>
          Assigned <span className="font-semibold tabular-nums text-ink">{assigned}</span>
        </span>
        <span className={totals.unallocated > 0 ? 'text-status-warning' : 'text-stone'}>
          Unallocated <span className="font-semibold tabular-nums">{totals.unallocated}</span>
        </span>
        <span className="text-line" aria-hidden>→</span>
        <span>
          Credited <span className="font-semibold tabular-nums text-ink">{completed}</span>
        </span>
      </div>
      <div className="mt-2.5 flex items-center gap-3">
        <div
          className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-bone-raised ring-1 ring-line/70"
          role="progressbar"
          aria-valuenow={pct}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Credited versus assigned"
        >
          <div
            className="h-full rounded-full bg-orange transition-[width] duration-700 ease-[cubic-bezier(0.22,1,0.36,1)]"
            style={{ width: `${pct}%` }}
          />
        </div>
        <p className="shrink-0 text-[12px] tabular-nums text-graphite">
          <span className="font-semibold text-ink">{pct}%</span> of assigned
          {over > 0 ? <span className="ml-1 text-status-success">· {over} over target</span> : null}
        </p>
      </div>
      <p className="mt-1.5 text-[11px] text-stone">
        {multiDay ? `Summed across the ${periodLabel} window.` : `Org day · ${periodLabel}.`} Invariant: assigned +
        unallocated = tracked.
      </p>
    </div>
  )
}

function TrendChart({ points }: { points: DashboardTrendPoint[] }) {
  if (points.length === 0) {
    return <EmptyNote>No accountability rows in this period yet.</EmptyNote>
  }
  const missing = points.filter((point) => point.missing).length
  const summary = `${points.length - missing} of ${points.length} days have ledger rows. Credited ${points.reduce((sum, point) => sum + point.credited, 0)}, assigned ${points.reduce((sum, point) => sum + point.allocated, 0)}.`
  return (
    <figure className="min-w-0">
      <figcaption className="sr-only">{summary}</figcaption>
      <div className="h-52 w-full" role="img" aria-label={summary}>
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={points} margin={{ top: 8, right: 8, bottom: 0, left: -16 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="var(--line)" vertical={false} />
            <XAxis
              dataKey="date"
              tickFormatter={(value: string) => value.slice(5)}
              tick={{ fontSize: 10, fill: 'var(--stone)' }}
              tickLine={false}
              axisLine={{ stroke: 'var(--line)' }}
            />
            <YAxis
              tick={{ fontSize: 10, fill: 'var(--stone)' }}
              tickLine={false}
              axisLine={false}
              allowDecimals={false}
            />
            <Tooltip
              cursor={{ fill: 'var(--bone)' }}
              contentStyle={{
                background: 'var(--bone-raised)',
                border: '1px solid var(--line)',
                borderRadius: 8,
                fontSize: 12,
              }}
              labelStyle={{ color: 'var(--ink)' }}
            />
            <Bar dataKey="allocated" name="Assigned" fill="var(--line)" radius={[3, 3, 0, 0]} maxBarSize={22} />
            <Line
              type="monotone"
              dataKey="credited"
              name="Credited"
              stroke="var(--orange)"
              strokeWidth={2}
              dot={false}
              activeDot={{ r: 3 }}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <p className="mt-2 text-[12px] text-stone">
        Bars: personal assigned. Line: credited completion.{' '}
        {missing > 0
          ? `${missing} day${missing === 1 ? '' : 's'} with no ledger rows shown as gaps, not zero.`
          : 'Every day in range has ledger coverage.'}
      </p>
    </figure>
  )
}

function PeriodNav({
  period,
  businessDate,
  basePath = '/dashboard',
}: {
  period: ReportingPeriod
  businessDate: string
  basePath?: string
}) {
  const current = {
    period: period.preset === 'today' ? null : period.preset,
    from: period.preset === 'custom' ? period.from : null,
    to: period.preset === 'custom' ? period.to : null,
  }
  const prev = shiftPeriod(period, -1, businessDate)
  const next = shiftPeriod(period, 1, businessDate)
  const canNext = period.to < businessDate

  const compactPresets = REPORTING_PRESETS.filter((p) =>
    ['today', 'yesterday', 'two_days_ago', 'last_3', 'last_7', 'last_14', 'last_30'].includes(p.value),
  )

  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
      <div className="-mx-1 overflow-x-auto px-1 pb-0.5">
        <Segmented
          label="Reporting period"
          value={period.preset}
          options={compactPresets.map((p) => ({ value: p.value, label: p.label }))}
          hrefFor={(value) =>
            reportingHref(basePath, current, {
              period: value === 'today' ? null : value,
              from: null,
              to: null,
            })
          }
        />
      </div>
      <div className="flex items-center gap-2">
        <Link
          href={reportingHref(basePath, current, {
            period: 'custom',
            from: prev.from,
            to: prev.to,
          })}
          className="inline-flex size-8 items-center justify-center rounded-lg border border-line text-graphite transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange/40"
          aria-label="Previous period"
        >
          <ChevronLeft className="size-4" aria-hidden />
        </Link>
        <p className="min-w-[9rem] text-center text-[12px] tabular-nums text-graphite">
          <span className="font-medium text-ink">{period.label}</span>
          {period.from !== period.to ? (
            <span className="block text-[11px] text-stone">
              {period.from} → {period.to}
            </span>
          ) : (
            <span className="block text-[11px] text-stone">{period.from}</span>
          )}
        </p>
        {canNext ? (
          <Link
            href={reportingHref(basePath, current, {
              period: 'custom',
              from: next.from,
              to: next.to,
            })}
            className="inline-flex size-8 items-center justify-center rounded-lg border border-line text-graphite transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange/40"
            aria-label="Next period"
          >
            <ChevronRight className="size-4" aria-hidden />
          </Link>
        ) : (
          <span
            className="inline-flex size-8 items-center justify-center rounded-lg border border-line text-stone opacity-40"
            aria-disabled="true"
          >
            <ChevronRight className="size-4" aria-hidden />
          </span>
        )}
      </div>
    </div>
  )
}

function Interventions({ rows }: { rows: AdminV3AttentionRow[] }) {
  if (rows.length === 0) {
    return <EmptyNote>Nothing needs a decision right now. New signals appear when the underlying condition is real.</EmptyNote>
  }
  return (
    <ul className="grid gap-2 sm:grid-cols-2">
      {rows.map((row) => (
        <li key={row.id}>
          <Link
            href={row.href}
            className="flex h-full items-start gap-3 rounded-xl bg-bone px-3 py-3 ring-1 ring-line/70 transition-colors hover:bg-bone-raised focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange/40"
          >
            <Initials
              name={row.name}
              size="sm"
              tone={row.severity === 'critical' ? 'danger' : row.severity === 'attention' ? 'warning' : 'neutral'}
            />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <p className="text-[13px] font-medium text-ink">{row.name}</p>
                <Pill tone={row.severity === 'critical' ? 'danger' : row.severity === 'attention' ? 'warning' : 'neutral'}>
                  {row.severity}
                </Pill>
              </div>
              {row.subject ? <p className="mt-0.5 truncate text-[12px] text-stone">{row.subject}</p> : null}
              <p className="mt-0.5 text-[12px] text-graphite">{row.reason}</p>
            </div>
            <span className="shrink-0 rounded-md border border-line px-2 py-1 text-[11px] font-medium text-ink">
              {row.ctaLabel}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  )
}

function TeamExecution({
  rows,
  focus,
  periodLabel,
  periodFrom,
  periodTo,
  query,
}: {
  rows: AdminV3PersonRow[]
  focus: AdminDashboardPayload['teamPeriod']
  periodLabel: string
  periodFrom: string
  periodTo: string
  query: string
}) {
  const focusById = useMemo(() => new Map(focus.map((row) => [row.repId, row])), [focus])
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return rows
    return rows.filter(
      (row) => row.name.toLowerCase().includes(q) || (row.role ?? '').toLowerCase().includes(q),
    )
  }, [rows, query])

  if (rows.length === 0) return <EmptyNote>No rep rows for this organization yet.</EmptyNote>
  if (filtered.length === 0) return <EmptyNote>No reps match “{query}”.</EmptyNote>

  const totals = (() => {
    let assigned = 0
    let completed = 0
    let remaining = 0
    let replies = 0
    let followUps = 0
    for (const row of filtered) {
      const day = focusById.get(row.id)
      const a = day?.assigned ?? 0
      const c = day?.completed ?? 0
      assigned += a
      completed += c
      remaining += day?.remaining ?? Math.max(0, a - c)
      replies += Number(row.stats.find((stat) => stat.label === 'Replies')?.value ?? 0)
      followUps += Number(row.stats.find((stat) => stat.label === 'Follow-ups')?.value ?? 0)
    }
    return {
      assigned,
      completed,
      remaining,
      replies,
      followUps,
      pct: assigned > 0 ? Math.min(100, Math.round((completed / assigned) * 100)) : 0,
    }
  })()

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[720px] text-left">
        <caption className="sr-only">Team execution for {periodLabel}</caption>
        <thead>
          <tr className="border-b border-line text-[12px] text-stone">
            <th scope="col" className="py-2 pr-3 font-medium">
              Rep
            </th>
            <th scope="col" className="py-2 pr-3 font-medium">
              Assigned
            </th>
            <th scope="col" className="py-2 pr-3 font-medium">
              Credited
            </th>
            <th scope="col" className="py-2 pr-3 font-medium">
              Remaining
            </th>
            <th scope="col" className="py-2 pr-3 font-medium">
              Progress
            </th>
            <th scope="col" className="py-2 pr-3 font-medium">
              Replies
            </th>
            <th scope="col" className="py-2 pr-3 font-medium">
              Follow-ups
            </th>
            <th scope="col" className="py-2 font-medium">
              Status
            </th>
          </tr>
        </thead>
        <tbody>
          {filtered.map((row) => {
            const day = focusById.get(row.id)
            const assigned = day?.assigned ?? 0
            const completed = day?.completed ?? 0
            const remaining = day?.remaining ?? Math.max(0, assigned - completed)
            const pct = assigned > 0 ? Math.min(100, Math.round((completed / assigned) * 100)) : completed > 0 ? 100 : 0
            const replies = row.stats.find((stat) => stat.label === 'Replies')?.value ?? 0
            const followUps = row.stats.find((stat) => stat.label === 'Follow-ups')?.value ?? 0
            return (
              <tr key={row.id} className="border-b border-line/60 last:border-0">
                <th scope="row" className="py-2.5 pr-3 text-[13px] font-medium text-ink">
                  <Link
                    href={`/team/${row.id}?tab=activity&from=${periodFrom}&to=${periodTo}`}
                    className="hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange/40"
                  >
                    {row.name}
                  </Link>
                  {row.role ? <span className="ml-1.5 text-[12px] font-normal text-stone">{row.role}</span> : null}
                </th>
                <td className="py-2.5 pr-3 text-[13px] tabular-nums text-ink">{assigned}</td>
                <td className="py-2.5 pr-3 text-[13px] tabular-nums text-ink">{completed}</td>
                <td className="py-2.5 pr-3 text-[13px] tabular-nums text-ink">{remaining}</td>
                <td className="py-2.5 pr-3">
                  <div className="flex items-center gap-2">
                    <Meter value={pct} max={100} label={`${row.name} progress`} className="w-20" />
                    <span className="text-[11px] tabular-nums text-graphite">{pct}%</span>
                  </div>
                </td>
                <td className="py-2.5 pr-3 text-[13px] tabular-nums text-ink">{replies}</td>
                <td className="py-2.5 pr-3 text-[13px] tabular-nums text-ink">{followUps}</td>
                <td className="py-2.5">
                  <Pill
                    tone={
                      row.status === 'Attention' ? 'warning' : row.status === 'Critical' ? 'danger' : 'neutral'
                    }
                  >
                    {row.status}
                  </Pill>
                </td>
              </tr>
            )
          })}
        </tbody>
        <tfoot>
          <tr className="border-t border-line text-[12px] font-medium text-graphite">
            <th scope="row" className="py-2 pr-3 text-ink">
              Team total · {filtered.length} rep{filtered.length === 1 ? '' : 's'}
            </th>
            <td className="py-2 pr-3 tabular-nums text-ink">{totals.assigned}</td>
            <td className="py-2 pr-3 tabular-nums text-ink">{totals.completed}</td>
            <td className="py-2 pr-3 tabular-nums text-ink">{totals.remaining}</td>
            <td className="py-2 pr-3">
              <div className="flex items-center gap-2">
                <Meter value={totals.pct} max={100} label="Team progress" className="w-20" />
                <span className="text-[11px] tabular-nums text-graphite">{totals.pct}%</span>
              </div>
            </td>
            <td className="py-2 pr-3 tabular-nums text-ink">{totals.replies}</td>
            <td className="py-2 pr-3 tabular-nums text-ink">{totals.followUps}</td>
            <td />
          </tr>
        </tfoot>
      </table>
    </div>
  )
}

function DailyMatrix({
  days,
  rows,
  periodTo,
}: {
  days: string[]
  rows: DayMatrixRow[]
  periodTo: string
}) {
  if (rows.length === 0 || days.length === 0) {
    return <EmptyNote>No execution matrix for this period. Assign targets or record credited work to populate it.</EmptyNote>
  }

  return (
    <div className="overflow-x-auto pb-1">
      <table className="w-full min-w-max border-separate border-spacing-px text-left">
        <caption className="sr-only">Daily credited work versus personal assigned target by rep</caption>
        <thead>
          <tr>
            <th scope="col" className="px-1 py-1 text-[12px] font-medium text-stone">
              Rep
            </th>
            {days.map((day) => (
              <th key={day} scope="col" className="px-1 py-1 text-center text-[11px] tabular-nums text-stone">
                {day.slice(5)}
              </th>
            ))}
            <th scope="col" className="px-1 py-1 text-center text-[11px] font-medium text-stone">
              Total
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.repId}>
              <th scope="row" className="whitespace-nowrap px-1 py-1 text-[12px] font-medium text-ink">
                <Link
                  href={`/team/${row.repId}?tab=activity&from=${periodTo}&to=${periodTo}`}
                  className="hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange/40"
                >
                  {row.repName}
                </Link>
              </th>
              {row.cells.map((cell) => {
                const label = cell.isWorkingDay
                  ? cell.missing
                    ? `${row.repName} ${cell.date}: no ledger coverage`
                    : `${row.repName} ${cell.date}: ${cell.credited} credited of ${cell.allocated} assigned (${cell.status})`
                  : `${row.repName} ${cell.date}: non-working day`
                return (
                  <td key={cell.date} className="p-0">
                    <Link
                      href={`/team/${row.repId}?tab=activity&from=${cell.date}&to=${cell.date}`}
                      className={cn(
                        'flex h-7 min-w-8 items-center justify-center rounded text-[11px] tabular-nums transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange/40',
                        CELL_CLASS[cell.status],
                      )}
                      title={label}
                      aria-label={label}
                    >
                      {cell.status === 'off' ? 'Off' : cell.credited > 0 || cell.allocated > 0 ? cell.credited : '·'}
                    </Link>
                  </td>
                )
              })}
              <td className="px-1 py-1 text-center text-[11px] tabular-nums text-graphite">
                {row.totalCredited}
                {row.totalAllocated > 0 ? (
                  <span className="text-stone">/{row.totalAllocated}</span>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <ul className="mt-3 flex flex-wrap gap-3 text-[11px] text-stone">
        <li>
          <span className="mr-1 inline-block size-2.5 rounded-sm bg-status-success/20" aria-hidden />
          Met assigned
        </li>
        <li>
          <span className="mr-1 inline-block size-2.5 rounded-sm bg-orange/25" aria-hidden />
          Partial
        </li>
        <li>
          <span className="mr-1 inline-block size-2.5 rounded-sm bg-cobalt/15" aria-hidden />
          Credited without personal target
        </li>
        <li>
          <span className="mr-1 inline-block size-2.5 rounded-sm bg-bone ring-1 ring-line" aria-hidden />
          Empty / off
        </li>
      </ul>
    </div>
  )
}

export function AdminDashboard({ data }: { data: AdminDashboardPayload }) {
  const [query, setQuery] = useState('')
  const primaryAction =
    data.health.needsAttention > 0
      ? { href: '#interventions', label: `Resolve ${data.health.needsAttention} interventions` }
      : { href: '/admin/targets', label: 'Open Work Setup' }

  return (
    <div className="space-y-5">
      <DashHeader
        title="Dashboard"
        subtitle={`${data.orgName} · ${data.timezone}${data.isWorkingDay ? '' : ' · not a working day'} · as of ${data.businessDate}`}
        actions={
          <Link
            href={primaryAction.href}
            className="rounded-lg bg-solid px-3.5 py-2 text-[13px] font-medium text-on-solid transition-transform active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange/40"
          >
            {primaryAction.label}
          </Link>
        }
      />

      <PeriodNav period={data.period} businessDate={data.businessDate} />

      {data.accountabilityError ? (
        <p
          role="status"
          className="rounded-lg border border-status-warning/30 bg-status-warning/5 px-3 py-2 text-[12px] text-graphite"
        >
          Some accountability figures could not be fully reconciled for this period. Intervention and task counts remain
          live.
        </p>
      ) : null}

      {data.periodTotals.missingDays > 0 ? (
        <p role="status" className="rounded-lg border border-line bg-bone px-3 py-2 text-[12px] text-graphite">
          {data.periodTotals.missingDays} day{data.periodTotals.missingDays === 1 ? '' : 's'} in this window{' '}
          {data.periodTotals.missingDays === 1 ? 'has' : 'have'} no ledger coverage — shown as gaps, not zero work.
        </p>
      ) : null}

      <section aria-label="Executive summary" className="space-y-2">
        <p className="text-[12px] text-stone">
          {data.multiDay
            ? `Totals for ${data.period.label} (${data.period.from} → ${data.period.to}, ${data.periodTotals.dayCount} days)`
            : `Totals for ${data.period.label} (${data.period.to})`}
        </p>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {data.snapshot.map((item) => (
            <StatTile
              key={item.key}
              label={item.label}
              value={item.value}
              tone={SNAPSHOT_TONE[item.tone]}
              href={item.href}
              sub={item.detail}
              className="group"
            />
          ))}
        </div>
        <OrgDayTruth totals={data.periodTotals} periodLabel={data.period.label} multiDay={data.multiDay} />
      </section>
      <details className="text-[12px] text-stone">
        <summary className="cursor-pointer font-medium text-graphite hover:text-ink">Metric definitions</summary>
        <ul className="mt-2 space-y-1.5 pl-1">
          {data.snapshot.map((item) => (
            <li key={item.key}>
              <span className="font-medium text-ink">{item.label}:</span> {item.explanation}
            </li>
          ))}
        </ul>
      </details>

      <Panel
        id="interventions"
        title="Intervention center"
        subtitle="Only actionable problems with a real underlying record."
        action={
          <Link href="/team" className="text-[12px] font-medium text-graphite hover:text-ink">
            Open team roster
          </Link>
        }
        flush
      >
        <Interventions rows={data.interventions} />
      </Panel>

      <Panel
        title="Team execution"
        subtitle={`Personal assigned vs credited for ${data.period.label}. Unavailable reps are not auto-flagged as underperforming.`}
        action={
          <label className="relative block">
            <span className="sr-only">Search reps</span>
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-stone" aria-hidden />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search reps"
              className="h-9 w-48 rounded-lg border border-line bg-bone pl-8 pr-2 text-[13px] text-ink placeholder:text-stone focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange/40"
            />
          </label>
        }
        flush
      >
        <TeamExecution
          rows={data.team}
          focus={data.teamPeriod}
          periodLabel={data.period.label}
          periodFrom={data.period.from}
          periodTo={data.period.to}
          query={query}
        />
      </Panel>

      <div className="grid gap-5 lg:grid-cols-5">
        <Panel
          className="lg:col-span-3"
          title="Daily execution"
          subtitle="Click a cell to open that rep’s activity for the day."
          flush
        >
          <DailyMatrix days={data.matrix.days} rows={data.matrix.rows} periodTo={data.period.to} />
        </Panel>
        <Panel className="lg:col-span-2" title="Assigned vs credited" subtitle={data.period.label}>
          <TrendChart points={data.trend} />
        </Panel>
      </div>

      <Panel title="Recent activity" subtitle="Latest operational events (live)." flush>
        {data.activity.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-4 py-6 text-center">
            <p className="text-[13px] font-medium text-ink">No operational activity recorded yet</p>
            <p className="max-w-sm text-[12px] text-graphite">
              Credited replies, follow-ups, meetings and task completions will appear here as the team works.
            </p>
            <Link
              href="/reports/activity"
              className="mt-1 inline-flex items-center gap-1 rounded-lg border border-line bg-bone-raised px-3 py-1.5 text-[12px] font-medium text-ink transition-colors hover:bg-bone focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange/40"
            >
              Open activity report <ChevronRight className="size-3.5" aria-hidden />
            </Link>
          </div>
        ) : (
          <ul className="divide-y divide-line/60">
            {data.activity.map((item) => (
              <li key={item.id} className="flex items-center justify-between gap-3 py-2">
                <div className="min-w-0">
                  <p className="truncate text-[13px] font-medium text-ink">{item.label}</p>
                  {item.detail ? <p className="truncate text-[12px] text-stone">{item.detail}</p> : null}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <span className="text-[11px] tabular-nums text-stone">{item.time}</span>
                  {item.href ? (
                    <Link href={item.href} className="text-[11px] font-medium text-graphite hover:text-ink">
                      Open
                    </Link>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  )
}
