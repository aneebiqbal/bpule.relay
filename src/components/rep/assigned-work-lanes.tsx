'use client'

/**
 * Rep Today — My assigned work.
 *
 * The default rep surface renders EVERY assigned channel lane with its exact
 * numerator/denominator. Profile and channel selectors are optional filters;
 * no selection is required to see the full authorized assignment population.
 * All figures come from the canonical dashboard target summary, so this section
 * reconciles with the headline "Required activities" count by construction.
 */

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { ChevronRight, RotateCcw } from 'lucide-react'
import { cn } from 'cn'
import { ChannelBadge } from '@/components/ui/channel-badge'
import { OpsPanel, OpsPanelHeader, OpsSegmented } from '@/components/ops/kit'
import {
  buildAssignedLanes,
  NO_ASSIGNED_LANE_FILTER,
  type AssignedLaneFilter,
  type AssignedLaneGrouping,
  type AssignedLaneRow,
} from '@/lib/rep-home/assigned-lanes'

const FILTER_PILL =
  'rounded-full px-2.5 py-1 text-[11px] font-medium ring-1 transition-colors active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ops-accent/40'
const FILTER_PILL_ACTIVE = 'bg-ops-ink text-ops-surface ring-ops-ink'
const FILTER_PILL_IDLE = 'bg-ops-surface text-ops-graphite ring-ops-line hover:text-ops-ink'

const LANE_ACTION =
  'inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium ring-1 transition-colors active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ops-accent/40'

export function AssignedWorkLanes({
  rows,
  labels,
  channelLabels,
  isWorkingDay,
}: {
  rows: AssignedLaneRow[]
  labels: Record<string, string>
  channelLabels?: Record<string, string>
  isWorkingDay: boolean
}) {
  const [filter, setFilter] = useState<AssignedLaneFilter>(NO_ASSIGNED_LANE_FILTER)
  const [grouping, setGrouping] = useState<AssignedLaneGrouping>('channel')
  const [expanded, setExpanded] = useState<ReadonlySet<string> | null>(null)

  const result = useMemo(
    () => buildAssignedLanes(rows, labels, filter, grouping, channelLabels),
    [rows, labels, filter, grouping, channelLabels],
  )
  const isFiltered = Boolean(filter.profileId || filter.channel)

  function reset() {
    setFilter(NO_ASSIGNED_LANE_FILTER)
    setExpanded(null)
  }

  function toggleGroup(key: string) {
    setExpanded((current) => {
      const next = new Set(current ?? result.groups.map((group) => group.key))
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  if (rows.length === 0) return null

  return (
    <section aria-label="My assigned work">
      <OpsPanel>
      <OpsPanelHeader
        eyebrow="Today · All assigned work"
        title="My assigned work"
        hint={`${result.totals.channelCount} channel${result.totals.channelCount === 1 ? '' : 's'} · ${
          result.totals.profileCount
        } profile${result.totals.profileCount === 1 ? '' : 's'}`}
        action={
          isFiltered ? (
            <button
              type="button"
              onClick={reset}
              className="inline-flex items-center gap-1.5 rounded-lg bg-ops-ink px-3 py-1.5 text-[12px] font-medium text-ops-surface transition-transform active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ops-accent/40"
            >
              <RotateCcw className="size-3.5" aria-hidden />
              Reset · All work
            </button>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-ops-surface px-2.5 py-1 text-[11px] font-medium text-ops-graphite ring-1 ring-ops-line">
              <span className="size-1.5 rounded-full bg-ops-success" aria-hidden />
              All work
            </span>
          )
        }
      />

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <OpsSegmented<AssignedLaneGrouping>
          label="Group assigned work by"
          size="sm"
          value={grouping}
          onChange={setGrouping}
          options={[
            { value: 'channel', label: 'Channel' },
            { value: 'profile', label: 'Profile' },
          ]}
        />
        {result.profiles.length > 1 && (
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter by professional profile">
            <Pill active={!filter.profileId} onClick={() => setFilter((current) => ({ ...current, profileId: null }))}>
              All profiles
            </Pill>
            {result.profiles.map((profile) => (
              <Pill
                key={profile.id}
                active={filter.profileId === profile.id}
                onClick={() => setFilter((current) => ({ ...current, profileId: profile.id }))}
              >
                {profile.name}
              </Pill>
            ))}
          </div>
        )}
        {result.channels.length > 1 && (
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter by channel">
            <Pill active={!filter.channel} onClick={() => setFilter((current) => ({ ...current, channel: null }))}>
              All channels
            </Pill>
            {result.channels.map((channel) => (
              <Pill
                key={channel.id}
                active={filter.channel === channel.id}
                onClick={() => setFilter((current) => ({ ...current, channel: channel.id }))}
              >
                {channel.name}
              </Pill>
            ))}
          </div>
        )}
      </div>

      {result.groups.length === 0 ? (
        <p className="mt-4 rounded-xl bg-ops-surface/60 px-4 py-5 text-[13px] text-ops-graphite ring-1 ring-ops-line">
          No assigned work matches these filters.
        </p>
      ) : (
        <div className="mt-4 space-y-2.5">
          {result.groups.map((group) => {
            const isOpen = expanded ? expanded.has(group.key) : true
            const percent =
              group.assigned > 0 ? Math.min(100, Math.round((group.completed / group.assigned) * 100)) : 0
            return (
              <div key={group.key} className="overflow-hidden rounded-xl ring-1 ring-ops-line">
                <button
                  type="button"
                  onClick={() => toggleGroup(group.key)}
                  aria-expanded={isOpen}
                  className="flex w-full items-center gap-3 bg-ops-surface px-3.5 py-3 text-left transition-colors hover:bg-ops-surface-2/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ops-accent/40"
                >
                  <ChannelBadge
                    channel={grouping === 'channel' ? group.key : group.lanes[0]?.channel}
                    label={group.lanes[0]?.channelName}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-medium text-ops-ink">{group.title}</span>
                    <span className="block truncate text-[11px] text-ops-stone">{group.subtitle}</span>
                  </span>
                  <span className="shrink-0 text-right">
                    <span className="block text-[13px] font-semibold tabular-nums text-ops-ink">
                      {group.completed}
                      <span className="text-ops-stone"> / {group.assigned}</span>
                    </span>
                    <span className="block text-[11px] tabular-nums text-ops-stone">
                      {group.remaining} remaining
                      {group.overCompleted > 0 ? ` · +${group.overCompleted} over` : ''}
                    </span>
                  </span>
                  <ChevronRight
                    className={cn('size-4 shrink-0 text-ops-stone transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]', isOpen && 'rotate-90')}
                    aria-hidden
                  />
                </button>
                {isOpen && (
                  <ul className="divide-y divide-ops-line/70 bg-ops-surface-2/40">
                    {group.lanes.map((lane) => {
                      const lanePercent =
                        lane.assigned > 0 ? Math.min(100, Math.round((lane.completed / lane.assigned) * 100)) : 0
                      return (
                        <li key={`${lane.identityId}:${lane.activityType}`} className="px-3.5 py-3">
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <p className="truncate text-[13px] font-medium text-ops-ink">{lane.label}</p>
                              <p className="truncate text-[11px] text-ops-stone">
                                {grouping === 'channel' ? lane.profileName : lane.channelName}
                              </p>
                            </div>
                            <div className="shrink-0 text-right">
                              <p className="text-[14px] font-semibold tabular-nums text-ops-ink">
                                {lane.completed}
                                <span className="text-ops-stone"> / {lane.assigned}</span>
                              </p>
                              <p className="text-[11px] tabular-nums text-ops-stone">
                                {lane.remaining} remaining
                                {lane.overCompleted > 0 ? ` · +${lane.overCompleted} over` : ''}
                              </p>
                            </div>
                          </div>
                          <div
                            className="mt-2 h-1.5 overflow-hidden rounded-full bg-ops-muted ring-1 ring-ops-line/60"
                            role="progressbar"
                            aria-valuenow={lanePercent}
                            aria-valuemin={0}
                            aria-valuemax={100}
                            aria-label={`${lane.label} completion`}
                          >
                            <div
                              className="h-full rounded-full bg-ops-accent transition-[width] duration-700 ease-[cubic-bezier(0.22,1,0.36,1)]"
                              style={{ width: `${lanePercent}%` }}
                            />
                          </div>
                          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                            <Link
                              href={`/workspace/${lane.identityId}`}
                              className={cn(LANE_ACTION, 'bg-ops-ink text-ops-surface ring-ops-ink')}
                            >
                              Continue work
                              <ChevronRight className="size-3.5" aria-hidden />
                            </Link>
                            <Link
                              href={`/reports/activity?profile=${encodeURIComponent(lane.identityId)}&range=today`}
                              className={cn(LANE_ACTION, 'bg-ops-surface text-ops-graphite ring-ops-line hover:text-ops-ink')}
                            >
                              View records
                            </Link>
                          </div>
                        </li>
                      )
                    })}
                  </ul>
                )}
              </div>
            )
          })}
        </div>
      )}

      {result.shared.length > 0 && (
        <div className="mt-4 rounded-xl ring-1 ring-ops-line">
          <div className="flex items-start justify-between gap-3 bg-ops-surface px-3.5 py-3">
            <div className="min-w-0">
              <p className="text-[13px] font-medium text-ops-ink">Shared team obligations</p>
              <p className="text-[11px] leading-relaxed text-ops-stone">
                Authorized lanes with no personal allocation. They are not counted as your targets.
              </p>
            </div>
            <span className="shrink-0 rounded-full bg-ops-surface-2 px-2 py-0.5 text-[11px] tabular-nums text-ops-graphite ring-1 ring-ops-line">
              {result.shared.length}
            </span>
          </div>
          <ul className="divide-y divide-ops-line/70 bg-ops-surface-2/40">
            {result.shared.map((lane) => (
              <li key={`shared:${lane.identityId}:${lane.activityType}`} className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                <div className="min-w-0">
                  <p className="truncate text-[12px] font-medium text-ops-ink">{lane.label}</p>
                  <p className="truncate text-[10px] text-ops-stone">
                    {lane.channelName} · {lane.reasonLabel}
                  </p>
                </div>
                <span className="shrink-0 text-[11px] tabular-nums text-ops-stone">
                  {lane.completed} / {lane.assigned}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <p className="mt-4 text-[11px] leading-relaxed text-ops-stone">
        {isWorkingDay
          ? 'Each lane is a distinct requirement with its own unit. The overall count is a heterogeneous total of required activities, not a productivity score.'
          : 'Numbers are not due today. Answer anyone who replied.'}
      </p>
      </OpsPanel>
    </section>
  )
}

function Pill({
  active,
  onClick,
  children,
}: {
  active: boolean
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(FILTER_PILL, active ? FILTER_PILL_ACTIVE : FILTER_PILL_IDLE)}
    >
      {children}
    </button>
  )
}
