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
import { AlertTriangle, ChevronRight } from 'lucide-react'
import { V4Chip, V4Drawer } from '@/components/v4/primitives'
import { cn } from 'cn'
import { activityLabel, type DefaultDailyTarget } from '@/lib/accountability/default-targets'
import { channelLabel } from '@/lib/profiles/channel'
import { legacyChannelSlug, type ActivityCatalog } from '@/lib/execution/activity-catalog'
import { useChannelLabels } from '@/components/ui/channel-label-registry'
import type { AssignmentRemovalPreview } from '@/lib/operations/assignment-admin'

export interface QuickAssignIdentity {
  id: string
  profileId: string
  channel: string
  /** Canonical channel reference; wins over the legacy enum for naming. */
  channelId?: string | null
  name: string
}

interface WorkSetupRow {
  identityId: string
  identityName: string
  channel: string
  channelId?: string | null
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
  catalog?: ActivityCatalog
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
  initialMode?: 'requirement' | 'task' | 'manage'
  initialRepId?: string
  initialProfileId?: string
  initialIdentityId?: string
  initialTitle?: string
}) {
  const router = useRouter()
  const channelLabels = useChannelLabels()
  const [mode, setMode] = useState<'requirement' | 'task' | 'manage'>(initialMode)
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
  const [previews, setPreviews] = useState<Record<string, AssignmentRemovalPreview>>({})
  const [previewError, setPreviewError] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<{ identityId: string; mode: 'end' | 'delete' } | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [bulkResult, setBulkResult] = useState<string | null>(null)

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
    setPreviews({})
    setPreviewError(null)
    setConfirm(null)
    setSelected(new Set())
    setBulkResult(null)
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
  // A configured channel's own activities come from the canonical catalog, so
  // Fiverr / Contra / any custom channel is assignable here without a code
  // change. The legacy enum presets remain the fallback for built-in channels.
  const catalog = setup?.catalog ?? { channels: [], definitions: [], aliases: [] }
  const catalogChannelId = setupRow?.channelId
    ?? (selectedIdentity
      ? catalog.channels.find((channel) => channel.organizationId === null && channel.slug === legacyChannelSlug(selectedIdentity.channel))?.id
      : undefined)
  const catalogActivities = catalogChannelId
    ? catalog.definitions
        .filter((definition) => definition.channelId === catalogChannelId && definition.enabled && definition.effectiveUntil === null)
        .map((definition) => ({ value: definition.key, label: definition.label }))
    : []
  const activityOptions = catalogActivities.length
    ? catalogActivities
    : presets.map((row) => ({ value: row.activityType, label: activityLabel(row.activityType as never) }))

  const requirementTotal = (setupRow?.lanes ?? []).reduce((sum, lane) => sum + (lane.targetCount > 0 ? lane.targetCount : 0), 0)

  function switchMode(next: 'requirement' | 'task' | 'manage') {
    setMode(next)
    setError(null)
    setNotice(null)
  }

  // Manage mode previews every channel this employee currently holds, so the
  // owner sees the real dependency state before deleting anything.
  useEffect(() => {
    if (!open || mode !== 'manage' || !repId) {
      setPreviews({})
      setPreviewError(null)
      return
    }
    let cancelled = false
    void (async () => {
      try {
        const res = await fetch(`/api/admin/assignments/removal?repId=${encodeURIComponent(repId)}`, { cache: 'no-store' })
        const body = (await res.json().catch(() => ({}))) as {
          previews?: AssignmentRemovalPreview[]
          error?: string
        }
        if (cancelled) return
        if (!res.ok) {
          setPreviewError(body.error ?? 'Could not load this employee’s assignments.')
          return
        }
        const next: Record<string, AssignmentRemovalPreview> = {}
        for (const preview of body.previews ?? []) next[preview.identityId] = preview
        setPreviews(next)
        setPreviewError(null)
      } catch {
        if (!cancelled) setPreviewError('Could not load this employee’s assignments.')
      }
    })()
    return () => {
      cancelled = true
    }
  }, [open, mode, repId])

  async function applyRemoval(identityId: string, removalMode: 'end' | 'delete') {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch('/api/admin/assignments/removal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identityId, repId, mode: removalMode }),
      })
      const body = await res.json().catch(() => ({}))
      if (res.status === 409) throw new Error(typeof body.error === 'string' ? body.error : 'Resolve the dependencies first.')
      if (!res.ok) throw new Error(typeof body.error === 'string' ? body.error : 'Could not remove the assignment.')
      setConfirm(null)
      setNotice(
        removalMode === 'delete'
          ? 'Assignment deleted. No recorded work was affected.'
          : 'Future work ended. Completed records are preserved.',
      )
      await reloadPreviews()
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not remove the assignment.')
    } finally {
      setBusy(false)
    }
  }

  async function reloadPreviews() {
    const reload = await fetch(`/api/admin/assignments/removal?repId=${encodeURIComponent(repId)}`, { cache: 'no-store' })
    const reloaded = (await reload.json().catch(() => ({}))) as { previews?: AssignmentRemovalPreview[] }
    if (reload.ok) {
      const next: Record<string, AssignmentRemovalPreview> = {}
      for (const preview of reloaded.previews ?? []) next[preview.identityId] = preview
      setPreviews(next)
    }
    setSelected(new Set())
    setBulkResult(null)
  }

  /**
   * Bulk end/delete. Each row goes through the same canonical removal path, so
   * one failure never blocks the rest; the owner sees the explicit partial
   * result instead of a silent all-or-nothing.
   */
  async function applyBulk(mode: 'end' | 'delete') {
    setBusy(true)
    setError(null)
    setBulkResult(null)
    let ok = 0
    const failures: string[] = []
    for (const identityId of selected) {
      try {
        const res = await fetch('/api/admin/assignments/removal', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ identityId, repId, mode }),
        })
        const body = await res.json().catch(() => ({}))
        if (res.ok) ok += 1
        else failures.push(`${previews[identityId]?.identityName ?? identityId}: ${typeof body.error === 'string' ? body.error : 'failed'}`)
      } catch (err) {
        failures.push(`${previews[identityId]?.identityName ?? identityId}: ${err instanceof Error ? err.message : 'failed'}`)
      }
    }
    await reloadPreviews()
    setBulkResult(
      failures.length === 0
        ? `${ok} assignment${ok === 1 ? '' : 's'} updated.`
        : `${ok} updated · ${failures.length} need attention: ${failures.join(' · ')}`,
    )
    router.refresh()
    setBusy(false)
  }

  function toggleSelected(identityId: string) {
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(identityId)) next.delete(identityId)
      else next.add(identityId)
      return next
    })
  }

  const selectedDeletable = Object.values(previews).filter(
    (preview) => selected.has(preview.identityId) && preview.hardDeleteAllowed,
  ).length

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
          title: `${activityLabel(activityType as never)} — ${channelLabel(selectedIdentity?.channelId ?? selectedIdentity?.channel ?? 'other', channelLabels)}`,
          dueAt: localDue(deadline),
          quantityTarget: targetCount,
        })
        return
      }
      setBusy(true)
      try {
        // Making the selected employee primary must not leave them seated as an
        // operator too — the canonical writer rejects that combination.
        const primaryRepId = setupRow?.primaryRepId ?? repId
        const operators = (setupRow?.operators ?? []).filter((seat) => seat.repId !== primaryRepId)
        const backups = (setupRow?.backups ?? []).filter((seat) => seat.repId !== primaryRepId)
        const res = await fetch('/api/admin/work-setup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            identityId,
            primaryRepId,
            operators,
            backups,
            actorRepId: repId,
            targets: [{ activityType, targetCount }],
            allocations: [{ activityType, repId, targetCount }],
            expectedRevision: undefined,
          }),
        })
        const body = await res.json().catch(() => ({}))
        if (res.status === 409) throw new Error(typeof body.error === 'string' ? body.error : 'Changed by someone else. Refresh and retry.')
        if (!res.ok) throw new Error(typeof body.error === 'string' ? body.error : 'Could not save the requirement.')
        const chosenLabel = activityOptions.find((row) => row.value === activityType)?.label ?? activityLabel(activityType as never)
        setNotice(`Saved. ${reps.find((r) => r.id === repId)?.name ?? 'Employee'} now carries ${targetCount} ${chosenLabel} on this channel.`)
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
              ...(canManageTargets ? [{ key: 'manage', label: 'Manage / remove' }] : []),
            ] as Array<{ key: 'requirement' | 'task' | 'manage'; label: string }>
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
          {mode !== 'manage' && (
            <>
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
                  {channelLabel(row.channelId ?? row.channel, channelLabels)} · {row.name}
                </option>
              ))}
            </select>
          </label>
            </>
          )}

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
          ) : mode === 'task' ? (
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
          ) : null}
        </div>

        {mode === 'manage' && (
          <div className="space-y-3">
            <p className="text-[11px] leading-relaxed text-stone">
              Review what an assignment actually affects before removing it. Completed records are never deleted.
            </p>
            {previewError ? (
              <p role="alert" className="rounded-md bg-status-danger/10 px-3 py-2 text-[12px] text-status-danger ring-1 ring-status-danger/20">{previewError}</p>
            ) : null}
            {!repId ? (
              <p className="rounded-xl border border-dashed border-line px-4 py-5 text-[13px] text-stone">Choose an employee to review their assignments.</p>
            ) : Object.keys(previews).length === 0 && !busy ? (
              <p className="rounded-xl border border-dashed border-line px-4 py-5 text-[13px] text-stone">This employee holds no channel assignments.</p>
            ) : null}
            {Object.values(previews).map((preview) => {
              const laneText = preview.lanes
                .map((lane) => `${activityLabel(lane.activityType as never)} ${lane.completedToday}/${lane.targetCount}`)
                .join(' · ')
              return (
                <div key={preview.identityId} className="rounded-xl border border-line bg-bone-raised p-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-start gap-2">
                      <input
                        type="checkbox"
                        aria-label={`Select ${preview.identityName}`}
                        checked={selected.has(preview.identityId)}
                        onChange={() => toggleSelected(preview.identityId)}
                        className="mt-0.5 size-4 shrink-0 accent-ink"
                      />
                      <div className="min-w-0">
                        <p className="truncate text-[13px] font-medium text-ink">{preview.identityName}</p>
                        <p className="truncate text-[11px] text-stone">
                          {channelLabel(preview.channelId ?? preview.channel, channelLabels)} · {preview.seat?.toLowerCase() ?? 'seat'} · {preview.lanes.length} lane{preview.lanes.length === 1 ? '' : 's'}
                        </p>
                      </div>
                    </div>
                    <V4Chip tone={preview.classification === 'unstarted' ? 'success' : preview.classification === 'history' ? 'warning' : 'danger'}>
                      {preview.classification === 'unstarted' ? 'No history' : preview.classification === 'history' ? 'History kept' : 'Commitments'}
                    </V4Chip>
                  </div>
                  {laneText ? <p className="mt-1.5 truncate text-[11px] tabular-nums text-graphite">{laneText}</p> : null}
                  <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-stone">
                    <span>{preview.completedTotal} completed</span>
                    <span>{preview.openTasks} open tasks</span>
                    <span>{preview.activeConversations} conversations</span>
                    <span>{preview.commercialCommitments} contracts</span>
                  </div>
                  {preview.blocking.length > 0 && (
                    <ul className="mt-1.5 space-y-0.5 text-[11px] text-status-warning">
                      {preview.blocking.map((line) => <li key={line}>{line}</li>)}
                    </ul>
                  )}
                  {confirm?.identityId === preview.identityId && (
                    <div className="mt-2 rounded-lg border border-status-warning/40 bg-status-warning/10 p-2.5 text-[12px] text-ink">
                      <p className="flex items-start gap-1.5">
                        <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-status-warning" aria-hidden />
                        {confirm.mode === 'delete'
                          ? 'Delete this assignment? Only allowed because nothing has been recorded against it.'
                          : `End future work from ${preview.effectiveDate}? Completed records stay exactly as they are.`}
                      </p>
                      <div className="mt-2 flex gap-2">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void applyRemoval(preview.identityId, confirm.mode)}
                          className="rounded-md bg-solid px-2.5 py-1 text-[11px] font-medium text-on-solid transition-transform active:scale-[0.98] disabled:opacity-50"
                        >
                          {busy ? 'Working…' : confirm.mode === 'delete' ? 'Confirm delete' : 'Confirm end'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirm(null)}
                          className="rounded-md border border-line px-2.5 py-1 text-[11px] text-graphite"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                  {confirm?.identityId !== preview.identityId && (
                    <div className="mt-2.5 flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => setConfirm({ identityId: preview.identityId, mode: 'end' })}
                        className="inline-flex items-center gap-1 rounded-md border border-line px-2.5 py-1 text-[11px] font-medium text-graphite transition-colors hover:text-ink"
                      >
                        End future work <ChevronRight className="size-3" aria-hidden />
                      </button>
                      <button
                        type="button"
                        disabled={!preview.hardDeleteAllowed}
                        title={preview.hardDeleteAllowed ? 'No recorded work — safe to delete' : 'Only an assignment with no recorded work can be deleted'}
                        onClick={() => setConfirm({ identityId: preview.identityId, mode: 'delete' })}
                        className="inline-flex items-center gap-1 rounded-md border border-line px-2.5 py-1 text-[11px] font-medium text-status-danger transition-colors hover:bg-status-danger/10 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        Delete assignment
                      </button>
                    </div>
                  )}
                </div>
              )
            })}
            {mode === 'manage' && Object.keys(previews).length > 1 && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-bone-raised p-3">
                <p className="text-[12px] text-graphite">
                  <span className="font-medium text-ink">{selected.size}</span> selected
                  {selected.size > 0 ? ` · ${selectedDeletable} deletable` : ''}
                </p>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    disabled={busy || selected.size === 0}
                    onClick={() => void applyBulk('end')}
                    className="inline-flex items-center gap-1 rounded-md border border-line px-2.5 py-1 text-[11px] font-medium text-graphite transition-colors hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    End selected
                  </button>
                  <button
                    type="button"
                    disabled={busy || selectedDeletable === 0}
                    title={selectedDeletable === 0 ? 'Only assignments with no recorded work can be deleted' : 'Delete the selected unstarted assignments'}
                    onClick={() => void applyBulk('delete')}
                    className="inline-flex items-center gap-1 rounded-md border border-line px-2.5 py-1 text-[11px] font-medium text-status-danger transition-colors hover:bg-status-danger/10 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    Delete selected
                  </button>
                </div>
              </div>
            )}
            {bulkResult ? (
              <p role="status" className="rounded-md bg-status-success/10 px-3 py-2 text-[12px] text-status-success ring-1 ring-status-success/20">
                {bulkResult}
              </p>
            ) : null}
          </div>
        )}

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

        {mode !== 'manage' && (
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
        )}
      </div>
    </V4Drawer>
  )
}
