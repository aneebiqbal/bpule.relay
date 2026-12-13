'use client'

/**
 * ChannelTargetEditor — the reusable inline target editor for ONE channel
 * identity (`revenue_identities.id`).
 *
 * Agents 2 (Team) and 3 (Profiles) embed this inside their own surfaces. It is
 * deliberately self-contained: pass a canonical `row` (a structural subset of
 * `WorkSetupRow`) or just an `identityId` and it loads the canonical Work Setup
 * payload itself. Every save goes through the ONE canonical write path
 * (`POST /api/admin/work-setup`), so it can never create a second target store.
 *
 * PROPS CONTRACT
 * --------------
 * identityId: string                        Required. Canonical channel identity.
 * row?: ChannelTargetRow                    Preloaded canonical row. When omitted
 *                                           the editor GETs /api/admin/work-setup.
 * reps?: Array<{ id, name }>                Rep directory for the seat pickers.
 * onSave?: (input) => Promise<result>       Replace the transport (tests, other
 *                                           surfaces). Default: /api/admin/work-setup.
 * onSaved?: (result) => void                Called after a successful save.
 * showSeats?: boolean                       Default true. Primary/operator/backup.
 * showSchedule?: boolean                    Default true. 7-day working schedule,
 *                                           pause and one-day exception strip.
 * compact?: boolean                         Default false. Denser row for tables.
 * businessDate?: string                     'YYYY-MM-DD' anchor for the schedule.
 * policy?: OperatingPolicy | null           Org working days for the schedule.
 * account?: { label, url, identifier }      Account details. NEVER passwords.
 *
 * Save input: { identityId, primaryRepId, operators, backups, targets,
 *              allocations, expectedRevision, overrides? }
 * `overrides` (pauses / one-day exceptions) is forwarded for forward-compatible
 * canonical persistence; a canonical API that ignores it still saves the base
 * lanes. It never creates a second requirement.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { CalendarClock, RotateCcw } from 'lucide-react'
import { ChannelBadge } from '@/components/ui/channel-badge'
import { V4Panel } from '@/components/v4/primitives'
import { activityLabel, type DefaultDailyTarget } from '@/lib/accountability/default-targets'
import type { ActivityCatalog } from '@/lib/execution/activity-catalog'
import {
  activityCap,
  findCapViolations,
  findCeilingWarnings,
  type TargetCapLane,
} from '@/lib/targets/caps'
import {
  resolveSchedule,
  setLaneException,
  summarizeOverrides,
  type ScheduledTargetLane,
  type TargetOverride,
} from '@/lib/targets/schedule'
import type { OperatingPolicy } from '@/lib/org-clock'

export interface ChannelTargetLane {
  planId?: string | null
  activityType: string
  targetCount: number
  targetable: boolean
  completed?: number
  allocations?: Array<{ repId: string; targetCount: number }>
}

/** Structural subset of `WorkSetupRow` — extra canonical fields are harmless. */
export interface ChannelTargetRow {
  identityId: string
  identityName: string
  channel: string
  channelId?: string | null
  profileId?: string | null
  profileName?: string | null
  status?: string
  primaryRepId?: string | null
  primaryRepName?: string | null
  operators?: Array<{ repId: string; repName: string }>
  backups?: Array<{ repId: string; repName: string }>
  lanes?: ChannelTargetLane[]
  revision?: string
  presets?: DefaultDailyTarget[]
  catalog?: ActivityCatalog
  /** Stored dated pauses / one-day exceptions (canonical work-setup GET). */
  overrides?: TargetOverride[]
}

export interface ChannelTargetSaveInput {
  identityId: string
  primaryRepId: string
  operators: Array<{ repId: string; priority?: number }>
  backups: Array<{ repId: string; priority?: number }>
  targets: Array<{ activityType: string; targetCount: number }>
  allocations: Array<{ activityType: string; repId: string; targetCount: number }>
  expectedRevision?: string
  /** Dated pauses/exceptions, forwarded for canonical persistence. */
  overrides?: TargetOverride[]
}

export interface ChannelTargetSaveResult {
  ok: boolean
  error?: string
  code?: 'CONFLICT' | 'TRANSACTION_UNSUPPORTED'
  revision?: string
  targetsWritten?: number
}

export interface ChannelTargetEditorProps {
  identityId: string
  row?: ChannelTargetRow
  reps?: Array<{ id: string; name: string }>
  onSave?: (input: ChannelTargetSaveInput) => Promise<ChannelTargetSaveResult>
  onSaved?: (result: ChannelTargetSaveResult) => void
  showSeats?: boolean
  showSchedule?: boolean
  compact?: boolean
  className?: string
  businessDate?: string
  policy?: OperatingPolicy | null
  account?: { label?: string | null; url?: string | null; identifier?: string | null }
}

interface DraftLane {
  activityType: string
  targetCount: number
  targetable: boolean
  planId: string | null
  completed: number
  allocations: Array<{ repId: string; targetCount: number }>
}

interface Draft {
  primaryRepId: string
  operatorIds: string[]
  backupIds: string[]
  lanes: DraftLane[]
  expectedRevision: string | null
}

const inputClass =
  'h-8 w-full rounded-md border border-line bg-bone px-2 text-[12px] tabular-nums text-ink outline-none focus:border-orange/50'

/** Identity channel enum → catalog slug. Mirrors the canonical resolver. */
const CATALOG_CHANNEL_BY_IDENTITY: Record<string, string> = {
  linkedin: 'linkedin',
  upwork: 'upwork',
  email: 'email',
  other: 'general',
}

function today(): string {
  return new Date().toISOString().slice(0, 10)
}

function laneFromCanonical(row: ChannelTargetLane): DraftLane {
  return {
    activityType: row.activityType,
    targetCount: row.targetCount,
    targetable: row.targetable,
    planId: row.planId ?? null,
    completed: row.completed ?? 0,
    allocations: row.allocations ?? [],
  }
}

function draftFrom(row: ChannelTargetRow): Draft {
  return {
    primaryRepId: row.primaryRepId ?? '',
    operatorIds: (row.operators ?? []).map((seat) => seat.repId),
    backupIds: (row.backups ?? []).map((seat) => seat.repId),
    // A channel created in Team has no plan yet; seed its lanes from the
    // channel's default presets so the owner can set the first target here
    // instead of being sent to Admin.
    lanes: (() => {
      const existing = row.lanes ?? []
      return (existing.length > 0
        ? existing
        : (row.presets ?? []).map((preset) => ({
            activityType: preset.activityType,
            targetCount: preset.targetCount,
            targetable: true,
            planId: null,
            completed: 0,
            allocations: [],
          }))
      ).map(laneFromCanonical)
    })(),
    expectedRevision: row.revision ?? null,
  }
}

async function defaultSave(input: ChannelTargetSaveInput): Promise<ChannelTargetSaveResult> {
  const response = await fetch('/api/admin/work-setup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })
  const body = (await response.json().catch(() => ({}))) as {
    error?: string
    code?: 'CONFLICT' | 'TRANSACTION_UNSUPPORTED'
    revision?: string
    targetsWritten?: number
  }
  if (response.status === 409) {
    return { ok: false, code: 'CONFLICT', error: body.error ?? 'Changed by someone else.', revision: body.revision }
  }
  if (!response.ok) {
    return { ok: false, code: body.code, error: body.error ?? 'Could not save targets.' }
  }
  return { ok: true, revision: body.revision, targetsWritten: body.targetsWritten }
}

export function ChannelTargetEditor({
  identityId,
  row,
  reps,
  onSave,
  onSaved,
  showSeats = true,
  showSchedule = true,
  compact = false,
  className,
  businessDate,
  policy,
  account,
}: ChannelTargetEditorProps) {
  const [loadedRow, setLoadedRow] = useState<ChannelTargetRow | null>(null)
  // `row` seeds the draft on mount; the fetch path below covers the rest.
  const [draft, setDraft] = useState<Draft | null>(() => (row ? draftFrom(row) : null))
  const [overrides, setOverrides] = useState<TargetOverride[]>(() => row?.overrides ?? [])
  const [selectedDay, setSelectedDay] = useState<string | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [selectedActivities, setSelectedActivities] = useState<string[]>([])

  const anchor = businessDate ?? today()

  // Load the canonical row when the embedder does not supply one.
  useEffect(() => {
    if (row) return
    let cancelled = false
    void (async () => {
      try {
        const response = await fetch('/api/admin/work-setup', { cache: 'no-store' })
        const body = (await response.json().catch(() => ({}))) as {
          rows?: ChannelTargetRow[]
          presets?: Record<string, DefaultDailyTarget[]>
          catalog?: ActivityCatalog
          error?: string
        }
        if (!response.ok) throw new Error(body.error ?? 'Failed to load the channel.')
        const found = (body.rows ?? []).find((entry) => entry.identityId === identityId)
        if (!found) throw new Error('This channel is not in Work Setup yet.')
        // The canonical payload keeps the activity defaults and catalog at the
        // top level; attach them so a freshly added channel can take its first
        // target here instead of sending the admin to /admin/channels.
        if (!found.presets && body.presets) found.presets = body.presets[found.channel]
        if (!found.catalog && body.catalog) found.catalog = body.catalog
        if (cancelled) return
        setLoadedRow(found)
        setDraft(draftFrom(found))
        setOverrides(found.overrides ?? [])
      } catch (err) {
        if (!cancelled) setLoadError(err instanceof Error ? err.message : 'Failed to load the channel.')
      }
    })()
    return () => {
      cancelled = true
    }
  }, [identityId, row])

  const activeRow = row ?? loadedRow

  const commit = useCallback(
    async (next: Draft, nextOverrides: TargetOverride[]) => {
      setSaving(true)
      setError(null)
      setNotice(null)
      const input: ChannelTargetSaveInput = {
        identityId,
        primaryRepId: next.primaryRepId,
        operators: next.operatorIds.map((repId, index) => ({ repId, priority: index + 1 })),
        backups: next.backupIds.map((repId, index) => ({ repId, priority: index + 1 })),
        // A zero must be sent: the canonical write deactivates a lane only when
        // it is present with targetCount 0, so omitting it would keep the old plan.
        targets: next.lanes.map((lane) => ({ activityType: lane.activityType, targetCount: lane.targetCount })),
        allocations: next.lanes.flatMap((lane) =>
          lane.allocations
            .filter((share) => share.targetCount > 0)
            .map((share) => ({ activityType: lane.activityType, repId: share.repId, targetCount: share.targetCount })),
        ),
        expectedRevision: next.expectedRevision ?? undefined,
        overrides: nextOverrides,
      }
      try {
        const result = onSave ? await onSave(input) : await defaultSave(input)
        if (!result.ok) {
          setError(result.error ?? 'Could not save targets.')
          return
        }
        setNotice('Targets saved.')
        setDraft((current) => (current ? { ...current, expectedRevision: result.revision ?? current.expectedRevision } : current))
        onSaved?.(result)
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not save targets.')
      } finally {
        setSaving(false)
      }
    },
    [identityId, onSave, onSaved],
  )

  const capLanes: TargetCapLane[] = useMemo(
    () => (draft?.lanes ?? []).map((lane) => ({ activityType: lane.activityType, targetCount: lane.targetCount })),
    [draft],
  )
  const capViolations = findCapViolations(capLanes)
  const ceilingWarnings = findCeilingWarnings(capLanes)

  const scheduledLanes: ScheduledTargetLane[] = useMemo(() => {
    if (!draft) return []
    return draft.lanes.map((lane) => ({
      activityType: lane.activityType,
      targetCount: lane.targetCount,
      targetable: lane.targetable,
      effectiveFrom: anchor,
      effectiveUntil: null,
      active: lane.targetCount > 0,
    }))
  }, [draft, anchor])

  const schedule = useMemo(
    () => resolveSchedule({ lanes: scheduledLanes, start: anchor, count: 7, overrides, policy }),
    [scheduledLanes, anchor, overrides, policy],
  )

  const summary = summarizeOverrides(overrides)
  const repName = (repId: string) => reps?.find((rep) => rep.id === repId)?.name ?? repId

  function setTarget(activityType: string, raw: string) {
    if (!draft) return
    const parsed = Number(raw)
    const value = Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : 0
    setDraft({ ...draft, lanes: draft.lanes.map((lane) => (lane.activityType === activityType ? { ...lane, targetCount: value } : lane)) })
  }

  function togglePause(activityType: string, date: string) {
    if (!draft) return
    const existing = overrides.find((row) => row.activityType === activityType && row.date === date)
    setOverrides(
      existing
        ? overrides.filter((row) => !(row.activityType === activityType && row.date === date))
        : [...overrides, setLaneException(activityType, date, null)],
    )
  }

  function setDayTarget(activityType: string, date: string, raw: string) {
    if (!draft) return
    const parsed = Number(raw)
    const base = scheduledLanes.find((lane) => lane.activityType === activityType)?.targetCount ?? 0
    const value = Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : base
    setOverrides([
      ...overrides.filter((row) => !(row.activityType === activityType && row.date === date)),
      setLaneException(activityType, date, value),
    ])
  }

  /** Multi-select: stage the chosen lanes, then save once with Apply. */
  function addSelectedActivities() {
    if (!draft || selectedActivities.length === 0) return
    const known = new Set(draft.lanes.map((lane) => lane.activityType))
    const additions = selectedActivities.filter((activityType) => activityType && !known.has(activityType))
    if (additions.length === 0) {
      setSelectedActivities([])
      return
    }
    const lanes = [...draft.lanes]
    for (const activityType of additions) {
      const preset = activeRow?.presets?.find((row) => row.activityType === activityType)?.targetCount ?? 0
      lanes.push({ activityType, targetCount: preset, targetable: true, planId: null, completed: 0, allocations: [] })
    }
    setDraft({ ...draft, lanes })
    setSelectedActivities([])
  }

  async function apply() {
    if (!draft) return
    // Clamp once on apply so a ceiling breach is corrected in the same save.
    const clamped: Draft = {
      ...draft,
      lanes: draft.lanes.map((lane) => ({ ...lane, targetCount: clampTarget(lane.activityType, lane.targetCount) })),
    }
    setDraft(clamped)
    await commit(clamped, overrides)
  }

  if (loadError) {
    return (
      <V4Panel className={className}>
        <p className="text-[12px] text-status-danger">{loadError}</p>
      </V4Panel>
    )
  }

  if (!draft || !activeRow) {
    return (
      <V4Panel className={className}>
        <p className="text-[12px] text-stone">Loading channel targets…</p>
      </V4Panel>
    )
  }

  // Offer only activities the canonical writer will accept for THIS channel.
  // The catalog is org-wide; without this filter the picker lists other
  // channels' actions and the save fails with "not an enabled activity".
  const catalogChannel = activeRow.catalog?.channels.find((channel) =>
    activeRow.channelId
      ? channel.id === activeRow.channelId
      : channel.slug === CATALOG_CHANNEL_BY_IDENTITY[activeRow.channel],
  )
  const catalogActivities = (activeRow.catalog?.definitions ?? []).filter(
    (definition) =>
      definition.enabled &&
      definition.effectiveUntil === null &&
      (catalogChannel ? definition.channelId === catalogChannel.id : false),
  )
  const known = new Set(draft.lanes.map((lane) => lane.activityType))
  const addable = [
    ...(activeRow.presets ?? []).map((row) => ({ key: row.activityType, label: activityLabel(row.activityType) })),
    ...catalogActivities.map((definition) => ({ key: definition.key, label: definition.label })),
  ].filter((row) => !known.has(row.key))

  const selected = selectedDay
    ? schedule.find((day) => day.date === selectedDay)
    : null

  return (
    <div className={className}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2">
            <ChannelBadge channel={activeRow.channel} />
            <span className="text-[12px] text-stone">{activeRow.identityName}</span>
          </div>
          <p className="text-[15px] font-medium text-ink">{activeRow.profileName ?? activeRow.identityName}</p>
          {!compact && account?.identifier && (
            <p className="text-[11px] text-stone">Account · {account.identifier}</p>
          )}
          {!compact && account?.url && (
            <a className="text-[11px] text-cobalt hover:underline" href={account.url} target="_blank" rel="noreferrer">
              {account.label ?? 'Open account'}
            </a>
          )}
        </div>
        <div className="text-right text-[11px] text-stone">
          <p>Requirement {draft.lanes.filter((lane) => lane.targetable && lane.targetCount > 0).reduce((sum, lane) => sum + lane.targetCount, 0)}</p>
          {saving ? <p className="text-graphite">Saving…</p> : notice ? <p className="text-status-success">{notice}</p> : null}
        </div>
      </div>

      {error && <p className="mt-3 rounded-md bg-status-danger/10 px-3 py-2 text-[12px] text-status-danger">{error}</p>}

      {showSeats && (
        <div className="mt-4 grid gap-2 sm:grid-cols-3">
          <label className="block">
            <span className="text-[10px] uppercase tracking-[0.12em] text-stone">Authorized operator</span>
            <select
              aria-label="Authorized operator"
              className={inputClass}
              value={draft.primaryRepId}
              onChange={(event) => setDraft({ ...draft, primaryRepId: event.target.value })}
            >
              <option value="">Unassigned</option>
              {(reps ?? []).map((rep) => (
                <option key={rep.id} value={rep.id}>{rep.name}</option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="text-[10px] uppercase tracking-[0.12em] text-stone">Backup operator</span>
            <select
              aria-label="Backup operator"
              className={inputClass}
              value={draft.backupIds[0] ?? ''}
              onChange={(event) => setDraft({ ...draft, backupIds: event.target.value ? [event.target.value] : [] })}
            >
              <option value="">None</option>
              {(reps ?? []).filter((rep) => rep.id !== draft.primaryRepId).map((rep) => (
                <option key={rep.id} value={rep.id}>{rep.name}</option>
              ))}
            </select>
          </label>
          <div>
            <span className="text-[10px] uppercase tracking-[0.12em] text-stone">Contributors</span>
            <p className="mt-1 text-[12px] text-graphite">
              {draft.operatorIds.length === 0
                ? 'None'
                : draft.operatorIds.map(repName).join(', ')}
            </p>
          </div>
        </div>
      )}

      <div className="mt-4 space-y-1.5">
        {draft.lanes.map((lane) => {
          const cap = activityCap(lane.activityType)
          const violation = capViolations.find((row) => row.activityType === lane.activityType)
          return (
            <div
              key={lane.activityType}
              className="flex items-center justify-between gap-3 rounded-lg border border-line bg-bone-raised px-3 py-2"
            >
              <div className="min-w-0">
                <p className="truncate text-[12px] text-ink">{activityLabel(lane.activityType as never)}</p>
                <p className="text-[10px] text-stone">
                  {lane.targetable ? 'targetable' : 'tracked'} · cap {cap}
                  {lane.completed > 0 ? ` · done ${lane.completed}` : ''}
                </p>
                {violation && (
                  <p className="text-[10px] text-status-danger">Above the {violation.cap}/day ceiling.</p>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  aria-label={`Daily target for ${activityLabel(lane.activityType as never)}`}
                  type="number"
                  min={0}
                  inputMode="numeric"
                  className={`${inputClass} w-20 text-right`}
                  value={lane.targetCount}
                  onChange={(event) => setTarget(lane.activityType, event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') (event.target as HTMLInputElement).blur()
                  }}
                />
                <span className="text-[10px] text-stone">/day</span>
              </div>
            </div>
          )
        })}
      </div>

      {addable.length > 0 && (
        <div className="mt-3 rounded-lg border border-line bg-bone-raised p-2.5">
          <p className="text-[10px] font-medium uppercase tracking-[0.12em] text-stone">Add activity type</p>
          <div className="mt-2 space-y-1" data-testid="add-activities">
            {addable.map((row) => (
              <label key={row.key} className="flex min-h-7 items-center gap-2 rounded px-1.5 text-[12px] text-graphite hover:bg-bone">
                <input
                  type="checkbox"
                  className="size-3.5 accent-ink"
                  checked={selectedActivities.includes(row.key)}
                  onChange={(event) =>
                    setSelectedActivities((current) =>
                      event.target.checked ? [...current, row.key] : current.filter((key) => key !== row.key),
                    )
                  }
                />
                <span className="truncate">{row.label}</span>
              </label>
            ))}
          </div>
          <button
            type="button"
            disabled={selectedActivities.length === 0}
            onClick={addSelectedActivities}
            className="mt-2 rounded-lg border border-line px-3 py-1.5 text-[12px] font-medium text-graphite transition-colors hover:text-ink disabled:opacity-50"
          >
            Add {selectedActivities.length > 0 ? selectedActivities.length : ''} activit{selectedActivities.length === 1 ? 'y' : 'ies'}
          </button>
        </div>
      )}

      {ceilingWarnings.length > 0 && (
        <p className="mt-3 text-[11px] text-status-warning">
          Above the Relay send ceiling for {ceilingWarnings.map((row) => `${activityLabel(row.activityType as never)} (${row.targetCount}>${row.ceiling})`).join(', ')} — manual work is fine, automated sends are not.
        </p>
      )}

      {showSchedule && (
        <div className="mt-4 rounded-lg border border-line bg-bone px-3 py-2.5">
          <div className="flex items-center justify-between">
            <p className="inline-flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-[0.14em] text-stone">
              <CalendarClock className="size-3.5" aria-hidden /> Working-day schedule
            </p>
            {summary.total > 0 && (
              <button
                type="button"
                className="inline-flex items-center gap-1 text-[11px] text-stone hover:text-ink"
                onClick={() => {
                  setOverrides([])
                  void commit(draft, [])
                }}
              >
                <RotateCcw className="size-3" aria-hidden /> Clear {summary.total} override{summary.total === 1 ? '' : 's'}
              </button>
            )}
          </div>
          <div className="mt-2 grid grid-cols-7 gap-1">
            {schedule.map((day) => {
              const marked = day.lanes.some((lane) => lane.state === 'override' || lane.state === 'paused')
              const isSelected = selectedDay === day.date
              return (
                <button
                  key={day.date}
                  type="button"
                  onClick={() => setSelectedDay(isSelected ? null : day.date)}
                  className={`rounded-md px-1 py-1.5 text-center ring-1 transition-colors ${
                    isSelected ? 'bg-ink text-bone ring-ink' : 'bg-bone-raised text-graphite ring-line hover:text-ink'
                  }`}
                >
                  {/* No aria-label: the visible text IS the accessible name, and
                      a fixed label that omits the visible count fails
                      label-content-name-mismatch. */}
                  <span className="block text-[10px] uppercase tracking-wide">
                    {day.workingDay ? '' : 'off'}
                  </span>
                  <span className="block text-[11px] tabular-nums">{day.date.slice(5)}</span>
                  <span className="block text-[11px] font-medium tabular-nums">{day.requirement}</span>
                  {marked && <span className="mt-0.5 block size-1 rounded-full bg-orange" aria-hidden />}
                </button>
              )
            })}
          </div>
          {selected && (
            <div className="mt-2 space-y-1.5 rounded-md bg-bone-raised p-2 ring-1 ring-line">
              <p className="text-[10px] uppercase tracking-[0.12em] text-stone">{selected.date}</p>
              {selected.lanes.map((lane) => (
                <div key={lane.activityType} className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-ink">{activityLabel(lane.activityType as never)}</span>
                  <div className="flex items-center gap-1.5">
                    <input
                      aria-label={`Exception target for ${activityLabel(lane.activityType as never)} on ${selected.date}`}
                      type="number"
                      min={0}
                      className={`${inputClass} w-16 text-right`}
                      value={lane.targetCount ?? 0}
                      onChange={(event) => setDayTarget(lane.activityType, selected.date, event.target.value)}
                    />
                    <button
                      type="button"
                      className="rounded-full bg-bone px-2 py-0.5 text-[10px] uppercase tracking-wide text-stone ring-1 ring-line hover:text-ink"
                      onClick={() => togglePause(lane.activityType, selected.date)}
                    >
                      {lane.state === 'paused' ? 'resume' : 'pause'}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="mt-4 flex items-center justify-between gap-3 border-t border-line/70 pt-3">
        <p className="text-[11px] text-stone">Seats, targets and schedule save together.</p>
        <button
          type="button"
          onClick={() => void apply()}
          disabled={saving}
          className="rounded-lg bg-solid px-4 py-1.5 text-[12px] font-medium text-on-solid transition-transform active:scale-[0.98] disabled:opacity-50"
        >
          {saving ? 'Saving…' : 'Apply'}
        </button>
      </div>
    </div>
  )
}

/** Clamp helper kept here so the UI and the pure cap math cannot drift. */
function clampTarget(activityType: string, value: number): number {
  const cap = activityCap(activityType)
  const rounded = Math.round(value)
  if (!Number.isFinite(rounded) || rounded <= 0) return 0
  return Math.min(rounded, cap)
}
