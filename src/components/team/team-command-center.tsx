'use client'

/**
 * Team workspace — one surface for People, Profiles and Work.
 *
 * The overview strip is the 30-second team picture; each tab is a compact
 * operating list with inline actions and side sheets for extra detail. Every
 * figure comes from `loadTeamWorkspace` and every write goes through the
 * canonical services, so this surface cannot invent a number or a second store.
 */
import { useMemo, useReducer, useRef, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { CalendarClock, ChevronRight, Play, Plus, UserPlus } from 'lucide-react'
import { cn } from 'cn'
import { PageHeader } from '@/components/ui/page-header'
import { V4Panel, V4PanelHeader, V4StatStrip, V4Chip, V4Empty, V4Drawer } from '@/components/v4/primitives'
import { TimelineTable, InlineError } from '@/components/operations/ops-primitives'
import { ChannelBadge } from '@/components/ui/channel-badge'
import { channelLabel } from '@/lib/profiles/channel'
import { labelForAvailability, type AvailabilityState } from '@/lib/coverage/engine'
import type { PeopleRow } from '@/lib/operations/people'
import { AssignmentDrawer } from './assignment-drawer'
import { ChannelTargetEditor } from './channel-target-editor'
import { TeamWorkloadTable } from './team-workload-table'
import type { CommandCenterData, CommandTargetRow, TeamOverview } from '@/lib/team/command-center'
import {
  COMMAND_ACTION_LIMIT,
  EMPTY_TASK_PATCH,
  TEAM_TASK_PRIORITIES,
  parsePersonDraft,
  parseTaskDraft,
  reduceTaskSelection,
} from '@/lib/team/command-center'
import type { TeamProfileChannel, TeamProfileRow, TeamTaskRow } from '@/lib/team/load-command-center'
import type { TransferTask } from '@/lib/tasks/transfer'
import type { TaskTemplateRow } from '@/lib/tasks/assignment'

const CHANNEL_OPTIONS = ['linkedin', 'direct_apply', 'easy_apply', 'upwork', 'email', 'other']
const PERSON_ROLE_OPTIONS = ['OWNER', 'ADMIN', 'MANAGER', 'MEMBER'] as const
const PRIORITY_LABELS: Record<string, string> = {
  LOW: 'Low',
  NORMAL: 'Normal',
  HIGH: 'High',
  CRITICAL: 'Critical',
}
const STATUS_OPTIONS = ['OPEN', 'IN_PROGRESS', 'WAITING', 'DONE', 'CANCELLED'] as const
const KIND_OPTIONS = [
  { value: 'REVIEW', label: 'Review' },
  { value: 'FOLLOW_UP', label: 'Follow-up' },
  { value: 'REQUEST_UPDATE', label: 'Request update' },
  { value: 'CALL', label: 'Call' },
  { value: 'RESEARCH', label: 'Research' },
  { value: 'PREPARE_PROPOSAL', label: 'Prepare proposal' },
  { value: 'ADMIN', label: 'Admin' },
  { value: 'CUSTOM', label: 'Custom' },
]

const TASK_TEMPLATES = [
  { key: 'followup', label: 'Follow-up', kind: 'FOLLOW_UP', priority: 'NORMAL', title: 'Follow up with lead' },
  { key: 'research', label: 'Research', kind: 'RESEARCH', priority: 'NORMAL', title: 'Research company' },
  { key: 'proposal', label: 'Prepare proposal', kind: 'PREPARE_PROPOSAL', priority: 'HIGH', title: 'Prepare proposal' },
  { key: 'review', label: 'Review', kind: 'REVIEW', priority: 'HIGH', title: 'Review application' },
] as const

type Tab = 'people' | 'profiles' | 'work'

export interface TeamCommandCenterProps {
  data: CommandCenterData
  profiles: TeamProfileRow[]
  tasks: TeamTaskRow[]
  options: {
    reps: Array<{ id: string; name: string }>
    profiles: Array<{ id: string; name: string }>
    identities: Array<{ id: string; profileId: string; channel: string; name: string }>
    activeByRep: Record<string, boolean>
  }
  overview: TeamOverview
  permissions: {
    isOwner: boolean
    canManagePeople: boolean
    canManageProfiles: boolean
    canAssign: boolean
    canManageTargets: boolean
    canManageTasks: boolean
  }
  /** Explicit target capability; defaults to `permissions.canManageTargets`. */
  canManageTargets?: boolean
  initialTab?: Tab
  /** Deep-linked person to expand in People (`/team?tab=people&rep=<id>`). */
  initialRepId?: string | null
  /** Deep-linked profile to expand in Profiles (`/team?tab=profiles&profile=<id>`). */
  initialProfileId?: string | null
  /** The signed-in rep, so the roster can skip the self row for leave. */
  currentRepId?: string
  /** Reusable task templates, for copying a shape onto another profile. */
  templates?: TaskTemplateRow[]
}

export function TeamCommandCenter({
  data,
  profiles,
  tasks,
  options,
  overview,
  permissions,
  canManageTargets = permissions.canManageTargets,
  initialTab = 'people',
  initialRepId = null,
  initialProfileId = null,
  currentRepId = '',
  templates = [],
}: TeamCommandCenterProps) {
  const router = useRouter()
  const refresh = () => router.refresh()
  const [tab, setTab] = useState<Tab>(initialTab)
  const [assign, setAssign] = useState<{
    profileIds: string[]
    repIds: string[]
    seat?: 'OPERATOR' | 'BACKUP'
    primaryByProfile?: Record<string, string>
  } | null>(null)
  const [personOpen, setPersonOpen] = useState(false)
  const [composer, setComposer] = useState<{
    assigneeIds: string[]
    kind: string
    title: string
    profileId?: string
    identityId?: string
  } | null>(null)

  const summary = data.summary
  const openTaskRepIds = useMemo(() => new Set(tasks.map((task) => task.assignee.repId)), [tasks])
  const headerDescription = data.isWorkingDay
    ? `${data.businessDate} · ${data.timezone} · ${summary.people} people · ${overview.coverageCovered} of ${overview.coverageTotal} profiles covered`
    : `${data.businessDate} · Not a working day · ${data.timezone}`

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Team"
        title="Team workspace"
        description={headerDescription}
        action={
          <div className="flex flex-wrap items-center gap-2">
            {permissions.canManagePeople ? (
              <button
                type="button"
                onClick={() => setPersonOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-solid px-3 py-2 text-[13px] font-medium text-on-solid transition-transform active:scale-[0.98]"
              >
                <UserPlus className="size-3.5" aria-hidden />
                Add person
              </button>
            ) : null}
            {permissions.canManageProfiles ? (
              <button
                type="button"
                onClick={() => setTab('profiles')}
                className="rounded-lg border border-line bg-bone px-3 py-2 text-[13px] font-medium text-ink transition-colors hover:bg-bone-raised"
              >
                Profiles
              </button>
            ) : null}
            {permissions.canManageTasks ? (
              <button
                type="button"
                onClick={() => setComposer({ assigneeIds: [], kind: 'REVIEW', title: '' })}
                className="rounded-lg border border-line bg-bone px-3 py-2 text-[13px] font-medium text-ink transition-colors hover:bg-bone-raised"
              >
                Quick task
              </button>
            ) : null}
          </div>
        }
      />

      <V4StatStrip
        label="Team overview"
        items={[
          {
            key: 'coverage',
            label: 'Profiles covered',
            value: `${overview.coverageCovered} / ${overview.coverageTotal}`,
            hint: `${overview.coverageAtRisk} missing`,
            tone: overview.coverageAtRisk ? 'danger' : 'neutral',
          },
          { key: 'operators', label: 'Operators', value: overview.operators, hint: `${profiles.length} profiles` },
          {
            key: 'target',
            label: 'Target today',
            value: `${overview.completed} / ${overview.target}`,
            hint: `${overview.remaining} remaining`,
            tone: overview.remaining > 0 ? 'warning' : 'success',
          },
          {
            key: 'unassigned',
            label: 'Unassigned profiles',
            value: overview.unassignedProfiles,
            tone: overview.unassignedProfiles ? 'warning' : 'neutral',
          },
          {
            key: 'overdue',
            label: 'Overdue tasks',
            value: overview.overdueTasks,
            tone: overview.overdueTasks ? 'danger' : 'neutral',
          },
          {
            key: 'commitments',
            label: 'Commitments due',
            value: overview.commitments,
            hint: `${overview.blocked} blocked`,
            tone: overview.commitments ? 'warning' : 'neutral',
          },
          { key: 'opportunities', label: 'Opportunities', value: overview.opportunities, hint: 'open dossiers' },
          {
            key: 'missing',
            label: 'Missing coverage',
            value: overview.coverageAtRisk,
            tone: overview.coverageAtRisk ? 'danger' : 'neutral',
          },
        ]}
      />

      <div className="flex rounded-lg border border-line bg-bone p-0.5" role="tablist" aria-label="Team workspace">
        {(
          [
            { key: 'people', label: 'People', count: summary.people },
            { key: 'profiles', label: 'Profiles', count: profiles.length },
            { key: 'work', label: 'Work', count: tasks.length },
          ] as const
        ).map((item) => (
          <button
            key={item.key}
            type="button"
            role="tab"
            aria-selected={tab === item.key}
            onClick={() => setTab(item.key)}
            className={cn(
              'flex-1 rounded-md px-3 py-1.5 text-[12px] font-medium transition-colors',
              tab === item.key ? 'bg-bone text-ink shadow-sm' : 'text-graphite hover:text-ink',
            )}
          >
            {item.label}
            <span className="ml-1.5 text-[11px] tabular-nums text-stone">{item.count}</span>
          </button>
        ))}
      </div>

      {tab === 'people' ? (
        <PeopleTab
          data={data}
          options={options}
          permissions={permissions}
          initialRepId={initialRepId}
          currentRepId={currentRepId}
          onAssign={(repIds, seat) => setAssign({ profileIds: [], repIds, seat })}
          onTask={(assigneeIds, kind, title) => setComposer({ assigneeIds, kind, title: title ?? '' })}
          refresh={refresh}
          openTaskRepIds={openTaskRepIds}
        />
      ) : null}

      {tab === 'profiles' ? (
        <ProfilesTab
          data={data}
          profiles={profiles}
          options={options}
          permissions={permissions}
          canManageTargets={canManageTargets}
          initialProfileId={initialProfileId}
          templates={templates}
          onAssign={(profileIds, repIds, seat, primaryByProfile) =>
            setAssign({ profileIds, repIds, seat, primaryByProfile })
          }
          onCompose={(next) => setComposer(next)}
          refresh={refresh}
        />
      ) : null}

      {tab === 'work' ? (
        <WorkTab
          tasks={tasks}
          options={options}
          permissions={permissions}
          onCompose={(next) => setComposer(next)}
          refresh={refresh}
        />
      ) : null}

      <AssignmentDrawer
        key={assign ? `${assign.profileIds.join(',')}|${assign.repIds.join(',')}|${assign.seat ?? ''}` : 'closed'}
        open={assign !== null}
        onClose={() => setAssign(null)}
        profiles={options.profiles}
        reps={options.reps}
        initialProfileIds={assign?.profileIds ?? []}
        initialRepIds={assign?.repIds ?? []}
        initialSeat={assign?.seat}
        initialPrimaryByProfile={assign?.primaryByProfile}
      />

      <PersonDrawer
        key={personOpen ? 'person-open' : 'person-closed'}
        open={personOpen}
        onClose={() => setPersonOpen(false)}
        isOwner={permissions.isOwner}
        refresh={refresh}
      />

      <TaskComposer
        key={composer ? `composer-${composer.assigneeIds.join(',')}|${composer.kind}|${composer.title}|${composer.profileId ?? ''}|${composer.identityId ?? ''}` : 'composer-closed'}
        composer={composer}
        onClose={() => setComposer(null)}
        reps={options.reps}
        profiles={options.profiles}
        identities={options.identities}
        canManageTasks={permissions.canManageTasks}
        refresh={refresh}
      />
    </div>
  )
}

/* ------------------------------------------------------------------ *
 * People
 * ------------------------------------------------------------------ */

function PeopleTab({
  data,
  options,
  permissions,
  initialRepId,
  currentRepId,
  onAssign,
  onTask,
  refresh,
  openTaskRepIds,
}: {
  data: CommandCenterData
  options: TeamCommandCenterProps['options']
  permissions: TeamCommandCenterProps['permissions']
  initialRepId?: string | null
  currentRepId?: string
  onAssign: (repIds: string[], seat?: 'OPERATOR' | 'BACKUP') => void
  onTask: (assigneeIds: string[], kind: string, title?: string) => void
  refresh: () => void
  openTaskRepIds: Set<string>
}) {
  const [query, setQuery] = useState('')
  const [channel, setChannel] = useState('')
  const [role, setRole] = useState('')
  const [busyRep, setBusyRep] = useState<string | null>(null)
  const [expandedRepId, setExpandedRepId] = useState<string | null>(initialRepId ?? null)
  const [transferRepId, setTransferRepId] = useState<string | null>(null)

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

  async function toggleActive(repId: string, active: boolean) {
    setBusyRep(repId)
    try {
      const res = await fetch('/api/team/people', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: active ? 'activate' : 'deactivate', repId }),
      })
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        window.alert(typeof body.error === 'string' ? body.error : 'Could not update the person.')
      }
      refresh()
    } finally {
      setBusyRep(null)
    }
  }

  /** One-click leave/back from the roster; the availability API is canonical. */
  async function setLeave(repId: string, state: 'ON_LEAVE' | 'AVAILABLE') {
    setBusyRep(repId)
    try {
      const res = await fetch('/api/team/availability', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ repId, state }),
      })
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        window.alert(typeof body.error === 'string' ? body.error : 'Could not update availability.')
      }
      refresh()
    } finally {
      setBusyRep(null)
    }
  }

  const actions = (row: PeopleRow): ReactNode => {
    const inactive = options.activeByRep[row.repId] === false
    const canTransfer = permissions.canManageTasks && openTaskRepIds.has(row.repId)
    const onLeave = row.availability === 'ON_LEAVE'
    return (
      <>
        {permissions.canAssign ? (
          <button
            type="button"
            onClick={() => onAssign([row.repId], 'OPERATOR')}
            className="rounded-md border border-line px-2 py-1 text-[11px] font-medium text-ink transition-colors hover:bg-bone-raised"
          >
            Assign
          </button>
        ) : null}
        {permissions.canManageTasks ? (
          <button
            type="button"
            onClick={() => onTask([row.repId], 'REVIEW')}
            className="rounded-md border border-line px-2 py-1 text-[11px] font-medium text-graphite transition-colors hover:bg-bone-raised hover:text-ink"
          >
            Task
          </button>
        ) : null}
        {permissions.canManageTasks ? (
          <button
            type="button"
            onClick={() => onTask([row.repId], 'FOLLOW_UP', `Follow up: ${row.repName}`)}
            className="rounded-md border border-line px-2 py-1 text-[11px] font-medium text-graphite transition-colors hover:bg-bone-raised hover:text-ink"
          >
            Follow-up
          </button>
        ) : null}
        {permissions.canManagePeople ? (
          <button
            type="button"
            disabled={busyRep === row.repId}
            onClick={() => void toggleActive(row.repId, options.activeByRep[row.repId] === false)}
            className="rounded-md border border-line px-2 py-1 text-[11px] font-medium text-graphite transition-colors hover:bg-bone-raised hover:text-ink disabled:opacity-50"
          >
            {options.activeByRep[row.repId] === false ? 'Activate' : 'Deactivate'}
          </button>
        ) : null}
        {(permissions.canManagePeople || permissions.canManageTasks) && row.repId !== currentRepId ? (
          <button
            type="button"
            disabled={busyRep === row.repId}
            onClick={() => void setLeave(row.repId, onLeave ? 'AVAILABLE' : 'ON_LEAVE')}
            className="rounded-md border border-line px-2 py-1 text-[11px] font-medium text-graphite transition-colors hover:bg-bone-raised hover:text-ink disabled:opacity-50"
          >
            {onLeave ? 'Back' : 'Leave'}
          </button>
        ) : null}
        {canTransfer ? (
          <button
            type="button"
            onClick={() => {
              setTransferRepId(row.repId)
              setExpandedRepId(row.repId)
            }}
            className={
              inactive
                ? 'rounded-md bg-solid px-2 py-1 text-[11px] font-medium text-on-solid transition-transform active:scale-[0.98]'
                : 'rounded-md border border-line px-2 py-1 text-[11px] font-medium text-ink transition-colors hover:bg-bone-raised'
            }
          >
            {inactive ? 'Transfer work' : 'Transfer'}
          </button>
        ) : null}
      </>
    )
  }

  return (
    <div className="space-y-5">
      <V4Panel>
        <V4PanelHeader
          eyebrow="People"
          title="Member roster"
          hint="One row per person — assign, add work and expand progress without leaving /team."
        />
        <div className="mt-3">
          <TeamWorkloadTable
            rows={data.directory.rows ?? []}
            canManage={permissions.canAssign}
            businessDate={data.businessDate}
            org={{ required: data.summary.target, completed: data.summary.completed }}
            renderActions={actions}
            expandedRepId={expandedRepId}
            onToggleExpand={(repId) => {
              const next = expandedRepId === repId ? null : repId
              setExpandedRepId(next)
              if (next === null) setTransferRepId(null)
            }}
            renderExpanded={(rep) => (
              <div className="space-y-4">
                <AssignedProfiles repId={rep.repId} data={data} />
                {transferRepId === rep.repId ? (
                  <TransferPanel
                    fromRepId={rep.repId}
                    fromRepName={rep.repName}
                    reps={options.reps}
                    activeByRep={options.activeByRep}
                    onDone={refresh}
                    onClose={() => setTransferRepId(null)}
                  />
                ) : null}
              </div>
            )}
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
          <ul className="mt-3 divide-y divide-line/70">
            {data.actions.slice(0, COMMAND_ACTION_LIMIT).map((action) => (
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
        </V4Panel>
      ) : null}

      <V4Panel>
        <V4PanelHeader
          eyebrow="Responsibilities"
          title="Who works what"
          hint="Profile and channel ownership by operator."
          action={
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search people or profiles…"
                aria-label="Search responsibilities"
                className="h-9 w-52 rounded-lg border border-line bg-bone px-3 text-[13px] text-ink placeholder:text-stone"
              />
              <select
                value={channel}
                onChange={(event) => setChannel(event.target.value)}
                aria-label="Channel filter"
                className="h-9 rounded-lg border border-line bg-bone px-2 text-[13px] text-ink"
              >
                <option value="">All channels</option>
                {CHANNEL_OPTIONS.map((option) => (
                  <option key={option} value={option}>{channelLabel(option)}</option>
                ))}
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
            </div>
          }
        />
        {matrix.length === 0 ? (
          <V4Empty title="No assignments in view" body="Adjust the filters or assign people to a profile." />
        ) : (
          <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-2">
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
        )}
      </V4Panel>

      <V4Panel>
        <V4PanelHeader eyebrow="Activity" title="Recent changes" hint="Operational events across the team today." />
        <div className="mt-3">
          {data.timeline === null ? (
            <InlineError>Activity could not be loaded. Refresh to try again.</InlineError>
          ) : (
            <TimelineTable rows={data.timeline} now={Date.parse(`${data.businessDate}T12:00:00Z`)} empty="No operational activity today." />
          )}
        </div>
      </V4Panel>
    </div>
  )
}

/** A person's assigned profiles, rendered inline under their roster row. */
function AssignedProfiles({ repId, data }: { repId: string; data: CommandCenterData }) {
  const row = data.matrix.find((entry) => entry.repId === repId)
  if (!row || row.assignments.length === 0) {
    return <p className="text-[12px] text-stone">No profiles assigned to this person.</p>
  }
  return (
    <div>
      <p className="text-[10px] font-medium uppercase tracking-[0.14em] text-stone">Assigned profiles</p>
      <ul className="mt-1.5 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
        {row.assignments.map((assignment) => (
          <li
            key={`${assignment.profileId}:${assignment.role}`}
            className="flex items-center justify-between gap-2 rounded-lg bg-bone px-2.5 py-1.5 ring-1 ring-line/70"
          >
            <span className="min-w-0">
              <Link
                href={`/team?tab=profiles&profile=${assignment.profileId}`}
                className="truncate text-[12px] font-medium text-ink hover:underline"
              >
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
                {assignment.completed} / {assignment.target || '—'}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

/**
 * Active, assignable transfer targets. `options.reps` is already the canonical
 * active list; the `activeByRep` flag keeps the picker honest if a stale row
 * ever reaches it, and the source rep can never be their own target.
 */
export function transferTargetOptions(
  reps: Array<{ id: string; name: string }>,
  activeByRep: Record<string, boolean>,
  fromRepId: string,
): Array<{ id: string; name: string }> {
  return reps.filter((rep) => rep.id !== fromRepId && activeByRep[rep.id] !== false)
}

/**
 * Inline authorized backup transfer. Previews through the canonical endpoint
 * before enabling the confirm, then applies the same request without `preview`.
 * Historical attribution is preserved by the writer's `TASK_REASSIGNED` audit.
 */
export function TransferPanel({
  fromRepId,
  fromRepName,
  reps,
  activeByRep,
  onDone,
  onClose,
}: {
  fromRepId: string
  fromRepName: string
  reps: Array<{ id: string; name: string }>
  activeByRep: Record<string, boolean>
  onDone: () => void
  onClose: () => void
}) {
  const targets = useMemo(
    () => transferTargetOptions(reps, activeByRep, fromRepId),
    [reps, activeByRep, fromRepId],
  )
  const [toRepId, setToRepId] = useState('')
  const [preview, setPreview] = useState<TransferTask[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [doneCount, setDoneCount] = useState<number | null>(null)
  const previewSeq = useRef(0)

  async function callTransfer(withPreview: boolean, targetRepId: string = toRepId) {
    if (!targetRepId) return
    const seq = ++previewSeq.current
    setBusy(true)
    setError(null)
    setDoneCount(null)
    try {
      const res = await fetch('/api/team/assignments/transfer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fromRepId, toRepId: targetRepId, preview: withPreview }),
      })
      const body = await res.json().catch(() => ({}))
      if (seq !== previewSeq.current) return
      if (!res.ok) throw new Error(typeof body.error === 'string' ? body.error : 'Transfer failed.')
      if (withPreview) {
        setPreview(Array.isArray(body.preview?.tasks) ? body.preview.tasks : [])
        return
      }
      setDoneCount(typeof body.transferred === 'number' ? body.transferred : 0)
      setPreview(null)
      onDone()
    } catch (err) {
      if (seq !== previewSeq.current) return
      setError(err instanceof Error ? err.message : 'Transfer failed.')
    } finally {
      if (seq === previewSeq.current) setBusy(false)
    }
  }

  const count = preview?.length ?? 0

  return (
    <div className="rounded-xl border border-line bg-bone p-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[10px] font-medium uppercase tracking-[0.14em] text-stone">Transfer open work</p>
        <button
          type="button"
          onClick={onClose}
          className="text-[11px] font-medium text-stone transition-colors hover:text-ink"
        >
          Close
        </button>
      </div>
      <p className="mt-1 text-[12px] text-graphite">
        Move {fromRepName}&rsquo;s open tasks to an active rep. Done and cancelled work stays untouched.
      </p>
      <div className="mt-3 flex flex-wrap items-end gap-2">
        <label className="block">
          <span className="text-[10px] uppercase tracking-[0.12em] text-stone">Transfer to</span>
          <select
            value={toRepId}
            onChange={(event) => {
              const value = event.target.value
              setToRepId(value)
              setPreview(null)
              // The count is the safety check: preview as soon as a target is
              // chosen so the confirm is one click, not a separate step.
              if (value) void callTransfer(true, value)
            }}
            className="mt-1 h-9 rounded-md border border-line bg-bone px-2 text-[13px] text-ink"
          >
            <option value="">Choose…</option>
            {targets.map((rep) => (
              <option key={rep.id} value={rep.id}>{rep.name}</option>
            ))}
          </select>
        </label>
        <button
          type="button"
          disabled={busy || count === 0}
          onClick={() => void callTransfer(false)}
          className="rounded-lg bg-solid px-3 py-1.5 text-[12px] font-medium text-on-solid transition-transform active:scale-[0.98] disabled:opacity-50"
        >
          {busy ? 'Transferring…' : `Transfer ${count} tasks`}
        </button>
      </div>
      {targets.length === 0 ? (
        <p className="mt-2 text-[12px] text-stone">No active rep is available to take this work.</p>
      ) : null}
      {error ? <p role="alert" className="mt-2 text-[12px] text-status-danger">{error}</p> : null}
      {doneCount !== null ? (
        <p className="mt-2 text-[12px] text-status-success">Transferred {doneCount} tasks.</p>
      ) : null}
      {preview && preview.length === 0 ? (
        <p className="mt-2 text-[12px] text-stone">No open tasks to transfer.</p>
      ) : null}
      {preview && preview.length > 0 ? (
        <>
          <p className="mt-3 text-[12px] text-graphite">
            {count} task{count === 1 ? '' : 's'} will move.
          </p>
          <ul className="mt-2 divide-y divide-line/70 rounded-lg border border-line bg-bone-raised">
            {preview.map((task) => (
              <li key={task.id} className="flex items-center justify-between gap-3 px-3 py-2 text-[12px]">
                <span className="min-w-0 truncate text-ink">{task.title}</span>
                <span className="shrink-0 text-stone">
                  {task.status.replace('_', ' ').toLowerCase()}
                  {task.dueAt ? ` · due ${task.dueAt.slice(0, 10)}` : ''}
                </span>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </div>
  )
}

/* ------------------------------------------------------------------ *
 * Profiles
 * ------------------------------------------------------------------ */

function ProfilesTab({
  data,
  profiles,
  options,
  permissions,
  canManageTargets,
  initialProfileId,
  templates,
  onAssign,
  onCompose,
  refresh,
}: {
  data: CommandCenterData
  profiles: TeamProfileRow[]
  options: TeamCommandCenterProps['options']
  permissions: TeamCommandCenterProps['permissions']
  canManageTargets: boolean
  initialProfileId?: string | null
  templates?: TaskTemplateRow[]
  onAssign: (
    profileIds: string[],
    repIds: string[],
    seat?: 'OPERATOR' | 'BACKUP',
    primaryByProfile?: Record<string, string>,
  ) => void
  onCompose: (next: {
    assigneeIds: string[]
    kind: string
    title: string
    profileId?: string
    identityId?: string
  }) => void
  refresh: () => void
}) {
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const [role, setRole] = useState('')
  const [company, setCompany] = useState('')
  const [url, setUrl] = useState('')
  const [primaryRepId, setPrimaryRepId] = useState('')
  const [backupIds, setBackupIds] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [channelFor, setChannelFor] = useState<string | null>(null)
  const [channelName, setChannelName] = useState('')
  const [channelKind, setChannelKind] = useState('linkedin')
  const [channelRepId, setChannelRepId] = useState('')
  const [expandedProfileId, setExpandedProfileId] = useState<string | null>(initialProfileId ?? null)
  const [templateFor, setTemplateFor] = useState<string | null>(null)
  const [templateBusy, setTemplateBusy] = useState<string | null>(null)
  const [templateError, setTemplateError] = useState<string | null>(null)

  function resetForm() {
    setName('')
    setRole('')
    setCompany('')
    setUrl('')
    setPrimaryRepId('')
    setBackupIds([])
    setError(null)
  }

  async function createProfile() {
    if (name.trim().length === 0) {
      setError('Name is required.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const res = await fetch('/api/team/profiles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          role: role.trim() || undefined,
          company: company.trim() || undefined,
          url: url.trim() || undefined,
          primaryRepId: primaryRepId || undefined,
          backupRepIds: backupIds,
        }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(typeof body.error === 'string' ? body.error : 'Could not create the profile.')
      resetForm()
      setAdding(false)
      refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create the profile.')
    } finally {
      setBusy(false)
    }
  }

  async function reassignPrimary(profile: TeamProfileRow, repId: string) {
    try {
      const res = await fetch('/api/team/assignments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: [
            {
              profileId: profile.id,
              primaryRepId: repId,
              operators: profile.operators.map((seat, index) => ({ repId: seat.repId, priority: index + 1 })),
              backups: profile.backups.map((seat, index) => ({ repId: seat.repId, priority: index + 1 })),
            },
          ],
        }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(typeof body.error === 'string' ? body.error : 'Could not reassign.')
      refresh()
    } catch (err) {
      window.alert(err instanceof Error ? err.message : 'Could not reassign.')
    }
  }

  async function addChannel(profile: TeamProfileRow) {
    if (!channelName.trim()) {
      window.alert('Channel name is required.')
      return
    }
    try {
      const res = await fetch(`/api/team/profiles/${profile.id}/channels`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          channel: channelKind,
          identityName: channelName.trim(),
          repId: channelRepId || undefined,
        }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(typeof body.error === 'string' ? body.error : 'Could not add the channel.')
      setChannelFor(null)
      setChannelName('')
      setChannelRepId('')
      refresh()
    } catch (err) {
      window.alert(err instanceof Error ? err.message : 'Could not add the channel.')
    }
  }

  async function copyTemplate(templateId: string, targetProfileId: string) {
    setTemplateBusy(templateId)
    setTemplateError(null)
    try {
      const res = await fetch(`/api/tasks/templates/${templateId}/copy`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetProfileId }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(typeof body.error === 'string' ? body.error : 'Could not copy the template.')
      setTemplateFor(null)
      refresh()
    } catch (err) {
      setTemplateError(err instanceof Error ? err.message : 'Could not copy the template.')
    } finally {
      setTemplateBusy(null)
    }
  }

  return (
    <div className="space-y-5">
      <V4Panel>
        <V4PanelHeader
          eyebrow="Profiles"
          title="Profile directory"
          hint="One row per person — assign the primary and backups, add a channel, edit today's target."
          action={
            permissions.canManageProfiles ? (
              <button
                type="button"
                onClick={() => setAdding((current) => !current)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-solid px-3 py-2 text-[13px] font-medium text-on-solid transition-transform active:scale-[0.98]"
              >
                <Plus className="size-3.5" aria-hidden />
                Add profile
              </button>
            ) : undefined
          }
        />

        {adding ? (
          <div className="mt-4 rounded-xl border border-line bg-bone p-3">
            <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-stone">New profile</p>
            <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <label className="block">
                <span className="text-[11px] text-stone">Name</span>
                <input
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  className="mt-1 h-9 w-full rounded-md border border-line bg-bone px-2 text-[13px] text-ink"
                  placeholder="Jane Doe"
                />
              </label>
              <label className="block">
                <span className="text-[11px] text-stone">Professional role</span>
                <input
                  value={role}
                  onChange={(event) => setRole(event.target.value)}
                  className="mt-1 h-9 w-full rounded-md border border-line bg-bone px-2 text-[13px] text-ink"
                  placeholder="Recruiter"
                />
              </label>
              <label className="block">
                <span className="text-[11px] text-stone">Company (optional)</span>
                <input
                  value={company}
                  onChange={(event) => setCompany(event.target.value)}
                  className="mt-1 h-9 w-full rounded-md border border-line bg-bone px-2 text-[13px] text-ink"
                />
              </label>
              <label className="block">
                <span className="text-[11px] text-stone">URL (optional)</span>
                <input
                  value={url}
                  onChange={(event) => setUrl(event.target.value)}
                  className="mt-1 h-9 w-full rounded-md border border-line bg-bone px-2 text-[13px] text-ink"
                  placeholder="https://…"
                />
              </label>
              <label className="block">
                <span className="text-[11px] text-stone">Primary operator</span>
                <select
                  value={primaryRepId}
                  onChange={(event) => setPrimaryRepId(event.target.value)}
                  className="mt-1 h-9 w-full rounded-md border border-line bg-bone px-2 text-[13px] text-ink"
                >
                  <option value="">Choose…</option>
                  {options.reps.map((rep) => (
                    <option key={rep.id} value={rep.id}>{rep.name}</option>
                  ))}
                </select>
              </label>
              <div>
                <span className="text-[11px] text-stone">Backup operators</span>
                <div className="mt-1 max-h-24 space-y-1 overflow-y-auto rounded-md border border-line bg-bone p-1.5">
                  {options.reps.map((rep) => (
                    <label key={rep.id} className="flex min-h-7 items-center gap-2 rounded px-1.5 text-[12px] text-graphite hover:bg-bone-raised">
                      <input
                        type="checkbox"
                        className="size-3.5 accent-ink"
                        checked={backupIds.includes(rep.id)}
                        onChange={() =>
                          setBackupIds((current) =>
                            current.includes(rep.id) ? current.filter((id) => id !== rep.id) : [...current, rep.id],
                          )
                        }
                      />
                      <span className="truncate">{rep.name}</span>
                    </label>
                  ))}
                </div>
              </div>
            </div>
            {error ? <p role="alert" className="mt-2 text-[12px] text-status-danger">{error}</p> : null}
            <div className="mt-3 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setAdding(false)}
                className="rounded-lg border border-line px-3 py-1.5 text-[12px] font-medium text-graphite hover:text-ink"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void createProfile()}
                className="rounded-lg bg-solid px-3 py-1.5 text-[12px] font-medium text-on-solid transition-transform active:scale-[0.98] disabled:opacity-50"
              >
                {busy ? 'Saving…' : 'Create profile'}
              </button>
            </div>
          </div>
        ) : null}

        <div className="mt-3 space-y-2">
          {profiles.length === 0 ? (
            <V4Empty title="No profiles yet" body="Add a profile to start assigning people and channels." />
          ) : (
            profiles.map((profile) => (
              <div key={profile.id} className="rounded-xl border border-line/70 bg-bone-raised p-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-[13px] font-medium text-ink">{profile.name}</p>
                    <p className="mt-0.5 text-[11px] text-stone">
                      {[profile.role, profile.company].filter(Boolean).join(' · ') || 'No role or company'}
                      {profile.archived ? ' · archived' : ''}
                    </p>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {profile.channels.length > 0
                        ? profile.channels.map((channel) => <ChannelBadge key={channel.identityId} channel={channel.channel} />)
                        : <span className="text-[10px] text-stone">No channel</span>}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <V4Chip
                      tone={
                        profile.coverageStatus === 'UNCOVERED'
                          ? 'danger'
                          : profile.coverageStatus === 'AT_RISK'
                            ? 'warning'
                            : profile.coverageStatus === 'NONE'
                              ? 'neutral'
                              : 'success'
                      }
                    >
                      {profile.coverageStatus === 'NONE' ? 'No channel' : profile.coverageStatus.replace('_', ' ').toLowerCase()}
                    </V4Chip>
                    <span className="text-[11px] tabular-nums text-graphite">
                      {profile.completed} / {profile.target || '—'}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedProfileId((current) => (current === profile.id ? null : profile.id))
                      }
                      aria-expanded={expandedProfileId === profile.id}
                      aria-label={`${expandedProfileId === profile.id ? 'Hide' : 'Show'} channels for ${profile.name}`}
                      className="inline-flex items-center gap-1 rounded-md border border-line px-2 py-1 text-[11px] font-medium text-graphite transition-colors hover:bg-bone hover:text-ink"
                    >
                      <ChevronRight
                        className={cn('size-3.5 transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]', expandedProfileId === profile.id && 'rotate-90')}
                        aria-hidden
                      />
                      Channels
                    </button>
                    {permissions.canAssign ? (
                      <button
                        type="button"
                        onClick={() =>
                          onAssign(
                            [profile.id],
                            profile.backups.map((seat) => seat.repId),
                            'BACKUP',
                            { [profile.id]: profile.primary?.repId ?? '' },
                          )
                        }
                        className="rounded-md border border-line px-2 py-1 text-[11px] font-medium text-graphite hover:bg-bone hover:text-ink"
                      >
                        Backups
                      </button>
                    ) : null}
                    {permissions.canManageProfiles ? (
                      <button
                        type="button"
                        onClick={() => {
                          setChannelFor(channelFor === profile.id ? null : profile.id)
                          setChannelName('')
                          setChannelRepId('')
                        }}
                        className="rounded-md border border-line px-2 py-1 text-[11px] font-medium text-graphite hover:bg-bone hover:text-ink"
                      >
                        Add channel
                      </button>
                    ) : null}
                    {permissions.canManageTasks ? (
                      <button
                        type="button"
                        onClick={() => {
                          setTemplateFor(profile.id)
                          setTemplateError(null)
                        }}
                        className="rounded-md border border-line px-2 py-1 text-[11px] font-medium text-graphite hover:bg-bone hover:text-ink"
                      >
                        Templates
                      </button>
                    ) : null}
                  </div>
                </div>

                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <label className="block">
                    <span className="text-[10px] uppercase tracking-[0.12em] text-stone">Primary operator</span>
                    <select
                      value={profile.primary?.repId ?? ''}
                      disabled={!permissions.canAssign}
                      onChange={(event) => void reassignPrimary(profile, event.target.value)}
                      className="mt-1 h-9 w-full rounded-md border border-line bg-bone px-2 text-[13px] text-ink disabled:opacity-60"
                    >
                      <option value="">Unassigned</option>
                      {options.reps.map((rep) => (
                        <option key={rep.id} value={rep.id}>{rep.name}</option>
                      ))}
                    </select>
                  </label>
                  <div>
                    <span className="text-[10px] uppercase tracking-[0.12em] text-stone">Operators</span>
                    <p className="mt-1 text-[12px] text-graphite">
                      {profile.operators.length > 0 ? profile.operators.map((seat) => seat.name).join(', ') : '—'}
                    </p>
                  </div>
                  <div>
                    <span className="text-[10px] uppercase tracking-[0.12em] text-stone">Backups</span>
                    <p className="mt-1 text-[12px] text-graphite">
                      {profile.backups.length > 0 ? profile.backups.map((seat) => seat.name).join(', ') : '—'}
                    </p>
                  </div>
                </div>

                {expandedProfileId === profile.id ? (
                  <div className="mt-3 space-y-3 border-t border-line/70 pt-3">
                    <p className="text-[10px] font-medium uppercase tracking-[0.14em] text-stone">Channels</p>
                    {profile.channels.length === 0 ? (
                      <p className="text-[12px] text-stone">No channels yet — add one below.</p>
                    ) : (
                      profile.channels.map((channel) => (
                        <ChannelTargetSection
                          key={channel.identityId}
                          profileId={profile.id}
                          primaryRepId={profile.primary?.repId ?? null}
                          channel={channel}
                          target={data.targets.find((row) => row.identityId === channel.identityId) ?? null}
                          businessDate={data.businessDate}
                          reps={options.reps}
                          canManageTargets={canManageTargets}
                          canManageTasks={permissions.canManageTasks}
                          onCompose={onCompose}
                          onSaved={refresh}
                        />
                      ))
                    )}
                  </div>
                ) : null}

                {channelFor === profile.id ? (
                  <div className="mt-3 flex flex-wrap items-end gap-2 rounded-lg border border-line bg-bone p-2.5">
                    <label className="block">
                      <span className="text-[10px] uppercase tracking-[0.12em] text-stone">Channel</span>
                      <select
                        value={channelKind}
                        onChange={(event) => setChannelKind(event.target.value)}
                        className="mt-1 h-9 rounded-md border border-line bg-bone px-2 text-[13px] text-ink"
                      >
                        {CHANNEL_OPTIONS.map((option) => (
                          <option key={option} value={option}>{channelLabel(option)}</option>
                        ))}
                      </select>
                    </label>
                    <label className="block">
                      <span className="text-[10px] uppercase tracking-[0.12em] text-stone">Channel name</span>
                      <input
                        value={channelName}
                        onChange={(event) => setChannelName(event.target.value)}
                        className="mt-1 h-9 w-44 rounded-md border border-line bg-bone px-2 text-[13px] text-ink"
                        placeholder="Jane · LinkedIn"
                      />
                    </label>
                    <label className="block">
                      <span className="text-[10px] uppercase tracking-[0.12em] text-stone">Operator</span>
                      <select
                        value={channelRepId}
                        onChange={(event) => setChannelRepId(event.target.value)}
                        className="mt-1 h-9 rounded-md border border-line bg-bone px-2 text-[13px] text-ink"
                      >
                        <option value="">Choose…</option>
                        {options.reps.map((rep) => (
                          <option key={rep.id} value={rep.id}>{rep.name}</option>
                        ))}
                      </select>
                    </label>
                    <button
                      type="button"
                      onClick={() => void addChannel(profile)}
                      className="rounded-lg bg-solid px-3 py-1.5 text-[12px] font-medium text-on-solid transition-transform active:scale-[0.98]"
                    >
                      Add channel
                    </button>
                  </div>
                ) : null}
              </div>
            ))
          )}
        </div>
      </V4Panel>

      <TargetProgress data={data} />

      <V4Drawer
        open={templateFor !== null}
        onClose={() => setTemplateFor(null)}
        title={
          <div>
            <p className="text-[15px] font-medium text-ink">Copy a template to this profile</p>
            <p className="mt-0.5 text-[12px] text-stone">
              The template shape is copied; already-generated tasks are never duplicated.
            </p>
          </div>
        }
      >
        <div className="space-y-2 px-5 py-4">
          {(templates ?? []).filter((row) => row.active && row.profile_id !== templateFor).length === 0 ? (
            <p className="text-[13px] text-stone">Every active template already belongs to this profile.</p>
          ) : null}
          {(templates ?? [])
            .filter((row) => row.active && row.profile_id !== templateFor)
            .map((row) => (
              <div key={row.id} className="flex items-center justify-between gap-3 rounded-lg border border-line bg-bone px-3 py-2.5">
                <div className="min-w-0">
                  <p className="truncate text-[13px] font-medium text-ink">{row.name}</p>
                  <p className="truncate text-[12px] text-graphite">{row.title}</p>
                  <p className="mt-0.5 text-[11px] text-stone">
                    {row.recurrence === 'NONE' ? 'One-off' : row.recurrence === 'DAILY' ? 'Daily' : 'Weekdays'}
                    {' · '}
                    {row.assignee_rep_ids.length} assignee{row.assignee_rep_ids.length === 1 ? '' : 's'}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={templateBusy === row.id}
                  onClick={() => void copyTemplate(row.id, templateFor!)}
                  className="rounded-lg bg-solid px-3 py-1.5 text-[12px] font-medium text-on-solid transition-transform active:scale-[0.98] disabled:opacity-50"
                >
                  {templateBusy === row.id ? 'Copying…' : 'Copy'}
                </button>
              </div>
            ))}
          {templateError ? <p role="alert" className="text-[12px] text-status-danger">{templateError}</p> : null}
        </div>
      </V4Drawer>
    </div>
  )
}

/**
 * One channel inside an expanded profile.
 *
 * Progress is the canonical per-channel figure from `loadTeamWorkspace`; the
 * editor is the ONE canonical target writer (`POST /api/admin/work-setup`). A
 * viewer without `target.edit` sees the same progress read-only.
 */
export function ChannelTargetSection({
  profileId,
  primaryRepId,
  channel,
  target,
  businessDate,
  reps,
  canManageTargets,
  canManageTasks,
  onCompose,
  onSaved,
}: {
  profileId: string
  primaryRepId: string | null
  channel: TeamProfileChannel
  target: CommandTargetRow | null
  businessDate: string
  reps: Array<{ id: string; name: string }>
  canManageTargets: boolean
  canManageTasks: boolean
  onCompose: (next: {
    assigneeIds: string[]
    kind: string
    title: string
    profileId?: string
    identityId?: string
  }) => void
  /** Re-read the canonical workspace so the collapsed progress matches the save. */
  onSaved: () => void
}) {
  return (
    <div className="rounded-xl border border-line bg-bone p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <ChannelBadge channel={channel.channel} />
          <span className="truncate text-[13px] font-medium text-ink">{channel.name}</span>
          <span className="text-[11px] tabular-nums text-graphite">
            {channel.completed} / {channel.target || '—'}
          </span>
        </div>
        {canManageTasks ? (
          <button
            type="button"
            onClick={() =>
              onCompose({
                assigneeIds: primaryRepId ? [primaryRepId] : [],
                kind: 'REVIEW',
                title: '',
                profileId,
                identityId: channel.identityId,
              })
            }
            className="rounded-md border border-line px-2 py-1 text-[11px] font-medium text-graphite transition-colors hover:bg-bone-raised hover:text-ink"
          >
            Channel task
          </button>
        ) : null}
      </div>
      {canManageTargets ? (
        <ChannelTargetEditor
          identityId={channel.identityId}
          reps={reps}
          showSeats
          showSchedule
          businessDate={businessDate}
          compact
          className="mt-3"
          onSaved={onSaved}
        />
      ) : (
        <p className="mt-2 text-[12px] text-stone">
          {target && target.contributors.length > 0
            ? `Today: ${target.contributors.map((row) => `${row.repName} ${row.completedCount}`).join(', ')}`
            : 'No progress recorded today.'}
        </p>
      )}
    </div>
  )
}

function TargetProgress({ data }: { data: CommandCenterData }) {
  const [query, setQuery] = useState('')
  const [channel, setChannel] = useState('')
  const targets = useMemo(() => {
    const q = query.trim().toLowerCase()
    return data.targets.filter((row) => {
      if (channel && row.channel !== channel) return false
      if (q && !`${row.profileName} ${row.identityName}`.toLowerCase().includes(q)) return false
      return true
    })
  }, [data.targets, query, channel])

  return (
    <V4Panel>
      <V4PanelHeader
        eyebrow="Target progress"
        title="Channel plans"
        hint={`Daily requirement by channel for ${data.businessDate}.`}
        action={
          <div className="flex items-center gap-2">
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search…"
              aria-label="Search channel plans"
              className="h-9 w-44 rounded-lg border border-line bg-bone px-3 text-[13px] text-ink placeholder:text-stone"
            />
            <select
              value={channel}
              onChange={(event) => setChannel(event.target.value)}
              aria-label="Channel filter"
              className="h-9 rounded-lg border border-line bg-bone px-2 text-[13px] text-ink"
            >
              <option value="">All channels</option>
              {CHANNEL_OPTIONS.map((option) => (
                <option key={option} value={option}>{channelLabel(option)}</option>
              ))}
            </select>
          </div>
        }
      />
      {targets.length === 0 ? (
        <V4Empty title="No channel plans in view" body="Set targets from a profile, or adjust the filters." />
      ) : (
        <ul className="mt-3 divide-y divide-line/70">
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
    </V4Panel>
  )
}

/* ------------------------------------------------------------------ *
 * Work
 * ------------------------------------------------------------------ */

function WorkTab({
  tasks,
  options,
  permissions,
  onCompose,
  refresh,
}: {
  tasks: TeamTaskRow[]
  options: TeamCommandCenterProps['options']
  permissions: TeamCommandCenterProps['permissions']
  onCompose: (next: { assigneeIds: string[]; kind: string; title: string; profileId?: string; identityId?: string }) => void
  refresh: () => void
}) {
  const [selection, dispatch] = useReducer(reduceTaskSelection, { ids: [], patch: EMPTY_TASK_PATCH })
  const [quickTitle, setQuickTitle] = useState('')
  const [quickAssignees, setQuickAssignees] = useState<string[]>([])
  const [quickKind, setQuickKind] = useState('REVIEW')
  const [quickPriority, setQuickPriority] = useState('NORMAL')
  const [quickDue, setQuickDue] = useState('')
  const [quickProfileId, setQuickProfileId] = useState('')
  const [quickIdentityId, setQuickIdentityId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [template, setTemplate] = useState('')
  const [workRepId, setWorkRepId] = useState('')

  const identitiesForProfile = useMemo(
    () => options.identities.filter((identity) => !quickProfileId || identity.profileId === quickProfileId),
    [options.identities, quickProfileId],
  )

  // One filter for a person's incomplete work — no trip to their 360.
  const visibleTasks = useMemo(
    () => (workRepId ? tasks.filter((task) => task.assignee.repId === workRepId) : tasks),
    [tasks, workRepId],
  )

  function applyTemplate(key: string) {
    setTemplate(key)
    const preset = TASK_TEMPLATES.find((row) => row.key === key)
    if (!preset) return
    setQuickKind(preset.kind)
    setQuickPriority(preset.priority)
    if (!quickTitle) setQuickTitle(preset.title)
  }

  async function quickCreate() {
    const draft = parseTaskDraft({
      title: quickTitle,
      kind: quickKind,
      priority: quickPriority,
      dueAt: quickDue || null,
      assigneeRepIds: quickAssignees,
      profileId: quickProfileId || null,
      revenueIdentityId: quickIdentityId || null,
    })
    if (!draft.ok) {
      setError(draft.errors.join(' '))
      return
    }
    setBusy(true)
    setError(null)
    try {
      const res = await fetch('/api/team/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: draft.value.title,
          kind: draft.value.kind,
          priority: draft.value.priority,
          dueAt: draft.value.dueAt,
          assigneeRepIds: draft.value.assigneeRepIds,
          profileId: draft.value.profileId,
          revenueIdentityId: draft.value.revenueIdentityId,
        }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(typeof body.error === 'string' ? body.error : 'Could not create the task.')
      // Keep the profile/channel/assignees: the next task is usually the same
      // context, so a repeat creation should not re-ask for them.
      setQuickTitle('')
      setTemplate('')
      refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create the task.')
    } finally {
      setBusy(false)
    }
  }

  async function patchTask(id: string, patch: Record<string, unknown>) {
    try {
      const res = await fetch(`/api/team/tasks/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      })
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        window.alert(typeof body.error === 'string' ? body.error : 'Could not update the task.')
      }
      refresh()
    } catch {
      window.alert('Could not update the task.')
    }
  }

  async function applyBulk() {
    const patch: Record<string, unknown> = {}
    if (selection.patch.assigneeRepId) patch.assigneeRepId = selection.patch.assigneeRepId
    if (selection.patch.dueAt) patch.dueAt = selection.patch.dueAt
    if (selection.patch.priority) patch.priority = selection.patch.priority
    if (selection.patch.status) patch.status = selection.patch.status
    if (Object.keys(patch).length === 0) return
    setBusy(true)
    try {
      const res = await fetch('/api/team/tasks/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: selection.ids, patch }),
      })
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        window.alert(typeof body.error === 'string' ? body.error : 'Bulk edit failed.')
      }
      dispatch({ type: 'clear' })
      refresh()
    } finally {
      setBusy(false)
    }
  }

  async function duplicate(task: TeamTaskRow) {
    const res = await fetch('/api/team/tasks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ duplicateOf: task.id, assigneeRepIds: [task.assignee.repId] }),
    })
    const body = await res.json().catch(() => ({}))
    if (!res.ok) window.alert(typeof body.error === 'string' ? body.error : 'Could not duplicate.')
    refresh()
  }

  const canEdit = permissions.canManageTasks

  return (
    <V4Panel>
      <V4PanelHeader
        eyebrow="Work"
        title="Assigned work"
        hint="Quick create, inline edit, bulk assign and duplicate. Completion quantities stay in the daily plan."
      />

      <div className="mt-4 rounded-xl border border-line bg-bone p-3">
        <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-stone">Quick create</p>
        <div className="mt-2 grid grid-cols-1 gap-3 lg:grid-cols-4">
          <input
            value={quickTitle}
            onChange={(event) => setQuickTitle(event.target.value)}
            placeholder="Task title"
            aria-label="Task title"
            className="h-9 rounded-md border border-line bg-bone px-2 text-[13px] text-ink placeholder:text-stone"
          />
          <select
            value={quickKind}
            onChange={(event) => setQuickKind(event.target.value)}
            aria-label="Task type"
            className="h-9 rounded-md border border-line bg-bone px-2 text-[13px] text-ink"
          >
            {KIND_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>
          <select
            value={quickPriority}
            onChange={(event) => setQuickPriority(event.target.value)}
            aria-label="Priority"
            className="h-9 rounded-md border border-line bg-bone px-2 text-[13px] text-ink"
          >
            {TEAM_TASK_PRIORITIES.map((priority) => (
              <option key={priority} value={priority}>{PRIORITY_LABELS[priority]}</option>
            ))}
          </select>
          <input
            type="date"
            value={quickDue}
            onChange={(event) => setQuickDue(event.target.value)}
            aria-label="Due date"
            className="h-9 rounded-md border border-line bg-bone px-2 text-[13px] text-ink"
          />
          <select
            value={quickProfileId}
            onChange={(event) => {
              setQuickProfileId(event.target.value)
              setQuickIdentityId('')
            }}
            aria-label="Profile"
            className="h-9 rounded-md border border-line bg-bone px-2 text-[13px] text-ink"
          >
            <option value="">No profile</option>
            {options.profiles.map((profile) => (
              <option key={profile.id} value={profile.id}>{profile.name}</option>
            ))}
          </select>
          <select
            value={quickIdentityId}
            onChange={(event) => setQuickIdentityId(event.target.value)}
            aria-label="Channel"
            className="h-9 rounded-md border border-line bg-bone px-2 text-[13px] text-ink disabled:opacity-50"
            disabled={!quickProfileId}
          >
            <option value="">Any channel</option>
            {identitiesForProfile.map((identity) => (
              <option key={identity.id} value={identity.id}>{identity.name}</option>
            ))}
          </select>
          <select
            value={template}
            onChange={(event) => applyTemplate(event.target.value)}
            aria-label="Template"
            className="h-9 rounded-md border border-line bg-bone px-2 text-[13px] text-ink"
          >
            <option value="">Template…</option>
            {TASK_TEMPLATES.map((preset) => (
              <option key={preset.key} value={preset.key}>{preset.label}</option>
            ))}
          </select>
          <div className="flex flex-wrap items-center gap-1.5 lg:col-span-1">
            {options.reps.map((rep) => {
              const active = quickAssignees.includes(rep.id)
              return (
                <button
                  key={rep.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() =>
                    setQuickAssignees((current) =>
                      active ? current.filter((id) => id !== rep.id) : [...current, rep.id],
                    )
                  }
                  className={cn(
                    'rounded-full px-2 py-1 text-[11px] font-medium ring-1 transition-colors',
                    active ? 'bg-ink text-on-solid ring-ink' : 'bg-bone text-graphite ring-line hover:text-ink',
                  )}
                >
                  {rep.name}
                </button>
              )
            })}
          </div>
        </div>
        {error ? <p role="alert" className="mt-2 text-[12px] text-status-danger">{error}</p> : null}
        <div className="mt-3 flex justify-end">
          <button
            type="button"
            disabled={busy || !canEdit}
            onClick={() => void quickCreate()}
            className="rounded-lg bg-solid px-3 py-1.5 text-[12px] font-medium text-on-solid transition-transform active:scale-[0.98] disabled:opacity-50"
          >
            {busy ? 'Saving…' : quickAssignees.length > 1 ? `Assign to ${quickAssignees.length} people` : 'Assign task'}
          </button>
        </div>
      </div>

      {selection.ids.length > 0 ? (
        <div className="mt-3 flex flex-wrap items-end gap-2 rounded-xl border border-line bg-bone-raised p-3">
          <span className="text-[12px] text-graphite">{selection.ids.length} selected</span>
          <select
            value={selection.patch.assigneeRepId ?? ''}
            onChange={(event) => dispatch({ type: 'patch', patch: { assigneeRepId: event.target.value || null } })}
            aria-label="Bulk assignee"
            className="h-9 rounded-md border border-line bg-bone px-2 text-[13px] text-ink"
          >
            <option value="">Assign to…</option>
            {options.reps.map((rep) => (
              <option key={rep.id} value={rep.id}>{rep.name}</option>
            ))}
          </select>
          <input
            type="date"
            value={selection.patch.dueAt ?? ''}
            onChange={(event) => dispatch({ type: 'patch', patch: { dueAt: event.target.value || null } })}
            aria-label="Bulk due date"
            className="h-9 rounded-md border border-line bg-bone px-2 text-[13px] text-ink"
          />
          <select
            value={selection.patch.priority ?? ''}
            onChange={(event) => dispatch({ type: 'patch', patch: { priority: (event.target.value || null) as never } })}
            aria-label="Bulk priority"
            className="h-9 rounded-md border border-line bg-bone px-2 text-[13px] text-ink"
          >
            <option value="">Priority…</option>
            {TEAM_TASK_PRIORITIES.map((priority) => (
              <option key={priority} value={priority}>{PRIORITY_LABELS[priority]}</option>
            ))}
          </select>
          <select
            value={selection.patch.status ?? ''}
            onChange={(event) => dispatch({ type: 'patch', patch: { status: (event.target.value || null) as never } })}
            aria-label="Bulk status"
            className="h-9 rounded-md border border-line bg-bone px-2 text-[13px] text-ink"
          >
            <option value="">Status…</option>
            {STATUS_OPTIONS.map((status) => (
              <option key={status} value={status}>{status.replace('_', ' ').toLowerCase()}</option>
            ))}
          </select>
          <button
            type="button"
            disabled={busy}
            onClick={() => void applyBulk()}
            className="rounded-lg bg-solid px-3 py-1.5 text-[12px] font-medium text-on-solid transition-transform active:scale-[0.98] disabled:opacity-50"
          >
            Apply
          </button>
          <button
            type="button"
            onClick={() => dispatch({ type: 'clear' })}
            className="text-[12px] font-medium text-stone hover:text-ink"
          >
            Clear
          </button>
        </div>
      ) : null}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <select
          value={workRepId}
          onChange={(event) => setWorkRepId(event.target.value)}
          aria-label="Filter by person"
          className="h-9 rounded-md border border-line bg-bone px-2 text-[13px] text-ink"
        >
          <option value="">All people</option>
          {options.reps.map((rep) => (
            <option key={rep.id} value={rep.id}>{rep.name}</option>
          ))}
        </select>
        <span className="text-[12px] text-stone">{visibleTasks.length} open task{visibleTasks.length === 1 ? '' : 's'}</span>
      </div>

      <div className="mt-3 overflow-x-auto rounded-xl border border-line bg-bone-raised">
        <table className="w-full min-w-[900px] text-left">
          <thead>
            <tr className="border-b border-line text-[10px] uppercase tracking-[0.12em] text-stone">
              <th className="px-2 py-2 font-medium">
                <input
                  type="checkbox"
                  aria-label="Select all"
                  checked={visibleTasks.length > 0 && selection.ids.length === visibleTasks.length}
                  onChange={(event) => dispatch({ type: 'set', ids: event.target.checked ? visibleTasks.map((task) => task.id) : [] })}
                  className="size-4 accent-ink"
                />
              </th>
              <th className="px-2 py-2 font-medium">Title</th>
              <th className="px-2 py-2 font-medium">Assignee</th>
              <th className="px-2 py-2 font-medium">Profile · channel</th>
              <th className="px-2 py-2 font-medium">Due</th>
              <th className="px-2 py-2 font-medium">Priority</th>
              <th className="px-2 py-2 font-medium">Status</th>
              <th className="px-2 py-2 font-medium">Actions</th>
            </tr>
          </thead>
          <tbody>
            {visibleTasks.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-10 text-center text-[13px] text-stone">
                  No open assigned work. Use quick create to add a task.
                </td>
              </tr>
            ) : (
              visibleTasks.map((task) => (
                <tr key={task.id} className="border-b border-line/60 align-top last:border-0">
                  <td className="px-2 py-2.5">
                    <input
                      type="checkbox"
                      aria-label={`Select ${task.title}`}
                      checked={selection.ids.includes(task.id)}
                      onChange={() => dispatch({ type: 'toggle', id: task.id })}
                      className="size-4 accent-ink"
                    />
                  </td>
                  <td className="max-w-[16rem] px-2 py-2.5">
                    <input
                      defaultValue={task.title}
                      disabled={!canEdit}
                      onBlur={(event) => {
                        if (event.target.value.trim() !== task.title) void patchTask(task.id, { title: event.target.value })
                      }}
                      className="w-full rounded-md border border-transparent bg-transparent px-1 py-0.5 text-[13px] text-ink transition-colors hover:border-line focus:border-line focus:bg-bone disabled:opacity-70"
                    />
                    <p className="mt-0.5 text-[10px] uppercase tracking-[0.12em] text-stone">
                      {KIND_OPTIONS.find((option) => option.value === task.kind)?.label ?? task.kind}
                    </p>
                  </td>
                  <td className="px-2 py-2.5">
                    <select
                      value={task.assignee.repId}
                      disabled={!canEdit}
                      onChange={(event) => void patchTask(task.id, { assigneeRepId: event.target.value })}
                      className="h-8 rounded-md border border-line bg-bone px-1.5 text-[12px] text-ink disabled:opacity-70"
                    >
                      {options.reps.map((rep) => (
                        <option key={rep.id} value={rep.id}>{rep.name}</option>
                      ))}
                    </select>
                  </td>
                  <td className="px-2 py-2.5 text-[12px] text-graphite">
                    {task.profileName ?? '—'}
                    {task.channel ? <span className="text-stone"> · {channelLabel(task.channel)}</span> : null}
                  </td>
                  <td className="px-2 py-2.5">
                    <input
                      type="date"
                      defaultValue={task.dueAt ? task.dueAt.slice(0, 10) : ''}
                      disabled={!canEdit}
                      onChange={(event) => {
                        if (!event.target.value) return
                        void patchTask(task.id, { dueAt: new Date(`${event.target.value}T17:00:00`).toISOString() })
                      }}
                      className={cn(
                        'h-8 rounded-md border border-line bg-bone px-1.5 text-[12px] disabled:opacity-70',
                        task.overdue ? 'text-status-danger' : 'text-ink',
                      )}
                    />
                  </td>
                  <td className="px-2 py-2.5">
                    <select
                      value={task.priority}
                      disabled={!canEdit}
                      onChange={(event) => void patchTask(task.id, { priority: event.target.value })}
                      className="h-8 rounded-md border border-line bg-bone px-1.5 text-[12px] text-ink disabled:opacity-70"
                    >
                      {TEAM_TASK_PRIORITIES.map((priority) => (
                        <option key={priority} value={priority}>{PRIORITY_LABELS[priority]}</option>
                      ))}
                    </select>
                  </td>
                  <td className="px-2 py-2.5">
                    <select
                      value={task.status}
                      disabled={!canEdit}
                      onChange={(event) => void patchTask(task.id, { status: event.target.value })}
                      className="h-8 rounded-md border border-line bg-bone px-1.5 text-[12px] text-ink disabled:opacity-70"
                    >
                      {STATUS_OPTIONS.map((status) => (
                        <option key={status} value={status}>{status.replace('_', ' ').toLowerCase()}</option>
                      ))}
                    </select>
                  </td>
                  <td className="px-2 py-2.5">
                    <div className="flex items-center gap-1.5">
                      {task.status !== 'DONE' && task.status !== 'CANCELLED' ? (
                        <button
                          type="button"
                          disabled={!canEdit}
                          onClick={() => void patchTask(task.id, { status: 'DONE' })}
                          className="rounded-md border border-line px-2 py-1 text-[11px] font-medium text-graphite hover:bg-bone hover:text-ink disabled:opacity-50"
                        >
                          Complete
                        </button>
                      ) : null}
                      <button
                        type="button"
                        disabled={!canEdit}
                        onClick={() => void duplicate(task)}
                        className="rounded-md border border-line px-2 py-1 text-[11px] font-medium text-graphite hover:bg-bone hover:text-ink disabled:opacity-50"
                      >
                        Duplicate
                      </button>
                      <button
                        type="button"
                        disabled={!canEdit}
                        onClick={() => onCompose({ assigneeIds: [task.assignee.repId], kind: 'FOLLOW_UP', title: `Follow up: ${task.title}`, profileId: task.profileName ? task.profileId ?? undefined : undefined, identityId: task.identityId ?? undefined })}
                        className="rounded-md border border-line px-2 py-1 text-[11px] font-medium text-graphite hover:bg-bone hover:text-ink disabled:opacity-50"
                      >
                        <span className="inline-flex items-center gap-1">
                          <CalendarClock className="size-3" aria-hidden />
                          Remind
                        </span>
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </V4Panel>
  )
}

/* ------------------------------------------------------------------ *
 * Side sheets
 * ------------------------------------------------------------------ */

function PersonDrawer({
  open,
  onClose,
  isOwner,
  refresh,
}: {
  open: boolean
  onClose: () => void
  isOwner: boolean
  refresh: () => void
}) {
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<string>('MEMBER')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit() {
    const draft = parsePersonDraft({ name, email, role })
    if (!draft.ok) {
      setError(draft.errors.join(' '))
      return
    }
    setBusy(true)
    setError(null)
    try {
      const res = await fetch('/api/team/people', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'invite', ...draft.value }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(typeof body.error === 'string' ? body.error : 'Could not add the person.')
      onClose()
      refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add the person.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <V4Drawer
      open={open}
      onClose={onClose}
      title={
        <div>
          <p className="text-[15px] font-medium text-ink">Add person</p>
          <p className="mt-0.5 text-[12px] text-stone">
            Relay is invite-only: this creates the account and the organization role in one canonical step.
          </p>
        </div>
      }
    >
      <div className="space-y-3 px-5 py-4">
        <label className="block">
          <span className="text-[12px] font-medium text-graphite">Name</span>
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            className="mt-1 h-9 w-full rounded-lg border border-line bg-bone px-3 text-[13px] text-ink"
            placeholder="Jane Doe"
          />
        </label>
        <label className="block">
          <span className="text-[12px] font-medium text-graphite">Email</span>
          <input
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            className="mt-1 h-9 w-full rounded-lg border border-line bg-bone px-3 text-[13px] text-ink"
            placeholder="jane@company.com"
          />
        </label>
        <label className="block">
          <span className="text-[12px] font-medium text-graphite">Role</span>
          <select
            value={role}
            onChange={(event) => setRole(event.target.value)}
            className="mt-1 h-9 w-full rounded-lg border border-line bg-bone px-2 text-[13px] text-ink"
          >
            {PERSON_ROLE_OPTIONS.filter((option) => option !== 'OWNER' || isOwner).map((option) => (
              <option key={option} value={option}>{option.charAt(0) + option.slice(1).toLowerCase()}</option>
            ))}
          </select>
        </label>
        <p className="text-[11px] text-stone">
          New people are active immediately. Deactivate them later from the roster without losing history.
        </p>
        {error ? <p role="alert" className="text-[12px] text-status-danger">{error}</p> : null}
        <div className="flex justify-end gap-2 border-t border-line pt-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-line px-3 py-1.5 text-[12px] font-medium text-graphite hover:text-ink"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void submit()}
            className="rounded-lg bg-solid px-3 py-1.5 text-[12px] font-medium text-on-solid transition-transform active:scale-[0.98] disabled:opacity-50"
          >
            {busy ? 'Sending…' : 'Send invite'}
          </button>
        </div>
      </div>
    </V4Drawer>
  )
}

function TaskComposer({
  composer,
  onClose,
  reps,
  profiles,
  identities,
  canManageTasks,
  refresh,
}: {
  composer: { assigneeIds: string[]; kind: string; title: string; profileId?: string; identityId?: string } | null
  onClose: () => void
  reps: Array<{ id: string; name: string }>
  profiles: Array<{ id: string; name: string }>
  identities: Array<{ id: string; profileId: string; channel: string; name: string }>
  canManageTasks: boolean
  refresh: () => void
}) {
  const [assigneeIds, setAssigneeIds] = useState<string[]>(composer?.assigneeIds ?? [])
  const [kind, setKind] = useState(composer?.kind ?? 'REVIEW')
  const [title, setTitle] = useState(composer?.title ?? '')
  const [priority, setPriority] = useState('NORMAL')
  const [due, setDue] = useState('')
  const [profileId, setProfileId] = useState(composer?.profileId ?? '')
  const [identityId, setIdentityId] = useState(composer?.identityId ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const identityOptions = useMemo(
    () => identities.filter((identity) => !profileId || identity.profileId === profileId),
    [identities, profileId],
  )

  async function submit() {
    const draft = parseTaskDraft({
      title,
      kind,
      priority,
      dueAt: due ? new Date(`${due}T17:00:00`).toISOString() : null,
      assigneeRepIds: assigneeIds,
      profileId: profileId || null,
      revenueIdentityId: identityId || null,
    })
    if (!draft.ok) {
      setError(draft.errors.join(' '))
      return
    }
    setBusy(true)
    setError(null)
    try {
      const res = await fetch('/api/team/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(draft.value),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(typeof body.error === 'string' ? body.error : 'Could not create the task.')
      onClose()
      refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create the task.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <V4Drawer
      open={composer !== null}
      onClose={onClose}
      width="max-w-xl"
      title={
        <div>
          <p className="text-[15px] font-medium text-ink">{kind === 'FOLLOW_UP' ? 'Add follow-up' : 'Assign task'}</p>
          <p className="mt-0.5 text-[12px] text-stone">One canonical task per assignee — the same writer as everywhere else.</p>
        </div>
      }
    >
      <div className="space-y-3 px-5 py-4">
        <label className="block">
          <span className="text-[12px] font-medium text-graphite">Title</span>
          <input
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            className="mt-1 h-9 w-full rounded-lg border border-line bg-bone px-3 text-[13px] text-ink"
            placeholder="What should they do?"
          />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="text-[12px] font-medium text-graphite">Type</span>
            <select
              value={kind}
              onChange={(event) => setKind(event.target.value)}
              className="mt-1 h-9 w-full rounded-lg border border-line bg-bone px-2 text-[13px] text-ink"
            >
              {KIND_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="text-[12px] font-medium text-graphite">Priority</span>
            <select
              value={priority}
              onChange={(event) => setPriority(event.target.value)}
              className="mt-1 h-9 w-full rounded-lg border border-line bg-bone px-2 text-[13px] text-ink"
            >
              {TEAM_TASK_PRIORITIES.map((option) => (
                <option key={option} value={option}>{PRIORITY_LABELS[option]}</option>
              ))}
            </select>
          </label>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="text-[12px] font-medium text-graphite">Profile</span>
            <select
              value={profileId}
              onChange={(event) => {
                setProfileId(event.target.value)
                setIdentityId('')
              }}
              className="mt-1 h-9 w-full rounded-lg border border-line bg-bone px-2 text-[13px] text-ink"
            >
              <option value="">No profile</option>
              {profiles.map((profile) => (
                <option key={profile.id} value={profile.id}>{profile.name}</option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="text-[12px] font-medium text-graphite">Channel</span>
            <select
              value={identityId}
              onChange={(event) => setIdentityId(event.target.value)}
              disabled={!profileId}
              className="mt-1 h-9 w-full rounded-lg border border-line bg-bone px-2 text-[13px] text-ink disabled:opacity-50"
            >
              <option value="">Any channel</option>
              {identityOptions.map((identity) => (
                <option key={identity.id} value={identity.id}>{identity.name}</option>
              ))}
            </select>
          </label>
        </div>
        <label className="block">
          <span className="text-[12px] font-medium text-graphite">Due / reminder</span>
          <input
            type="date"
            value={due}
            onChange={(event) => setDue(event.target.value)}
            className="mt-1 h-9 w-full rounded-lg border border-line bg-bone px-3 text-[13px] text-ink"
          />
        </label>
        <div>
          <span className="text-[12px] font-medium text-graphite">Assignees</span>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {reps.map((rep) => {
              const active = assigneeIds.includes(rep.id)
              return (
                <button
                  key={rep.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() =>
                    setAssigneeIds((current) =>
                      active ? current.filter((id) => id !== rep.id) : [...current, rep.id],
                    )
                  }
                  className={cn(
                    'rounded-full px-2.5 py-1 text-[11px] font-medium ring-1 transition-colors',
                    active ? 'bg-ink text-on-solid ring-ink' : 'bg-bone text-graphite ring-line hover:text-ink',
                  )}
                >
                  {rep.name}
                </button>
              )
            })}
          </div>
        </div>
        {error ? <p role="alert" className="text-[12px] text-status-danger">{error}</p> : null}
        <div className="flex justify-end gap-2 border-t border-line pt-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-line px-3 py-1.5 text-[12px] font-medium text-graphite hover:text-ink"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy || !canManageTasks}
            onClick={() => void submit()}
            className="rounded-lg bg-solid px-3 py-1.5 text-[12px] font-medium text-on-solid transition-transform active:scale-[0.98] disabled:opacity-50"
          >
            <span className="inline-flex items-center gap-1.5">
              {kind === 'FOLLOW_UP' ? <CalendarClock className="size-3.5" aria-hidden /> : <Play className="size-3.5" aria-hidden />}
              {busy ? 'Saving…' : assigneeIds.length > 1 ? `Assign to ${assigneeIds.length} people` : 'Assign'}
            </span>
          </button>
        </div>
      </div>
    </V4Drawer>
  )
}
