'use client'

/**
 * Admin → Team Command Center.
 *
 * One high-density table for every rep, merged from the canonical contracts.
 * Sort, search, filter, column chooser, row selection with bulk assignment, and
 * a command drawer per rep. The table never recomputes a number — it only
 * filters and sorts what the server derived.
 */
import { useMemo, useState } from 'react'
import Link from 'next/link'
import { cn } from 'cn'
import { DataTable, type Column, type SortState } from '@/components/ui/data-table'
import { PageHeader } from '@/components/ui/page-header'
import { V4Chip, V4Empty, V4StatStrip } from '@/components/v4/primitives'
import { RepStatusBadge, clockTime, relativeTime } from '@/components/operations/ops-primitives'
import { AssignmentDrawer } from '@/components/team/assignment-drawer'
import { RepCommandDrawer } from './rep-command-drawer'
import type { AdminTeamCommandDashboard, AdminTeamCommandRow } from '@/lib/admin/team-command'
import { channelLabel } from '@/lib/profiles/channel'

type StatusFilter = 'all' | 'attention' | 'on_track'
type CapacityFilter = 'all' | 'available' | 'near_capacity' | 'overloaded' | 'not_configured'

interface ColumnDef {
  key: string
  label: string
  align?: 'left' | 'right' | 'center'
  hideBelow?: 'sm' | 'md' | 'lg' | 'xl'
  defaultVisible?: boolean
}

const COLUMNS: ColumnDef[] = [
  { key: 'rep', label: 'Rep' },
  { key: 'status', label: 'Status', hideBelow: 'md' },
  { key: 'profiles', label: 'Profiles', hideBelow: 'lg' },
  { key: 'channels', label: 'Channels', hideBelow: 'xl' },
  { key: 'assigned', label: 'Assigned', align: 'right' },
  { key: 'completed', label: 'Done', align: 'right' },
  { key: 'remaining', label: 'Left', align: 'right' },
  { key: 'overdue', label: 'Overdue', align: 'right', hideBelow: 'md' },
  { key: 'leads', label: 'Leads', align: 'right', hideBelow: 'lg' },
  { key: 'upwork', label: 'Upwork', align: 'right', hideBelow: 'xl' },
  { key: 'capacity', label: 'Capacity', align: 'right', hideBelow: 'md' },
  { key: 'checkin', label: 'Check-in', align: 'right', hideBelow: 'xl' },
  { key: 'last', label: 'Last activity', hideBelow: 'lg' },
  { key: 'warnings', label: 'Warnings', hideBelow: 'md' },
]

const DEFAULT_VISIBLE = new Set(COLUMNS.filter((column) => column.defaultVisible !== false).map((column) => column.key))
const CHANNEL_OPTIONS = ['linkedin', 'direct_apply', 'easy_apply', 'upwork', 'email', 'other']

function sortValue(row: AdminTeamCommandRow, key: string): number | string {
  switch (key) {
    case 'rep':
      return row.repName
    case 'status':
      return row.status
    case 'profiles':
      return row.profiles.length
    case 'channels':
      return row.identityCount
    case 'assigned':
      return row.assigned
    case 'completed':
      return row.completed
    case 'remaining':
      return row.remaining
    case 'overdue':
      return row.overdueTasks
    case 'leads':
      return row.openLeads + row.repliesWaiting + row.followUpsOverdue
    case 'upwork':
      return row.upworkIdentities
    case 'capacity':
      return row.utilizationPct ?? Number.POSITIVE_INFINITY
    case 'checkin':
      return row.checkInAt ?? ''
    case 'last':
      return row.lastActivityAt ?? ''
    case 'warnings':
      return row.warnings.length
    default:
      return row.repName
  }
}

function capacityChip(row: AdminTeamCommandRow) {
  if (row.capacityStatus === 'not_configured') return <V4Chip>Capacity n/c</V4Chip>
  const tone = row.capacityStatus === 'overloaded' ? 'danger' : row.capacityStatus === 'near_capacity' ? 'warning' : 'success'
  return <V4Chip tone={tone}>{row.utilizationPct}%</V4Chip>
}

function RepCell({ row }: { row: AdminTeamCommandRow }) {
  return (
    <div className="min-w-0">
      <p className="truncate text-[13px] font-medium text-ink">{row.repName}</p>
      <p className="mt-0.5 truncate text-[11px] text-stone">
        {row.roleLabel}
        {row.availability ? ` · ${row.availability.toLowerCase().replace(/_/g, ' ')}` : ''}
      </p>
    </div>
  )
}

export function AdminTeamCommand({
  data,
  reps,
  profiles,
  identities,
  canManage,
  canManageTargets,
}: {
  data: AdminTeamCommandDashboard
  reps: Array<{ id: string; name: string }>
  profiles: Array<{ id: string; name: string }>
  identities: Array<{ id: string; profileId: string; channel: string; name: string }>
  canManage: boolean
  canManageTargets: boolean
}) {
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState<StatusFilter>('all')
  const [capacity, setCapacity] = useState<CapacityFilter>('all')
  const [channel, setChannel] = useState('')
  const [sort, setSort] = useState<SortState | null>({ key: 'remaining', dir: 'desc' })
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [visible, setVisible] = useState<Set<string>>(DEFAULT_VISIBLE)
  const [chooserOpen, setChooserOpen] = useState(false)
  const [assignOpen, setAssignOpen] = useState(false)
  const [drawerRepId, setDrawerRepId] = useState<string | null>(null)

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase()
    const filtered = data.rows.filter((row) => {
      if (status === 'attention' && row.status === 'On track' && row.warnings.length === 0) return false
      if (status === 'on_track' && (row.status !== 'On track' || row.warnings.length > 0)) return false
      if (capacity !== 'all' && row.capacityStatus !== capacity) return false
      if (channel && !row.profiles.some((profile) => profile.channels.includes(channel))) return false
      if (q) {
        const haystack = `${row.repName} ${row.roleLabel} ${row.profiles.map((profile) => profile.profileName).join(' ')}`.toLowerCase()
        if (!haystack.includes(q)) return false
      }
      return true
    })
    if (!sort) return filtered
    const value = (row: AdminTeamCommandRow) => sortValue(row, sort.key)
    return [...filtered].sort((a, b) => {
      const left = value(a)
      const right = value(b)
      const order = left < right ? -1 : left > right ? 1 : 0
      return sort.dir === 'asc' ? order : -order
    })
  }, [data.rows, query, status, capacity, channel, sort])

  const columns = useMemo<Column<AdminTeamCommandRow>[]>(() => {
    const render: Record<string, (row: AdminTeamCommandRow) => React.ReactNode> = {
      rep: (row) => <RepCell row={row} />,
      status: (row) => (
        <div className="flex flex-col items-start gap-1">
          <RepStatusBadge status={row.status as never} />
          {row.dayState ? <span className="text-[10px] text-stone">{row.dayState.replace(/_/g, ' ').toLowerCase()}</span> : null}
        </div>
      ),
      profiles: (row) => (
        <div className="min-w-0">
          <p className="text-[12px] tabular-nums text-ink">
            {row.primaryCount}P · {row.operatorCount}O · {row.backupCount}B
          </p>
          <p className="mt-0.5 truncate text-[11px] text-stone">
            {row.profiles.length === 0 ? 'No assignments' : row.profiles.map((profile) => profile.profileName).join(', ')}
          </p>
        </div>
      ),
      channels: (row) => (
        <span className="text-[12px] text-graphite">
          {[...new Set(row.profiles.flatMap((profile) => profile.channels))].join(', ') || '—'}
        </span>
      ),
      assigned: (row) => <span className="tabular-nums text-ink">{row.assigned}</span>,
      completed: (row) => <span className="tabular-nums text-graphite">{row.completed}</span>,
      remaining: (row) => <span className="tabular-nums text-ink">{row.remaining}</span>,
      overdue: (row) => (
        <span className={cn('tabular-nums', row.overdueTasks > 0 ? 'text-status-danger' : 'text-graphite')}>
          {row.overdueTasks}
        </span>
      ),
      leads: (row) => (
        <span className="tabular-nums text-graphite" title={`${row.openLeads} open · ${row.repliesWaiting} replies · ${row.followUpsOverdue} follow-ups`}>
          {row.openLeads}/{row.repliesWaiting}/{row.followUpsOverdue}
        </span>
      ),
      upwork: (row) => <span className="tabular-nums text-graphite">{row.upworkIdentities}</span>,
      capacity: (row) => capacityChip(row),
      checkin: (row) => <span className="tabular-nums text-graphite">{row.checkInAt ? clockTime(row.checkInAt) : '—'}</span>,
      last: (row) => <span className="text-[12px] text-graphite">{relativeTime(row.lastActivityAt, Date.now())}</span>,
      warnings: (row) => (
        <span className="text-[12px] text-graphite" title={row.warnings.join('\n')}>
          {row.warnings.length === 0 ? '—' : `${row.warnings.length} open`}
        </span>
      ),
    }
    return COLUMNS.filter((column) => visible.has(column.key)).map((column) => ({
      key: column.key,
      header: column.label,
      align: column.align,
      hideBelow: column.hideBelow,
      render: render[column.key],
    }))
  }, [visible])

  const summary = data.summary
  const selectedReps = reps.filter((rep) => selected.has(rep.id))

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow={`Admin · ${data.businessDate}`}
        title="Team Command Center"
        description={
          data.isWorkingDay
            ? `${data.timezone} · ${summary.reps} people · ${summary.capacity.overloaded} overloaded · ${summary.unallocated} unallocated requirement`
            : `Not a working day · ${data.timezone}`
        }
        action={
          canManage ? (
            <>
              <Link
                href="/admin/activity"
                className="rounded-lg border border-line bg-bone px-3 py-2 text-[13px] font-medium text-graphite transition-colors hover:text-ink"
              >
                History
              </Link>
              <button
                type="button"
                onClick={() => setAssignOpen(true)}
                className="rounded-lg bg-solid px-3 py-2 text-[13px] font-medium text-on-solid transition-transform active:scale-[0.98]"
              >
                Assign profiles
              </button>
            </>
          ) : undefined
        }
      />

      <V4StatStrip
        label="Team summary"
        items={[
          { key: 'assigned', label: 'Assigned', value: summary.assigned, hint: 'personal targets' },
          { key: 'completed', label: 'Completed', value: summary.completed, hint: 'credited today' },
          { key: 'remaining', label: 'Remaining', value: summary.remaining, hint: `${summary.overdue} overdue` },
          { key: 'unallocated', label: 'Unallocated', value: summary.unallocated, hint: 'org requirement' },
          { key: 'overloaded', label: 'Overloaded', value: summary.capacity.overloaded, tone: summary.capacity.overloaded ? 'danger' : 'neutral' },
          { key: 'noAssignments', label: 'No assignments', value: summary.noAssignments, tone: summary.noAssignments ? 'warning' : 'neutral' },
          { key: 'attention', label: 'Needs attention', value: summary.attention, tone: summary.attention ? 'warning' : 'neutral' },
        ]}
      />

      <div className="flex flex-wrap items-center gap-2">
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search people or profiles…"
          aria-label="Search people or profiles"
          className="h-9 min-w-52 flex-1 rounded-lg border border-line bg-bone px-3 text-[13px] text-ink placeholder:text-stone sm:flex-none"
        />
        <select
          value={status}
          onChange={(event) => setStatus(event.target.value as StatusFilter)}
          aria-label="Status filter"
          className="h-9 rounded-lg border border-line bg-bone px-2 text-[13px] text-ink"
        >
          <option value="all">All statuses</option>
          <option value="attention">Needs attention</option>
          <option value="on_track">On track</option>
        </select>
        <select
          value={capacity}
          onChange={(event) => setCapacity(event.target.value as CapacityFilter)}
          aria-label="Capacity filter"
          className="h-9 rounded-lg border border-line bg-bone px-2 text-[13px] text-ink"
        >
          <option value="all">All capacity</option>
          <option value="overloaded">Overloaded</option>
          <option value="near_capacity">Near capacity</option>
          <option value="available">Available</option>
          <option value="not_configured">Capacity not set</option>
        </select>
        <select
          value={channel}
          onChange={(event) => setChannel(event.target.value)}
          aria-label="Channel filter"
          className="h-9 rounded-lg border border-line bg-bone px-2 text-[13px] text-ink"
        >
          <option value="">All channels</option>
          {CHANNEL_OPTIONS.map((option) => <option key={option} value={option}>{channelLabel(option)}</option>)}
        </select>
        <div className="relative">
          <button
            type="button"
            onClick={() => setChooserOpen((open) => !open)}
            aria-expanded={chooserOpen}
            className="h-9 rounded-lg border border-line bg-bone px-3 text-[13px] text-graphite transition-colors hover:text-ink"
          >
            Columns
          </button>
          {chooserOpen && (
            <div className="absolute right-0 z-20 mt-1 w-48 rounded-lg border border-line bg-bone p-1.5 shadow-lg">
              {COLUMNS.map((column) => (
                <label key={column.key} className="flex min-h-8 items-center gap-2 rounded px-2 text-[12px] text-graphite hover:bg-bone-raised">
                  <input
                    type="checkbox"
                    checked={visible.has(column.key)}
                    onChange={() =>
                      setVisible((current) => {
                        const next = new Set(current)
                        if (next.has(column.key)) next.delete(column.key)
                        else next.add(column.key)
                        return next
                      })
                    }
                    className="size-3.5 accent-ink"
                  />
                  {column.label}
                </label>
              ))}
            </div>
          )}
        </div>
      </div>

      <DataTable
        columns={columns}
        rows={rows}
        rowKey={(row) => row.repId}
        caption="Team command center"
        sort={sort}
        onSortChange={setSort}
        selectable={canManage}
        selectedKeys={selected}
        onSelectionChange={setSelected}
        onRowClick={(row) => setDrawerRepId(row.repId)}
        isRowClickable={() => true}
        bulkActions={
          <>
            <button
              type="button"
              onClick={() => setAssignOpen(true)}
              className="rounded-lg border border-line bg-bone px-3 py-1.5 text-[12px] font-medium text-graphite transition-colors hover:text-ink"
            >
              Assign {selected.size} rep{selected.size === 1 ? '' : 's'} to profiles
            </button>
            <Link
              href={selectedReps[0] ? `/admin/handoff?from=${selectedReps[0].id}` : '/admin/handoff'}
              className="rounded-lg border border-line bg-bone px-3 py-1.5 text-[12px] font-medium text-graphite transition-colors hover:text-ink"
            >
              Transfer work
            </Link>
          </>
        }
        empty={<V4Empty title="No reps match this view" body="Adjust the search or filters." />}
        renderCard={(row) => (
          <div className="space-y-2">
            <div className="flex items-start justify-between gap-2">
              <RepCell row={row} />
              {capacityChip(row)}
            </div>
            <p className="text-[12px] text-graphite">
              {row.primaryCount}P · {row.operatorCount}O · {row.backupCount}B · {row.assigned} assigned · {row.completed} done · {row.remaining} left
            </p>
            {row.warnings.length > 0 ? (
              <p className="text-[11px] text-status-warning">{row.warnings[0]}</p>
            ) : null}
          </div>
        )}
      />

      {canManage && (
        <AssignmentDrawer
          open={assignOpen}
          onClose={() => setAssignOpen(false)}
          profiles={profiles}
          reps={reps}
          initialRepIds={selectedReps.map((rep) => rep.id)}
        />
      )}

      <RepCommandDrawer
        repId={drawerRepId}
        onClose={() => setDrawerRepId(null)}
        reps={reps}
        profiles={profiles}
        identities={identities}
        canManage={canManage}
        canManageTargets={canManageTargets}
        onChanged={() => {
          setSelected(new Set())
        }}
      />
    </div>
  )
}
