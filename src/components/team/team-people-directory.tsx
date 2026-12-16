'use client'

/**
 * Team → People directory, profile responsibility map, workload and quality.
 *
 * One canonical read (`loadTeamWorkspace`) feeds every view; the two directory
 * modes share the same rows, filters and sort. Nothing here invents a status:
 * presence comes from check-in + recorded activity, coverage from the coverage
 * engine, workload from personal allocations + the capacity projection, and
 * quality from the `/team/quality` authority.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { ChevronRight, Search } from 'lucide-react'
import { cn } from 'cn'
import {
  OpsActivityChart,
  OpsAvatar,
  OpsBarRow,
  OpsCellGlyph,
  OpsChip,
  OpsDot,
  OpsEmpty,
  OpsMeter,
  OpsPanel,
  OpsPanelHeader,
  OpsSegmented,
  type OpsTone,
} from '@/components/ops/kit'
import { PeopleTable, attentionSummary, workStatusFor, type ProfileCoverage } from '@/components/operations/people-table'
import { channelLabel, normalizeChannel } from '@/lib/profiles/channel'
import { formatRelativeTime } from '@/lib/ui/time'
import type { PeopleRow } from '@/lib/operations/people'
import type { CommandCenterData, CommandChannelProgress } from '@/lib/team/command-center'
import type { TeamQualitySummary } from '@/lib/team/load-command-center'
import type { TeamPeriod } from '@/lib/team/team-period'

type DirectoryView = 'cards' | 'list'

function useDirectoryView(): [DirectoryView, (view: DirectoryView) => void] {
  const [view, setView] = useState<DirectoryView>('cards')
  useEffect(() => {
    const stored = localStorage.getItem('relay-team-people-view')
    if (stored === 'list' || stored === 'cards') setView(stored)
  }, [])
  function change(next: DirectoryView) {
    setView(next)
    try {
      localStorage.setItem('relay-team-people-view', next)
    } catch {
      /* private mode — the preference simply does not persist */
    }
  }
  return [view, change]
}

const AVAILABILITY_TONE: Record<string, OpsTone> = {
  AVAILABLE: 'success',
  ON_LEAVE: 'cobalt',
  UNAVAILABLE: 'cobalt',
  OFFLINE: 'neutral',
  CHECKED_OUT: 'neutral',
}

const CHANNEL_DOT: Record<string, string> = {
  linkedin: 'bg-cobalt',
  direct_apply: 'bg-cobalt',
  easy_apply: 'bg-cobalt',
  upwork: 'bg-status-success',
  email: 'bg-orange',
  other: 'bg-ops-stone',
}

function channelTone(channel: string): string {
  return CHANNEL_DOT[normalizeChannel(channel)] ?? 'bg-ops-stone'
}

const ACTION_LABEL: Record<string, string> = {}

function actionLabel(actionType: string): string {
  return ACTION_LABEL[actionType] ?? actionType.replace(/_/g, ' ').toLowerCase()
}

const TASK_STATUS_LABEL: Record<string, string> = {
  OPEN: 'open',
  IN_PROGRESS: 'in progress',
  WAITING: 'waiting',
}

/** The exact records behind one channel segment: lanes, ledger events, open tasks. */
function SegmentDetail({ segment }: { segment: CommandChannelProgress }) {
  return (
    <div className="mt-2 rounded-lg bg-ops-muted/60 p-2.5 text-[11px] text-ops-graphite ring-1 ring-ops-line">
      <p className="font-medium text-ops-ink">{segment.profileName}</p>
      <p className="mt-0.5">
        {channelLabel(segment.channel)} · {segment.completed} of {segment.target} completed
        {segment.remaining > 0 ? ` · ${segment.remaining} remaining` : ' · complete'}
        {segment.shared ? ' · shared lane' : ' · your allocation'}
      </p>

      {segment.lanes.length > 0 ? (
        <div className="mt-2 space-y-1 border-t border-ops-line/60 pt-2">
          <p className="text-[10px] font-medium uppercase tracking-[0.14em] text-ops-stone">Requirement lanes</p>
          {segment.lanes.map((lane) => (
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
      ) : null}

      {segment.actions.length > 0 ? (
        <div className="mt-2 space-y-1 border-t border-ops-line/60 pt-2">
          <p className="text-[10px] font-medium uppercase tracking-[0.14em] text-ops-stone">
            Recorded work ({segment.actions.length})
          </p>
          <ul className="space-y-0.5">
            {segment.actions.slice(0, 6).map((action) => (
              <li key={action.id} className="flex items-baseline justify-between gap-2">
                <span className="min-w-0 truncate text-ops-ink">{actionLabel(action.actionType)}</span>
                <span className="shrink-0 text-ops-stone">{formatRelativeTime(action.occurredAt, Date.now())}</span>
              </li>
            ))}
            {segment.actions.length > 6 ? (
              <li className="text-ops-stone">+{segment.actions.length - 6} more</li>
            ) : null}
          </ul>
        </div>
      ) : null}

      {segment.tasks.length > 0 ? (
        <div className="mt-2 space-y-1 border-t border-ops-line/60 pt-2">
          <p className="text-[10px] font-medium uppercase tracking-[0.14em] text-ops-stone">
            Open tasks ({segment.tasks.length})
          </p>
          <ul className="space-y-0.5">
            {segment.tasks.slice(0, 5).map((task) => (
              <li key={task.id} className="flex items-baseline justify-between gap-2">
                <span className="min-w-0 truncate text-ops-ink">{task.title}</span>
                <span className={cn('shrink-0', task.overdue ? 'text-ops-danger' : 'text-ops-stone')}>
                  {TASK_STATUS_LABEL[task.status] ?? task.status.toLowerCase()}
                  {task.dueAt ? ` · due ${task.dueAt.slice(0, 10)}` : ''}
                </span>
              </li>
            ))}
            {segment.tasks.length > 5 ? (
              <li className="text-ops-stone">+{segment.tasks.length - 5} more</li>
            ) : null}
          </ul>
        </div>
      ) : null}

      <Link
        href={`/team/profiles/${segment.profileId}`}
        className="mt-2 inline-flex items-center gap-0.5 border-t border-ops-line/60 pt-2 font-medium text-ops-graphite transition-colors hover:text-ops-ink"
      >
        Inspect this channel <ChevronRight className="size-3" aria-hidden />
      </Link>
    </div>
  )
}

/**
 * Per-channel work bar. Each segment is sized by its share of the day's
 * requirement and filled by the employee's own contribution; the legend carries
 * the exact denominator. Selecting a segment reveals that channel's exact work.
 */
function ChannelSegments({
  segments,
  expandedId,
  onToggle,
}: {
  segments: CommandChannelProgress[]
  expandedId: string | null
  onToggle: (identityId: string) => void
}) {
  if (segments.length === 0) return null
  const total = segments.reduce((sum, segment) => sum + Math.max(1, segment.target), 0)
  const expanded = expandedId ? segments.find((segment) => segment.identityId === expandedId) : undefined

  return (
    <div className="mt-2">
      <div className="flex h-2 w-full overflow-hidden rounded-full bg-ops-muted ring-1 ring-ops-line">
        {segments.map((segment) => {
          const share = Math.max(1, segment.target) / total
          const filled = segment.target > 0 ? Math.min(1, segment.completed / segment.target) : 0
          return (
            <button
              key={segment.identityId}
              type="button"
              onClick={() => onToggle(segment.identityId)}
              aria-expanded={expandedId === segment.identityId}
              aria-label={`${channelLabel(segment.channel)} ${segment.completed} of ${segment.target}`}
              title={`${channelLabel(segment.channel)} · ${segment.completed}/${segment.target}`}
              className="relative h-full transition-opacity hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ops-accent/50"
              style={{ width: `${share * 100}%` }}
            >
              <span
                className={cn('absolute inset-y-0 left-0', channelTone(segment.channel))}
                style={{ width: `${filled * 100}%` }}
              />
            </button>
          )
        })}
      </div>
      <div className="mt-1.5 flex flex-wrap gap-x-2.5 gap-y-1">
        {segments.map((segment) => (
          <button
            key={segment.identityId}
            type="button"
            onClick={() => onToggle(segment.identityId)}
            className="inline-flex items-center gap-1 text-[10px] text-ops-graphite transition-colors hover:text-ops-ink"
          >
            <span className={cn('size-1.5 rounded-full', channelTone(segment.channel))} aria-hidden />
            {channelLabel(segment.channel)}{' '}
            <span className="tabular-nums">
              {segment.hasTarget ? `${segment.completed}/${segment.target}` : 'No target'}
            </span>
          </button>
        ))}
      </div>
      {expanded ? <SegmentDetail segment={expanded} /> : null}
    </div>
  )
}

function PeopleCards({
  rows,
  coverageByProfileId,
  renderActions,
  now,
  period,
  progressByRep,
  channelProgressByRep,
}: {
  rows: PeopleRow[]
  coverageByProfileId: Record<string, ProfileCoverage>
  renderActions?: (row: PeopleRow) => ReactNode
  now: number
  period: TeamPeriod
  progressByRep: Record<string, number>
  channelProgressByRep: Record<string, CommandChannelProgress[]>
}) {
  return (
    <ul className="grid grid-cols-1 gap-2.5 md:grid-cols-2 xl:grid-cols-3">
      {rows.map((row) => (
        <PersonCard
          key={row.repId}
          row={row}
          coverageByProfileId={coverageByProfileId}
          renderActions={renderActions}
          now={now}
          period={period}
          progressByRep={progressByRep}
          channelProgress={channelProgressByRep[row.repId] ?? []}
        />
      ))}
    </ul>
  )
}

function PersonCard({
  row,
  coverageByProfileId,
  renderActions,
  now,
  period,
  progressByRep,
  channelProgress,
}: {
  row: PeopleRow
  coverageByProfileId: Record<string, ProfileCoverage>
  renderActions?: (row: PeopleRow) => ReactNode
  now: number
  period: TeamPeriod
  progressByRep: Record<string, number>
  channelProgress: CommandChannelProgress[]
}) {
  const [expandedIdentityId, setExpandedIdentityId] = useState<string | null>(null)
  const [showIdentities, setShowIdentities] = useState(false)
  const status = workStatusFor(row)
  const presenceTone: OpsTone = row.availability
    ? AVAILABILITY_TONE[row.availability] ?? 'neutral'
    : status.tone === 'working'
      ? 'success'
      : status.tone === 'leave'
        ? 'cobalt'
        : 'neutral'
  const attention = attentionSummary(row)
  return (
    <li>
      <div className="group flex h-full flex-col rounded-xl bg-ops-surface p-3 ring-1 ring-ops-line transition-all hover:-translate-y-0.5 hover:ring-ops-ink/25">
              <div className="flex items-start gap-2.5">
                <OpsAvatar name={row.repName} size="md" presence={presenceTone === 'neutral' ? null : presenceTone} />
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-medium leading-tight text-ops-ink">
                    <Link href={`/team/${row.repId}`} className="rounded-sm hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ops-accent/50">
                      {row.repName}
                    </Link>
                  </p>
                  <p className="mt-0.5 text-[11px] leading-tight text-ops-stone">{row.roleLabel}</p>
                </div>
                <OpsChip tone={status.tone === 'working' ? 'success' : status.tone === 'risk' ? 'danger' : status.tone === 'leave' ? 'cobalt' : 'neutral'}>
                  {status.label}
                </OpsChip>
              </div>

              <div className="mt-2.5 flex flex-wrap gap-1">
                {row.responsibilities.length === 0 ? (
                  <OpsChip tone="warning">No profile assigned</OpsChip>
                ) : (
                  row.responsibilities.slice(0, 3).map((person, index) => {
                    const coverage = person.profileId ? coverageByProfileId[person.profileId] : undefined
                    return (
                      <span key={`${person.profileId ?? person.name}-${index}`} className="inline-flex items-center gap-1 rounded-full bg-ops-muted px-2 py-0.5 text-[10px] text-ops-graphite ring-1 ring-ops-line">
                        {person.name}
                        {person.channels.slice(0, 1).map((channel) => (
                          <span key={channel} className="text-ops-stone">{channelLabel(channel)}</span>
                        ))}
                        {coverage ? <OpsDot tone={coverage.tone === 'info' ? 'cobalt' : coverage.tone} /> : null}
                      </span>
                    )
                  })
                )}
                {row.responsibilities.length > 3 ? (
                  <span className="text-[10px] text-ops-stone">+{row.responsibilities.length - 3} more</span>
                ) : null}
              </div>

              <div className="mt-2.5">
                <div className="flex items-baseline justify-between text-[11px]">
                  <span className="text-ops-stone">Today</span>
                  <span className="tabular-nums text-ops-graphite">
                    {row.totalTarget ? `${row.completedToday} / ${row.totalTarget}` : `${row.completedToday} done`}
                  </span>
                </div>
                {channelProgress.length > 0 ? (
                  <ChannelSegments
                    segments={channelProgress}
                    expandedId={expandedIdentityId}
                    onToggle={(identityId) =>
                      setExpandedIdentityId((current) => (current === identityId ? null : identityId))
                    }
                  />
                ) : (
                  <OpsMeter
                    className="mt-1"
                    value={row.completedToday}
                    max={row.totalTarget || Math.max(1, row.completedToday)}
                    tone={row.totalTarget ? (row.completedToday >= row.totalTarget ? 'success' : row.completedToday > 0 ? 'accent' : 'neutral') : 'cobalt'}
                    label={`${row.repName} today`}
                  />
                )}
                {period.start !== period.end ? (
                  <p className="mt-1.5 text-[11px] text-ops-stone">
                    <span className="text-ops-graphite">{period.label}:</span>{' '}
                    <span className="font-medium tabular-nums text-ops-ink">{progressByRep[row.repId] ?? 0}</span> completed
                  </p>
                ) : null}
                {channelProgress.length > 0 ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setShowIdentities((current) => !current)}
                      aria-expanded={showIdentities}
                      className="mt-1.5 inline-flex items-center gap-1 text-[10px] font-medium uppercase tracking-[0.14em] text-ops-stone transition-colors hover:text-ops-ink"
                    >
                      {showIdentities
                        ? 'Hide identities'
                        : `${channelProgress.length} identit${channelProgress.length === 1 ? 'y' : 'ies'}`}
                      <ChevronRight
                        className={cn('size-3 transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]', showIdentities && 'rotate-90')}
                        aria-hidden
                      />
                    </button>
                    {showIdentities ? (
                      <ul className="mt-1 space-y-0.5 border-t border-ops-line/60 pt-1.5">
                        {channelProgress.map((segment) => (
                          <li key={segment.identityId}>
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedIdentityId((current) =>
                                  current === segment.identityId ? null : segment.identityId,
                                )
                              }
                              aria-expanded={expandedIdentityId === segment.identityId}
                              className="flex w-full items-baseline justify-between gap-2 rounded px-0.5 py-0.5 text-left text-[10px] text-ops-graphite transition-colors hover:text-ops-ink"
                            >
                              <span className="min-w-0 truncate">
                                {segment.profileName} · {channelLabel(segment.channel)}
                              </span>
                              <span className="shrink-0 tabular-nums">
                                {segment.hasTarget ? `${segment.completed}/${segment.target}` : 'No target'}
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </>
                ) : null}
              </div>

              <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-ops-stone">
                <span className="inline-flex items-center gap-1.5">
                  <OpsDot tone={presenceTone} />
                  {row.lastActivityAt ? `Active ${formatRelativeTime(row.lastActivityAt, now)}` : 'No recorded activity'}
                </span>
                <span className="text-ops-line">·</span>
                <span>{row.checkInAt ? `Checked in ${formatRelativeTime(row.checkInAt, now)}` : 'Not checked in'}</span>
              </div>
              {row.currentWork ? (
                <p className="mt-1 truncate text-[11px] text-ops-graphite">
                  <span className="text-ops-stone">Working:</span> {row.currentWork}
                </p>
              ) : null}

              <div className="mt-auto flex items-center justify-between gap-2 pt-2.5">
                {attention.length > 0 ? (
                  <span className="flex flex-wrap gap-1">
                    {attention.map((item) => (
                      <OpsChip key={item.label} tone={item.danger ? 'danger' : 'warning'}>
                        {item.label}
                      </OpsChip>
                    ))}
                  </span>
                ) : (
                  <span className="text-[11px] text-ops-stone">On track</span>
                )}
                {renderActions ? renderActions(row) : (
                  <span className="inline-flex shrink-0 items-center gap-0.5 text-[11px] font-medium text-ops-graphite transition-colors group-hover:text-ops-ink">
                    Manage <ChevronRight className="size-3" aria-hidden />
                  </span>
                )}
              </div>
      </div>
    </li>
  )
}

export function PeopleDirectory({
  rows,
  businessDate,
  coverageByProfileId,
  period,
  progressByRep,
  channelProgressByRep,
  renderActions,
}: {
  rows: PeopleRow[]
  businessDate: string
  coverageByProfileId: Record<string, ProfileCoverage>
  period: TeamPeriod
  progressByRep: Record<string, number>
  channelProgressByRep?: Record<string, CommandChannelProgress[]>
  renderActions?: (row: PeopleRow) => ReactNode
}) {
  const [view, setView] = useDirectoryView()
  const [query, setQuery] = useState('')
  const [roleFilter, setRoleFilter] = useState('all')

  const roles = useMemo(() => [...new Set(rows.map((row) => row.roleLabel))].sort(), [rows])
  const now = Date.now()
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return rows.filter((row) => {
      if (roleFilter !== 'all' && row.roleLabel !== roleFilter) return false
      if (!q) return true
      const haystack = [row.repName, row.roleLabel, ...row.profiles, ...row.responsibilities.flatMap((r) => r.channels)].join(' ').toLowerCase()
      return haystack.includes(q)
    })
  }, [rows, query, roleFilter])

  return (
    <OpsPanel>
      <OpsPanelHeader
        eyebrow="People"
        title="Member directory"
        hint={`${filtered.length} of ${rows.length} people · presence, coverage and workload in one view`}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <label className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ops-stone" aria-hidden />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search people or profiles…"
                aria-label="Search people"
                className="h-9 w-48 rounded-lg bg-ops-surface pl-8 pr-3 text-[13px] text-ops-ink ring-1 ring-ops-line placeholder:text-ops-stone"
              />
            </label>
            <label className="inline-flex items-center gap-1.5 text-[11px] text-ops-stone">
              Role
              <select
                value={roleFilter}
                onChange={(event) => setRoleFilter(event.target.value)}
                className="h-8 rounded-lg bg-ops-surface px-2 text-[12px] text-ops-ink ring-1 ring-ops-line"
              >
                <option value="all">All roles</option>
                {roles.map((role) => <option key={role} value={role}>{role}</option>)}
              </select>
            </label>
            <OpsSegmented
              size="sm"
              label="Directory view"
              value={view}
              onChange={setView}
              options={[
                { value: 'cards', label: 'Visual' },
                { value: 'list', label: 'Compact' },
              ]}
            />
          </div>
        }
      />
      <div className="mt-4">
        {filtered.length === 0 ? (
          <OpsEmpty title="No one matches" body="Clear the search or choose a different role." />
        ) : view === 'cards' ? (
          <PeopleCards
            rows={filtered}
            coverageByProfileId={coverageByProfileId}
            renderActions={renderActions}
            now={now}
            period={period}
            progressByRep={progressByRep}
            channelProgressByRep={channelProgressByRep ?? {}}
          />
        ) : (
          <PeopleTable rows={filtered} businessDate={businessDate} coverageByProfileId={coverageByProfileId} renderActions={renderActions} />
        )}
      </div>
    </OpsPanel>
  )
}

// ── Profile responsibility map ───────────────────────────────────────────────

export function ProfileCoverageMap({
  data,
  onManage,
}: {
  data: CommandCenterData
  onManage?: () => void
}) {
  const people = data.directory.rows
  const profiles = data.coverage.profiles
  const uncovered = profiles.filter((profile) => profile.status === 'UNCOVERED' || profile.status === 'AT_RISK')
  const covered = profiles.filter((profile) => profile.status !== 'UNCOVERED' && profile.status !== 'AT_RISK')
  const pending = data.profiles.filter((profile) => profile.pendingAcknowledgementRepIds.length > 0)

  if (profiles.length === 0) {
    return (
      <OpsPanel>
        <OpsPanelHeader eyebrow="Coverage" title="Profile responsibility" />
        <div className="mt-4">
          <OpsEmpty title="No coverage plan" body="Profiles and their operators will appear here once the coverage plan is configured." />
        </div>
      </OpsPanel>
    )
  }

  return (
    <OpsPanel>
      <OpsPanelHeader
        eyebrow="Coverage"
        title="Who operates each profile"
        hint={`Current state · ${data.businessDate} · ${covered.length} covered · ${uncovered.length} need attention`}
        action={
          onManage ? (
            <button
              type="button"
              onClick={onManage}
              className="inline-flex items-center gap-1 text-[12px] font-medium text-ops-graphite transition-colors hover:text-ops-ink"
            >
              Manage profiles <ChevronRight className="size-3.5" aria-hidden />
            </button>
          ) : undefined
        }
      />
      {pending.length > 0 ? (
        <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl bg-ops-warning/10 px-3 py-2.5 text-[12px] text-ops-ink ring-1 ring-ops-warning/25">
          <OpsChip tone="warning">Pending acknowledgement</OpsChip>
          {pending.map((profile) => (
            <Link key={profile.profileId} href={`/team/profiles/${profile.profileId}`} className="text-ops-graphite transition-colors hover:text-ops-ink">
              {profile.profileName} · {profile.pendingAcknowledgementRepIds.length}
            </Link>
          ))}
        </div>
      ) : null}
      {/* Mobile: a stacked responsibility list. The full matrix needs room, so
          it is only rendered from the md breakpoint up. */}
      <div className="mt-4 space-y-1.5 md:hidden">
        {profiles.map((profile) => (
          <Link
            key={profile.profileId}
            href={`/team/profiles/${profile.profileId}`}
            className="flex items-center justify-between gap-3 rounded-lg bg-ops-surface px-3 py-2 ring-1 ring-ops-line"
          >
            <span className="min-w-0">
              <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-ops-ink">
                {profile.name}
                <OpsDot tone={profile.status === 'UNCOVERED' ? 'danger' : profile.status === 'AT_RISK' ? 'warning' : profile.status === 'BACKUP_ACTIVE' ? 'cobalt' : 'success'} />
              </span>
              <span className="block text-[10px] text-ops-stone">
                {profile.channels[0] ? channelLabel(profile.channels[0]) : 'No channel'} ·{' '}
                {profile.status === 'UNCOVERED' ? 'uncovered' : profile.status === 'AT_RISK' ? 'at risk' : profile.status === 'BACKUP_ACTIVE' ? 'backup active' : 'covered'}
              </span>
            </span>
            <span className="flex shrink-0 items-center gap-0.5">
              {people.map((person) => (
                <span key={person.repId} title={person.repName}>
                  <OpsCellGlyph
                    repId={person.repId}
                    profile={{
                      primaryRepId: profile.primaryRepId,
                      backupRepIds: profile.backups.map((backup) => backup.repId),
                      operatorRepIds: profile.activeOperators.map((operator) => operator.repId),
                    }}
                  />
                </span>
              ))}
            </span>
          </Link>
        ))}
      </div>
      <div className="mt-4 hidden overflow-x-auto md:block">
        <table className="w-full min-w-[640px] border-collapse">
          <caption className="sr-only">Profile responsibility by person</caption>
          <thead>
            <tr className="border-b border-ops-line text-left">
              <th scope="col" className="py-2 pr-3 text-[11px] font-medium text-ops-stone">Profile</th>
              {people.map((person) => (
                <th key={person.repId} scope="col" className="px-1 py-2 text-center">
                  <Link
                    href={`/team/${person.repId}`}
                    className="inline-flex flex-col items-center gap-1 rounded-md px-1 py-0.5 text-[10px] font-medium text-ops-graphite transition-colors hover:text-ops-ink"
                  >
                    <OpsAvatar name={person.repName} size="xs" />
                    <span className="max-w-[64px] truncate">{person.repName.split(' ')[0]}</span>
                  </Link>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {uncovered.map((profile) => (
              <tr key={profile.profileId} className="border-b border-ops-line/60 last:border-0">
                <th scope="row" className="py-2 pr-3 text-left font-normal">
                  <Link href={`/team/profiles/${profile.profileId}`} className="group inline-flex items-center gap-1.5 text-[12px] font-medium text-ops-ink hover:underline">
                    {profile.name}
                    <OpsDot tone={profile.status === 'UNCOVERED' ? 'danger' : 'warning'} />
                  </Link>
                  <span className="block text-[10px] text-ops-stone">
                    {profile.channels[0] ? channelLabel(profile.channels[0]) : 'No channel'} ·{' '}
                    {profile.status === 'UNCOVERED' ? 'uncovered' : 'at risk'}
                  </span>
                </th>
                {people.map((person) => (
                  <td key={person.repId} className="px-1 py-2 text-center">
                    <OpsCellGlyph
                      repId={person.repId}
                      profile={{
                        primaryRepId: profile.primaryRepId,
                        backupRepIds: profile.backups.map((backup) => backup.repId),
                        operatorRepIds: profile.activeOperators.map((operator) => operator.repId),
                      }}
                    />
                  </td>
                ))}
              </tr>
            ))}
            {covered.map((profile) => (
              <tr key={profile.profileId} className="border-b border-ops-line/60 last:border-0">
                <th scope="row" className="py-2 pr-3 text-left font-normal">
                  <Link href={`/team/profiles/${profile.profileId}`} className="group inline-flex items-center gap-1.5 text-[12px] font-medium text-ops-ink hover:underline">
                    {profile.name}
                    <OpsDot tone={profile.status === 'BACKUP_ACTIVE' ? 'cobalt' : 'success'} />
                  </Link>
                  <span className="block text-[10px] text-ops-stone">
                    {profile.channels[0] ? channelLabel(profile.channels[0]) : 'No channel'} ·{' '}
                    {profile.status === 'BACKUP_ACTIVE' ? 'backup active' : 'covered'}
                  </span>
                </th>
                {people.map((person) => (
                  <td key={person.repId} className="px-1 py-2 text-center">
                    <OpsCellGlyph
                      repId={person.repId}
                      profile={{
                        primaryRepId: profile.primaryRepId,
                        backupRepIds: profile.backups.map((backup) => backup.repId),
                        operatorRepIds: profile.activeOperators.map((operator) => operator.repId),
                      }}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-ops-line/70 pt-3 text-[10px] text-ops-stone">
        <span className="inline-flex items-center gap-1.5"><span className="flex size-4 items-center justify-center rounded-full bg-ops-accent/15 text-[8px] font-bold text-ops-accent-ink ring-1 ring-ops-accent/25">P</span> Primary</span>
        <span className="inline-flex items-center gap-1.5"><span className="flex size-4 items-center justify-center rounded-full bg-ops-cobalt/10 text-[8px] font-bold text-ops-cobalt ring-1 ring-ops-cobalt/25">B</span> Backup</span>
        <span className="inline-flex items-center gap-1.5"><span className="size-1.5 rounded-full bg-ops-success" /> Operator</span>
        <span className="inline-flex items-center gap-1.5"><OpsDot tone="danger" /> Uncovered</span>
        <span className="inline-flex items-center gap-1.5"><OpsDot tone="warning" /> At risk</span>
      </div>
    </OpsPanel>
  )
}

// ── Workload ─────────────────────────────────────────────────────────────────

function commercialHint(commercial: { wins: number; collected: number; currency: string } | null): string {
  if (!commercial || commercial.wins === 0) return ''
  const collected = commercial.collected
    ? ` · ${commercial.currency} ${Math.round(commercial.collected).toLocaleString()} collected`
    : ''
  return ` · ${commercial.wins} contract${commercial.wins === 1 ? '' : 's'}${collected}`
}

export function WorkloadComparison({
  data,
  period,
  progressByRep,
  commercialByRep = {},
}: {
  data: CommandCenterData
  period: TeamPeriod
  progressByRep: Record<string, number>
  /** Canonical contract contribution per rep, from `client_contracts`. */
  commercialByRep?: Record<string, { wins: number; agreed: number; collected: number; currency: string }>
}) {
  const rows = useMemo(() => {
    const rangeCompleted = period.start !== period.end
    return data.directory.rows
      .map((row) => {
        const assignments = data.matrix.find((entry) => entry.repId === row.repId)?.assignments ?? []
        const allocation = assignments.reduce((sum, item) => sum + (item.allocation ?? 0), 0)
        const contribution = assignments.reduce((sum, item) => sum + item.contribution, 0)
        const capacity = row.capacity ?? null
        const completed = rangeCompleted ? (progressByRep[row.repId] ?? 0) : row.completedToday
        return {
          repId: row.repId,
          repName: row.repName,
          roleLabel: row.roleLabel,
          completed,
          contribution,
          allocation,
          remaining: Math.max(0, allocation - contribution),
          overdue: row.overdueTasks,
          capacityUnits: capacity?.expectedUnits ?? null,
          configured: capacity?.configured ?? false,
          availableMinutes: capacity?.availableMinutes ?? null,
          commercial: commercialByRep[row.repId] ?? null,
        }
      })
      .sort((a, b) => b.completed - a.completed || a.repName.localeCompare(b.repName))
  }, [data.directory.rows, data.matrix, period.start, period.end, progressByRep, commercialByRep])

  const max = Math.max(1, ...rows.flatMap((row) => [row.completed, row.allocation, row.capacityUnits ?? 0]))

  return (
    <OpsPanel>
      <OpsPanelHeader
        eyebrow="Workload"
        title="Workload comparison"
        hint={`${period.label} completed activity versus personal allocations · the tick is the allocation, not a target`}
      />
      {rows.length === 0 ? (
        <div className="mt-4">
          <OpsEmpty title="No people yet" body="Add people to compare their workload." />
        </div>
      ) : (
        <>
          <ul className="mt-3 space-y-0.5">
            {rows.map((row) => (
              <li key={row.repId}>
                <OpsBarRow
                  href={`/team/${row.repId}?tab=work`}
                  label={row.repName}
                  value={row.completed}
                  max={max}
                  allocation={row.allocation > 0 ? row.allocation : null}
                  tone={row.overdue > 0 ? 'danger' : row.completed > 0 ? 'accent' : 'neutral'}
                  valueLabel={`${row.completed} done`}
                  hint={
                    (row.allocation > 0
                      ? `${row.remaining} left · alloc ${row.allocation}`
                      : row.configured
                        ? `capacity ${row.capacityUnits ?? '—'}`
                        : 'no allocation') + commercialHint(row.commercial)
                  }
                />
              </li>
            ))}
          </ul>
          <p className="mt-3 border-t border-ops-line/70 pt-3 text-[11px] text-ops-stone">
            Estimated workload is not measured working time. Organization requirements are separate from these personal
            allocations and are never summed with them.
          </p>
        </>
      )}
    </OpsPanel>
  )
}

// ── Quality ──────────────────────────────────────────────────────────────────

export function QualityPanel({ quality }: { quality: TeamQualitySummary | null }) {
  const weekly = useMemo(() => {
    if (!quality) return []
    return quality.weekly.map((point) => ({
      label: point.week.slice(5),
      flagged: point.flagged,
      reviewed: point.reviewed,
    }))
  }, [quality])

  return (
    <OpsPanel>
      <OpsPanelHeader
        eyebrow="Quality"
        title="Message quality"
        hint="Canonical review authority · no invented quality score"
        action={
          <Link href="/team/quality" className="inline-flex items-center gap-1 text-[12px] font-medium text-ops-graphite transition-colors hover:text-ops-ink">
            Review messages <ChevronRight className="size-3.5" aria-hidden />
          </Link>
        }
      />
      {!quality ? (
        <div className="mt-4">
          <OpsEmpty title="Quality review unavailable" body="The message-quality authority could not be loaded. Nothing is shown as zero." />
        </div>
      ) : (
        <>
          <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {[
              { label: 'Open flags', value: quality.openFlags, tone: quality.openFlags > 0 ? 'danger' as OpsTone : 'neutral' as OpsTone },
              { label: 'Reviewed decisions', value: quality.reviewedCount, tone: 'success' as OpsTone },
              { label: 'Reviewable messages', value: quality.total, tone: 'neutral' as OpsTone },
              {
                label: 'Latest reviewed',
                value: quality.reviewedCoveragePct === null ? '—' : `${quality.reviewedCoveragePct}%`,
                tone: 'cobalt' as OpsTone,
              },
            ].map((item) => (
              <div key={item.label} className="rounded-xl bg-ops-surface px-3 py-2.5 ring-1 ring-ops-line">
                <p className="text-[11px] text-ops-stone">{item.label}</p>
                <p className={cn('mt-1 text-[18px] font-medium leading-none tabular-nums', item.tone === 'danger' ? 'text-ops-danger' : item.tone === 'success' ? 'text-ops-success' : item.tone === 'cobalt' ? 'text-ops-cobalt' : 'text-ops-ink')}>
                  {item.value}
                </p>
              </div>
            ))}
          </div>

          <div className="mt-4">
            <OpsActivityChart
              data={weekly}
              series={[
                { key: 'flagged', name: 'Flagged', color: 'var(--ops-warning)' },
                { key: 'reviewed', name: 'Reviewed', color: 'var(--ops-success)' },
              ]}
              height={140}
              yLabel="Messages"
              empty="No reviewed messages yet — flags and review decisions will appear here."
            />
          </div>

          {quality.rows.length > 0 ? (
            <ul className="mt-3 space-y-1.5">
              {quality.rows.map((row) => (
                <li key={row.id}>
                  <Link
                    href={row.href}
                    className="flex items-center gap-2.5 rounded-lg px-2 py-1.5 transition-colors hover:bg-ops-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ops-accent/40"
                  >
                    <OpsAvatar name={row.repName ?? 'System'} size="xs" />
                    <span className="min-w-0 flex-1 truncate text-[12px] text-ops-graphite">
                      <span className="font-medium text-ops-ink">{row.repName ?? 'System'}</span> · {row.company}
                    </span>
                    {row.flagged ? <OpsChip tone="warning">Flagged</OpsChip> : row.reviewed ? <OpsChip tone="success">Reviewed</OpsChip> : <OpsChip>Unreviewed</OpsChip>}
                  </Link>
                </li>
              ))}
            </ul>
          ) : null}
          <p className="mt-3 text-[11px] text-ops-stone">
            “Latest reviewed” is the share of the 30 most recent messages carrying a review decision; it is not a score.
          </p>
        </>
      )}
    </OpsPanel>
  )
}
