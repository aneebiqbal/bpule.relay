'use client'

/**
 * Admin → Work Setup — person-first configuration.
 *
 * Select an employee, see the profiles they operate, expand a profile to its
 * channels, and configure each channel's responsibility, supported activities,
 * daily targets, schedule and allocation. Every figure comes from the canonical
 * accountability projection; the ONE save goes through
 * `POST /api/admin/work-setup` (`saveWorkSetup`). No component writes the
 * assignment, plan or allocation tables directly.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronRight, RotateCw, Search, SlidersHorizontal } from 'lucide-react'
import { cn } from '@/lib/utils'
import { V4Drawer, V4Error } from '@/components/v4/primitives'
import {
  OpsAvatar,
  OpsChip,
  OpsEmpty,
  OpsPageHeader,
  OpsPanel,
  OpsPanelHeader,
  OpsStatStrip,
} from '@/components/ops/kit'
import { ChannelBadge } from '@/components/ui/channel-badge'
import { activityLabel } from '@/lib/accountability/default-targets'
import type { WorkSetupPayload, WorkSetupRow, WorkSetupPerson } from '@/lib/operations/work-setup'
import { catalogKeyLabels, legacyChannelSlug, type ActivityCatalog } from '@/lib/execution/activity-catalog'
import type { TargetOverride } from '@/lib/targets/schedule'

const EMPTY_CATALOG: ActivityCatalog = { channels: [], definitions: [], aliases: [] }
const EMPTY_PRESETS: WorkSetupPayload['presets'] = { linkedin: [], upwork: [], email: [], direct_apply: [], easy_apply: [], other: [] }

interface Draft {
  primaryRepId: string
  operatorIds: string[]
  backupIds: string[]
  targets: Array<{ activityType: string; targetCount: number }>
  allocations: Array<{ activityType: string; repId: string; targetCount: number }>
  overrides: TargetOverride[]
  /** Compare-and-set token captured when the drawer opened. */
  expectedRevision: string | null
}

/**
 * Pure: what a revision conflict means for the admin, in words. Used by the
 * drawer's conflict panel and unit-tested so the explanation cannot drift from
 * the committed row.
 */
export function workSetupConflictLines(
  current: WorkSetupRow,
  draft: Pick<Draft, 'primaryRepId' | 'operatorIds'>,
  reps: Array<{ id: string; name: string }>,
): string[] {
  const nameOf = (repId: string) => reps.find((rep) => rep.id === repId)?.name ?? 'Unknown rep'
  const lines: string[] = []
  const committedPrimary = current.primaryRepName ?? 'Unassigned'
  const draftPrimary = draft.primaryRepId ? nameOf(draft.primaryRepId) : 'Unassigned'
  if (committedPrimary !== draftPrimary) lines.push(`Primary rep is now ${committedPrimary} (you had ${draftPrimary}).`)
  const committedOperators = current.operators.map((seat) => seat.repName)
  const draftOperators = draft.operatorIds.map(nameOf)
  const added = draftOperators.filter((name) => !committedOperators.includes(name))
  const removed = committedOperators.filter((name) => !draftOperators.includes(name))
  if (added.length) lines.push(`Operators added: ${added.join(', ')}.`)
  if (removed.length) lines.push(`Operators removed: ${removed.join(', ')}.`)
  return lines
}

/** Build the editable draft from one canonical row, including catalog activities. */
function draftFromRow(row: WorkSetupRow, presets: WorkSetupPayload['presets'], catalog: ActivityCatalog): Draft {
  const preset = presets[row.channel] ?? []
  const known = new Map(row.lanes.map((lane) => [lane.activityType, lane.targetCount]))
  const channelId = row.channelId ?? catalog.channels.find(
    (channel) => channel.organizationId === null && channel.slug === legacyChannelSlug(row.channel),
  )?.id
  const catalogActivities = channelId
    ? catalog.definitions.filter((definition) => definition.channelId === channelId && definition.enabled && definition.effectiveUntil === null).map((definition) => definition.key)
    : []
  const activities = [...new Set([...preset.map((p) => p.activityType), ...catalogActivities, ...known.keys()])]
  return {
    primaryRepId: row.primaryRepId ?? '',
    operatorIds: row.operators.map((o) => o.repId),
    backupIds: row.backups.map((b) => b.repId),
    targets: activities.map((activityType) => ({
      activityType,
      targetCount: known.get(activityType) ?? preset.find((p) => p.activityType === activityType)?.targetCount ?? 0,
    })),
    allocations: row.lanes.flatMap((lane) =>
      lane.allocations.map((allocation) => ({
        activityType: lane.activityType,
        repId: allocation.repId,
        targetCount: allocation.targetCount,
      })),
    ),
    overrides: row.overrides.map((row) => ({ ...row })),
    expectedRevision: row.revision ?? null,
  }
}

const ISSUE_LABEL: Record<string, string> = {
  unassigned: 'Unassigned',
  'missing-target': 'No target',
  'over-allocated': 'Over-allocated',
  'allocation-without-seat': 'Allocation without seat',
  archived: 'Archived',
}

const CAPACITY_TONE: Record<WorkSetupPerson['capacityStatus'], string> = {
  available: 'text-ops-success',
  near_capacity: 'text-ops-warning',
  overloaded: 'text-ops-danger',
  not_configured: 'text-ops-stone',
}

function capacityLabel(status: WorkSetupPerson['capacityStatus']): string {
  if (status === 'not_configured') return 'Capacity not configured'
  if (status === 'overloaded') return 'Overloaded'
  if (status === 'near_capacity') return 'Near capacity'
  return 'Available'
}

/**
 * Seat-based allocation: the same rule as the canonical
 * `reconcilePopulations.requirementAssigned` (explicit share, else the lane
 * target only when the rep is the sole seat). `WorkSetupRow.allocated` counts
 * explicit allocation rows only, so it reads as 0 on a solo lane even though
 * the organization requirement is covered — this keeps the per-row figure
 * reconcilable with the headline Allocated total.
 */
function seatAllocated(row: WorkSetupRow): number {
  const seated = [row.primaryRepId, ...row.operators.map((seat) => seat.repId)].filter((id): id is string => Boolean(id))
  return row.lanes.reduce((sum, lane) => {
    const personal = (repId: string): number => {
      const allocation = lane.allocations.find((entry) => entry.repId === repId)
      if (allocation) return allocation.targetCount
      if (seated.length > 1) return 0
      return seated.includes(repId) ? lane.targetCount : 0
    }
    return sum + seated.reduce((inner, repId) => inner + personal(repId), 0)
  }, 0)
}

function seatUnallocated(row: WorkSetupRow): number {
  return Math.max(0, row.requirement - seatAllocated(row))
}

function minutesLabel(minutes: number | null): string {
  if (minutes == null) return '—'
  const hours = Math.floor(minutes / 60)
  const rest = Math.round(minutes % 60)
  if (hours === 0) return `${rest}m`
  return rest ? `${hours}h ${rest}m` : `${hours}h`
}

export function WorkSetupManager() {
  const router = useRouter()
  const [data, setData] = useState<WorkSetupPayload | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [query, setQuery] = useState('')
  const [repFilter, setRepFilter] = useState('')
  const [channelFilter, setChannelFilter] = useState('')
  const [onlyProblems, setOnlyProblems] = useState(false)
  const [selectedRepId, setSelectedRepId] = useState<string>('')
  const [expandedProfiles, setExpandedProfiles] = useState<Set<string>>(new Set())
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [conflict, setConflict] = useState<{ current: WorkSetupRow } | null>(null)
  const [showAllocation, setShowAllocation] = useState(false)
  const [showOverrides, setShowOverrides] = useState(false)
  const [capacityDraft, setCapacityDraft] = useState<Record<string, string>>({})

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch('/api/admin/work-setup', { cache: 'no-store' })
      const body = (await res.json().catch(() => ({}))) as WorkSetupPayload & { error?: string }
      if (!res.ok) throw new Error(body.error ?? 'Failed to load work setup.')
      setData(body)
      return body
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load work setup.')
      return null
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  // Default to the busiest employee so the person-first view is meaningful on
  // first load; the admin can switch to anyone. Derived, never a second render.
  const activeRepId = selectedRepId || [...(data?.people ?? [])].sort((a, b) => b.assignedUnits - a.assignedUnits)[0]?.repId || ''

  const rows = useMemo(() => {
    if (!data) return []
    const needle = query.trim().toLowerCase()
    return data.rows.filter((row) => {
      if (repFilter) {
        const ids = [row.primaryRepId, ...row.operators.map((o) => o.repId)].filter(Boolean)
        if (!ids.includes(repFilter)) return false
      }
      if (channelFilter && row.channel !== channelFilter) return false
      if (onlyProblems && row.issues.length === 0) return false
      if (needle) {
        const haystack = [row.identityName, row.profileName, row.primaryRepName, ...row.operators.map((o) => o.repName)]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
        if (!haystack.includes(needle)) return false
      }
      return true
    })
  }, [data, query, repFilter, channelFilter, onlyProblems])

  const selectedPerson = data?.people.find((person) => person.repId === activeRepId) ?? null

  /** Rows the selected employee owns or operates, grouped by profile. */
  const assignedGroups = useMemo(() => {
    if (!data || !activeRepId) return []
    const operated = data.rows.filter(
      (row) => row.primaryRepId === activeRepId || row.operators.some((seat) => seat.repId === activeRepId),
    )
    const groups = new Map<string, { key: string; profileName: string; rows: WorkSetupRow[] }>()
    for (const row of operated) {
      const key = row.profileId ?? row.identityId
      const group = groups.get(key) ?? { key, profileName: row.profileName ?? row.identityName, rows: [] }
      group.rows.push(row)
      groups.set(key, group)
    }
    return [...groups.values()].sort((a, b) => a.profileName.localeCompare(b.profileName))
  }, [data, activeRepId])

  const selected = data?.rows.find((row) => row.identityId === selectedId) ?? null
  const catalogLabels = catalogKeyLabels(data?.catalog ?? EMPTY_CATALOG)
  const labelFor = (key: string): string => catalogLabels[key]?.label ?? activityLabel(key as never)

  /** Available minutes not covered by estimated effort — the person's spare time. */
  const personSpareMinutes = useMemo(() => {
    const person = data?.people.find((row) => row.repId === activeRepId)
    if (!person || person.availableMinutes == null) return null
    return Math.max(0, person.availableMinutes - person.estimatedEffortMinutes)
  }, [data, activeRepId])

  async function saveCapacity(repId: string): Promise<void> {
    const raw = capacityDraft[repId] ?? ''
    const value = raw === '' ? null : Number(raw)
    if (value !== null && (!Number.isFinite(value) || value <= 0 || value > 1440)) return
    const response = await fetch('/api/admin/capacity', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ repId, availableMinutes: value }),
    })
    if (response.ok) router.refresh()
  }

  function addTarget(activityType: string) {
    setDraft((current) =>
      current && !current.targets.some((lane) => lane.activityType === activityType)
        ? { ...current, targets: [...current.targets, { activityType, targetCount: 0 }] }
        : current,
    )
  }

  function openRow(row: WorkSetupRow) {
    setDraft(draftFromRow(row, data?.presets ?? EMPTY_PRESETS, data?.catalog ?? EMPTY_CATALOG))
    setSaveError(null)
    setConflict(null)
    setShowAllocation(row.operators.length > 0)
    setShowOverrides(row.overrides.length > 0)
    setSelectedId(row.identityId)
  }

  function closeDrawer() {
    setSelectedId(null)
    setDraft(null)
    setSaveError(null)
    setConflict(null)
    setShowAllocation(false)
    setShowOverrides(false)
  }

  function toggleSeat(field: 'operatorIds' | 'backupIds', repId: string) {
    setDraft((current) => {
      if (!current) return current
      const next = { ...current }
      if (field === 'operatorIds' && repId === next.primaryRepId) return current
      if (field === 'backupIds' && repId === next.primaryRepId) return current
      const list = next[field]
      next[field] = list.includes(repId) ? list.filter((id) => id !== repId) : [...list, repId]
      if (field === 'operatorIds' && next.operatorIds.includes(repId)) {
        next.backupIds = next.backupIds.filter((id) => id !== repId)
      }
      if (field === 'backupIds' && next.backupIds.includes(repId)) {
        next.operatorIds = next.operatorIds.filter((id) => id !== repId)
      }
      return next
    })
  }

  function setTarget(activityType: string, targetCount: number) {
    setDraft((current) =>
      current
        ? { ...current, targets: current.targets.map((row) => (row.activityType === activityType ? { ...row, targetCount } : row)) }
        : current,
    )
  }

  function setAllocation(activityType: string, repId: string, targetCount: number) {
    setDraft((current) => {
      if (!current) return current
      const others = current.allocations.filter((row) => !(row.activityType === activityType && row.repId === repId))
      if (targetCount <= 0) return { ...current, allocations: others }
      return { ...current, allocations: [...others, { activityType, repId, targetCount }] }
    })
  }

  function setOverride(index: number, patch: Partial<TargetOverride>) {
    setDraft((current) =>
      current
        ? { ...current, overrides: current.overrides.map((row, i) => (i === index ? { ...row, ...patch } : row)) }
        : current,
    )
  }

  function addOverride() {
    setDraft((current) =>
      current
        ? {
            ...current,
            overrides: [...current.overrides, { activityType: draft?.targets[0]?.activityType ?? 'dm', date: data?.businessDate ?? '', targetCount: null }],
          }
        : current,
    )
  }

  function removeOverride(index: number) {
    setDraft((current) => (current ? { ...current, overrides: current.overrides.filter((_, i) => i !== index) } : current))
  }

  async function save() {
    if (!draft || !selected) return
    setSaving(true)
    setSaveError(null)
    try {
      const res = await fetch('/api/admin/work-setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          identityId: selected.identityId,
          primaryRepId: draft.primaryRepId,
          operators: draft.operatorIds.map((repId) => ({ repId })),
          backups: draft.backupIds.map((repId) => ({ repId })),
          targets: draft.targets,
          allocations: draft.allocations,
          overrides: draft.overrides,
          expectedRevision: draft.expectedRevision ?? undefined,
        }),
      })
      const body = (await res.json().catch(() => ({}))) as {
        error?: string
        code?: string
        revision?: string
        current?: WorkSetupRow | null
      }
      // A concurrent edit won the race. Keep the drawer on the stale draft and
      // show what was committed instead of overwriting it.
      if (res.status === 409 && body.code === 'CONFLICT') {
        const current = body.current ?? data?.rows.find((row) => row.identityId === selected.identityId) ?? null
        if (current) setConflict({ current })
        else setSaveError(body.error ?? 'This account was changed by someone else. Reload and try again.')
        return
      }
      if (!res.ok) throw new Error(body.error ?? 'Could not save.')
      closeDrawer()
      await load()
      router.refresh()
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Could not save.')
    } finally {
      setSaving(false)
    }
  }

  /** Discard the stale draft, reload, and reopen the row at its new revision. */
  async function loadLatest() {
    if (!selectedId) return
    setConflict(null)
    setSaveError(null)
    const payload = await load()
    const fresh = payload?.rows.find((row) => row.identityId === selectedId) ?? null
    if (fresh) openRow(fresh)
    else closeDrawer()
  }

  function toggleProfile(key: string) {
    setExpandedProfiles((current) => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  if (loading && !data) {
    return (
      <div className="space-y-4" role="status" aria-busy="true" aria-label="Loading work setup">
        <div className="h-16 w-72 animate-pulse rounded-lg bg-ops-surface" />
        <div className="h-[120px] animate-pulse rounded-xl bg-ops-surface-2 ring-1 ring-ops-line" />
        <div className="h-[320px] animate-pulse rounded-xl bg-ops-surface-2 ring-1 ring-ops-line" />
      </div>
    )
  }

  if (error && !data) {
    return <V4Error message={error} onRetry={() => void load()} />
  }
  if (!data) return null

  const totals = data.totals
  const channels = [...new Set(data.rows.map((row) => row.channel))]

  return (
    <div className="space-y-5">
      <OpsPageHeader
        eyebrow="Admin · Work Setup"
        title="Work setup"
        description="Choose a person, expand a profile, configure each channel they operate — responsibility, activities, targets, schedule and allocation — then save once. Every dashboard reads the same numbers."
        meta={
          <>
            <OpsChip tone="success">
              <CheckCircle2 className="size-3" aria-hidden />
              Business date {data.businessDate}
            </OpsChip>
            <OpsChip>Person → profile → channel → targets → save</OpsChip>
          </>
        }
      />

      <OpsStatStrip
        label="Organization targets"
        items={[
          { key: 'requirement', label: 'Planned requirement', value: totals.plannedRequirement, tone: 'cobalt', definition: 'Targetable lanes only. The organization requirement.' },
          { key: 'allocated', label: 'Allocated', value: totals.allocatedTarget, definition: 'Requirement covered by a seated operator. An unseated allocation is drift, not an expectation.' },
          { key: 'unallocated', label: 'Unallocated', value: totals.unallocatedTarget, tone: totals.unallocatedTarget > 0 ? 'warning' : 'success', definition: 'Planned requirement with no seated operator.' },
          { key: 'completed', label: 'Completed today', value: totals.completedActions, tone: 'success', definition: 'Completed units across every lane, targetable or not.' },
          { key: 'remaining', label: 'Remaining allocated', value: totals.remainingAllocated, definition: 'Allocated − completed. This is the number that must reconcile with Allocated.' },
          { key: 'effort', label: 'Estimated effort / day', value: `${totals.estimatedEffortMinutes}m` },
        ]}
      />
      <OpsStatStrip
        label="Team coverage"
        items={[
          { key: 'people', label: 'Active people', value: totals.activePeople },
          { key: 'accounts', label: 'Active accounts', value: totals.activeAccounts },
          { key: 'overdue', label: 'Overdue tasks', value: totals.overdueTasks, tone: totals.overdueTasks > 0 ? 'danger' : 'success' },
          { key: 'remainingOrganization', label: 'Remaining (all lanes)', value: totals.remainingOrganization, definition: 'Tracked lanes (including non-targetable) − completed. Distinct from Remaining allocated.' },
          { key: 'rows', label: 'Accounts listed', value: rows.length },
          { key: 'profiles', label: 'Profiles listed', value: new Set(data.rows.map((row) => row.profileId).filter(Boolean)).size },
        ]}
      />

      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[280px_minmax(0,1fr)]">
        <OpsPanel padded={false} className="overflow-hidden">
          <div className="border-b border-ops-line px-4 py-3">
            <h2 className="text-sm font-medium text-ops-ink">People</h2>
            <p className="mt-0.5 text-[11px] text-ops-stone">select an employee to configure their work</p>
          </div>
          <div className="max-h-[560px] overflow-y-auto">
            {data.people.length === 0 ? (
              <p className="px-4 py-6 text-[12px] text-ops-stone">No assignable people.</p>
            ) : (
              <ul className="divide-y divide-ops-line/60">
                {data.people.map((person) => {
                  const active = person.repId === activeRepId
                  return (
                    <li key={person.repId}>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedRepId(person.repId)
                          setExpandedProfiles(new Set())
                        }}
                        aria-pressed={person.repId === activeRepId}
                        className={cn(
                          'flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors',
                          active ? 'bg-ops-surface' : 'hover:bg-ops-surface-2/60',
                        )}
                      >
                        <OpsAvatar name={person.repName} size="sm" />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[13px] text-ops-ink">{person.repName}</span>
                          <span className="block text-[11px] tabular-nums text-ops-stone">
                            {person.assignedUnits} assigned · {person.remainingUnits} remaining
                          </span>
                        </span>
                        <span className={cn('text-[11px] tabular-nums', CAPACITY_TONE[person.capacityStatus])}>
                          {person.capacityStatus === 'not_configured' ? '—' : `${person.utilizationPct ?? 0}%`}
                        </span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        </OpsPanel>

        <div className="min-w-0 space-y-5">
          <OpsPanel>
            <OpsPanelHeader
              eyebrow="Workload preview"
              title={selectedPerson ? selectedPerson.repName : 'Select a person'}
              hint="personal allocations · canonical capacity projection"
              action={
                selectedPerson && (
                  <button
                    type="button"
                    onClick={() => setRepFilter(selectedPerson.repId)}
                    className="rounded-lg border border-ops-line px-2.5 py-1 text-[11px] text-ops-graphite transition-colors hover:text-ops-ink"
                  >
                    Filter accounts
                  </button>
              )
            }
            />
            {selectedPerson ? (
              <div className="mt-3">
                <OpsStatStrip
                  columns={4}
                  items={[
                    { key: 'assigned', label: 'Assigned', value: selectedPerson.assignedUnits, definition: 'Personal expectation: explicit share, or the lane target when solo.' },
                    { key: 'remaining', label: 'Remaining', value: selectedPerson.remainingUnits, definition: 'Assigned − completed today.' },
                    { key: 'overdue', label: 'Overdue tasks', value: selectedPerson.overdueTasks, tone: selectedPerson.overdueTasks > 0 ? 'danger' : 'success' },
                    { key: 'available', label: 'Available time', value: minutesLabel(selectedPerson.availableMinutes), definition: 'Configured available minutes for the business day.' },
                    { key: 'effort', label: 'Estimated effort', value: minutesLabel(selectedPerson.estimatedEffortMinutes), definition: 'Σ(targetable requirement × effective estimated minutes).' },
                    { key: 'unallocated', label: 'Unallocated time', value: minutesLabel(personSpareMinutes), tone: personSpareMinutes == null ? undefined : 'success', definition: 'Available minutes not covered by estimated effort.' },
                    {
                      key: 'overload',
                      label: 'Overload',
                      value: selectedPerson.capacityStatus === 'not_configured' ? '—' : capacityLabel(selectedPerson.capacityStatus),
                      tone: selectedPerson.capacityStatus === 'overloaded' ? 'danger' : selectedPerson.capacityStatus === 'near_capacity' ? 'warning' : 'success',
                      definition: 'Estimated effort against configured available time.',
                    },
                    { key: 'identities', label: 'Accounts', value: selectedPerson.identities, definition: 'Distinct channel accounts this person is seated on.' },
                  ]}
                />
                <div className="mt-3 flex flex-wrap items-center gap-3 text-[11px] text-ops-stone">
                  <span className={cn('font-medium', CAPACITY_TONE[selectedPerson.capacityStatus])}>{capacityLabel(selectedPerson.capacityStatus)}</span>
                  <span className="text-line" aria-hidden>·</span>
                  <label className="flex items-center gap-1.5">
                    Available minutes
                    <input
                      type="number"
                      min={1}
                      max={1440}
                      value={capacityDraft[selectedPerson.repId] ?? (selectedPerson.availableMinutes ?? '')}
                      onChange={(event) => setCapacityDraft({ ...capacityDraft, [selectedPerson.repId]: event.target.value })}
                      onBlur={() => void saveCapacity(selectedPerson.repId)}
                      className="h-6 w-16 rounded border border-ops-line bg-ops-surface px-1 text-right text-[11px] tabular-nums text-ops-ink focus:border-orange/50 focus:outline-none"
                      aria-label={`Available minutes for ${selectedPerson.repName}`}
                    />
                  </label>
                </div>
              </div>
            ) : (
              <p className="mt-3 text-[12px] text-ops-stone">Select an employee to see their assigned profiles and workload.</p>
            )}
          </OpsPanel>

          <OpsPanel padded={false}>
            <div className="flex items-center justify-between border-b border-ops-line px-4 py-3">
              <div>
                <h2 className="text-sm font-medium text-ops-ink">Assigned profiles</h2>
                <p className="mt-0.5 text-[11px] text-ops-stone">expand a profile to configure each channel</p>
              </div>
              <span className="text-[11px] tabular-nums text-ops-stone">{assignedGroups.length} profile{assignedGroups.length === 1 ? '' : 's'}</span>
            </div>
            {assignedGroups.length === 0 ? (
              <div className="p-4">
                <OpsEmpty
                  title="No profiles assigned"
                  body={selectedPerson ? `Assign ${selectedPerson.repName} to a profile from the all-accounts table below.` : 'Select an employee to see their profiles.'}
                />
              </div>
            ) : (
              <ul className="divide-y divide-ops-line/60">
                {assignedGroups.map((group) => {
                  const open = expandedProfiles.has(group.key)
                  const requirement = group.rows.reduce((sum, row) => sum + row.requirement, 0)
                  const completed = group.rows.reduce((sum, row) => sum + row.completed, 0)
                  const issues = [...new Set(group.rows.flatMap((row) => row.issues))]
                  return (
                    <li key={group.key}>
                      <button
                        type="button"
                        onClick={() => toggleProfile(group.key)}
                        aria-expanded={open}
                        className="flex w-full flex-wrap items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-ops-surface-2/50"
                      >
                        {open ? <ChevronDown className="size-4 shrink-0 text-ops-stone" aria-hidden /> : <ChevronRight className="size-4 shrink-0 text-ops-stone" aria-hidden />}
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[13px] font-medium text-ops-ink">{group.profileName}</span>
                          <span className="block text-[11px] tabular-nums text-ops-stone">
                            {group.rows.length} channel{group.rows.length === 1 ? '' : 's'} · {completed}/{requirement} today · {group.rows.reduce((sum, row) => sum + seatAllocated(row), 0)} allocated
                          </span>
                        </span>
                        {issues.length > 0 && (
                          <span className="flex flex-wrap gap-1">
                            {issues.map((issue) => (
                              <OpsChip key={issue} tone="warning">{ISSUE_LABEL[issue] ?? issue}</OpsChip>
                            ))}
                          </span>
                        )}
                      </button>
                      {open && (
                        <ul className="space-y-2 border-t border-ops-line/60 px-4 py-3">
                          {group.rows.map((row) => (
                            <li key={row.identityId} className="rounded-xl bg-ops-surface-2 px-3 py-2.5 ring-1 ring-ops-line/70">
                              <div className="flex flex-wrap items-center gap-2">
                                <ChannelBadge channel={row.channel} channelId={row.channelId} />
                                <span className="min-w-0 flex-1 truncate text-[13px] text-ops-ink">{row.identityName}</span>
                                <span className="text-[11px] tabular-nums text-ops-stone">
                                  {row.completed}/{row.requirement} · {row.estimatedEffortMinutes}m
                                </span>
                                <button
                                  type="button"
                                  onClick={() => openRow(row)}
                                  className="rounded-lg bg-ops-ink px-2.5 py-1 text-[11px] font-medium text-ops-surface transition-transform active:scale-[0.98]"
                                >
                                  Configure
                                </button>
                              </div>
                              <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-ops-stone">
                                <span>Primary {row.primaryRepName ?? 'unassigned'}</span>
                                {row.operators.length > 0 && <span>Operators {row.operators.map((seat) => seat.repName).join(', ')}</span>}
                                {row.backups.length > 0 && <span>Backups {row.backups.map((seat) => seat.repName).join(', ')}</span>}
                                {seatUnallocated(row) > 0 && <span className="text-ops-warning">{seatUnallocated(row)} unallocated</span>}
                              </div>
                            </li>
                          ))}
                        </ul>
                      )}
                    </li>
                  )
                })}
              </ul>
            )}
          </OpsPanel>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ops-stone" aria-hidden />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search account or person"
            aria-label="Search account or person"
            className="h-9 w-56 rounded-lg border border-ops-line bg-ops-surface-2 pl-8 pr-2 text-[12px] text-ops-ink placeholder:text-ops-stone focus:border-orange/50 focus:outline-none"
          />
        </div>
        <select
          value={repFilter}
          onChange={(event) => setRepFilter(event.target.value)}
          aria-label="Filter by rep"
          className="h-9 rounded-lg border border-ops-line bg-ops-surface-2 px-2 text-[12px] text-ops-ink"
        >
          <option value="">Everyone</option>
          {data.reps.map((rep) => (
            <option key={rep.id} value={rep.id}>{rep.name}</option>
          ))}
        </select>
        <select
          value={channelFilter}
          onChange={(event) => setChannelFilter(event.target.value)}
          aria-label="Filter by channel"
          className="h-9 rounded-lg border border-ops-line bg-ops-surface-2 px-2 text-[12px] text-ops-ink"
        >
          <option value="">All channels</option>
          {channels.map((channel) => (
            <option key={channel} value={channel}>{channel}</option>
          ))}
        </select>
        <label className="flex items-center gap-2 rounded-lg border border-ops-line bg-ops-surface-2 px-2.5 py-1.5 text-[12px] text-ops-graphite">
          <input
            type="checkbox"
            checked={onlyProblems}
            onChange={(event) => setOnlyProblems(event.target.checked)}
            className="size-3.5"
          />
          Needs attention
        </label>
      </div>

      <OpsPanel padded={false}>
        {rows.length === 0 ? (
          <div className="p-6">
            <OpsEmpty
              title="No accounts match"
              body="Adjust the filters, or assign a rep to an unassigned account to bring it into the plan."
            />
          </div>
        ) : (
          <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Accounts, horizontally scrollable">
            <table className="w-full min-w-[860px] border-collapse text-left">
              <thead>
                <tr className="border-b border-ops-line text-[10px] uppercase tracking-[0.14em] text-ops-stone">
                  <th scope="col" className="px-4 py-2.5 font-medium">Account</th>
                  <th scope="col" className="px-3 py-2.5 font-medium">Channel</th>
                  <th scope="col" className="px-3 py-2.5 font-medium">Primary rep</th>
                  <th scope="col" className="px-3 py-2.5 font-medium">Operators</th>
                  <th scope="col" className="px-3 py-2.5 text-right font-medium">Daily target</th>
                  <th scope="col" className="px-3 py-2.5 text-right font-medium">Est. min</th>
                  <th scope="col" className="px-3 py-2.5 text-right font-medium">Allocated</th>
                  <th scope="col" className="px-3 py-2.5 text-right font-medium">Progress</th>
                  <th scope="col" className="px-3 py-2.5 font-medium">Status</th>
                  <th scope="col" className="px-3 py-2.5 font-medium">Issues</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr
                    key={row.identityId}
                    onClick={() => openRow(row)}
                    className="cursor-pointer border-b border-ops-line/60 transition-colors last:border-0 hover:bg-ops-surface"
                  >
                    <td className="px-4 py-3">
                      <p className="truncate text-[13px] font-medium text-ops-ink">{row.identityName}</p>
                      {row.profileName && row.profileName !== row.identityName && (
                        <p className="truncate text-[11px] text-ops-stone">{row.profileName}</p>
                      )}
                    </td>
                    <td className="px-3 py-3"><ChannelBadge channel={row.channel} channelId={row.channelId} /></td>
                    <td className="px-3 py-3">
                      {row.primaryRepName ? (
                        <span className="flex items-center gap-2 text-[12px] text-ops-ink">
                          <OpsAvatar name={row.primaryRepName} size="sm" />
                          <span className="truncate">{row.primaryRepName}</span>
                        </span>
                      ) : (
                        <span className="text-[12px] text-ops-warning">Unassigned</span>
                      )}
                    </td>
                    <td className="px-3 py-3">
                      {row.operators.length === 0 ? (
                        <span className="text-[12px] text-ops-stone">—</span>
                      ) : (
                        <span className="flex flex-wrap gap-1">
                          {row.operators.map((operator) => (
                            <OpsChip key={operator.repId} tone="neutral">{operator.repName}</OpsChip>
                          ))}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-3 text-right text-[13px] tabular-nums text-ops-ink">{row.requirement}</td>
                    <td className="px-3 py-3 text-right text-[12px] tabular-nums text-ops-stone">{row.estimatedEffortMinutes}</td>
                    <td className="px-3 py-3 text-right text-[13px] tabular-nums text-ops-graphite">
                      {seatAllocated(row)}
                      {seatUnallocated(row) > 0 && <span className="ml-1 text-[10px] text-ops-warning">+{seatUnallocated(row)}</span>}
                    </td>
                    <td className="px-3 py-3 text-right text-[12px] tabular-nums text-ops-graphite">
                      {row.completed}<span className="text-ops-stone">/{row.remaining}</span>
                    </td>
                    <td className="px-3 py-3">
                      <span className={cn('text-[12px]', row.status === 'active' ? 'text-ops-success' : 'text-ops-stone')}>
                        {row.status === 'active' ? 'Active' : row.status}
                      </span>
                    </td>
                    <td className="px-3 py-3">
                      {row.issues.length === 0 ? (
                        <span className="text-[12px] text-ops-stone">—</span>
                      ) : (
                        <span className="flex flex-wrap gap-1">
                          {row.issues.map((issue) => (
                            <OpsChip key={issue} tone="warning">{ISSUE_LABEL[issue] ?? issue}</OpsChip>
                          ))}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </OpsPanel>

      <V4Drawer
        open={selected !== null && draft !== null}
        onClose={closeDrawer}
        title={
          <div className="min-w-0">
            <p className="truncate text-[15px] font-medium text-ops-ink">{selected?.identityName}</p>
            <p className="mt-0.5 flex items-center gap-2 text-[11px] text-ops-stone">
              {selected && <ChannelBadge channel={selected.channel} channelId={selected.channelId} />}
              <span>{selected?.profileName}</span>
            </p>
          </div>
        }
      >
        {selected && draft && (
          <div className="space-y-6 px-5 py-5">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {[
                { label: 'Requirement', value: selected.requirement },
                { label: 'Allocated', value: seatAllocated(selected) },
                { label: 'Completed', value: selected.completed },
                { label: 'Est. effort', value: `${selected.estimatedEffortMinutes}m` },
              ].map((item) => (
                <div key={item.label} className="rounded-lg bg-ops-surface-2 px-3 py-2 ring-1 ring-ops-line/70">
                  <p className="text-[10px] uppercase tracking-[0.12em] text-ops-stone">{item.label}</p>
                  <p className="mt-0.5 tabular-nums text-ops-ink">{item.value}</p>
                </div>
              ))}
            </div>

            <div>
              <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-ops-stone">Primary rep</p>
              <select
                value={draft.primaryRepId}
                onChange={(event) => setDraft({ ...draft, primaryRepId: event.target.value })}
                className="mt-2 h-9 w-full rounded-lg border border-ops-line bg-ops-surface-2 px-2 text-[13px] text-ops-ink"
              >
                <option value="">Select primary rep…</option>
                {data.reps.map((rep) => (
                  <option key={rep.id} value={rep.id}>{rep.name}</option>
                ))}
              </select>
            </div>

            <div>
              <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-ops-stone">Additional operators</p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {data.reps
                  .filter((rep) => rep.id !== draft.primaryRepId)
                  .map((rep) => {
                    const active = draft.operatorIds.includes(rep.id)
                    return (
                      <button
                        key={rep.id}
                        type="button"
                        onClick={() => toggleSeat('operatorIds', rep.id)}
                        aria-pressed={active}
                        className={cn(
                          'rounded-full px-2.5 py-1 text-[12px] ring-1 transition-colors',
                          active
                            ? 'bg-cobalt/10 text-ops-cobalt ring-cobalt/30'
                            : 'bg-ops-surface-2 text-ops-graphite ring-ops-line hover:text-ops-ink',
                        )}
                      >
                        {rep.name}
                      </button>
                    )
                  })}
              </div>
            </div>

            <div>
              <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-ops-stone">Backups</p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {data.reps
                  .filter((rep) => rep.id !== draft.primaryRepId)
                  .map((rep) => {
                    const active = draft.backupIds.includes(rep.id)
                    return (
                      <button
                        key={rep.id}
                        type="button"
                        onClick={() => toggleSeat('backupIds', rep.id)}
                        aria-pressed={active}
                        className={cn(
                          'rounded-full px-2.5 py-1 text-[12px] ring-1 transition-colors',
                          active
                            ? 'bg-status-warning/10 text-ops-warning ring-status-warning/30'
                            : 'bg-ops-surface-2 text-ops-graphite ring-ops-line hover:text-ops-ink',
                        )}
                      >
                        {rep.name}
                      </button>
                    )
                  })}
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between">
                <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-ops-stone">Supported activities &amp; daily targets</p>
                <span className="text-[11px] text-ops-stone">per day</span>
              </div>
              <div className="mt-2 space-y-1.5">
                {draft.targets.map((lane) => (
                  <label key={lane.activityType} className="flex items-center justify-between gap-3 rounded-lg border border-ops-line bg-ops-surface-2 px-3 py-2">
                    <span className="text-[12px] text-ops-ink">{labelFor(lane.activityType)}</span>
                    <input
                      type="number"
                      min={0}
                      value={lane.targetCount}
                      onChange={(event) => setTarget(lane.activityType, Number.parseInt(event.target.value, 10) || 0)}
                      className="h-7 w-16 rounded border border-ops-line bg-ops-surface px-1.5 text-right text-[12px] tabular-nums text-ops-ink focus:border-orange/50 focus:outline-none"
                    />
                  </label>
                ))}
              </div>
              {(() => {
                const channelId = selected?.channelId ?? data?.catalog.channels.find(
                  (channel) => channel.organizationId === null && channel.slug === legacyChannelSlug(selected?.channel),
                )?.id
                const available = (data?.catalog.definitions ?? []).filter(
                  (definition) =>
                    channelId &&
                    definition.channelId === channelId &&
                    definition.enabled &&
                    definition.effectiveUntil === null &&
                    !draft.targets.some((lane) => lane.activityType === definition.key),
                )
                if (!available.length) return null
                return (
                  <label className="mt-2 flex items-center gap-2 text-[11px] text-ops-stone">
                    Add activity
                    <select
                      value=""
                      onChange={(event) => {
                        if (event.target.value) addTarget(event.target.value)
                      }}
                      className="h-7 flex-1 rounded border border-ops-line bg-ops-surface px-1.5 text-[12px] text-ops-ink focus:border-orange/50 focus:outline-none"
                    >
                      <option value="">Choose…</option>
                      {available.map((definition) => (
                        <option key={definition.id} value={definition.key}>{definition.label}</option>
                      ))}
                    </select>
                  </label>
                )
              })()}
              <p className="mt-2 text-[11px] text-ops-stone">
                Presets fill the fields; nothing is written until you save.
              </p>
            </div>

            <div className="rounded-lg border border-ops-line bg-ops-surface-2">
              <button
                type="button"
                onClick={() => setShowAllocation((value) => !value)}
                aria-expanded={showAllocation}
                className="flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left"
              >
                <span className="flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.14em] text-ops-stone">
                  <SlidersHorizontal className="size-3.5" aria-hidden />
                  Advanced allocation
                </span>
                <ChevronDown className={cn('size-4 text-ops-stone transition-transform', showAllocation && 'rotate-180')} aria-hidden />
              </button>
              {showAllocation && (
                <div className="border-t border-ops-line/70 px-3 py-3">
                  {draft.operatorIds.length === 0 ? (
                    <p className="text-[12px] text-ops-stone">Add an operator to split this channel&apos;s target into shares.</p>
                  ) : (
                    <div className="space-y-2">
                      <p className="text-[11px] text-ops-graphite">
                        Optional. Blank means the operators share the lane. A lane&apos;s shares may not exceed its target.
                      </p>
                      {draft.targets
                        .filter((lane) => lane.targetCount > 0)
                        .map((lane) => {
                          const shares = draft.allocations.filter((row) => row.activityType === lane.activityType)
                          const total = shares.reduce((sum, row) => sum + row.targetCount, 0)
                          return (
                            <div key={lane.activityType} className="rounded-lg border border-ops-line bg-ops-surface px-3 py-2">
                              <div className="flex items-center justify-between text-[12px]">
                                <span className="text-ops-ink">{labelFor(lane.activityType)}</span>
                                <span className={cn('tabular-nums', total > lane.targetCount ? 'text-ops-danger' : 'text-ops-stone')}>
                                  {total}/{lane.targetCount}
                                </span>
                              </div>
                              <div className="mt-2 grid gap-1.5 sm:grid-cols-2">
                                {[draft.primaryRepId, ...draft.operatorIds].map((repId) => {
                                  const rep = data.reps.find((row) => row.id === repId)
                                  if (!rep) return null
                                  const value = draft.allocations.find(
                                    (row) => row.activityType === lane.activityType && row.repId === repId,
                                  )?.targetCount
                                  return (
                                    <label key={repId} className="flex items-center gap-2 text-[11px] text-ops-graphite">
                                      <span className="min-w-0 flex-1 truncate">{rep.name}</span>
                                      <input
                                        type="number"
                                        min={0}
                                        value={value ?? ''}
                                        placeholder="—"
                                        onChange={(event) =>
                                          setAllocation(lane.activityType, repId, Number.parseInt(event.target.value, 10) || 0)
                                        }
                                        className="h-7 w-16 rounded border border-ops-line bg-ops-surface-2 px-1.5 text-right text-[12px] tabular-nums text-ops-ink focus:border-orange/50 focus:outline-none"
                                      />
                                    </label>
                                  )
                                })}
                              </div>
                            </div>
                          )
                        })}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="rounded-lg border border-ops-line bg-ops-surface-2">
              <button
                type="button"
                onClick={() => setShowOverrides((value) => !value)}
                aria-expanded={showOverrides}
                className="flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left"
              >
                <span className="text-[11px] font-medium uppercase tracking-[0.14em] text-ops-stone">
                  Working days &amp; effective dates
                </span>
                <ChevronDown className={cn('size-4 text-ops-stone transition-transform', showOverrides && 'rotate-180')} aria-hidden />
              </button>
              {showOverrides && (
                <div className="border-t border-ops-line/70 px-3 py-3">
                  <p className="text-[11px] text-ops-graphite">
                    Dated pauses or one-day exceptions for this channel. An override never changes the base plan.
                  </p>
                  <div className="mt-2 space-y-2">
                    {draft.overrides.map((row, index) => (
                      <div key={`${row.activityType}-${row.date}-${index}`} className="grid grid-cols-[1fr_130px_90px_28px] items-center gap-1.5">
                        <select
                          value={row.activityType}
                          onChange={(event) => setOverride(index, { activityType: event.target.value })}
                          aria-label="Override activity"
                          className="h-7 rounded border border-ops-line bg-ops-surface px-1.5 text-[11px] text-ops-ink"
                        >
                          {draft.targets.map((lane) => (
                            <option key={lane.activityType} value={lane.activityType}>{labelFor(lane.activityType)}</option>
                          ))}
                        </select>
                        <input
                          type="date"
                          value={row.date}
                          onChange={(event) => setOverride(index, { date: event.target.value })}
                          aria-label="Override date"
                          className="h-7 rounded border border-ops-line bg-ops-surface px-1.5 text-[11px] tabular-nums text-ops-ink"
                        />
                        <input
                          type="number"
                          min={0}
                          value={row.targetCount ?? ''}
                          placeholder="pause"
                          onChange={(event) =>
                            setOverride(index, {
                              targetCount: event.target.value === '' ? null : Number.parseInt(event.target.value, 10) || 0,
                            })
                          }
                          aria-label="Override target (blank pauses)"
                          className="h-7 rounded border border-ops-line bg-ops-surface px-1.5 text-right text-[11px] tabular-nums text-ops-ink"
                        />
                        <button
                          type="button"
                          onClick={() => removeOverride(index)}
                          aria-label="Remove override"
                          className="flex size-7 items-center justify-center rounded-full text-ops-stone hover:text-ops-danger"
                        >
                          ×
                        </button>
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={addOverride}
                      className="rounded-lg border border-ops-line px-2.5 py-1 text-[11px] text-ops-graphite transition-colors hover:text-ops-ink"
                    >
                      Add override
                    </button>
                  </div>
                </div>
              )}
            </div>

            {conflict && (
              <div role="alert" className="rounded-lg border border-status-warning/40 bg-status-warning/5 px-3 py-2.5">
                <p className="flex items-start gap-2 text-[12px] font-medium text-ops-warning">
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                  This account was changed by another admin while you were editing. Your changes were not applied.
                </p>
                <ul className="mt-1.5 space-y-0.5 text-[12px] text-ops-graphite">
                  {workSetupConflictLines(conflict.current, draft, data.reps).map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
                <div className="mt-2.5 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void loadLatest()}
                    disabled={saving}
                    className="rounded-lg bg-ops-ink px-2.5 py-1 text-[12px] font-medium text-ops-surface transition-opacity hover:opacity-90 disabled:opacity-50"
                  >
                    Load latest and re-edit
                  </button>
                  <button
                    type="button"
                    onClick={closeDrawer}
                    disabled={saving}
                    className="rounded-lg border border-ops-line px-2.5 py-1 text-[12px] text-ops-graphite disabled:opacity-50"
                  >
                    Discard my changes
                  </button>
                </div>
              </div>
            )}

            {saveError && (
              <div role="alert" className="flex items-start gap-2 rounded-lg border border-status-danger/30 bg-status-danger/5 px-3 py-2 text-[12px] text-ops-danger">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                {saveError}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 border-t border-ops-line pt-4">
              <button
                type="button"
                onClick={closeDrawer}
                className="rounded-lg border border-ops-line px-3 py-1.5 text-[12px] text-ops-graphite"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void save()}
                disabled={saving || !draft.primaryRepId || conflict !== null}
                title={conflict ? 'Load the latest version before saving again' : undefined}
                className="inline-flex items-center gap-1.5 rounded-lg bg-ops-ink px-3 py-1.5 text-[12px] font-medium text-ops-surface transition-transform active:scale-[0.98] disabled:opacity-50"
              >
                {saving ? <RotateCw className="size-3.5 animate-spin" aria-hidden /> : <CheckCircle2 className="size-3.5" aria-hidden />}
                {saving ? 'Saving…' : 'Save assignment'}
              </button>
            </div>
          </div>
        )}
      </V4Drawer>
    </div>
  )
}
