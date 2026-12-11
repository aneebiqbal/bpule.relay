'use client'

/**
 * Team workload — one row per rep, with the numbers a manager actually needs.
 *
 * All figures come from the canonical PeopleDirectory / capacity projection
 * passed in; this component filters, sorts and groups, it never recomputes.
 * Grouping changes the row granularity only — the totals footer always sums the
 * rep-level rows, so every grouping reconciles to the same numbers.
 */
import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ArrowDown, ArrowUp, ChevronRight } from 'lucide-react'
import { cn } from 'cn'
import { V4Chip } from '@/components/v4/primitives'
import { Meter } from '@/components/dashboard/kit'
import { labelForAvailability, type AvailabilityState } from '@/lib/coverage/engine'
import type { PeopleRow } from '@/lib/operations/people'
import { formatRelativeTime } from '@/lib/ui/time'

type GroupBy = 'rep' | 'profile' | 'channel'
type SortKey = 'rep' | 'credited' | 'remaining' | 'overdue' | 'replies' | 'followups' | 'capacity'

const GROUP_KEY = 'relay.team.groupBy.v1'
const GROUP_OPTIONS: Array<{ value: GroupBy; label: string }> = [
  { value: 'rep', label: 'Rep' },
  { value: 'profile', label: 'Profile' },
  { value: 'channel', label: 'Channel' },
]

const COLUMNS: Array<{ key: SortKey; label: string; align?: 'right' }> = [
  { key: 'rep', label: 'Rep' },
  { key: 'credited', label: 'Today progress', align: 'right' },
  { key: 'remaining', label: 'Remaining', align: 'right' },
  { key: 'overdue', label: 'Overdue', align: 'right' },
  { key: 'replies', label: 'Replies', align: 'right' },
  { key: 'followups', label: 'Follow-ups', align: 'right' },
  { key: 'capacity', label: 'Capacity', align: 'right' },
]

function capacityLine(row: PeopleRow): string {
  const capacity = row.capacity
  if (!capacity || !capacity.configured || capacity.availableMinutes == null) return 'Not configured'
  const hours = Math.floor(capacity.availableMinutes / 60)
  const minutes = Math.round(capacity.availableMinutes % 60)
  const available = `${hours}h${minutes ? ` ${minutes}m` : ''}`
  if (capacity.overloadMinutes > 0) {
    const over = Math.round(capacity.overloadMinutes / 60 * 10) / 10
    return `${available} available · over by ${over}h`
  }
  const planned = Math.round(capacity.plannedMinutes / 60 * 10) / 10
  return `${available} available · ${planned}h planned`
}

function SortHeader({
  label,
  sortKey,
  active,
  dir,
  onSort,
  align,
}: {
  label: string
  sortKey: SortKey
  active: boolean
  dir: 'asc' | 'desc'
  onSort: (key: SortKey) => void
  align?: 'right'
}) {
  return (
    <th scope="col" className={cn('px-2 py-2 font-medium', align === 'right' && 'text-right')}>
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        aria-sort={active ? (dir === 'asc' ? 'ascending' : 'descending') : undefined}
        className={cn(
          'inline-flex items-center gap-1 text-[10px] font-medium uppercase tracking-[0.12em] transition-colors hover:text-ink',
          active ? 'text-ink' : 'text-stone',
        )}
      >
        {label}
        {active ? (dir === 'asc' ? <ArrowUp className="size-3" aria-hidden /> : <ArrowDown className="size-3" aria-hidden />) : null}
      </button>
    </th>
  )
}

export function TeamWorkloadTable({
  rows,
  canManage,
  businessDate,
  org,
  renderActions,
  expandedRepId,
  onToggleExpand,
  renderExpanded,
}: {
  rows: PeopleRow[]
  canManage: boolean
  businessDate: string
  /** Organization-wide requirement, kept distinct from personal allocations. */
  org: { required: number; completed: number }
  /** Contextual per-person actions (assign, task, follow-up, active toggle). */
  renderActions?: (row: PeopleRow) => ReactNode
  /** Rep whose assigned profiles render inline; null collapses every row. */
  expandedRepId?: string | null
  onToggleExpand?: (repId: string) => void
  /** Inline drill-down content, shown only for `expandedRepId`. */
  renderExpanded?: (row: PeopleRow) => ReactNode
}) {
  const router = useRouter()
  const [groupBy, setGroupBy] = useState<GroupBy>('rep')
  const [query, setQuery] = useState('')
  const [sortKey, setSortKey] = useState<SortKey>('credited')
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc')
  const [selected, setSelected] = useState<Set<string>>(new Set())

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(GROUP_KEY)
      if (saved === 'rep' || saved === 'profile' || saved === 'channel') setGroupBy(saved)
    } catch {
      // Storage unavailable — the default grouping still works.
    }
  }, [])

  useEffect(() => {
    try {
      window.localStorage.setItem(GROUP_KEY, groupBy)
    } catch {
      // Ignore.
    }
  }, [groupBy])

  const repRows = useMemo(() => {
    const q = query.trim().toLowerCase()
    const filtered = rows.filter((row) => {
      if (!q) return true
      const haystack = [row.repName, row.roleLabel, ...row.profiles, ...row.responsibilities.flatMap((r) => r.channels)]
        .join(' ')
        .toLowerCase()
      return haystack.includes(q)
    })
    const value = (row: PeopleRow): number => {
      switch (sortKey) {
        case 'rep': return 0
        case 'credited': return row.completedToday
        case 'remaining': return Math.max(0, (row.totalTarget ?? 0) - row.completedToday)
        case 'overdue': return row.overdueTasks
        case 'replies': return row.repliesWaiting
        case 'followups': return row.followUpsOverdue
        case 'capacity': return row.capacity?.utilizationPct ?? -1
      }
    }
    return [...filtered].sort((a, b) => {
      if (sortKey === 'rep') return a.repName.localeCompare(b.repName)
      const diff = value(a) - value(b)
      return sortDir === 'asc' ? diff : -diff || a.repName.localeCompare(b.repName)
    })
  }, [rows, query, sortKey, sortDir])

  /** Grouped rows repeat a rep across profiles/channels; metrics stay rep-level. */
  const grouped = useMemo(() => {
    if (groupBy === 'rep') return repRows.map((row) => ({ rep: row, children: [] as Array<{ label: string; channels: string[] }> }))
    return repRows.map((row) => {
      const children =
        groupBy === 'profile'
          ? row.responsibilities.map((item) => ({ label: item.name, channels: item.channels }))
          : row.responsibilities.flatMap((item) =>
              item.channels.length > 0
                ? item.channels.map((channel) => ({ label: `${item.name} · ${channel}`, channels: [channel] }))
                : [{ label: item.name, channels: [] }],
            )
      return { rep: row, children }
    })
  }, [repRows, groupBy])

  const totals = useMemo(() => {
    const allocated = rows.reduce((sum, row) => sum + (row.totalTarget ?? 0), 0)
    const credited = rows.reduce((sum, row) => sum + row.completedToday, 0)
    return {
      reps: rows.length,
      allocated,
      credited,
      remaining: Math.max(0, allocated - credited),
      overdue: rows.reduce((sum, row) => sum + row.overdueTasks, 0),
      replies: rows.reduce((sum, row) => sum + row.repliesWaiting, 0),
      followups: rows.reduce((sum, row) => sum + row.followUpsOverdue, 0),
    }
  }, [rows])

  const onSort = (key: SortKey) => {
    if (key === sortKey) setSortDir((dir) => (dir === 'asc' ? 'desc' : 'asc'))
    else {
      setSortKey(key)
      setSortDir(key === 'rep' ? 'asc' : 'desc')
    }
  }

  const toggle = (repId: string) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(repId)) next.delete(repId)
      else next.add(repId)
      return next
    })
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search rep or profile…"
          aria-label="Search reps"
          className="h-9 min-w-52 flex-1 rounded-lg border border-line bg-bone px-3 text-[13px] text-ink placeholder:text-stone sm:flex-none"
        />
        <div className="flex rounded-lg border border-line bg-bone p-0.5" role="group" aria-label="Group by">
          {GROUP_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              aria-pressed={groupBy === option.value}
              onClick={() => setGroupBy(option.value)}
              className={cn(
                'rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors',
                groupBy === option.value ? 'bg-bone text-ink shadow-sm' : 'text-graphite hover:text-ink',
              )}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>

      {selected.size > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-bone-raised px-3 py-2">
          <span className="text-[12px] text-graphite">{selected.size} selected</span>
          <div className="flex items-center gap-2">
            <Link href="/team/profiles" className="rounded-md border border-line px-2.5 py-1 text-[12px] font-medium text-ink hover:bg-bone">
              Assign profiles
            </Link>
            {canManage ? (
              <Link href="/admin/targets" className="rounded-md border border-line px-2.5 py-1 text-[12px] font-medium text-ink hover:bg-bone">
                Edit targets
              </Link>
            ) : null}
            <button type="button" onClick={() => setSelected(new Set())} className="text-[12px] font-medium text-stone hover:text-ink">
              Clear
            </button>
          </div>
        </div>
      ) : null}

      <div className="min-w-0 overflow-x-auto contain-layout rounded-xl border border-line bg-bone-raised">
        <table className="w-full min-w-[880px] text-left">
          <caption className="sr-only">Team workload for {businessDate}</caption>
          <thead>
            <tr className="border-b border-line">
              <th scope="col" className="px-2 py-2 font-medium">
                <span className="text-[10px] font-medium uppercase tracking-[0.12em] text-stone">Rep</span>
              </th>
              <th scope="col" className="px-2 py-2 font-medium">
                <span className="text-[10px] font-medium uppercase tracking-[0.12em] text-stone">Availability</span>
              </th>
              {groupBy === 'rep' ? (
                <th scope="col" className="px-2 py-2 font-medium">
                  <span className="text-[10px] font-medium uppercase tracking-[0.12em] text-stone">Profiles</span>
                </th>
              ) : null}
              {groupBy !== 'rep' ? (
                <th scope="col" className="px-2 py-2 font-medium">
                  <span className="text-[10px] font-medium uppercase tracking-[0.12em] text-stone">
                    {groupBy === 'profile' ? 'Profile' : 'Channel'}
                  </span>
                </th>
              ) : null}
              {COLUMNS.filter((column) => column.key !== 'rep').map((column) => (
                <SortHeader
                  key={column.key}
                  label={column.label}
                  sortKey={column.key}
                  active={sortKey === column.key}
                  dir={sortDir}
                  onSort={onSort}
                  align={column.align}
                />
              ))}
              <th scope="col" className="px-2 py-2 font-medium">
                <span className="text-[10px] font-medium uppercase tracking-[0.12em] text-stone">Last activity</span>
              </th>
              <th scope="col" className="px-2 py-2 font-medium">
                <span className="text-[10px] font-medium uppercase tracking-[0.12em] text-stone">Status</span>
              </th>
              <th scope="col" className="px-2 py-2 font-medium">
                <span className="sr-only">Select</span>
              </th>
              {renderActions ? (
                <th scope="col" className="px-2 py-2 font-medium">
                  <span className="text-[10px] font-medium uppercase tracking-[0.12em] text-stone">Actions</span>
                </th>
              ) : null}
            </tr>
          </thead>
          <tbody>
            {grouped.length === 0 ? (
              <tr>
                <td colSpan={renderActions ? 14 : 13} className="px-4 py-10 text-center text-[13px] text-stone">
                  {rows.length === 0 ? 'No people in this team yet.' : 'Nobody matches that search.'}
                </td>
              </tr>
            ) : (
              grouped.map(({ rep, children }) => {
                const allocated = rep.totalTarget ?? 0
                const remaining = Math.max(0, allocated - rep.completedToday)
                const openRepWorkspace = () => router.push(`/team/${rep.repId}`)
                const profileSummary =
                  rep.profiles.length === 0
                    ? '—'
                    : rep.profiles.length <= 2
                      ? rep.profiles.join(', ')
                      : `${rep.profiles.slice(0, 2).join(', ')} +${rep.profiles.length - 2}`
                return (
                  <Fragment key={rep.repId}>
                    <tr
                      key={rep.repId}
                      className="cursor-pointer border-b border-line/60 align-top transition-colors hover:bg-bone/80"
                      onClick={(event) => {
                        const target = event.target as HTMLElement
                        if (target.closest('input, button, a, label')) return
                        openRepWorkspace()
                      }}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault()
                          openRepWorkspace()
                        }
                      }}
                      tabIndex={0}
                    >
                      <th scope="row" className="px-2 py-2.5 text-[13px] font-medium text-ink">
                        <label className="flex items-start gap-2">
                          <input
                            type="checkbox"
                            checked={selected.has(rep.repId)}
                            onChange={() => toggle(rep.repId)}
                            aria-label={`Select ${rep.repName}`}
                            className="mt-1 size-4 accent-orange"
                          />
                          <Link href={`/team/${rep.repId}`} className="hover:underline">
                            {rep.repName}
                          </Link>
                        </label>
                        {rep.roleLabel ? <span className="ml-6 block text-[11px] text-stone">{rep.roleLabel}</span> : null}
                      </th>
                      <td className="px-2 py-2.5 text-[12px] text-graphite">
                        {rep.availability ? labelForAvailability(rep.availability as AvailabilityState) : 'Available'}
                      </td>
                      {groupBy === 'rep' ? (
                        <td className="max-w-[12rem] px-2 py-2.5 text-[12px] text-graphite">
                          <span className="line-clamp-2" title={rep.profiles.join(', ')}>
                            {profileSummary}
                          </span>
                        </td>
                      ) : null}
                      {groupBy !== 'rep' ? (
                        <td className="px-2 py-2.5 text-[12px] text-graphite">
                          {children.length > 0 ? `${children.length} assigned` : 'No profile'}
                        </td>
                      ) : null}
                      <td className="px-2 py-2.5">
                        <div className="flex items-center justify-end gap-2">
                          <Meter value={rep.completedToday} max={allocated || 1} label={`${rep.repName} progress today`} className="w-16" />
                          <span className="text-[12px] tabular-nums text-ink">
                            {rep.completedToday} / {allocated || '—'}
                          </span>
                        </div>
                      </td>
                      <td className="px-2 py-2.5 text-right text-[12px] tabular-nums text-ink">{remaining || '—'}</td>
                      <td className={cn('px-2 py-2.5 text-right text-[12px] tabular-nums', rep.overdueTasks > 0 ? 'text-status-danger' : 'text-ink')}>
                        {rep.overdueTasks || '—'}
                      </td>
                      <td className={cn('px-2 py-2.5 text-right text-[12px] tabular-nums', rep.repliesWaiting > 0 ? 'text-orange-ink' : 'text-ink')}>
                        {rep.repliesWaiting || '—'}
                      </td>
                      <td className={cn('px-2 py-2.5 text-right text-[12px] tabular-nums', rep.followUpsOverdue > 0 ? 'text-orange-ink' : 'text-ink')}>
                        {rep.followUpsOverdue || '—'}
                      </td>
                      <td className={cn('px-2 py-2.5 text-right text-[11px]', rep.capacity?.overloadMinutes ? 'text-status-danger' : 'text-graphite')}>
                        {capacityLine(rep)}
                      </td>
                      <td className="px-2 py-2.5 text-[11px] text-stone">
                        <span suppressHydrationWarning>{rep.lastActivityAt ? formatRelativeTime(rep.lastActivityAt, Date.now()) : '—'}</span>
                      </td>
                      <td className="px-2 py-2.5">
                        <V4Chip tone={rep.status === 'Critical' ? 'danger' : rep.status === 'Attention' ? 'warning' : 'neutral'}>
                          {rep.status}
                        </V4Chip>
                      </td>
                      {renderActions ? (
                        <td className="px-2 py-2.5">
                          <div className="flex items-center justify-end gap-1">
                            {onToggleExpand ? (
                              <button
                                type="button"
                                onClick={() => onToggleExpand(rep.repId)}
                                aria-expanded={expandedRepId === rep.repId}
                                aria-label={`${expandedRepId === rep.repId ? 'Hide' : 'Show'} assigned profiles for ${rep.repName}`}
                                className="rounded-md p-1 text-stone transition-colors hover:bg-bone hover:text-ink"
                              >
                                <ChevronRight
                                  className={cn('size-3.5 transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]', expandedRepId === rep.repId && 'rotate-90')}
                                  aria-hidden
                                />
                              </button>
                            ) : null}
                            {renderActions(rep)}
                          </div>
                        </td>
                      ) : null}
                      <td className="px-2 py-2.5">
                        <Link href={`/team/${rep.repId}`} aria-label={`Open ${rep.repName}`} className="text-stone hover:text-ink">
                          <ChevronRight className="size-4" aria-hidden />
                        </Link>
                      </td>
                    </tr>
                    {renderExpanded && expandedRepId === rep.repId ? (
                      <tr className="border-b border-line/40 bg-bone/60 align-top">
                        <td colSpan={renderActions ? 14 : 13} className="px-4 py-3">
                          {renderExpanded(rep)}
                        </td>
                      </tr>
                    ) : null}
                    {children.map((child, index) => (
                      <tr key={`${rep.repId}-${child.label}-${index}`} className="border-b border-line/40 bg-bone/60 align-top">
                        <td className="px-2 py-2 text-[12px] text-stone" colSpan={2}>
                          <span className="ml-6 block truncate">{child.label}</span>
                        </td>
                        <td className="px-2 py-2 text-[11px] text-stone">
                          {child.channels.map((channel) => (
                            <span key={channel} className="mr-1 rounded-full bg-bone px-1.5 py-0.5 text-[10px] text-graphite">
                              {channel}
                            </span>
                          ))}
                        </td>
                        <td className="px-2 py-2 text-[11px] italic text-stone" colSpan={7}>
                          Rep-level figures are on the rep row — grouping never changes the totals.
                        </td>
                        <td className="px-2 py-2" colSpan={2} />
                      </tr>
                    ))}
                  </Fragment>
                )
              })
            )}
          </tbody>
        </table>
      </div>

      <p className="text-[11px] text-stone">
        <span className="font-medium text-graphite">Team personal</span> — {totals.reps} reps:{' '}
        <span className="text-ink">{totals.credited} of {totals.allocated} allocated complete</span>
        {' · '}{totals.remaining} remaining{' · '}{totals.overdue} overdue{' · '}{totals.replies} replies waiting{' · '}{totals.followups} follow-ups due.
        <span className="mx-2 text-line">|</span>
        <span className="font-medium text-graphite">Organization requirement</span> —{' '}
        <span className="text-ink">{org.completed} of {org.required} complete</span>.
        Grouping changes the rows, never these totals.
      </p>
    </div>
  )
}
