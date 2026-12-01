'use client'

/**
 * Admin → Team activity history.
 *
 * A day heatmap over the canonical action ledger: reps × days, intensity from
 * executed (credited) actions, with a period switch and a per-cell drill-down
 * into the actual events. Nothing here invents a number — when the aggregate
 * is unavailable the section says so instead of showing zeroes.
 */
import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { cn } from 'cn'
import { PageHeader } from '@/components/ui/page-header'
import { V4Chip, V4Empty, V4Panel, V4PanelHeader, V4StatStrip } from '@/components/v4/primitives'
import { InlineEmpty, InlineError } from '@/components/operations/ops-primitives'
import type { HistoryMode, HistoryPeriod, TeamHistory } from '@/lib/admin/team-history'

const PERIODS: Array<{ key: HistoryPeriod; label: string }> = [
  { key: 'yesterday', label: 'Yesterday' },
  { key: 'week', label: 'Last 7 days' },
  { key: 'month', label: 'Last 30 days' },
]

const MODES: Array<{ key: HistoryMode; label: string; hint: string }> = [
  { key: 'execution', label: 'Execution', hint: 'Rep-attributable work only' },
  { key: 'activity', label: 'All activity', hint: 'Includes system-generated events' },
]

interface HistoryEvent {
  id: string
  actionType: string
  executionStatus: string | null
  channel: string | null
  occurredAt: string
  lead: { id: string; company: string | null; contact_name: string | null } | null
}

function intensity(count: number, max: number): string {
  if (count <= 0 || max <= 0) return 'bg-bone text-stone'
  const ratio = count / max
  if (ratio <= 0.25) return 'bg-orange/15 text-ink'
  if (ratio <= 0.5) return 'bg-orange/30 text-ink'
  if (ratio <= 0.75) return 'bg-orange/50 text-ink'
  return 'bg-orange text-bone'
}

function shortDay(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', timeZone: 'UTC' })
}

export function TeamHistoryView({
  history,
  period,
  mode,
  error,
}: {
  history: TeamHistory | null
  period: HistoryPeriod
  mode: HistoryMode
  error: string | null
}) {
  const router = useRouter()
  const [selected, setSelected] = useState<{ repId: string; repName: string; date: string; count: number } | null>(null)
  const [events, setEvents] = useState<HistoryEvent[] | null>(null)
  const [eventsError, setEventsError] = useState<string | null>(null)
  const [loadingEvents, setLoadingEvents] = useState(false)

  useEffect(() => {
    if (!selected) {
      setEvents(null)
      return
    }
    setLoadingEvents(true)
    setEventsError(null)
    fetch(`/api/admin/team-history/events?repId=${selected.repId}&date=${selected.date}&mode=${mode}`)
      .then(async (res) => {
        const body = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(typeof body.error === 'string' ? body.error : 'Could not load events.')
        setEvents(body.events ?? [])
      })
      .catch((err: unknown) => setEventsError(err instanceof Error ? err.message : 'Could not load events.'))
      .finally(() => setLoadingEvents(false))
  }, [selected, mode])

  const max = useMemo(() => {
    if (!history) return 0
    return history.rows.reduce((peak, row) => Math.max(peak, ...Object.values(row.byDay)), 0)
  }, [history])

  const average = history && history.days.length > 0 ? Math.round((history.totals.total / history.days.length) * 10) / 10 : 0

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Admin · Team activity"
        title="Execution history"
        description="Credited actions per rep per day, on the organization's business-day boundary."
        meta={
          <p className="text-[12px] text-graphite">
            {MODES.find((item) => item.key === mode)?.hint}
          </p>
        }
        action={
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex rounded-lg border border-line bg-bone p-0.5">
              {MODES.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  aria-pressed={mode === item.key}
                  onClick={() => router.push(`/admin/activity?period=${period}&mode=${item.key}`)}
                  className={cn(
                    'rounded-md px-3 py-1.5 text-[12px] font-medium transition-colors',
                    mode === item.key ? 'bg-bone text-ink shadow-sm' : 'text-graphite hover:text-ink',
                  )}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <div className="flex rounded-lg border border-line bg-bone p-0.5">
              {PERIODS.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  aria-pressed={period === item.key}
                  onClick={() => router.push(`/admin/activity?period=${item.key}&mode=${mode}`)}
                  className={cn(
                    'rounded-md px-3 py-1.5 text-[12px] font-medium transition-colors',
                    period === item.key ? 'bg-bone text-ink shadow-sm' : 'text-graphite hover:text-ink',
                  )}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
        }
      />

      {error ? <InlineError>{error}</InlineError> : null}

      {history === null ? (
        <V4Panel>
          <V4PanelHeader eyebrow="History" title="Execution heatmap" />
          <div className="mt-3">
            <V4Empty title="History is unavailable on this database connection" body="The aggregate needs the SQL transport. Nothing is shown rather than inventing zeroes." />
          </div>
        </V4Panel>
      ) : (
        <>
          <V4StatStrip
            label="Window summary"
            items={[
              { key: 'total', label: 'Credited actions', value: history.totals.total, hint: `${history.days.length} days` },
              { key: 'active', label: 'Active reps', value: history.totals.activeReps },
              { key: 'best', label: 'Best day', value: history.totals.maxDay ? shortDay(history.totals.maxDay) : '—', hint: history.totals.maxDay ? `${history.totals.byDay[history.totals.maxDay]} actions` : undefined },
              { key: 'average', label: 'Daily average', value: average },
            ]}
          />

          <V4Panel>
            <V4PanelHeader
              eyebrow="Heatmap"
              title="Team execution heatmap"
              hint={`${PERIODS.find((item) => item.key === period)?.label} · ${history.timezone} · ${mode === 'execution' ? 'rep-attributable actions' : 'all activity'} per rep per day`}
            />
            <div className="mt-3">
              {history.rows.length === 0 ? (
                <V4Empty title="No executed activity in this window" body="When a rep sends, follows up or books a meeting it appears here." />
              ) : (
                <>
                  <div className="overflow-x-auto pb-1">
                    <div className="min-w-max">
                      <table className="w-full border-separate border-spacing-px text-left">
                        <caption className="sr-only">Executed actions by rep and day</caption>
                        <thead>
                          <tr>
                            <th scope="col" className="px-1 py-1 text-[10px] font-medium uppercase tracking-[0.12em] text-stone">Rep</th>
                            {history.days.map((day) => (
                              <th key={day} scope="col" className="px-1 py-1 text-center text-[9px] tabular-nums text-stone">
                                {shortDay(day)}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {history.rows.map((row) => (
                            <tr key={row.repId}>
                              <th scope="row" className="whitespace-nowrap px-1 py-1 text-[12px] font-medium text-ink">
                                {row.repName}
                                <span className="ml-1 text-[10px] tabular-nums text-stone">{row.total}</span>
                              </th>
                              {history.days.map((day) => {
                                const count = row.byDay[day] ?? 0
                                return (
                                  <td key={day} className="p-0">
                                    <button
                                      type="button"
                                      onClick={() => setSelected({ repId: row.repId, repName: row.repName, date: day, count })}
                                      aria-label={`${row.repName} ${shortDay(day)}: ${count} actions`}
                                      className={cn(
                                        'flex h-7 w-full min-w-7 items-center justify-center rounded text-[10px] tabular-nums transition-transform active:scale-[0.97]',
                                        intensity(count, max),
                                        selected?.repId === row.repId && selected?.date === day && 'ring-2 ring-ink/40',
                                      )}
                                    >
                                      {count > 0 ? count : '·'}
                                    </button>
                                  </td>
                                )
                              })}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center gap-3 text-[11px] text-stone">
                    <span>Less</span>
                    <span className="h-3 w-3 rounded bg-bone ring-1 ring-line" />
                    <span className="h-3 w-3 rounded bg-orange/15" />
                    <span className="h-3 w-3 rounded bg-orange/30" />
                    <span className="h-3 w-3 rounded bg-orange/50" />
                    <span className="h-3 w-3 rounded bg-orange" />
                    <span>More</span>
                  </div>
                </>
              )}
            </div>
          </V4Panel>

          {selected ? (
            <V4Panel>
              <V4PanelHeader
                eyebrow="Drill-down"
                title={`${selected.repName} · ${shortDay(selected.date)}`}
                hint={`${selected.count} executed action${selected.count === 1 ? '' : 's'}`
                }
                action={
                  <button
                    type="button"
                    onClick={() => setSelected(null)}
                    className="rounded-md border border-line px-2 py-1 text-[11px] text-graphite transition-colors hover:text-ink"
                  >
                    Close
                  </button>
                }
              />
              <div className="mt-3">
                {loadingEvents ? <p className="text-[12px] text-stone">Loading…</p> : null}
                {eventsError ? <InlineError>{eventsError}</InlineError> : null}
                {events && events.length === 0 ? <InlineEmpty>No events recorded for this rep on this day.</InlineEmpty> : null}
                {events && events.length > 0 ? (
                  <ul className="space-y-1.5">
                    {events.map((event) => (
                      <li key={event.id} className="flex items-center justify-between gap-3 rounded-lg border border-line bg-bone-raised px-3 py-2">
                        <span className="min-w-0">
                          <span className="block truncate text-[12px] font-medium text-ink">
                            {event.actionType.replace(/_/g, ' ')}
                          </span>
                          <span className="text-[11px] text-stone">
                            {event.lead?.company ?? event.lead?.contact_name ?? '—'}
                          </span>
                        </span>
                        <span className="flex shrink-0 items-center gap-2">
                          {event.channel ? <V4Chip>{event.channel}</V4Chip> : null}
                          <span className="text-[11px] tabular-nums text-stone">
                            {new Date(event.occurredAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: history.timezone })}
                          </span>
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            </V4Panel>
          ) : null}
        </>
      )}
    </div>
  )
}
