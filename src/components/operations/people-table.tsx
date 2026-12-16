'use client'

/**
 * Compact people directory — one row per person, the seven facts a manager
 * scans: who they are, whether they are working, what they operate, today's
 * personal progress, when they were last active, what needs attention, and the
 * actions available. Everything else lives in the employee 360.
 *
 * Every figure comes from the canonical `PeopleRow`; this component derives
 * display labels only. `renderActions` is optional so the group roster can use
 * the same directory read-only.
 */
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useMemo, useState, type ReactNode } from 'react'
import { DataTable, type Column, type SortState } from '@/components/ui/data-table'
import { V4Chip } from '@/components/v4/primitives'
import { Meter } from '@/components/dashboard/kit'
import { labelForAvailability, type AvailabilityState } from '@/lib/coverage/engine'
import { channelLabel } from '@/lib/profiles/channel'
import { formatRelativeTime } from '@/lib/ui/time'
import type { PeopleRow } from '@/lib/operations/people'

const STATUS_RANK = { Critical: 0, Attention: 1, 'On track': 2, Unknown: 3 } as const

export interface ProfileCoverage {
  label: string
  tone: 'success' | 'warning' | 'danger' | 'info'
}

type WorkTone = 'working' | 'risk' | 'leave' | 'idle' | 'unknown'

interface WorkStatus {
  label: string
  tone: WorkTone
}

const TONE_CLASS: Record<WorkTone, string> = {
  working: 'text-status-success',
  risk: 'text-status-danger',
  leave: 'text-status-warning',
  idle: 'text-stone',
  unknown: 'text-stone',
}

/** Work-state vocabulary derived from canonical rep_day + availability only. */
export function workStatusFor(row: PeopleRow): WorkStatus {
  const availability = row.availability as AvailabilityState | null
  if (availability === 'ON_LEAVE') return { label: 'On leave', tone: 'leave' }
  if (availability === 'UNAVAILABLE' || availability === 'OFFLINE' || availability === 'CHECKED_OUT') {
    return { label: labelForAvailability(availability), tone: 'idle' }
  }
  switch (row.dayState) {
    case 'ACTIVE':
    case 'READY_TO_CLOSE':
      return { label: 'Working', tone: 'working' }
    case 'AT_RISK':
      return { label: 'At risk', tone: 'risk' }
    case 'CRITICAL':
    case 'MISSED':
      return { label: 'Critical', tone: 'risk' }
    case 'NOT_STARTED':
      return { label: 'Not started', tone: 'idle' }
    case 'CLOSED':
      return { label: 'Closed', tone: 'idle' }
    default:
      return { label: 'Unknown', tone: 'unknown' }
  }
}

/** One-line attention summary — the same canonical counts the row carries. */
export function attentionSummary(row: PeopleRow): Array<{ label: string; danger: boolean }> {
  const items: Array<{ label: string; danger: boolean }> = []
  if (row.overdueTasks > 0) items.push({ label: `${row.overdueTasks} overdue`, danger: true })
  if (row.blockedTasks > 0) items.push({ label: `${row.blockedTasks} blocked`, danger: true })
  if (row.repliesWaiting > 0) items.push({ label: `${row.repliesWaiting} replies`, danger: false })
  if (row.followUpsOverdue > 0) items.push({ label: `${row.followUpsOverdue} follow-ups`, danger: false })
  return items
}

function attentionRank(row: PeopleRow): number {
  const items = attentionSummary(row)
  if (items.length === 0) return 3
  return items.some((item) => item.danger) ? 0 : 1
}

function todayLabel(row: PeopleRow): string {
  return row.totalTarget ? `${row.completedToday} / ${row.totalTarget}` : `${row.completedToday} done`
}

function ProfilesCell({ row, coverageByProfileId }: { row: PeopleRow; coverageByProfileId?: Record<string, ProfileCoverage> }) {
  if (row.responsibilities.length === 0) return <span className="text-status-warning">No profile</span>
  const shown = row.responsibilities.slice(0, 2)
  const extra = row.responsibilities.length - shown.length
  return (
    <span className="flex min-w-0 flex-col gap-1">
      {shown.map((person, index) => {
        const status = person.profileId ? coverageByProfileId?.[person.profileId] : undefined
        return (
          <span key={`${person.profileId ?? person.name}-${index}`} className="flex flex-wrap items-center gap-1">
            <span className="text-graphite">{person.name}</span>
            {person.channels.map((channel, channelIndex) => (
              <span key={`${channel}-${channelIndex}`} className="rounded-full bg-bone px-1.5 py-0.5 text-[10px] text-graphite ring-1 ring-line/70">
                {channelLabel(channel)}
              </span>
            ))}
            {status ? <V4Chip tone={status.tone}>{status.label}</V4Chip> : null}
          </span>
        )
      })}
      {extra > 0 ? <span className="text-[11px] text-stone">+{extra} more</span> : null}
    </span>
  )
}

function AttentionCell({ row }: { row: PeopleRow }) {
  const items = attentionSummary(row)
  if (items.length === 0) return <span className="text-stone">None</span>
  return (
    <span className="flex flex-wrap gap-x-2 gap-y-0.5">
      {items.map((item) => (
        <span
          key={item.label}
          className={item.danger ? 'font-medium text-status-danger' : 'text-orange-ink'}
        >
          {item.label}
        </span>
      ))}
    </span>
  )
}

function sortRows(rows: PeopleRow[], sort: SortState | null): PeopleRow[] {
  const dir = sort?.dir === 'asc' ? 1 : -1
  const value = (row: PeopleRow, key: string): number => {
    switch (key) {
      case 'person':
        return 0
      case 'status':
        return STATUS_RANK[row.status as keyof typeof STATUS_RANK] ?? 3
      case 'today':
        return row.completedToday
      case 'lastActivityAt':
        return row.lastActivityAt ? Date.parse(row.lastActivityAt) : 0
      case 'attention':
        return attentionRank(row)
      default:
        return 0
    }
  }
  return [...rows].sort((a, b) => {
    if (!sort) {
      // Default scan order: anything needing attention first, then name.
      const rank = attentionRank(a) - attentionRank(b)
      return rank || a.repName.localeCompare(b.repName)
    }
    if (sort.key === 'person') return a.repName.localeCompare(b.repName) * dir
    const diff = value(a, sort.key) - value(b, sort.key)
    return diff * dir || a.repName.localeCompare(b.repName)
  })
}

export function PeopleTable({
  rows,
  renderActions,
  businessDate,
  coverageByProfileId,
}: {
  rows: PeopleRow[]
  /** Contextual per-person actions; absent on read-only rosters (groups). */
  renderActions?: (row: PeopleRow) => ReactNode
  /** Canonical coverage-plan status by profile id, when the caller has it. */
  coverageByProfileId?: Record<string, ProfileCoverage>
  businessDate?: string
}) {
  const router = useRouter()
  const [sort, setSort] = useState<SortState | null>(null)
  const sorted = useMemo(() => sortRows(rows, sort), [rows, sort])

  const columns = useMemo<Array<Column<PeopleRow>>>(() => {
    const base: Array<Column<PeopleRow>> = [
      {
        key: 'person',
        header: 'Person',
        render: (r) => (
          <div className="min-w-0">
            <Link href={`/team/${r.repId}`} onClick={(e) => e.stopPropagation()} className="font-medium text-ink hover:underline">
              {r.repName}
            </Link>
            <p className="mt-0.5 truncate text-[11px] text-stone">{r.roleLabel}</p>
          </div>
        ),
      },
      {
        key: 'workStatus',
        header: 'Work status',
        render: (r) => {
          const status = workStatusFor(r)
          return <span className={`text-[12px] font-medium ${TONE_CLASS[status.tone]}`}>{status.label}</span>
        },
      },
      {
        key: 'profiles',
        header: 'Profiles',
        render: (r) => <ProfilesCell row={r} coverageByProfileId={coverageByProfileId} />,
      },
      {
        key: 'today',
        header: 'Today progress',
        align: 'right',
        render: (r) => (
          <div className="flex items-center justify-end gap-2">
            <Meter value={r.completedToday} max={(r.totalTarget ?? 0) || 1} label={`${r.repName} progress today`} className="w-14" />
            <span className="whitespace-nowrap text-[12px] tabular-nums text-ink">{todayLabel(r)}</span>
          </div>
        ),
      },
      {
        key: 'lastActivityAt',
        header: 'Last activity',
        render: (r) => (
          <span className="text-[12px] text-graphite">
            <span suppressHydrationWarning>{r.lastActivityAt ? formatRelativeTime(r.lastActivityAt, Date.now()) : '—'}</span>
          </span>
        ),
      },
      {
        key: 'attention',
        header: 'Attention',
        render: (r) => <AttentionCell row={r} />,
      },
    ]
    if (renderActions) {
      base.push({
        key: 'actions',
        header: 'Actions',
        align: 'right',
        render: (r) => <div onClick={(e) => e.stopPropagation()}>{renderActions(r)}</div>,
      })
    }
    return base
  }, [renderActions])

  return (
    <DataTable
      columns={columns}
      rows={sorted}
      rowKey={(r) => r.repId}
      caption={businessDate ? `Team members and the work in front of them on ${businessDate}` : 'Team members and the work in front of them today'}
      sort={sort}
      onSortChange={setSort}
      onRowClick={(r) => router.push(`/team/${r.repId}`)}
      renderCard={(r) => (
        <div className="rounded-lg border border-line bg-bone-raised px-3 py-2.5">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <Link href={`/team/${r.repId}`} className="text-[14px] font-medium text-ink hover:underline">
                {r.repName}
              </Link>
              <p className="mt-0.5 text-[11px] text-stone">{r.roleLabel}</p>
            </div>
            <span className={`shrink-0 text-[12px] font-medium ${TONE_CLASS[workStatusFor(r).tone]}`}>
              {workStatusFor(r).label}
            </span>
          </div>
          <div className="mt-2">
            <ProfilesCell row={r} coverageByProfileId={coverageByProfileId} />
          </div>
          <dl className="mt-2 grid grid-cols-2 gap-2 text-[12px]">
            <div>
              <dt className="text-stone">Today progress</dt>
              <dd className="tabular-nums text-ink">{todayLabel(r)}</dd>
            </div>
            <div>
              <dt className="text-stone">Last activity</dt>
              <dd className="text-graphite">
                <span suppressHydrationWarning>{r.lastActivityAt ? formatRelativeTime(r.lastActivityAt, Date.now()) : '—'}</span>
              </dd>
            </div>
          </dl>
          <div className="mt-2 text-[12px]">
            <span className="text-stone">Attention · </span>
            <AttentionCell row={r} />
          </div>
          {renderActions ? (
            <div className="mt-2.5 border-t border-line/70 pt-2.5">{renderActions(r)}</div>
          ) : (
            <Link
              href={`/team/${r.repId}`}
              className="mt-2.5 inline-flex min-h-11 flex-1 items-center justify-center rounded-md border border-line px-2.5 py-1.5 text-[12px] font-medium text-graphite hover:text-ink"
            >
              Open workspace
            </Link>
          )}
        </div>
      )}
      empty={<p className="px-3 py-6 text-center text-[13px] text-graphite">No one matches these filters.</p>}
    />
  )
}
