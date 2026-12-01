'use client'

/**
 * Admin Dashboard — the owner's business picture.
 *
 * One canonical payload (loadAdminDashboard) feeds every tile, so the numbers
 * here reconcile with Team, Rep and Insights by construction. Sections can be
 * hidden and reordered; the layout is persisted per browser.
 */
import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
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
import { ArrowDown, ArrowUp, ChevronDown, ChevronUp, Minus } from 'lucide-react'
import { cn } from 'cn'
import { DashHeader, EmptyNote, Initials, Meter, Panel, Pill, StatTile, type Tone } from '@/components/dashboard/kit'
import type {
  AdminDashboardPayload,
  DashboardSnapshotItem,
  DashboardTrendPoint,
} from '@/lib/admin/load-admin-dashboard'
import type { AdminV3AttentionRow, AdminV3PersonRow } from '@/lib/admin/v3-command-present'

const LAYOUT_KEY = 'relay.admin-dashboard-layout.v1'

type SectionKey = 'interventions' | 'team' | 'trend' | 'outcomes' | 'heatmap' | 'activity'

const SECTION_ORDER: SectionKey[] = ['interventions', 'team', 'trend', 'outcomes', 'heatmap', 'activity']

const SECTION_TITLE: Record<SectionKey, string> = {
  interventions: 'Needs my intervention',
  team: 'Team execution',
  trend: 'Operational trend',
  outcomes: 'Business outcomes',
  heatmap: 'Activity',
  activity: 'Recent activity',
}

const SNAPSHOT_TONE: Record<DashboardSnapshotItem['tone'], Tone> = {
  neutral: 'neutral',
  danger: 'danger',
  warning: 'warning',
  success: 'success',
}

function Delta({ value, label }: { value?: number; label?: string }) {
  if (value == null) return <span className="text-stone">{label}</span>
  if (value === 0) return <span className="text-stone">{label}</span>
  const up = value > 0
  return (
    <span className={cn('inline-flex items-center gap-0.5 font-medium', up ? 'text-status-success' : 'text-status-danger')}>
      {up ? <ArrowUp className="size-3" aria-hidden /> : <ArrowDown className="size-3" aria-hidden />}
      {up ? '+' : ''}{value}
      <span className="ml-1 font-normal text-stone">{label}</span>
    </span>
  )
}

function TrendChart({ points }: { points: DashboardTrendPoint[] }) {
  const missing = points.filter((point) => point.missing).length
  const summary = `${points.length - missing} of ${points.length} days have ledger rows. Credited total ${points.reduce((sum, point) => sum + point.credited, 0)}, allocated total ${points.reduce((sum, point) => sum + point.allocated, 0)}.`
  return (
    <figure className="min-w-0">
      <figcaption className="sr-only">{summary}</figcaption>
      <div className="h-56 w-full" role="img" aria-label={summary}>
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
              contentStyle={{ background: 'var(--bone-raised)', border: '1px solid var(--line)', borderRadius: 8, fontSize: 12 }}
              labelStyle={{ color: 'var(--ink)' }}
            />
            <Bar dataKey="allocated" name="Allocated" fill="var(--line)" radius={[3, 3, 0, 0]} maxBarSize={22} />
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
      <p className="mt-2 text-[11px] text-stone">
        Bars: allocated personal target. Line: credited completion. {missing > 0 ? `${missing} day${missing === 1 ? '' : 's'} with no ledger rows are shown as gaps, not zero.` : 'Every day in range has ledger rows.'}
      </p>
    </figure>
  )
}

function CompactHeatmap({ history }: { history: AdminDashboardPayload['heatmap'] }) {
  if (!history || history.rows.length === 0) {
    return <EmptyNote>No executed activity in this window. Send, follow up or book a meeting and it appears here.</EmptyNote>
  }
  const max = history.rows.reduce((peak, row) => Math.max(peak, ...Object.values(row.byDay)), 0)
  const intensity = (count: number) => {
    if (count <= 0 || max <= 0) return 'bg-bone text-stone'
    const ratio = count / max
    if (ratio <= 0.25) return 'bg-orange/15 text-ink'
    if (ratio <= 0.5) return 'bg-orange/30 text-ink'
    if (ratio <= 0.75) return 'bg-orange/50 text-ink'
    return 'bg-orange text-bone'
  }
  return (
    <div className="overflow-x-auto pb-1">
      <table className="w-full min-w-max border-separate border-spacing-px text-left">
        <caption className="sr-only">Rep-attributable actions by rep and day</caption>
        <thead>
          <tr>
            <th scope="col" className="px-1 py-1 text-[10px] font-medium uppercase tracking-[0.12em] text-stone">Rep</th>
            {history.days.map((day) => (
              <th key={day} scope="col" className="px-1 py-1 text-center text-[9px] tabular-nums text-stone">
                {day.slice(5)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {history.rows.map((row) => (
            <tr key={row.repId}>
              <th scope="row" className="whitespace-nowrap px-1 py-1 text-[12px] font-medium text-ink">
                <Link href={`/team/${row.repId}`} className="hover:underline">
                  {row.repName}
                </Link>
              </th>
              {history.days.map((day) => {
                const count = row.byDay[day] ?? 0
                return (
                  <td key={day} className="p-0">
                    <span
                      className={cn('flex h-6 min-w-6 items-center justify-center rounded text-[10px] tabular-nums', intensity(count))}
                      title={`${row.repName} ${day}: ${count} actions`}
                    >
                      {count > 0 ? count : '·'}
                    </span>
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function TeamTable({ rows }: { rows: AdminV3PersonRow[] }) {
  if (rows.length === 0) return <EmptyNote>No rep rows for this organization yet.</EmptyNote>
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] text-left">
        <caption className="sr-only">Team execution today</caption>
        <thead>
          <tr className="border-b border-line text-[10px] uppercase tracking-[0.12em] text-stone">
            <th scope="col" className="py-2 pr-3 font-medium">Rep</th>
            <th scope="col" className="py-2 pr-3 font-medium">Progress</th>
            <th scope="col" className="py-2 pr-3 font-medium">Replies</th>
            <th scope="col" className="py-2 pr-3 font-medium">Follow-ups</th>
            <th scope="col" className="py-2 font-medium">Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const done = row.stats.find((stat) => stat.label === 'Done')?.value ?? 0
            const replies = row.stats.find((stat) => stat.label === 'Replies')?.value ?? 0
            const followUps = row.stats.find((stat) => stat.label === 'Follow-ups')?.value ?? 0
            return (
              <tr key={row.id} className="border-b border-line/60 last:border-0">
                <th scope="row" className="py-2.5 pr-3 text-[13px] font-medium text-ink">
                  <Link href={row.href} className="hover:underline">{row.name}</Link>
                  {row.role ? <span className="ml-1.5 text-[11px] text-stone">{row.role}</span> : null}
                </th>
                <td className="py-2.5 pr-3">
                  <div className="flex items-center gap-2">
                    <Meter value={row.targetPct} max={100} label={`${row.name} progress today`} className="w-24" />
                    <span className="text-[11px] tabular-nums text-graphite">{done} done</span>
                  </div>
                </td>
                <td className="py-2.5 pr-3 text-[12px] tabular-nums text-ink">{replies}</td>
                <td className="py-2.5 pr-3 text-[12px] tabular-nums text-ink">{followUps}</td>
                <td className="py-2.5"><Pill tone={row.status === 'Attention' ? 'warning' : row.status === 'Critical' ? 'danger' : 'neutral'}>{row.status}</Pill></td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

function Interventions({ rows }: { rows: AdminV3AttentionRow[] }) {
  if (rows.length === 0) {
    return <EmptyNote>Nothing needs a decision right now. New signals appear here as soon as they are real.</EmptyNote>
  }
  return (
    <ul className="grid gap-2 sm:grid-cols-2">
      {rows.map((row) => (
        <li key={row.id}>
          <Link
            href={row.href}
            className="flex h-full items-start gap-3 rounded-xl bg-bone px-3 py-3 ring-1 ring-line/70 transition-colors hover:bg-bone-raised"
          >
            <Initials name={row.name} size="sm" tone={row.severity === 'critical' ? 'danger' : row.severity === 'attention' ? 'warning' : 'neutral'} />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <p className="text-[13px] font-medium text-ink">{row.name}</p>
                <Pill tone={row.severity === 'critical' ? 'danger' : row.severity === 'attention' ? 'warning' : 'neutral'}>{row.severity}</Pill>
              </div>
              {row.subject ? <p className="mt-0.5 truncate text-[11px] text-stone">{row.subject}</p> : null}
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

export function AdminDashboard({ data }: { data: AdminDashboardPayload }) {
  const [customizing, setCustomizing] = useState(false)
  const [hidden, setHidden] = useState<SectionKey[]>([])
  const [order, setOrder] = useState<SectionKey[]>(SECTION_ORDER)
  const [hydrated, setHydrated] = useState(false)

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(LAYOUT_KEY)
      if (raw) {
        const parsed = JSON.parse(raw) as { hidden?: SectionKey[]; order?: SectionKey[] }
        if (Array.isArray(parsed.hidden)) setHidden(parsed.hidden.filter((key) => SECTION_ORDER.includes(key)))
        if (Array.isArray(parsed.order)) {
          const known = parsed.order.filter((key) => SECTION_ORDER.includes(key))
          const missing = SECTION_ORDER.filter((key) => !known.includes(key))
          setOrder([...known, ...missing])
        }
      }
    } catch {
      // A corrupt layout falls back to the default.
    }
    setHydrated(true)
  }, [])

  useEffect(() => {
    if (!hydrated) return
    try {
      window.localStorage.setItem(LAYOUT_KEY, JSON.stringify({ hidden, order }))
    } catch {
      // Storage can be unavailable (private mode); the session layout still works.
    }
  }, [hidden, order, hydrated])

  const sections = useMemo(() => order.filter((key) => !hidden.includes(key)), [order, hidden])

  const move = (key: SectionKey, direction: -1 | 1) => {
    setOrder((prev) => {
      const index = prev.indexOf(key)
      const target = index + direction
      if (index < 0 || target < 0 || target >= prev.length) return prev
      const next = [...prev]
      ;[next[index], next[target]] = [next[target], next[index]]
      return next
    })
  }

  const renderSection = (key: SectionKey) => {
    switch (key) {
      case 'interventions':
        return (
          <Panel
            key={key}
            title={SECTION_TITLE[key]}
            subtitle="Each item has a real resolution path."
            action={<Link href="/team" className="text-[12px] font-medium text-graphite hover:text-ink">Team work</Link>}
            flush
          >
            <Interventions rows={data.interventions} />
          </Panel>
        )
      case 'team':
        return (
          <Panel
            key={key}
            title={SECTION_TITLE[key]}
            subtitle="Allocated work and credited completion, per rep."
            action={<Link href="/admin/command-center" className="text-[12px] font-medium text-graphite hover:text-ink">Open command center</Link>}
            flush
          >
            <TeamTable rows={data.team} />
          </Panel>
        )
      case 'trend':
        return (
          <Panel key={key} title={SECTION_TITLE[key]} subtitle="Last 14 business days · credited vs allocated">
            <TrendChart points={data.trend} />
          </Panel>
        )
      case 'outcomes':
        return (
          <Panel key={key} title={SECTION_TITLE[key]} subtitle="Today's real outcomes, from the canonical ledger.">
            <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {data.outcomes.map((outcome) => (
                <li key={outcome.key}>
                  <Link href={outcome.href} className="block rounded-xl border border-line bg-bone px-3 py-2.5 transition-colors hover:border-ink/20">
                    <p className="text-[10px] font-medium uppercase tracking-[0.12em] text-stone">{outcome.label}</p>
                    <p className="mt-1 text-[20px] font-light leading-none tabular-nums text-ink">{outcome.value}</p>
                    <p className="mt-1 text-[11px] text-graphite">{outcome.hint}</p>
                  </Link>
                </li>
              ))}
            </ul>
          </Panel>
        )
      case 'heatmap':
        return (
          <Panel
            key={key}
            title={SECTION_TITLE[key]}
            subtitle="Rep-attributable actions per day · last 7 days."
            action={<Link href="/admin/activity" className="text-[12px] font-medium text-graphite hover:text-ink">Full history</Link>}
            flush
          >
            <CompactHeatmap history={data.heatmap} />
          </Panel>
        )
      case 'activity':
        return (
          <Panel key={key} title={SECTION_TITLE[key]} subtitle="Latest operational events." flush>
            {data.activity.length === 0 ? (
              <EmptyNote>No operational activity recorded yet.</EmptyNote>
            ) : (
              <ul className="divide-y divide-line/60">
                {data.activity.map((item) => (
                  <li key={item.id} className="flex items-center justify-between gap-3 py-2">
                    <div className="min-w-0">
                      <p className="truncate text-[12px] font-medium text-ink">{item.label}</p>
                      {item.detail ? <p className="truncate text-[11px] text-stone">{item.detail}</p> : null}
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className="text-[11px] tabular-nums text-stone">{item.time}</span>
                      {item.href ? <Link href={item.href} className="text-[11px] font-medium text-graphite hover:text-ink">Open</Link> : null}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        )
    }
  }

  return (
    <div className="space-y-5">
      <DashHeader
        eyebrow={`Dashboard · ${data.businessDate}`}
        title="Dashboard"
        subtitle={`${data.orgName} · ${data.timezone}${data.isWorkingDay ? '' : ' · not a working day'}`}
        actions={
          <button
            type="button"
            onClick={() => setCustomizing((value) => !value)}
            aria-expanded={customizing}
            className="rounded-lg border border-line bg-bone px-3 py-2 text-[12px] font-medium text-graphite transition-colors hover:text-ink"
          >
            {customizing ? 'Done' : 'Customize'}
          </button>
        }
      />

      {data.accountabilityError ? (
        <p role="status" className="rounded-lg border border-status-warning/30 bg-status-warning/5 px-3 py-2 text-[12px] text-graphite">
          Today&apos;s target could not be read from the accountability ledger. Completion counts are still accurate.
        </p>
      ) : null}

      {customizing ? (
        <Panel title="Dashboard sections" subtitle="Hide what you do not need, reorder what you do. Saved on this device.">
          <ul className="divide-y divide-line/60">
            {order.map((key, index) => (
              <li key={key} className="flex items-center justify-between gap-3 py-2.5">
                <span className="text-[13px] text-ink">{SECTION_TITLE[key]}</span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    aria-label={`Move ${SECTION_TITLE[key]} up`}
                    disabled={index === 0}
                    onClick={() => move(key, -1)}
                    className="rounded-md p-1.5 text-stone transition-colors hover:text-ink disabled:opacity-30"
                  >
                    <ChevronUp className="size-4" aria-hidden />
                  </button>
                  <button
                    type="button"
                    aria-label={`Move ${SECTION_TITLE[key]} down`}
                    disabled={index === order.length - 1}
                    onClick={() => move(key, 1)}
                    className="rounded-md p-1.5 text-stone transition-colors hover:text-ink disabled:opacity-30"
                  >
                    <ChevronDown className="size-4" aria-hidden />
                  </button>
                  <button
                    type="button"
                    aria-pressed={!hidden.includes(key)}
                    onClick={() => setHidden((prev) => (prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key]))}
                    className={cn(
                      'ml-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors',
                      hidden.includes(key) ? 'border-line text-stone' : 'border-line bg-bone text-ink',
                    )}
                  >
                    {hidden.includes(key) ? 'Show' : 'Hide'}
                  </button>
                </div>
              </li>
            ))}
          </ul>
          <div className="mt-3 flex justify-end">
            <button
              type="button"
              onClick={() => { setHidden([]); setOrder(SECTION_ORDER) }}
              className="text-[12px] font-medium text-graphite hover:text-ink"
            >
              Restore defaults
            </button>
          </div>
        </Panel>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {data.snapshot.map((item) => (
          <StatTile
            key={item.key}
            label={item.label}
            value={item.value}
            tone={SNAPSHOT_TONE[item.tone]}
            href={item.href}
            sub={<Delta value={item.delta} label={item.deltaLabel} />}
          />
        ))}
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        {sections.map((key) => (
          <div key={key} className={cn(key === 'team' || key === 'trend' ? 'min-w-0 lg:col-span-2' : 'min-w-0')}>
            {renderSection(key)}
          </div>
        ))}
      </div>

      <p className="flex items-center gap-1.5 text-[11px] text-stone">
        <Minus className="size-3" aria-hidden />
        Every figure comes from the canonical accountability and activity ledger; open a tile to see its source.
      </p>
    </div>
  )
}
