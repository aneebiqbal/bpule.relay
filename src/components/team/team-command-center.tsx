'use client'

/**
 * Team Reps roster — the default /team experience for managers.
 *
 * Leads with one row per rep (workload table). Supporting command-center
 * panels stay available but sit below the roster. Figures come from
 * `loadTeamCommandCenter`; this component filters and renders only.
 */
import { useMemo, useState } from 'react'
import Link from 'next/link'
import { cn } from 'cn'
import { PageHeader } from '@/components/ui/page-header'
import { V4Panel, V4PanelHeader, V4StatStrip, V4Chip, V4Empty } from '@/components/v4/primitives'
import { TimelineTable, InlineError } from '@/components/operations/ops-primitives'
import { ChannelBadge } from '@/components/ui/channel-badge'
import { labelForAvailability, type AvailabilityState } from '@/lib/coverage/engine'
import type { CommandCenterData, CommandMatrixRow } from '@/lib/team/command-center'
import { COMMAND_ACTION_LIMIT } from '@/lib/team/command-center'
import { AssignmentDrawer } from './assignment-drawer'
import { channelLabel } from '@/lib/profiles/channel'
import { SetupAssistant } from './setup-assistant'
import { TeamWorkloadTable } from './team-workload-table'

const CHANNEL_OPTIONS = ['linkedin', 'direct_apply', 'easy_apply', 'upwork', 'email', 'other']

export function TeamCommandCenter({
  data,
  reps,
  profiles,
  identities,
  canManage,
  canManageTargets,
}: {
  data: CommandCenterData
  reps: Array<{ id: string; name: string }>
  profiles: Array<{ id: string; name: string }>
  identities: Array<{ id: string; profileId: string; channel: string; name: string }>
  canManage: boolean
  canManageTargets: boolean
}) {
  const [query, setQuery] = useState('')
  const [channel, setChannel] = useState('')
  const [role, setRole] = useState('')
  const [assignOpen, setAssignOpen] = useState(false)
  const [setupOpen, setSetupOpen] = useState(false)
  const [respView, setRespView] = useState<'operators' | 'profiles'>('operators')

  const matrix = useMemo(() => {
    const q = query.trim().toLowerCase()
    return data.matrix
      .map((row) => ({
        ...row,
        assignments: row.assignments.filter((assignment) => {
          if (channel && !assignment.channels.includes(channel)) return false
          if (role && assignment.role !== role) return false
          if (q && !`${row.repName} ${assignment.profileName}`.toLowerCase().includes(q)) return false
          return true
        }),
      }))
      .filter((row) => row.assignments.length > 0)
      .sort((a, b) => b.assignments.length - a.assignments.length || a.repName.localeCompare(b.repName))
  }, [data.matrix, query, channel, role])

  const targets = useMemo(() => {
    const q = query.trim().toLowerCase()
    return data.targets.filter((row) => {
      if (channel && row.channel !== channel) return false
      if (q && !`${row.profileName} ${row.identityName}`.toLowerCase().includes(q)) return false
      return true
    })
  }, [data.targets, query, channel])

  const summary = data.summary
  const visibleActions = data.actions.slice(0, COMMAND_ACTION_LIMIT)
  const uncoveredProfiles = useMemo(
    () => data.coverage.profiles.filter((profile) => profile.status !== 'COVERED'),
    [data.coverage.profiles],
  )
  const capacityByRep = useMemo(
    () => new Map((data.directory.rows ?? []).map((row) => [row.repId, row.capacity ?? null])),
    [data.directory.rows],
  )
  const coverageQuiet =
    data.coverage.requiresApproval.length === 0 && uncoveredProfiles.length === 0

  const headerDescription = data.isWorkingDay
    ? `${data.businessDate} · ${data.timezone} · ${summary.people} reps · ${summary.coverage.COVERED} of ${data.coverage.totalProfiles} profiles covered`
    : `${data.businessDate} · Not a working day · ${data.timezone}`

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Team"
        title="Reps"
        description={headerDescription}
        action={
          canManage ? (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setAssignOpen(true)}
                className="rounded-lg bg-solid px-3 py-2 text-[13px] font-medium text-on-solid transition-transform active:scale-[0.98]"
              >
                Assign people
              </button>
              {canManageTargets ? (
                <Link
                  href="/admin/targets"
                  className="rounded-lg border border-line bg-bone px-3 py-2 text-[13px] font-medium text-ink transition-colors hover:bg-bone-raised"
                >
                  Work Setup
                </Link>
              ) : null}
              <button
                type="button"
                onClick={() => setSetupOpen(true)}
                className="rounded-lg border border-line bg-bone px-3 py-2 text-[13px] font-medium text-ink transition-colors hover:bg-bone-raised"
              >
                Setup assistant
              </button>
            </div>
          ) : undefined
        }
      />

      <V4StatStrip
        label="Team summary"
        items={[
          { key: 'working', label: 'Working', value: summary.working, hint: `${summary.behind} behind`, href: '/team' },
          { key: 'unassigned', label: 'Unassigned profiles', value: summary.unassignedProfiles, tone: summary.unassignedProfiles ? 'warning' : 'neutral', href: '/team/profiles?view=unassigned' },
          { key: 'acknowledgement', label: 'Needs acknowledgement', value: summary.unacknowledged, tone: summary.unacknowledged ? 'warning' : 'neutral', href: '/team/profiles' },
          { key: 'replies', label: 'Replies waiting', value: summary.repliesWaiting, tone: summary.repliesWaiting ? 'warning' : 'neutral', href: '/chats?view=waiting_me' },
          { key: 'overdue', label: 'Overdue tasks', value: summary.overdueTasks, tone: summary.overdueTasks ? 'danger' : 'neutral', href: '/tasks?view=overdue&scope=team' },
          { key: 'target', label: 'Target today', value: `${summary.completed} / ${summary.target}`, hint: `${summary.remaining} remaining`, href: canManageTargets ? '/admin/targets' : '/team/performance?view=targets' },
          { key: 'coverage', label: 'Coverage at risk', value: summary.coverage.AT_RISK + summary.coverage.UNCOVERED, tone: summary.coverage.AT_RISK + summary.coverage.UNCOVERED ? 'danger' : 'neutral', href: '/team' },
        ]}
      />

      <V4Panel>
        <V4PanelHeader
          eyebrow="Roster"
          title="Rep roster"
          hint="One row per rep — click a row to open their workspace. Sort and group without changing totals."
        />
        <div className="mt-3">
          <TeamWorkloadTable
            rows={data.directory.rows ?? []}
            canManage={canManage}
            businessDate={data.businessDate}
            org={{ required: summary.target, completed: summary.completed }}
          />
        </div>
      </V4Panel>

      {data.actions.length > 0 ? (
        <V4Panel>
          <V4PanelHeader
            eyebrow="Attention"
            title="Action queue"
            hint="Ranked by urgency — coverage first, then assignments, acknowledgements, targets and overdue work."
            action={<span className="text-[12px] text-stone">{data.actions.length} open</span>}
          />
          <div className="mt-3">
            <ul className="divide-y divide-line/70">
              {visibleActions.map((action) => (
                <li key={action.id}>
                  <Link href={action.href} className="flex items-center justify-between gap-3 py-2.5 text-[13px] transition-colors hover:bg-bone">
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="truncate font-medium text-ink">{action.title}</span>
                      <span className="truncate text-graphite">· {action.detail}</span>
                    </span>
                    <V4Chip tone={action.severity === 'critical' ? 'danger' : 'warning'}>
                      {action.severity === 'critical' ? 'Critical' : 'Attention'}
                    </V4Chip>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </V4Panel>
      ) : null}

      {!coverageQuiet ? (
        <V4Panel>
          <V4PanelHeader eyebrow="Coverage" title="Coverage exceptions" hint="Only profiles that need a decision." />
          <div className="mt-3">
            <ul className="divide-y divide-line/70">
              {data.coverage.requiresApproval.map((item) => (
                <li key={`approval:${item.profileId}:${item.kind}`}>
                  <Link href={`/team/profiles/${item.profileId}`} className="flex items-center justify-between gap-3 py-2.5 text-[13px] transition-colors hover:bg-bone">
                    <span className="min-w-0">
                      <span className="font-medium text-ink">{item.profileName}</span>
                      <span className="text-graphite">
                        {' · '}
                        {item.kind === 'RESTORE_PRIMARY'
                          ? `Restore ${item.toRepName}`
                          : `Cover ${item.fromRepName} → ${item.toRepName}`}
                        {' · '}
                        {item.reason}
                      </span>
                    </span>
                    <V4Chip tone={item.kind === 'RESTORE_PRIMARY' ? 'info' : 'danger'}>
                      {item.kind === 'RESTORE_PRIMARY' ? 'Restore' : 'Critical'}
                    </V4Chip>
                  </Link>
                </li>
              ))}
              {uncoveredProfiles.map((profile) => (
                <li key={profile.profileId}>
                  <Link href={`/team/profiles/${profile.profileId}`} className="flex items-center justify-between gap-3 py-2.5 text-[13px] transition-colors hover:bg-bone">
                    <span className="min-w-0">
                      <span className="font-medium text-ink">{profile.name}</span>
                      <span className="text-graphite"> · {profile.status === 'UNCOVERED' ? 'uncovered' : profile.status === 'AT_RISK' ? 'at risk' : 'backup active'}</span>
                    </span>
                    <V4Chip tone={profile.status === 'UNCOVERED' ? 'danger' : 'warning'}>
                      {profile.status === 'UNCOVERED' ? 'Critical' : 'Attention'}
                    </V4Chip>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </V4Panel>
      ) : (
        <p className="text-[12px] text-stone">Coverage healthy — every profile has an available operator.</p>
      )}

      <details className="group rounded-xl border border-line/70 bg-bone">
        <summary className="cursor-pointer list-none px-4 py-3 text-[13px] font-medium text-ink marker:content-none [&::-webkit-details-marker]:hidden">
          Responsibilities
          <span className="ml-2 text-[12px] font-normal text-stone">profile and channel ownership by operator</span>
        </summary>
        <div className="border-t border-line/70 px-4 pb-4 pt-3">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search people or profiles…"
              aria-label="Search responsibilities"
              className="h-9 min-w-52 flex-1 rounded-lg border border-line bg-bone px-3 text-[13px] text-ink placeholder:text-stone sm:flex-none"
            />
            <select
              value={channel}
              onChange={(event) => setChannel(event.target.value)}
              aria-label="Channel filter"
              className="h-9 rounded-lg border border-line bg-bone px-2 text-[13px] text-ink"
            >
              <option value="">All channels</option>
              {CHANNEL_OPTIONS.map((option) => <option key={option} value={option}>{channelLabel(option)}</option>)}
            </select>
            <select
              value={role}
              onChange={(event) => setRole(event.target.value)}
              aria-label="Role filter"
              className="h-9 rounded-lg border border-line bg-bone px-2 text-[13px] text-ink"
            >
              <option value="">All roles</option>
              <option value="PRIMARY">Primary</option>
              <option value="OPERATOR">Operator</option>
              <option value="BACKUP">Backup</option>
            </select>
            <div className="flex rounded-lg border border-line bg-bone-raised p-0.5">
              {(['operators', 'profiles'] as const).map((option) => (
                <button
                  key={option}
                  type="button"
                  aria-pressed={respView === option}
                  onClick={() => setRespView(option)}
                  className={cn(
                    'rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors',
                    respView === option ? 'bg-bone text-ink shadow-sm' : 'text-graphite hover:text-ink',
                  )}
                >
                  {option === 'operators' ? 'By operator' : 'By profile'}
                </button>
              ))}
            </div>
          </div>
          {matrix.length === 0 ? (
            <V4Empty title="No assignments in view" body="Adjust the filters or assign people to a profile." />
          ) : respView === 'operators' ? (
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
              {matrix.map((row) => (
                <div key={row.repId} className="rounded-xl border border-line/70 bg-bone-raised p-3">
                  <div className="flex items-center justify-between gap-2">
                    <Link href={`/team/${row.repId}`} className="truncate text-[13px] font-medium text-ink hover:underline">
                      {row.repName}
                    </Link>
                    <span className="text-[11px] text-stone">{row.roleLabel}</span>
                    {row.availability && row.availability !== 'AVAILABLE' && row.availability !== 'WORKING' ? (
                      <V4Chip tone={row.availability === 'CHECKED_OUT' ? 'neutral' : 'warning'}>
                        {labelForAvailability(row.availability as AvailabilityState)}
                      </V4Chip>
                    ) : null}
                    <span className="text-[11px] text-stone">
                      {capacityByRep.get(row.repId)?.configured
                        ? ` · ${capacityByRep.get(row.repId)?.utilizationPct}%`
                        : ' · capacity n/c'}
                    </span>
                  </div>
                  <ul className="mt-2 space-y-1.5">
                    {row.assignments.map((assignment) => (
                      <li key={`${assignment.profileId}:${assignment.role}`} className="flex items-center justify-between gap-2 rounded-lg bg-bone px-2.5 py-1.5 ring-1 ring-line/70">
                        <span className="min-w-0">
                          <Link href={`/team/profiles/${assignment.profileId}`} className="truncate text-[12px] font-medium text-ink hover:underline">
                            {assignment.profileName}
                          </Link>
                          <span className="mt-0.5 flex flex-wrap gap-1">
                            {assignment.channels.length > 0
                              ? assignment.channels.map((ch) => <ChannelBadge key={ch} channel={ch} />)
                              : <span className="text-[10px] text-stone">—</span>}
                          </span>
                        </span>
                        <span className="flex shrink-0 items-center gap-2">
                          <V4Chip tone={assignment.role === 'PRIMARY' ? 'info' : 'neutral'}>
                            {assignment.role === 'PRIMARY' ? 'Primary' : assignment.role === 'OPERATOR' ? 'Operator' : 'Backup'}
                          </V4Chip>
                          <span className="text-[11px] tabular-nums text-graphite">
                            {assignment.contribution}
                            {assignment.allocation ? <span className="text-stone"> / {assignment.allocation}</span> : null}
                          </span>
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          ) : (
            <div className="contain-layout overflow-x-auto">
              <table className="w-full min-w-[720px] text-left">
                <thead>
                  <tr className="border-b border-line text-[10px] uppercase tracking-[0.12em] text-stone">
                    <th className="py-2 pr-3 font-medium">Person</th>
                    <th className="py-2 pr-3 font-medium">Profile</th>
                    <th className="py-2 pr-3 font-medium">Channels</th>
                    <th className="py-2 pr-3 font-medium">Role</th>
                    <th className="py-2 pr-3 text-right font-medium">Today</th>
                    <th className="py-2 text-right font-medium">Target</th>
                  </tr>
                </thead>
                <tbody>
                  {matrix.map((row) => <MatrixRow key={row.repId} row={row} />)}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </details>

      <details className="group rounded-xl border border-line/70 bg-bone">
        <summary className="cursor-pointer list-none px-4 py-3 text-[13px] font-medium text-ink marker:content-none [&::-webkit-details-marker]:hidden">
          Target progress
          <span className="ml-2 text-[12px] font-normal text-stone">channel plans for {data.businessDate}</span>
        </summary>
        <div className="border-t border-line/70 px-4 pb-4 pt-3">
          {targets.length === 0 ? (
            <V4Empty title="No channel plans in view" body="Set targets from a profile, or adjust the filters above in Responsibilities." />
          ) : (
            <ul className="divide-y divide-line/70">
              {targets.map((row) => (
                <li key={row.identityId}>
                  <Link
                    href={`/team/profiles/${row.profileId ?? ''}`}
                    className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-[13px] transition-colors hover:bg-bone"
                  >
                    <span className="min-w-0">
                      <span className="font-medium text-ink">{row.profileName}</span>
                      <span className="text-graphite"> · {row.identityName} · {row.channel}</span>
                      {row.allocated ? <V4Chip tone="info">Allocated</V4Chip> : row.shared ? <V4Chip>Shared</V4Chip> : null}
                    </span>
                    <span className="flex items-center gap-3 text-[12px] tabular-nums">
                      <span className="text-stone">{row.completed} done</span>
                      <span className="text-ink">{row.remaining} left</span>
                      <span className="text-stone">/ {row.target}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      </details>

      <details className="group rounded-xl border border-line/70 bg-bone">
        <summary className="cursor-pointer list-none px-4 py-3 text-[13px] font-medium text-ink marker:content-none [&::-webkit-details-marker]:hidden">
          Recent changes
          <span className="ml-2 text-[12px] font-normal text-stone">operational events across the team today</span>
        </summary>
        <div className="border-t border-line/70 px-4 pb-4 pt-3">
          {data.timeline === null ? (
            <InlineError>Activity could not be loaded. Refresh to try again.</InlineError>
          ) : (
            <TimelineTable rows={data.timeline} now={Date.parse(`${data.businessDate}T12:00:00Z`)} empty="No operational activity today." />
          )}
        </div>
      </details>

      {canManage && (
        <>
          <AssignmentDrawer
            open={assignOpen}
            onClose={() => setAssignOpen(false)}
            profiles={profiles}
            reps={reps}
          />
          <SetupAssistant
            open={setupOpen}
            onClose={() => setSetupOpen(false)}
            profiles={profiles}
            reps={reps}
            identities={identities}
            canManageTargets={canManageTargets}
          />
        </>
      )}
    </div>
  )
}

function MatrixRow({ row }: { row: CommandMatrixRow }) {
  return (
    <>
      {row.assignments.map((assignment, index) => (
        <tr key={`${assignment.profileId}:${assignment.role}`} className="border-b border-line/60 align-top last:border-0">
          <td className="py-2.5 pr-3">
            {index === 0 ? (
              <>
                <Link href={`/team/${row.repId}`} className="text-[13px] font-medium text-ink hover:underline">
                  {row.repName}
                </Link>
                <p className="mt-0.5 text-[11px] text-stone">{row.roleLabel}</p>
              </>
            ) : null}
          </td>
          <td className="py-2.5 pr-3">
            <Link href={`/team/profiles/${assignment.profileId}`} className="text-[13px] font-medium text-ink hover:underline">
              {assignment.profileName}
            </Link>
          </td>
          <td className="py-2.5 pr-3">
            <span className="flex flex-wrap gap-1">
              {assignment.channels.length > 0
                ? assignment.channels.map((ch) => <ChannelBadge key={ch} channel={ch} />)
                : <span className="text-[12px] text-graphite">—</span>}
            </span>
          </td>
          <td className="py-2.5 pr-3">
            <V4Chip tone={assignment.role === 'PRIMARY' ? 'info' : 'neutral'}>
              {assignment.role === 'PRIMARY' ? 'Primary' : assignment.role === 'OPERATOR' ? 'Operator' : 'Backup'}
            </V4Chip>
          </td>
          <td className="py-2.5 pr-3 text-right text-[12px] tabular-nums text-ink">
            {assignment.contribution}
            {assignment.allocation ? <span className="text-stone"> / {assignment.allocation}</span> : null}
          </td>
          <td className="py-2.5 text-right text-[12px] tabular-nums text-graphite">
            {assignment.target > 0 ? `${assignment.completed} / ${assignment.target}` : '—'}
          </td>
        </tr>
      ))}
    </>
  )
}