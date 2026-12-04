'use client'

/**
 * Rep command drawer — every management action for one rep, in one panel.
 *
 * Sections mirror the admin's questions: what do they own, what is done, what
 * is left, what is blocked, and what changed. Every write goes through an
 * existing canonical endpoint; the drawer never invents a number or a second
 * assignment path.
 */
import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { cn } from 'cn'
import { V4Chip, V4Drawer } from '@/components/v4/primitives'
import { InlineError } from '@/components/operations/ops-primitives'
import { TimelineTable } from '@/components/operations/ops-primitives'
import { AssignmentDrawer } from '@/components/team/assignment-drawer'
import { ManagePeopleDialog } from '@/components/coverage/manage-people-dialog'
import { RepAvailabilityControl } from '@/components/team/rep-availability-control'
import type { RepDayDetail } from '@/lib/rep-day/team'
import type { RepDailySummary } from '@/lib/execution/accountability'
import type { TimelineRow } from '@/lib/operations/activity'
import type { CanonicalProfileAssignment } from '@/lib/profiles/canonical'
import type { AvailabilityState } from '@/lib/coverage/engine'

type Tab = 'overview' | 'assignments' | 'leads' | 'tasks' | 'targets' | 'activity' | 'schedule' | 'history'

const TABS: Array<{ key: Tab; label: string }> = [
  { key: 'overview', label: 'Overview' },
  { key: 'assignments', label: 'Assignments' },
  { key: 'leads', label: 'Leads' },
  { key: 'tasks', label: 'Tasks' },
  { key: 'targets', label: 'Daily targets' },
  { key: 'activity', label: 'Activity' },
  { key: 'schedule', label: 'Schedule' },
  { key: 'history', label: 'History' },
]

interface PlanRow {
  planId: string
  identityId: string
  identityName: string
  channel: string
  activityType: string
  targetCount: number
  completed: number
  allocation: number | null
  seats: number
  targetable: boolean
}

interface AuditEvent {
  id: string
  at: string | null
  kind: string
  actor: string
  action: string
  entity: string
  target: string | null
  before: unknown
  after: unknown
  reason: string | null
}

interface RepCommandPayload {
  detail: RepDayDetail
  daily: RepDailySummary | null
  profiles: CanonicalProfileAssignment[]
  plans: PlanRow[]
  capacity: { rep_id: string; available_minutes: number | null } | null
  availability: AvailabilityState | null
  leads: Array<{
    id: string
    contactName: string | null
    company: string | null
    status: string | null
    revenueIdentityId: string | null
    createdAt: string | null
  }>
  tasks: Array<{
    id: string
    title: string
    kind: string | null
    status: string
    priority: string | null
    dueAt: string | null
    profileId: string | null
    leadId: string | null
    followUp: boolean
  }>
  timeline: TimelineRow[]
  audit: AuditEvent[]
}

function seatList(seats: Array<{ repId: string; repName: string; priority?: number }>) {
  return seats.map((seat) => ({ repId: seat.repId, repName: seat.repName, priority: seat.priority }))
}

export function RepCommandDrawer({
  repId,
  onClose,
  reps,
  profiles,
  identities,
  canManage,
  canManageTargets,
  onChanged,
}: {
  repId: string | null
  onClose: () => void
  reps: Array<{ id: string; name: string }>
  profiles: Array<{ id: string; name: string }>
  identities: Array<{ id: string; profileId: string; channel: string; name: string }>
  canManage: boolean
  canManageTargets: boolean
  onChanged: () => void
}) {
  const router = useRouter()
  const [tab, setTab] = useState<Tab>('overview')
  const [payload, setPayload] = useState<RepCommandPayload | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [assignOpen, setAssignOpen] = useState(false)
  const [manageProfile, setManageProfile] = useState<CanonicalProfileAssignment | null>(null)
  const [targetDrafts, setTargetDrafts] = useState<Record<string, string>>({})
  const [capacityDraft, setCapacityDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!repId) return
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/admin/team-command/${repId}`)
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(typeof body.error === 'string' ? body.error : 'Could not load this rep.')
      setPayload(body as RepCommandPayload)
      setCapacityDraft(body.capacity?.available_minutes != null ? String(body.capacity.available_minutes) : '')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load this rep.')
    } finally {
      setLoading(false)
    }
  }, [repId])

  useEffect(() => {
    setPayload(null)
    setTab('overview')
    setTargetDrafts({})
    setNotice(null)
    void load()
  }, [load])

  async function saveTarget(plan: PlanRow) {
    const raw = targetDrafts[plan.planId]
    if (raw === undefined) return
    const value = Math.round(Number(raw))
    if (!Number.isFinite(value) || value <= 0) {
      setNotice('Target must be a positive number.')
      return
    }
    if (value < plan.completed) {
      setNotice(`Target ${value} is below the ${plan.completed} already credited — refused.`)
      return
    }
    setBusy(true)
    setNotice(null)
    try {
      const res = await fetch(`/api/admin/targets/${plan.planId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetCount: value }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(typeof body.error === 'string' ? body.error : 'Target could not be saved.')
      setNotice('Target saved.')
      await load()
      router.refresh()
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Target could not be saved.')
    } finally {
      setBusy(false)
    }
  }

  async function saveCapacity() {
    if (!repId) return
    const raw = capacityDraft.trim()
    const value = raw === '' ? null : Math.round(Number(raw))
    if (value !== null && (!Number.isFinite(value) || value <= 0 || value > 1440)) {
      setNotice('Available minutes must be between 1 and 1440, or blank.')
      return
    }
    setBusy(true)
    setNotice(null)
    try {
      const res = await fetch('/api/admin/capacity', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ repId, availableMinutes: value }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(typeof body.error === 'string' ? body.error : 'Capacity could not be saved.')
      setNotice('Capacity saved.')
      await load()
      router.refresh()
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Capacity could not be saved.')
    } finally {
      setBusy(false)
    }
  }

  const detail = payload?.detail
  const repName = detail?.repName ?? reps.find((rep) => rep.id === repId)?.name ?? 'Rep'

  return (
    <>
      <V4Drawer
        open={repId !== null}
        onClose={onClose}
        width="max-w-2xl"
        title={
          <div>
            <p className="text-[15px] font-medium text-ink">{repName}</p>
            <p className="mt-0.5 text-[12px] text-stone">
              {detail ? `${detail.businessDate} · ${detail.timezone}` : 'Loading…'}
            </p>
          </div>
        }
      >
        <div className="flex items-center gap-1 border-b border-line px-5 pt-3">
          {TABS.map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => setTab(item.key)}
              aria-pressed={tab === item.key}
              className={cn(
                'rounded-t-lg px-3 py-2 text-[12px] font-medium transition-colors',
                tab === item.key ? 'bg-bone-raised text-ink ring-1 ring-line' : 'text-graphite hover:text-ink',
              )}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="space-y-4 px-5 py-4">
          {loading && !payload ? <p className="text-[13px] text-stone">Loading…</p> : null}
          {error ? <InlineError>{error}</InlineError> : null}
          {notice ? <p role="status" className="text-[12px] text-graphite">{notice}</p> : null}

          {payload && detail ? (
            <>
              {tab === 'overview' ? (
                <OverviewTab payload={payload} canManage={canManage} onAssign={() => setAssignOpen(true)} />
              ) : null}
              {tab === 'assignments' ? (
                <AssignmentsTab
                  payload={payload}
                  canManage={canManage}
                  onAssign={() => setAssignOpen(true)}
                  onManage={setManageProfile}
                />
              ) : null}
              {tab === 'leads' ? (
                <LeadsTab payload={payload} reps={reps} onChanged={() => { void load(); router.refresh() }} />
              ) : null}
              {tab === 'tasks' ? <TasksTab payload={payload} /> : null}
              {tab === 'targets' ? (
                <TargetsTab
                  payload={payload}
                  canManageTargets={canManageTargets}
                  drafts={targetDrafts}
                  setDrafts={setTargetDrafts}
                  capacityDraft={capacityDraft}
                  setCapacityDraft={setCapacityDraft}
                  onSave={saveTarget}
                  onSaveCapacity={saveCapacity}
                  busy={busy}
                />
              ) : null}
              {tab === 'activity' ? (
                <TimelineTable rows={payload.timeline} now={Date.now()} empty="No activity recorded today." />
              ) : null}
              {tab === 'schedule' ? (
                <ScheduleTab payload={payload} />
              ) : null}
              {tab === 'history' ? <HistoryTab payload={payload} /> : null}
            </>
          ) : null}
        </div>
      </V4Drawer>

      {canManage && (
        <AssignmentDrawer
          open={assignOpen}
          onClose={() => setAssignOpen(false)}
          profiles={profiles}
          reps={reps}
          initialRepIds={repId ? [repId] : []}
        />
      )}

      {manageProfile ? (
        <ManagePeopleDialog
          profileId={manageProfile.profileId}
          identityId={manageProfile.identityChains[0]?.identityId ?? ''}
          identityName={manageProfile.identityChains[0]?.channel ?? manageProfile.profileName}
          channel={manageProfile.identityChains[0]?.channel ?? manageProfile.channels[0]}
          primaryRepId={manageProfile.identityChains[0]?.primaryRepId ?? null}
          operators={seatList(manageProfile.identityChains[0]?.operators ?? [])}
          backups={seatList(manageProfile.identityChains[0]?.backups ?? [])}
          reps={reps}
          onClose={() => setManageProfile(null)}
        />
      ) : null}
    </>
  )
}

function LeadsTab({
  payload,
  reps,
  onChanged,
}: {
  payload: RepCommandPayload
  reps: Array<{ id: string; name: string }>
  onChanged: () => void
}) {
  const { leads, detail } = payload
  const [pendingId, setPendingId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function transfer(leadId: string, toRepId: string) {
    setPendingId(leadId)
    setError(null)
    try {
      const res = await fetch(`/api/leads/${leadId}/owner`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ toRepId: toRepId || null, reason: 'Ownership transfer from the command center' }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(typeof body.error === 'string' ? body.error : 'Transfer failed')
      onChanged()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Transfer failed')
    } finally {
      setPendingId(null)
    }
  }

  if (leads.length === 0) return <p className="text-[13px] text-graphite">No leads owned by this rep.</p>
  return (
    <div className="space-y-2">
      {error ? <p role="alert" className="text-[12px] text-status-danger">{error}</p> : null}
      <ul className="space-y-2">
        {leads.map((lead) => (
          <li key={lead.id} className="rounded-lg border border-line bg-bone-raised px-3 py-2">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate text-[13px] font-medium text-ink">{lead.contactName ?? 'Lead'}</p>
                <p className="mt-0.5 truncate text-[11px] text-stone">
                  {lead.company ?? '—'} · {lead.status ?? '—'}
                </p>
              </div>
              <Link href={`/leads/${lead.id}`} className="shrink-0 rounded-md border border-line px-2 py-1 text-[11px] font-medium text-graphite transition-colors hover:text-ink">
                Open
              </Link>
            </div>
            {reps.length > 0 ? (
              <div className="mt-2 flex items-center gap-1.5">
                <select
                  id={`lead-owner-${lead.id}`}
                  aria-label={`New owner for ${lead.contactName ?? 'lead'}`}
                  defaultValue=""
                  disabled={pendingId === lead.id}
                  className="h-8 min-w-0 flex-1 rounded-md border border-line bg-bone px-2 text-[12px] text-ink disabled:opacity-50"
                >
                  <option value="">Unassign…</option>
                  {reps.filter((rep) => rep.id !== detail.repId).map((rep) => (
                    <option key={rep.id} value={rep.id}>{rep.name}</option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={pendingId === lead.id}
                  onClick={(event) => {
                    const select = event.currentTarget.parentElement?.querySelector('select')
                    void transfer(lead.id, select?.value ?? '')
                  }}
                  className="shrink-0 rounded-md bg-solid px-2.5 py-1.5 text-[11px] font-medium text-on-solid transition-transform active:scale-[0.98] disabled:opacity-50"
                >
                  {pendingId === lead.id ? 'Moving…' : 'Transfer'}
                </button>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
      <p className="text-[11px] text-stone">{leads.length} lead{leads.length === 1 ? '' : 's'} owned by {detail.repName}.</p>
    </div>
  )
}

function TasksTab({ payload }: { payload: RepCommandPayload }) {
  const { tasks, detail } = payload
  const followUps = tasks.filter((task) => task.followUp)
  const open = tasks.filter((task) => !task.followUp)
  if (tasks.length === 0) return <p className="text-[13px] text-graphite">No open tasks assigned to this rep.</p>
  return (
    <div className="space-y-4">
      <div>
        <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-stone">Follow-ups ({followUps.length})</p>
        {followUps.length === 0 ? (
          <p className="mt-1 text-[12px] text-graphite">No follow-ups assigned.</p>
        ) : (
          <ul className="mt-1.5 space-y-1.5">
            {followUps.map((task) => (
              <li key={task.id} className="flex items-center justify-between gap-2 rounded-lg border border-line bg-bone-raised px-3 py-2">
                <span className="min-w-0 truncate text-[12px] text-ink">{task.title}</span>
                <span className="shrink-0 text-[11px] text-stone">{task.dueAt ? new Date(task.dueAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }) : 'no due date'}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div>
        <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-stone">Tasks ({open.length})</p>
        <ul className="mt-1.5 space-y-1.5">
          {open.map((task) => (
            <li key={task.id} className="flex items-center justify-between gap-2 rounded-lg border border-line bg-bone-raised px-3 py-2">
              <span className="min-w-0">
                <span className="block truncate text-[12px] text-ink">{task.title}</span>
                <span className="text-[10px] text-stone">{task.kind?.replace(/_/g, ' ')} · {task.status.toLowerCase()}</span>
              </span>
              <span className="shrink-0 text-[11px] text-stone">{task.dueAt ? new Date(task.dueAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }) : '—'}</span>
            </li>
          ))}
        </ul>
        <p className="mt-2 text-[11px] text-stone">{tasks.length} open for {detail.repName}.</p>
      </div>
    </div>
  )
}

function OverviewTab({
  payload,
  canManage,
  onAssign,
}: {
  payload: RepCommandPayload
  canManage: boolean
  onAssign: () => void
}) {
  const { detail, daily, profiles } = payload
  const stats: Array<{ label: string; value: string }> = [
    { label: 'State', value: detail.state.replace(/_/g, ' ').toLowerCase() },
    { label: 'Check-in', value: detail.checkInAt ? new Date(detail.checkInAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: detail.timezone }) : '—' },
    { label: 'Closed', value: detail.closedAt ? new Date(detail.closedAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: detail.timezone }) : '—' },
    { label: 'Assigned', value: String(daily?.assigned ?? 0) },
    { label: 'Completed', value: String(daily?.completed ?? 0) },
    { label: 'Remaining', value: String(daily?.remaining ?? 0) },
    { label: 'Replies waiting', value: String(detail.repliesWaiting) },
    { label: 'Follow-ups due', value: String(detail.followUpsDue) },
    { label: 'Actions today', value: String(detail.actionsToday) },
    { label: 'Last activity', value: detail.lastActivityAt ? new Date(detail.lastActivityAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: detail.timezone }) : '—' },
  ]
  return (
    <div className="space-y-4">
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {stats.map((stat) => (
          <div key={stat.label} className="rounded-lg border border-line bg-bone-raised px-3 py-2">
            <dt className="text-[10px] uppercase tracking-[0.14em] text-stone">{stat.label}</dt>
            <dd className="mt-0.5 text-[13px] tabular-nums text-ink">{stat.value}</dd>
          </div>
        ))}
      </dl>

      <div className="rounded-lg border border-line bg-bone-raised px-3 py-2">
        <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-stone">Warnings &amp; blockers</p>
        {detail.warnings.length === 0 ? (
          <p className="mt-1 text-[12px] text-graphite">No warnings recorded today.</p>
        ) : (
          <ul className="mt-1.5 space-y-1">
            {detail.warnings.map((warning) => (
              <li key={`${warning.type}-${warning.createdAt}`} className="text-[12px] text-graphite">
                <span className="font-medium text-ink">{warning.title}</span> · {warning.body}
              </li>
            ))}
          </ul>
        )}
        {detail.exceptionState !== 'NONE' ? (
          <p className="mt-2 text-[12px] text-ink">
            Exception: {detail.exceptionState.toLowerCase()}
            {detail.exceptionReason ? ` · ${detail.exceptionReason}` : ''}
          </p>
        ) : null}
      </div>

      <div className="flex flex-wrap gap-2">
        {canManage ? (
          <button
            type="button"
            onClick={onAssign}
            className="rounded-lg bg-solid px-3 py-1.5 text-[12px] font-medium text-on-solid transition-transform active:scale-[0.98]"
          >
            Assign profile
          </button>
        ) : null}
        <Link
          href={`/team/${detail.repId}`}
          className="rounded-lg border border-line px-3 py-1.5 text-[12px] font-medium text-graphite transition-colors hover:text-ink"
        >
          Open rep 360
        </Link>
        <Link
          href={`/admin/handoff?from=${detail.repId}`}
          className="rounded-lg border border-line px-3 py-1.5 text-[12px] font-medium text-graphite transition-colors hover:text-ink"
        >
          Transfer work
        </Link>
        <span className="text-[12px] text-stone">{profiles.length} profile{profiles.length === 1 ? '' : 's'} assigned</span>
      </div>
    </div>
  )
}

function AssignmentsTab({
  payload,
  canManage,
  onAssign,
  onManage,
}: {
  payload: RepCommandPayload
  canManage: boolean
  onAssign: () => void
  onManage: (profile: CanonicalProfileAssignment) => void
}) {
  const { profiles, detail } = payload
  if (profiles.length === 0) {
    return (
      <div className="space-y-3">
        <p className="text-[13px] text-graphite">No profiles assigned to this rep.</p>
        {canManage ? (
          <button type="button" onClick={onAssign} className="rounded-lg bg-solid px-3 py-1.5 text-[12px] font-medium text-on-solid">
            Assign profile
          </button>
        ) : null}
      </div>
    )
  }
  return (
    <div className="space-y-2">
      {canManage ? (
        <div>
          <button type="button" onClick={onAssign} className="rounded-lg bg-solid px-3 py-1.5 text-[12px] font-medium text-on-solid">
            Assign profile
          </button>
        </div>
      ) : null}
      <ul className="space-y-2">
        {profiles.map((profile) => {
          const role = profile.primaryRepId === detail.repId ? 'PRIMARY' : profile.operators.some((seat) => seat.repId === detail.repId) ? 'OPERATOR' : 'BACKUP'
          const identity = detail.identities.find((row) => profile.identityIds.includes(row.id))
          return (
            <li key={profile.profileId} className="rounded-lg border border-line bg-bone-raised px-3 py-2">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <Link href={`/team/profiles/${profile.profileId}`} className="truncate text-[13px] font-medium text-ink hover:underline">
                    {profile.profileName}
                  </Link>
                  <p className="mt-0.5 text-[11px] text-stone">
                    {profile.channels.join(', ') || '—'}
                    {identity ? ` · ${identity.name}` : ''}
                  </p>
                </div>
                <V4Chip tone={role === 'PRIMARY' ? 'info' : 'neutral'}>{role.toLowerCase()}</V4Chip>
              </div>
              {profile.needsReview ? (
                <p className="mt-1 text-[11px] text-status-warning">{profile.reviewReasons.join(' · ')}</p>
              ) : null}
              {canManage ? (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => onManage(profile)}
                    className="rounded-md border border-line px-2 py-1 text-[11px] font-medium text-graphite transition-colors hover:text-ink"
                  >
                    Manage people
                  </button>
                  <Link
                    href={`/admin/handoff?from=${detail.repId}&to=${profile.primaryRepId ?? ''}`}
                    className="rounded-md border border-line px-2 py-1 text-[11px] font-medium text-graphite transition-colors hover:text-ink"
                  >
                    Change primary
                  </Link>
                </div>
              ) : null}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

function TargetsTab({
  payload,
  canManageTargets,
  drafts,
  setDrafts,
  capacityDraft,
  setCapacityDraft,
  onSave,
  onSaveCapacity,
  busy,
}: {
  payload: RepCommandPayload
  canManageTargets: boolean
  drafts: Record<string, string>
  setDrafts: (value: Record<string, string>) => void
  capacityDraft: string
  setCapacityDraft: (value: string) => void
  onSave: (plan: PlanRow) => void
  onSaveCapacity: () => void
  busy: boolean
}) {
  const { plans, capacity, detail } = payload
  const dirty = plans.filter((plan) => drafts[plan.planId] !== undefined)
  return (
    <div className="space-y-4">
      <div>
        <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-stone">Capacity</p>
        <div className="mt-1.5 flex flex-wrap items-center gap-2">
          <input
            type="number"
            min={1}
            max={1440}
            value={capacityDraft}
            onChange={(event) => setCapacityDraft(event.target.value)}
            aria-label="Available minutes per day"
            disabled={!canManageTargets}
            placeholder="Not configured"
            className="h-9 w-32 rounded-lg border border-line bg-bone px-2 text-[13px] text-ink placeholder:text-stone disabled:opacity-60"
          />
          {canManageTargets ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void onSaveCapacity()}
              className="rounded-lg border border-line px-3 py-1.5 text-[12px] font-medium text-graphite transition-colors hover:text-ink disabled:opacity-50"
            >
              Save capacity
            </button>
          ) : null}
          <span className="text-[12px] text-stone">
            {capacity?.available_minutes != null ? `${capacity.available_minutes} min available` : 'Capacity not configured'}
          </span>
        </div>
      </div>

      {plans.length === 0 ? (
        <p className="text-[13px] text-graphite">No daily targets for this rep.</p>
      ) : (
        <table className="w-full text-left">
          <thead>
            <tr className="border-b border-line text-[10px] uppercase tracking-[0.12em] text-stone">
              <th className="py-2 pr-3 font-medium">Activity</th>
              <th className="py-2 pr-3 font-medium">Account</th>
              <th className="py-2 pr-3 text-right font-medium">Target</th>
              <th className="py-2 pr-3 text-right font-medium">Done</th>
              <th className="py-2 pr-3 text-right font-medium">Left</th>
              {canManageTargets ? <th className="py-2 text-right font-medium">Edit</th> : null}
            </tr>
          </thead>
          <tbody>
            {plans.map((plan) => {
              const draft = drafts[plan.planId]
              return (
                <tr key={plan.planId} className="border-b border-line/60 last:border-0">
                  <td className="py-2.5 pr-3 text-[12px] text-ink">{plan.activityType.replace(/_/g, ' ')}</td>
                  <td className="py-2.5 pr-3 text-[12px] text-graphite">
                    {plan.identityName} <span className="text-stone">· {plan.channel}</span>
                  </td>
                  <td className="py-2.5 pr-3 text-right text-[12px] tabular-nums text-graphite">{plan.targetCount}</td>
                  <td className="py-2.5 pr-3 text-right text-[12px] tabular-nums text-graphite">{plan.completed}</td>
                  <td className="py-2.5 pr-3 text-right text-[12px] tabular-nums text-ink">
                    {Math.max(0, plan.targetCount - plan.completed)}
                  </td>
                  {canManageTargets ? (
                    <td className="py-2.5 text-right">
                      <input
                        type="number"
                        min={1}
                        value={draft ?? String(plan.targetCount)}
                        onChange={(event) => setDrafts({ ...drafts, [plan.planId]: event.target.value })}
                        aria-label={`Target for ${plan.activityType}`}
                        className="h-8 w-20 rounded-md border border-line bg-bone px-2 text-right text-[12px] tabular-nums text-ink"
                      />
                    </td>
                  ) : null}
                </tr>
              )
            })}
          </tbody>
          <tfoot>
            <tr className="border-t border-line text-[12px] font-medium text-ink">
              <td className="py-2.5 pr-3">Total</td>
              <td className="py-2.5 pr-3 text-stone"></td>
              <td className="py-2.5 pr-3 text-right tabular-nums">{detail.totals.target}</td>
              <td className="py-2.5 pr-3 text-right tabular-nums">{detail.totals.completed}</td>
              <td className="py-2.5 pr-3 text-right tabular-nums">{detail.totals.remaining}</td>
              {canManageTargets ? (
                <td className="py-2.5 text-right">
                  <button
                    type="button"
                    disabled={busy || dirty.length === 0}
                    onClick={() => dirty.forEach((plan) => void onSave(plan))}
                    className="rounded-lg bg-solid px-3 py-1.5 text-[12px] font-medium text-on-solid transition-transform active:scale-[0.98] disabled:opacity-50"
                  >
                    Save changes
                  </button>
                </td>
              ) : null}
            </tr>
          </tfoot>
        </table>
      )}
      <p className="text-[11px] text-stone">
        {detail.totals.target} assigned · {detail.totals.completed} credited · {detail.totals.remaining} remaining.
        Targets are never reduced below credited work.
      </p>
    </div>
  )
}

function ScheduleTab({ payload }: { payload: RepCommandPayload }) {
  const { detail } = payload
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <div className="rounded-lg border border-line bg-bone-raised px-3 py-2">
          <p className="text-[10px] uppercase tracking-[0.14em] text-stone">Check-in</p>
          <p className="mt-0.5 text-[13px] tabular-nums text-ink">{detail.checkInAt ? new Date(detail.checkInAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: detail.timezone }) : '—'}</p>
        </div>
        <div className="rounded-lg border border-line bg-bone-raised px-3 py-2">
          <p className="text-[10px] uppercase tracking-[0.14em] text-stone">Closed</p>
          <p className="mt-0.5 text-[13px] tabular-nums text-ink">{detail.closedAt ? new Date(detail.closedAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: detail.timezone }) : '—'}</p>
        </div>
        <div className="rounded-lg border border-line bg-bone-raised px-3 py-2">
          <p className="text-[10px] uppercase tracking-[0.14em] text-stone">Minutes left</p>
          <p className="mt-0.5 text-[13px] tabular-nums text-ink">{detail.minutesRemaining}</p>
        </div>
        <div className="rounded-lg border border-line bg-bone-raised px-3 py-2">
          <p className="text-[10px] uppercase tracking-[0.14em] text-stone">Availability</p>
          <p className="mt-0.5 text-[13px] text-ink">{payload.availability?.toLowerCase().replace(/_/g, ' ') ?? 'available'}</p>
        </div>
      </div>
      <RepAvailabilityControl repId={detail.repId} initial={payload.availability} />
      <Link href="/settings" className="inline-block rounded-lg border border-line px-3 py-1.5 text-[12px] font-medium text-graphite transition-colors hover:text-ink">
        Organization operating hours
      </Link>
    </div>
  )
}

function HistoryTab({ payload }: { payload: RepCommandPayload }) {
  if (payload.audit.length === 0) return <p className="text-[13px] text-graphite">No assignment or coverage changes recorded yet.</p>
  return (
    <ul className="space-y-2">
      {payload.audit.map((event) => (
        <li key={event.id} className="rounded-lg border border-line bg-bone-raised px-3 py-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-medium text-ink">{event.action.replace(/_/g, ' ')}</span>
            <span className="text-[11px] text-stone">{event.at ? new Date(event.at).toLocaleString('en-GB', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: 'short' }) : '—'}</span>
          </div>
          <p className="mt-0.5 text-[11px] text-graphite">
            {event.kind} · {event.entity} · by {event.actor}
            {event.reason ? ` · ${event.reason}` : ''}
          </p>
          {event.after && typeof event.after === 'object' ? (
            <pre className="mt-1 overflow-x-auto rounded-md bg-bone p-2 text-[11px] text-graphite">
              {JSON.stringify(event.after)}
            </pre>
          ) : null}
        </li>
      ))}
    </ul>
  )
}
