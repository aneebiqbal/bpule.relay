'use client'

/**
 * Quick assign — the one shared drawer for owner-to-rep work.
 *
 * Two modes, both routed through canonical writers only:
 *   Requirement → POST /api/admin/work-setup (a recurring channel requirement:
 *                 seat + daily lane target). A one-off date becomes a task.
 *   Task        → POST /api/tasks (a one-time or client-specific assignment).
 *
 * It previews the channel's current requirement/seats before saving, so the
 * owner sees the workload they are adding to. No second target or task store.
 */
import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { V4Chip, V4Drawer } from '@/components/v4/primitives'
import { cn } from 'cn'
import { activityLabel, type DefaultDailyTarget } from '@/lib/accountability/default-targets'
import { channelLabel } from '@/lib/profiles/channel'

export interface QuickAssignIdentity {
  id: string
  profileId: string
  channel: string
  name: string
}

interface WorkSetupRow {
  identityId: string
  identityName: string
  channel: string
  profileId: string | null
  profileName: string | null
  primaryRepId: string | null
  operators: Array<{ repId: string; repName: string }>
  backups: Array<{ repId: string; repName: string }>
  lanes: Array<{ activityType: string; targetCount: number; completed?: number }>
}

interface WorkSetupPayload {
  rows?: WorkSetupRow[]
  presets?: Record<string, DefaultDailyTarget[]>
}

const TASK_KINDS = [
  { value: 'REVIEW', label: 'Review' },
  { value: 'REQUEST_UPDATE', label: 'Request update' },
  { value: 'CALL', label: 'Call' },
  { value: 'RESEARCH', label: 'Research' },
  { value: 'PREPARE_PROPOSAL', label: 'Prepare proposal' },
  { value: 'FOLLOW_UP', label: 'Follow-up' },
  { value: 'ADMIN', label: 'Admin' },
  { value: 'CUSTOM', label: 'Custom' },
] as const

const PRIORITIES = ['LOW', 'NORMAL', 'HIGH', 'CRITICAL'] as const

function todayLocal(): string {
  return new Date().toISOString().slice(0, 10)
}

function localDue(date: string): string {
  return `${date}T17:00:00`
}

export function QuickAssignDrawer({
  open,
  onClose,
  reps,
  profiles,
  identities,
  canManageTargets,
  initialMode = 'requirement',
  initialRepId,
  initialProfileId,
  initialIdentityId,
  initialTitle,
}: {
  open: boolean
  onClose: () => void
  reps: Array<{ id: string; name: string }>
  profiles: Array<{ id: string; name: string }>
  identities: QuickAssignIdentity[]
  canManageTargets: boolean
  initialMode?: 'requirement' | 'task'
  initialRepId?: string
  initialProfileId?: string
  initialIdentityId?: string
  initialTitle?: string
}) {
  const router = useRouter()
  const [mode, setMode] = useState<'requirement' | 'task'>(initialMode)
  const [repId, setRepId] = useState(initialRepId ?? '')
  const [profileId, setProfileId] = useState(initialProfileId ?? '')
  const [identityId, setIdentityId] = useState(initialIdentityId ?? '')
  const [activityType, setActivityType] = useState('')
  const [quantity, setQuantity] = useState('30')
  const [recurrence, setRecurrence] = useState<'daily' | 'once'>('daily')
  const [deadline, setDeadline] = useState(todayLocal())
  const [kind, setKind] = useState<string>('REVIEW')
  const [title, setTitle] = useState(initialTitle ?? '')
  const [priority, setPriority] = useState<string>('NORMAL')
  const [setup, setSetup] = useState<WorkSetupPayload | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setMode(initialMode)
    setRepId(initialRepId ?? '')
    setProfileId(initialProfileId ?? '')
    setIdentityId(initialIdentityId ?? '')
    setActivityType('')
    setQuantity('30')
    setRecurrence('daily')
    setDeadline(todayLocal())
    setKind('REVIEW')
    setTitle(initialTitle ?? '')
    setPriority('NORMAL')
    setError(null)
    setNotice(null)
    setSetup(null)
  }, [open, initialMode, initialRepId, initialProfileId, initialIdentityId, initialTitle])

  const identitiesForProfile = useMemo(
    () => identities.filter((row) => !profileId || row.profileId === profileId),
    [identities, profileId],
  )
  const selectedIdentity = identities.find((row) => row.id === identityId) ?? null

  // Preview the canonical account for the chosen channel: current requirement,
  // seats and presets. Never a second source of truth.
  useEffect(() => {
    if (!open || mode !== 'requirement' || !identityId) {
      setSetup(null)
      return
    }
    let cancelled = false
    void (async () => {
      try {
        const res = await fetch('/api/admin/work-setup', { cache: 'no-store' })
        const body = (await res.json().catch(() => ({}))) as WorkSetupPayload
        if (cancelled) return
        setSetup(res.ok ? body : null)
      } catch {
        if (!cancelled) setSetup(null)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [open, mode, identityId])

  const setupRow = setup?.rows?.find((row) => row.identityId === identityId) ?? null
  const presets = selectedIdentity ? setup?.presets?.[selectedIdentity.channel] ?? [] : []
  const activityOptions = presets.length
    ? presets.map((row) => ({ value: row.activityType, label: activityLabel(row.activityType as never) }))
    : []

  const requirementTotal = (setupRow?.lanes ?? []).reduce((sum, lane) => sum + (lane.targetCount > 0 ? lane.targetCount : 0), 0)

  function switchMode(next: 'requirement' | 'task') {
    setMode(next)
    setError(null)
    setNotice(null)
  }

  async function save() {
    setError(null)
    setNotice(null)

    if (!repId) {
      setError('Choose an employee.')
      return
    }

    if (mode === 'requirement') {
      if (!identityId) {
        setError('Choose a professional identity and channel.')
        return
      }
      if (!activityType) {
        setError('Choose an activity.')
        return
      }
      const targetCount = Math.round(Number(quantity))
      if (!Number.isFinite(targetCount) || targetCount <= 0) {
        setError('Quantity must be a positive number.')
        return
      }
      if (recurrence === 'once') {
        // A one-date expectation is a task, not a daily lane.
        await saveTask({
          kind: 'CUSTOM',
          title: `${activityLabel(activityType as never)} — ${channelLabel(selectedIdentity?.channel ?? 'other')}`,
          dueAt: localDue(deadline),
          quantityTarget: targetCount,
        })
        return
      }
      setBusy(true)
      try {
        const res = await fetch('/api/admin/work-setup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            identityId,
            primaryRepId: setupRow?.primaryRepId ?? repId,
            operators: setupRow?.operators ?? [],
            backups: setupRow?.backups ?? [],
            actorRepId: repId,
            targets: [{ activityType, targetCount }],
            allocations: [{ activityType, repId, targetCount }],
            expectedRevision: undefined,
          }),
        })
        const body = await res.json().catch(() => ({}))
        if (res.status === 409) throw new Error(typeof body.error === 'string' ? body.error : 'Changed by someone else. Refresh and retry.')
        if (!res.ok) throw new Error(typeof body.error === 'string' ? body.error : 'Could not save the requirement.')
        setNotice(`Saved. ${reps.find((r) => r.id === repId)?.name ?? 'Employee'} now carries ${targetCount} ${activityLabel(activityType as never)} on this channel.`)
        router.refresh()
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not save the requirement.')
      } finally {
        setBusy(false)
      }
      return
    }

    if (!title.trim()) {
      setError('A task needs a title.')
      return
    }
    await saveTask({ kind, title: title.trim(), dueAt: deadline ? localDue(deadline) : null, quantityTarget: null })
  }

  async function saveTask(input: { kind: string; title: string; dueAt: string | null; quantityTarget: number | null }) {
    setBusy(true)
    try {
      const res = await fetch('/api/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          assigneeRepId: repId,
          kind: input.kind,
          title: input.title,
          priority,
          dueAt: input.dueAt,
          profileId: profileId || null,
          revenueIdentityId: identityId || null,
          quantityTarget: input.quantityTarget,
        }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(typeof body.error === 'string' ? body.error : 'Could not create the task.')
      setNotice(`Assigned to ${reps.find((r) => r.id === repId)?.name ?? 'employee'}. It appears on their dashboard, tasks and channel workspace immediately.`)
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create the task.')
    } finally {
      setBusy(false)
    }
  }

  const canSave = canManageTargets && (mode === 'task' || Boolean(identityId))

  return (
    <V4Drawer
      open={open}
      onClose={onClose}
      width="max-w-2xl"
      title={
        <div>
          <p className="text-[15px] font-medium text-ink">Assign work</p>
          <p className="mt-0.5 text-[12px] text-stone">
            One drawer for a recurring requirement or a one-off assignment. Every save goes through the canonical writer.
          </p>
        </div>
      }
    >
      <div className="space-y-4 px-5 py-4">
        <div className="inline-flex rounded-lg bg-bone p-0.5 ring-1 ring-line" role="tablist" aria-label="Assignment type">
          {(
            [
              { key: 'requirement', label: 'Recurring requirement' },
              { key: 'task', label: 'One-off / client task' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={mode === tab.key}
              onClick={() => switchMode(tab.key)}
              className={cn(
                'rounded-md px-3 py-1.5 text-[12px] font-medium transition-colors',
                mode === tab.key ? 'bg-bone-raised text-ink shadow-sm ring-1 ring-line' : 'text-stone hover:text-ink',
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="block">
            <span className="text-[10px] uppercase tracking-[0.12em] text-stone">Employee</span>
            <select
              aria-label="Employee"
              value={repId}
              onChange={(event) => setRepId(event.target.value)}
              className="mt-1 h-9 w-full rounded-md border border-line bg-bone px-2 text-[13px] text-ink"
            >
              <option value="">Choose…</option>
              {reps.map((rep) => (
                <option key={rep.id} value={rep.id}>{rep.name}</option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="text-[10px] uppercase tracking-[0.12em] text-stone">Professional identity</span>
            <select
              aria-label="Professional identity"
              value={profileId}
              onChange={(event) => {
                setProfileId(event.target.value)
                setIdentityId('')
                setActivityType('')
              }}
              className="mt-1 h-9 w-full rounded-md border border-line bg-bone px-2 text-[13px] text-ink"
            >
              <option value="">Choose…</option>
              {profiles.map((profile) => (
                <option key={profile.id} value={profile.id}>{profile.name}</option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="text-[10px] uppercase tracking-[0.12em] text-stone">Channel</span>
            <select
              aria-label="Channel"
              value={identityId}
              onChange={(event) => {
                setIdentityId(event.target.value)
                setActivityType('')
              }}
              disabled={!profileId}
              className="mt-1 h-9 w-full rounded-md border border-line bg-bone px-2 text-[13px] text-ink disabled:opacity-60"
            >
              <option value="">Choose…</option>
              {identitiesForProfile.map((row) => (
                <option key={row.id} value={row.id}>
                  {channelLabel(row.channel)} · {row.name}
                </option>
              ))}
            </select>
          </label>

          {mode === 'requirement' ? (
            <>
              <label className="block">
                <span className="text-[10px] uppercase tracking-[0.12em] text-stone">Activity</span>
                <select
                  aria-label="Activity"
                  value={activityType}
                  onChange={(event) => setActivityType(event.target.value)}
                  disabled={!identityId || activityOptions.length === 0}
                  className="mt-1 h-9 w-full rounded-md border border-line bg-bone px-2 text-[13px] text-ink disabled:opacity-60"
                >
                  <option value="">
                    {activityOptions.length === 0 ? 'No enabled activity for this channel' : 'Choose…'}
                  </option>
                  {activityOptions.map((row) => (
                    <option key={row.value} value={row.value}>{row.label}</option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="text-[10px] uppercase tracking-[0.12em] text-stone">Quantity</span>
                <input
                  aria-label="Quantity"
                  type="number"
                  min={1}
                  inputMode="numeric"
                  value={quantity}
                  onChange={(event) => setQuantity(event.target.value)}
                  className="mt-1 h-9 w-full rounded-md border border-line bg-bone px-2 text-[13px] tabular-nums text-ink"
                />
              </label>
              <label className="block">
                <span className="text-[10px] uppercase tracking-[0.12em] text-stone">Recurrence</span>
                <select
                  aria-label="Recurrence"
                  value={recurrence}
                  onChange={(event) => setRecurrence(event.target.value as typeof recurrence)}
                  className="mt-1 h-9 w-full rounded-md border border-line bg-bone px-2 text-[13px] text-ink"
                >
                  <option value="daily">Daily requirement</option>
                  <option value="once">One date (creates a task)</option>
                </select>
              </label>
              <label className="block">
                <span className="text-[10px] uppercase tracking-[0.12em] text-stone">Date</span>
                <input
                  aria-label="Requirement date"
                  type="date"
                  value={deadline}
                  onChange={(event) => setDeadline(event.target.value)}
                  className="mt-1 h-9 w-full rounded-md border border-line bg-bone px-2 text-[13px] text-ink"
                />
              </label>
            </>
          ) : (
            <>
              <label className="block sm:col-span-2">
                <span className="text-[10px] uppercase tracking-[0.12em] text-stone">Task title</span>
                <input
                  aria-label="Task title"
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  placeholder="Prepare personalized outreach"
                  className="mt-1 h-9 w-full rounded-md border border-line bg-bone px-2 text-[13px] text-ink"
                />
              </label>
              <label className="block">
                <span className="text-[10px] uppercase tracking-[0.12em] text-stone">Type</span>
                <select
                  aria-label="Task type"
                  value={kind}
                  onChange={(event) => setKind(event.target.value)}
                  className="mt-1 h-9 w-full rounded-md border border-line bg-bone px-2 text-[13px] text-ink"
                >
                  {TASK_KINDS.map((row) => (
                    <option key={row.value} value={row.value}>{row.label}</option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="text-[10px] uppercase tracking-[0.12em] text-stone">Priority</span>
                <select
                  aria-label="Task priority"
                  value={priority}
                  onChange={(event) => setPriority(event.target.value)}
                  className="mt-1 h-9 w-full rounded-md border border-line bg-bone px-2 text-[13px] text-ink"
                >
                  {PRIORITIES.map((row) => (
                    <option key={row} value={row}>{row.charAt(0) + row.slice(1).toLowerCase()}</option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="text-[10px] uppercase tracking-[0.12em] text-stone">Due</span>
                <input
                  aria-label="Task due date"
                  type="date"
                  value={deadline}
                  onChange={(event) => setDeadline(event.target.value)}
                  className="mt-1 h-9 w-full rounded-md border border-line bg-bone px-2 text-[13px] text-ink"
                />
              </label>
            </>
          )}
        </div>

        {mode === 'requirement' && identityId ? (
          <div className="rounded-xl border border-line bg-bone-raised p-3 text-[12px] text-graphite">
            <p className="text-[10px] font-medium uppercase tracking-[0.14em] text-stone">Existing workload on this channel</p>
            {setupRow ? (
              <div className="mt-1.5 space-y-0.5">
                <p>
                  Current requirement <span className="font-medium tabular-nums text-ink">{requirementTotal}</span>
                  {requirementTotal > 0 ? '/day' : ' · none set'}
                </p>
                <p>
                  Primary <span className="text-ink">{setupRow.primaryRepId ? reps.find((r) => r.id === setupRow.primaryRepId)?.name ?? 'Assigned' : 'Unassigned'}</span>
                  {' · '}Operators {setupRow.operators.length > 0 ? setupRow.operators.map((row) => row.repName).join(', ') : 'none'}
                  {' · '}Backups {setupRow.backups.length > 0 ? setupRow.backups.map((row) => row.repName).join(', ') : 'none'}
                </p>
              </div>
            ) : (
              <p className="mt-1.5 text-stone">Loading current requirement…</p>
            )}
          </div>
        ) : null}

        {error ? <p role="alert" className="rounded-md bg-status-danger/10 px-3 py-2 text-[12px] text-status-danger ring-1 ring-status-danger/20">{error}</p> : null}
        {notice ? <p className="rounded-md bg-status-success/10 px-3 py-2 text-[12px] text-status-success ring-1 ring-status-success/20">{notice}</p> : null}

        <div className="flex items-center justify-between gap-3 border-t border-line pt-3">
          <p className="text-[11px] text-stone">
            {mode === 'requirement'
              ? 'The requirement lands on the rep’s dashboard, tasks and channel workspace.'
              : 'The task lands on the assignee’s dashboard and task board.'}
          </p>
          <button
            type="button"
            onClick={() => void save()}
            disabled={busy || !canSave}
            className="inline-flex items-center gap-1.5 rounded-lg bg-solid px-4 py-1.5 text-[12px] font-medium text-on-solid transition-transform active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy ? 'Saving…' : 'Save assignment'}
          </button>
        </div>
      </div>
    </V4Drawer>
  )
}
