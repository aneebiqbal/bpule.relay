'use client'

/**
 * Employee 360 — identity → channel → task hierarchy.
 *
 * One row per channel account, sized by that rep's personal expectation, which
 * expands into the exact records behind it: requirement lanes, the ledger events
 * counted for this rep, and their open assigned tasks. The owner never has to
 * leave Team to inspect the work.
 */
import { useState } from 'react'
import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import { cn } from 'cn'
import { ChannelBadge } from '@/components/ui/channel-badge'
import { OpsEmpty } from '@/components/ops/kit'
import { formatRelativeTime } from '@/lib/ui/time'

export interface RepChannelLane {
  activityType: string
  label: string
  target: number
  completed: number
  remaining: number
  targetable: boolean
}

export interface RepChannelAction {
  id: string
  label: string
  occurredAt: string
}

export interface RepChannelTask {
  id: string
  title: string
  status: string
  dueAt: string | null
  overdue: boolean
}

export interface RepChannelRow {
  key: string
  personKey: string
  personName: string
  identityId: string
  identityName: string
  channel: string
  profileId: string | null
  role: 'primary' | 'operator' | 'coverage'
  target: number
  completed: number
  remaining: number
  shared: boolean
  lanes: RepChannelLane[]
  actions: RepChannelAction[]
  tasks: RepChannelTask[]
}

const STATUS_LABEL: Record<string, string> = {
  OPEN: 'open',
  IN_PROGRESS: 'in progress',
  WAITING: 'waiting',
}

function actionLabel(actionType: string): string {
  return actionType.replace(/_/g, ' ').toLowerCase()
}

function ChannelDetail({ row }: { row: RepChannelRow }) {
  return (
    <div className="mt-2 space-y-2 rounded-lg bg-ops-muted/60 p-2.5 text-[11px] text-ops-graphite ring-1 ring-ops-line">
      {row.lanes.length > 0 ? (
        <div>
          <p className="text-[10px] font-medium uppercase tracking-[0.14em] text-ops-stone">Requirement lanes</p>
          <div className="mt-1 space-y-0.5">
            {row.lanes.map((lane) => (
              <div key={lane.activityType} className="flex items-baseline justify-between gap-2">
                <span className="min-w-0 truncate text-ops-ink">{lane.label}</span>
                <span className="shrink-0 tabular-nums">
                  {lane.completed}/{lane.target}
                  {lane.targetable ? '' : ' · tracked'}
                  {lane.remaining > 0 ? ` · ${lane.remaining} left` : ' · done'}
                </span>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {row.actions.length > 0 ? (
        <div className="border-t border-ops-line/60 pt-2">
          <p className="text-[10px] font-medium uppercase tracking-[0.14em] text-ops-stone">
            Recorded work ({row.actions.length})
          </p>
          <ul className="mt-1 space-y-0.5">
            {row.actions.slice(0, 6).map((action) => (
              <li key={action.id} className="flex items-baseline justify-between gap-2">
                <span className="min-w-0 truncate text-ops-ink">{action.label}</span>
                <span className="shrink-0 text-ops-stone">{formatRelativeTime(action.occurredAt, Date.now())}</span>
              </li>
            ))}
            {row.actions.length > 6 ? <li className="text-ops-stone">+{row.actions.length - 6} more</li> : null}
          </ul>
        </div>
      ) : null}

      {row.tasks.length > 0 ? (
        <div className="border-t border-ops-line/60 pt-2">
          <p className="text-[10px] font-medium uppercase tracking-[0.14em] text-ops-stone">
            Open tasks ({row.tasks.length})
          </p>
          <ul className="mt-1 space-y-0.5">
            {row.tasks.slice(0, 5).map((task) => (
              <li key={task.id} className="flex items-baseline justify-between gap-2">
                <span className="min-w-0 truncate text-ops-ink">{task.title}</span>
                <span className={cn('shrink-0', task.overdue ? 'text-ops-danger' : 'text-ops-stone')}>
                  {STATUS_LABEL[task.status] ?? task.status.toLowerCase()}
                  {task.dueAt ? ` · due ${task.dueAt.slice(0, 10)}` : ''}
                </span>
              </li>
            ))}
            {row.tasks.length > 5 ? <li className="text-ops-stone">+{row.tasks.length - 5} more</li> : null}
          </ul>
        </div>
      ) : null}

      {row.profileId ? (
        <Link
          href={`/team/profiles/${row.profileId}`}
          className="inline-flex items-center gap-0.5 border-t border-ops-line/60 pt-2 font-medium text-ops-graphite transition-colors hover:text-ops-ink"
        >
          Inspect this channel <ChevronRight className="size-3" aria-hidden />
        </Link>
      ) : null}
    </div>
  )
}

export function RepChannelTree({ rows }: { rows: RepChannelRow[] }) {
  const [open, setOpen] = useState<string | null>(null)

  if (rows.length === 0) {
    return <OpsEmpty title="No channel work assigned" body="Assign a requirement or task and it appears here with its exact records." />
  }

  const people = new Map<string, RepChannelRow[]>()
  for (const row of rows) {
    const list = people.get(row.personKey) ?? []
    list.push(row)
    people.set(row.personKey, list)
  }

  return (
    <div className="space-y-3">
      {[...people.entries()].map(([personKey, channels]) => (
        <div key={personKey}>
          <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-ops-stone">{channels[0].personName}</p>
          <ul className="mt-1.5 space-y-1.5">
            {channels.map((row) => {
              const pct = row.target > 0 ? Math.min(100, Math.round((row.completed / row.target) * 100)) : 0
              const expanded = open === row.key
              return (
                <li key={row.key} className="rounded-xl bg-ops-surface px-3 py-2 ring-1 ring-ops-line">
                  <button
                    type="button"
                    onClick={() => setOpen(expanded ? null : row.key)}
                    aria-expanded={expanded}
                    className="w-full text-left"
                  >
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <ChannelBadge channel={row.channel} />
                      <span className="min-w-0 truncate text-[13px] font-medium text-ops-ink">{row.identityName}</span>
                      <span className="text-[10px] uppercase tracking-[0.12em] text-ops-stone">{row.role}</span>
                      <span className="ml-auto shrink-0 text-[12px] tabular-nums text-ops-graphite">
                        <span className="font-medium text-ops-ink">{row.completed}</span>
                        {' / '}
                        {row.target}
                        {row.remaining > 0 ? ` · ${row.remaining} left` : ' · done'}
                      </span>
                    </span>
                    <span
                      className="mt-2 block h-1.5 overflow-hidden rounded-full bg-ops-muted"
                      role="progressbar"
                      aria-valuenow={pct}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-label={`${row.identityName} attainment`}
                    >
                      <span
                        className={cn('block h-full rounded-full', row.shared ? 'bg-ops-cobalt' : 'bg-ops-accent')}
                        style={{ width: `${pct}%` }}
                      />
                    </span>
                  </button>
                  {expanded ? <ChannelDetail row={row} /> : null}
                </li>
              )
            })}
          </ul>
        </div>
      ))}
    </div>
  )
}
