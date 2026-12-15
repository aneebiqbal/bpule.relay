'use client'

import * as React from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import {
  Archive,
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Ellipsis,
  Inbox,
  ListFilter,
  Plus,
  SearchX,
  UserCheck,
  X,
} from 'lucide-react'
import { cn } from 'cn'
import { SalesHeader } from '@/components/sales/sales-header'
import { FilterBar, type FilterChip } from '@/components/ui/filter-bar'
import { DataTable, type Column, type SortState } from '@/components/ui/data-table'
import { Tabs } from '@/components/ui/tabs'
import { StatusBadge } from '@/components/ui/status-badge'
import { ChannelBadge } from '@/components/ui/channel-badge'
import { EmptyState } from '@/components/ui/empty-state'
import { Button } from '@/components/ui/button'
import { LeadScoreRing } from '@/components/score-ring'
import { V4Avatar } from '@/components/v4/primitives'
import { Input } from '@/components/ui/input'
import { LeadPreviewDrawer } from '@/components/sales/lead-preview-drawer'
import { useModalA11y } from '@/components/ui/use-modal-a11y'
import { formatRoleLine } from '@/lib/leads/role-line'
import { formatRelativeTime } from '@/lib/ui/time'
import {
  LEADS_VIEWS,
  LEAD_PRIORITY_LABELS,
  STAGE_LABELS,
  derivePipelineStage,
  isLeadsViewId,
  leadDue,
  leadIntentLevel,
  leadNextAction,
  leadPriority,
  leadsListHref,
  withFrom,
  type LeadIntent,
  type LeadPriority,
  type LeadRow,
  type LeadsQuery,
  type PipelineStage,
} from '@/components/leads/pipeline-utils'

export interface LeadsTableProps {
  leads: LeadRow[]
  total: number
  page: number
  pageSize: number
  pageCount: number
  orgView: boolean
  workspaceName: string | null
  currentRepId: string | null
  reps: Array<{ id: string; name: string }>
  /** Sending identities for the profile filter. Organization-scoped. */
  profiles?: Array<{ id: string; identity_name: string }>
  query: LeadsQuery
  now: number
  /** Table | Pipeline representation toggle. */
  viewToggle?: React.ReactNode
  /** Route the table navigates on. Rep 360 embeds the table at /team/[repId]. */
  basePath?: string
  /** Params pinned on every navigation (e.g. owner + tab for Rep 360). */
  fixedParams?: Record<string, string>
}

const STAGE_VARIANT: Record<PipelineStage, 'neutral' | 'success' | 'warning' | 'danger' | 'info' | 'orange' | 'cobalt'> = {
  to_contact: 'neutral',
  observe: 'warning',
  waiting: 'cobalt',
  follow_up_due: 'orange',
  needs_reply: 'orange',
  done: 'success',
  cold: 'warning',
}

const PRIORITY_VARIANT: Record<LeadPriority, 'neutral' | 'success' | 'warning' | 'danger' | 'info' | 'orange' | 'cobalt'> = {
  critical: 'danger',
  high: 'orange',
  normal: 'neutral',
  watch: 'info',
}

const INTENT_VARIANT: Record<LeadIntent, 'neutral' | 'success' | 'warning' | 'danger' | 'info' | 'orange' | 'cobalt'> = {
  HIGH: 'success',
  MEDIUM: 'info',
  LOW: 'neutral',
  UNKNOWN: 'neutral',
}

export function StageBadge({ stage }: { stage: PipelineStage }) {
  return <StatusBadge status={STAGE_LABELS[stage]} variant={STAGE_VARIANT[stage]} />
}

export function PriorityBadge({ priority }: { priority: LeadPriority }) {
  return (
    <StatusBadge status={LEAD_PRIORITY_LABELS[priority]} variant={PRIORITY_VARIANT[priority]} />
  )
}

/**
 * Restrained stage label — text plus a quiet indicator, never a giant pill.
 * Used by the dense table; the mobile card keeps the badge form.
 */
export function StageText({ stage }: { stage: PipelineStage }) {
  const dot = STAGE_DOT[stage]
  return (
    <span className="inline-flex items-center gap-1.5 text-[13px] text-ops-ink">
      <span className={cn('size-1.5 shrink-0 rounded-full', dot)} aria-hidden />
      {STAGE_LABELS[stage]}
    </span>
  )
}

const STAGE_DOT: Record<PipelineStage, string> = {
  to_contact: 'bg-stone',
  observe: 'bg-status-warning',
  waiting: 'bg-cobalt',
  follow_up_due: 'bg-ops-accent',
  needs_reply: 'bg-ops-accent',
  done: 'bg-status-success',
  cold: 'bg-status-warning',
}

export function PriorityText({ priority }: { priority: LeadPriority }) {
  const tone = PRIORITY_TEXT_TONE[priority]
  return (
    <span className="inline-flex items-center gap-1.5 text-[13px] text-ops-ink">
      <span className={cn('size-1.5 shrink-0 rounded-full', tone)} aria-hidden />
      {LEAD_PRIORITY_LABELS[priority]}
    </span>
  )
}

const PRIORITY_TEXT_TONE: Record<LeadPriority, string> = {
  critical: 'bg-status-danger',
  high: 'bg-status-warning',
  normal: 'bg-stone',
  watch: 'bg-status-info',
}

export function IntentBadge({ lead }: { lead: LeadRow }) {
  const level = leadIntentLevel(lead)
  if (!level) return <span className="text-[13px] text-ops-stone">—</span>
  return <StatusBadge status={level} variant={INTENT_VARIANT[level]} />
}

/** Profile attribution is never hidden and never guessed (BUG-24/29/30). */
export function ProfileCell({ lead }: { lead: LeadRow }) {
  if (!lead.senderProfileName) {
    return <span className="text-[13px] font-medium text-ops-warning">Not assigned</span>
  }
  return <span className="block truncate text-[13px] text-ops-ink">{lead.senderProfileName}</span>
}

function NextActionCell({ lead, from }: { lead: LeadRow; from?: string | null }) {
  const action = leadNextAction(lead, from)
  return (
    <Link
      href={action.href}
      onClick={(event) => event.stopPropagation()}
      className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[12px] font-medium text-ops-cobalt transition-colors hover:bg-ops-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ops-accent/40"
    >
      {action.label}
      <ArrowRight className="size-3" aria-hidden="true" />
    </Link>
  )
}

function DueCell({ lead, now }: { lead: LeadRow; now: number }) {
  const due = leadDue(lead, now)
  if (!due) return <span className="text-[13px] text-ops-stone">—</span>
  return (
    <span className={cn('text-[13px]', due.overdue ? 'font-medium text-ops-danger' : 'text-ops-graphite')}>
      {due.label}
    </span>
  )
}

function LeadRowMenu({
  lead,
  orgView,
  onAssignTask,
  onArchive,
  onOutcome,
}: {
  lead: LeadRow
  orgView: boolean
  onAssignTask: (lead: LeadRow) => void
  onArchive: (lead: LeadRow) => void
  onOutcome: (lead: LeadRow, outcome: 'won' | 'lost') => void
}) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!open) return
    function onDown(event: MouseEvent) {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false)
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const item =
    'flex w-full items-center gap-2 px-3 py-2 text-left text-[13px] text-ops-ink transition-colors hover:bg-ops-surface-2'

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        aria-label={`Actions for ${lead.contactName ?? lead.company}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(event) => {
          event.stopPropagation()
          setOpen((value) => !value)
        }}
        className="rounded-md p-1.5 text-ops-stone transition-colors hover:bg-ops-surface-2 hover:text-ops-ink"
      >
        <Ellipsis className="size-4" aria-hidden="true" />
      </button>

      {open ? (
        <div
          role="menu"
          className="absolute right-0 top-full z-30 mt-1 w-48 overflow-hidden rounded-lg border border-ops-line bg-ops-surface py-1 shadow-lg"
        >
          <Link href={`/leads/${lead.id}`} role="menuitem" className={item} onClick={(event) => event.stopPropagation()}>
            Open
          </Link>
          <button
            type="button"
            role="menuitem"
            className={item}
            onClick={(event) => {
              event.stopPropagation()
              setOpen(false)
              onAssignTask(lead)
            }}
          >
            Assign task
          </button>
          {orgView ? (
            <Link href={`/leads/${lead.id}`} role="menuitem" className={item} onClick={(event) => event.stopPropagation()}>
              Change owner
            </Link>
          ) : null}
          <button
            type="button"
            role="menuitem"
            className={item}
            onClick={(event) => {
              event.stopPropagation()
              setOpen(false)
              onArchive(lead)
            }}
          >
            Archive
          </button>
          <button
            type="button"
            role="menuitem"
            className={item}
            onClick={(event) => {
              event.stopPropagation()
              setOpen(false)
              onOutcome(lead, 'won')
            }}
          >
            Mark won
          </button>
          <button
            type="button"
            role="menuitem"
            className={item}
            onClick={(event) => {
              event.stopPropagation()
              setOpen(false)
              onOutcome(lead, 'lost')
            }}
          >
            Mark lost
          </button>
        </div>
      ) : null}
    </div>
  )
}

function AssignTaskDialog({
  leads,
  currentRepId,
  onClose,
}: {
  leads: LeadRow[]
  currentRepId: string | null
  onClose: () => void
}) {
  const [title, setTitle] = useState(() =>
    leads.length === 1 ? `Follow up: ${leads[0].contactName ?? leads[0].company}` : '',
  )
  const [priority, setPriority] = useState<'LOW' | 'NORMAL' | 'HIGH' | 'CRITICAL'>('NORMAL')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const panelRef = useRef<HTMLDivElement | null>(null)
  useModalA11y(true, onClose, panelRef)

  async function submit() {
    if (saving || !title.trim()) return
    setSaving(true)
    setError(null)
    try {
      const res = await fetch('/api/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: 'CUSTOM',
          title: title.trim(),
          priority,
          leadId: leads.length === 1 ? leads[0].id : undefined,
          // Channel execution context is a separate column from the person profile.
          revenueIdentityId: leads.length === 1 ? leads[0].revenueIdentityId ?? undefined : undefined,
          assigneeRepId: currentRepId ?? leads[0]?.ownerRepId ?? undefined,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error ?? 'Could not create the task.')
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create the task.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div
      ref={panelRef}
      role="dialog"
      aria-modal="true"
      aria-label="Assign task"
      tabIndex={-1}
      className="fixed inset-0 z-50 flex items-center justify-center bg-ops-ink/40 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md space-y-3 rounded-xl border border-ops-line bg-ops-surface p-4"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-[15px] font-medium text-ops-ink">Assign task</h2>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="rounded-md p-1 text-ops-stone transition-colors hover:text-ops-ink"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>
        <p className="text-[12px] text-ops-graphite">
          {leads.length === 1
            ? `${leads[0].contactName ?? 'This lead'} · ${leads[0].company}`
            : `${leads.length} leads selected`}
        </p>
        <Input
          aria-label="Task title"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          placeholder="What needs to happen?"
        />
        <label className="block text-[12px] text-ops-graphite">
          Priority
          <select
            value={priority}
            onChange={(event) => setPriority(event.target.value as typeof priority)}
            className="mt-1 w-full rounded-lg border border-ops-line bg-ops-surface px-3 py-2 text-[13px] text-ops-ink"
          >
            <option value="LOW">Low</option>
            <option value="NORMAL">Normal</option>
            <option value="HIGH">High</option>
            <option value="CRITICAL">Critical</option>
          </select>
        </label>
        {error ? (
          <p role="alert" className="text-[12px] text-ops-danger">{error}</p>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button variant="orange" loading={saving} onClick={() => void submit()}>
            <Check className="size-4" aria-hidden="true" />
            Create task
          </Button>
        </div>
      </div>
    </div>
  )
}

function ReassignOwnerDialog({
  leads,
  reps,
  onClose,
}: {
  leads: LeadRow[]
  reps: Array<{ id: string; name: string }>
  onClose: () => void
}) {
  const [toRepId, setToRepId] = useState('')
  const [reason, setReason] = useState('')
  const [preview, setPreview] = useState<Array<{ leadId: string; ok: boolean; error: string | null }> | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const panelRef = useRef<HTMLDivElement | null>(null)
  useModalA11y(true, onClose, panelRef)

  const items = leads.map((lead) => ({ leadId: lead.id, toRepId: toRepId || null }))

  async function run(dryRun: boolean) {
    if (saving) return
    setSaving(true)
    setError(null)
    try {
      const res = await fetch('/api/leads/bulk-reassign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items, reason: reason.trim() || undefined, dryRun }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body.error ?? 'Could not reassign ownership.')
      if (dryRun) {
        setPreview(body.results)
        return
      }
      const failed = (body.results as Array<{ ok: boolean; error: string | null }>).filter((row) => !row.ok)
      if (failed.length > 0) {
        setError(`${failed.length} of ${body.results.length} could not be moved: ${failed[0]?.error ?? 'failed'}`)
      }
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reassign ownership.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div
      ref={panelRef}
      role="dialog"
      aria-modal="true"
      aria-label="Reassign lead owner"
      tabIndex={-1}
      className="fixed inset-0 z-50 flex items-center justify-center bg-ops-ink/40 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md space-y-3 rounded-xl border border-ops-line bg-ops-surface p-4"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-[15px] font-medium text-ops-ink">Reassign owner</h2>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="rounded-md p-1 text-ops-stone transition-colors hover:text-ops-ink"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>
        <p className="text-[12px] text-ops-graphite">{leads.length} lead{leads.length === 1 ? '' : 's'} selected</p>
        <label className="block text-[12px] text-ops-graphite">
          New owner
          <select
            value={toRepId}
            onChange={(event) => { setToRepId(event.target.value); setPreview(null) }}
            className="mt-1 w-full rounded-lg border border-ops-line bg-ops-surface px-3 py-2 text-[13px] text-ops-ink"
          >
            <option value="">Unassign</option>
            {reps.map((rep) => (
              <option key={rep.id} value={rep.id}>{rep.name}</option>
            ))}
          </select>
        </label>
        <label className="block text-[12px] text-ops-graphite">
          Reason (optional)
          <input
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            className="mt-1 w-full rounded-lg border border-ops-line bg-ops-surface px-3 py-2 text-[13px] text-ops-ink"
            placeholder="Why is ownership moving?"
          />
        </label>
        {preview ? (
          <div className="rounded-lg border border-ops-line bg-ops-surface-2 px-3 py-2">
            <p className="text-[12px] font-medium text-ops-ink">Preview</p>
            <ul className="mt-1 space-y-0.5 text-[12px] text-ops-graphite">
              {preview.map((row) => (
                <li key={row.leadId} className={row.ok ? 'text-ops-graphite' : 'text-ops-danger'}>
                  {row.ok ? 'Will move' : row.error ?? 'Blocked'} · {row.leadId.slice(0, 8)}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {error ? <p role="alert" className="text-[12px] text-ops-danger">{error}</p> : null}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button variant="outline" loading={saving} onClick={() => void run(true)}>Preview</Button>
          <Button variant="orange" loading={saving} onClick={() => void run(false)}>
            <ArrowRight className="size-4" aria-hidden="true" />
            Apply
          </Button>
        </div>
      </div>
    </div>
  )
}

function AssignProfileDialog({
  leads,
  profiles,
  onClose,
}: {
  leads: LeadRow[]
  profiles: Array<{ id: string; identity_name: string }>
  onClose: () => void
}) {
  const [toProfileId, setToProfileId] = useState('')
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const panelRef = useRef<HTMLDivElement | null>(null)
  useModalA11y(true, onClose, panelRef)

  async function run() {
    if (saving || !toProfileId) return
    setSaving(true)
    setError(null)
    try {
      const res = await fetch('/api/leads/bulk-refer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          leadIds: leads.map((lead) => lead.id),
          toProfileId,
          reason: reason.trim() || undefined,
        }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body.error ?? 'Could not assign the profile.')
      const failed = (body.results as Array<{ ok: boolean; error: string | null }>).filter((row) => !row.ok)
      if (failed.length > 0) {
        setError(`${failed.length} of ${body.results.length} could not be assigned: ${failed[0]?.error ?? 'failed'}`)
      }
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not assign the profile.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div
      ref={panelRef}
      role="dialog"
      aria-modal="true"
      aria-label="Assign sending profile"
      tabIndex={-1}
      className="fixed inset-0 z-50 flex items-center justify-center bg-ops-ink/40 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md space-y-3 rounded-xl border border-ops-line bg-ops-surface p-4"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-[15px] font-medium text-ops-ink">Assign profile</h2>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="rounded-md p-1 text-ops-stone transition-colors hover:text-ops-ink"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>
        <p className="text-[12px] text-ops-graphite">
          {leads.length} lead{leads.length === 1 ? '' : 's'} selected. Each lead moves to the rep who
          can send as the chosen profile.
        </p>
        <label className="block text-[12px] text-ops-graphite">
          Sending profile
          <select
            value={toProfileId}
            onChange={(event) => setToProfileId(event.target.value)}
            className="mt-1 w-full rounded-lg border border-ops-line bg-ops-surface px-3 py-2 text-[13px] text-ops-ink"
          >
            <option value="">Choose a profile</option>
            {profiles.map((profile) => (
              <option key={profile.id} value={profile.id}>{profile.identity_name}</option>
            ))}
          </select>
        </label>
        <label className="block text-[12px] text-ops-graphite">
          Reason (optional)
          <input
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            className="mt-1 w-full rounded-lg border border-ops-line bg-ops-surface px-3 py-2 text-[13px] text-ops-ink"
            placeholder="Why is the profile changing?"
          />
        </label>
        {error ? <p role="alert" className="text-[12px] text-ops-danger">{error}</p> : null}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button variant="orange" loading={saving} disabled={!toProfileId} onClick={() => void run()}>
            <UserCheck className="size-4" aria-hidden="true" />
            Assign
          </Button>
        </div>
      </div>
    </div>
  )
}

export function LeadsTable({
  leads,
  total,
  page,
  pageSize,
  pageCount,
  orgView,
  workspaceName,
  currentRepId,
  reps,
  profiles = [],
  query,
  now,
  viewToggle,
  basePath = '/leads',
  fixedParams,
}: LeadsTableProps) {
  const router = useRouter()
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [taskLeads, setTaskLeads] = useState<LeadRow[] | null>(null)
  const [ownerLeads, setOwnerLeads] = useState<LeadRow[] | null>(null)
  const [profileLeads, setProfileLeads] = useState<LeadRow[] | null>(null)
  const [previewLeadId, setPreviewLeadId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const view = isLeadsViewId(query.view) ? query.view : 'all'

  // The list URL a detail link should return to, so "back" restores the filters.
  const from = leadsListHref(basePath, query as Record<string, unknown>, fixedParams)

  const push = useCallback(
    (params: URLSearchParams) => {
      for (const [key, value] of Object.entries(fixedParams ?? {})) params.set(key, value)
      const qs = params.toString()
      router.push(qs ? `${basePath}?${qs}` : basePath, { scroll: false })
    },
    [router, basePath, fixedParams],
  )

  /** Any filter change drops the saved view — the view is a preset, not a stored filter. */
  const navigate = useCallback(
    (patch: Record<string, string | undefined>) => {
      const params = new URLSearchParams()
      for (const [key, value] of Object.entries(query)) {
        if (value === undefined || value === null) continue
        if (key === 'page' || key === 'pageSize' || key === 'view') continue
        if (key in patch) continue
        params.set(key, String(value))
      }
      for (const [key, value] of Object.entries(patch)) {
        if (value === undefined) params.delete(key)
        else params.set(key, value)
      }
      push(params)
    },
    [query, push],
  )

  const selectView = useCallback(
    (id: string) => {
      const params = new URLSearchParams()
      if (id !== 'all') params.set('view', id)
      push(params)
    },
    [push],
  )

  const onSortChange = useCallback(
    (sort: SortState | null) => {
      navigate({ sort: sort?.key, dir: sort ? sort.dir : undefined })
    },
    [navigate],
  )

  const goToPage = useCallback(
    (next: number) => {
      navigate({ page: String(next) })
    },
    [navigate],
  )

  // Page 2 must open at its top, not inherit the scroll offset of page 1
  // (QA UI-027: the new page opened scrolled to the end of the list).
  useEffect(() => {
    window.scrollTo({ top: 0 })
  }, [page])

  const runAction = useCallback(async (leadId: string, path: string, body: Record<string, unknown>) => {
    setError(null)
    try {
      const res = await fetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error ?? 'That action could not be completed.')
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That action could not be completed.')
    }
  }, [router])

  const columns = useMemo<Column<LeadRow>[]>(() => {
    const base: Column<LeadRow>[] = [
      {
        key: 'lead',
        header: 'Person',
        sortKey: 'name',
        // Caps the widest column so stage / next action / priority stay on
        // screen at 1440 instead of being pushed into the horizontal scroll.
        className: 'max-w-[280px]',
        render: (lead) => (
          <div className="flex min-w-0 items-center gap-2.5">
            <V4Avatar name={lead.contactName ?? lead.company ?? '?'} size="sm" />
            <div className="min-w-0">
              <Link
                href={withFrom(`/leads/${lead.id}`, from)}
                onClick={(event) => event.stopPropagation()}
                className="block truncate text-[13px] font-medium text-ops-ink transition-colors hover:text-orange-ink"
              >
                {lead.contactName ?? 'Unnamed prospect'}
              </Link>
              <p className="truncate text-[11px] text-ops-graphite">
                {[formatRoleLine(lead.contactTitle, null), lead.company].filter(Boolean).join(' · ') || '—'}
              </p>
              <p className="mt-0.5 flex items-center gap-1 text-[11px] text-ops-graphite">
                {lead.senderProfileChannel ? <ChannelBadge channel={lead.senderProfileChannel} /> : null}
                <span className="truncate">{lead.senderProfileName ?? 'No profile'}</span>
              </p>
            </div>
          </div>
        ),
      },
      {
        key: 'company',
        header: 'Company',
        sortKey: 'company',
        // Two widest columns after Person: hidden until there is room, so the
        // stage and next-action columns stay on screen at 1440.
        hideBelow: '2xl',
        render: (lead) => (
          <span className="block truncate text-[13px] text-ops-graphite">{lead.company}</span>
        ),
      },
      {
        key: 'profile',
        header: 'Profile',
        hideBelow: '2xl',
        render: (lead) => <ProfileCell lead={lead} />,
      },
      {
        key: 'stage',
        header: 'Stage',
        render: (lead) => <StageText stage={derivePipelineStage(lead)} />,
      },
      {
        // "What do I do with this row" is the reason the table exists, so it sits
        // next to Stage instead of after six other columns.
        key: 'next',
        header: 'Next action',
        render: (lead) => (
          <div className="min-w-0">
            <NextActionCell lead={lead} from={from} />
            {(lead.openAssignedTaskCount ?? 0) > 0 ? (
              <p className="mt-0.5 text-[11px] text-ops-graphite">
                {lead.openAssignedTaskCount} open task{lead.openAssignedTaskCount === 1 ? '' : 's'}
              </p>
            ) : null}
          </div>
        ),
      },
      {
        key: 'priority',
        header: 'Priority',
        hideBelow: 'lg',
        render: (lead) => <PriorityText priority={leadPriority(lead)} />,
      },
      {
        key: 'score',
        header: 'Score',
        sortKey: 'score',
        align: 'right',
        hideBelow: 'sm',
        render: (lead) => <LeadScoreRing lead={lead} size={32} />,
      },
      {
        key: 'intent',
        header: 'Intent',
        hideBelow: '2xl',
        render: (lead) => <IntentBadge lead={lead} />,
      },
      {
        key: 'activity',
        header: 'Last activity',
        sortKey: 'activity',
        hideBelow: 'lg',
        render: (lead) => (
          <span className="text-[13px] text-ops-graphite">
            {lead.lastActivityAt ? formatRelativeTime(lead.lastActivityAt, now) : '—'}
          </span>
        ),
      },
      {
        key: 'due',
        header: 'Due',
        hideBelow: 'xl',
        render: (lead) => <DueCell lead={lead} now={now} />,
      },
      {
        key: 'actions',
        header: '',
        hideBelow: 'sm',
        className: 'w-10',
        render: (lead) => (
          <LeadRowMenu
            lead={lead}
            orgView={orgView}
            onAssignTask={(row) => setTaskLeads([row])}
            onArchive={(row) => void runAction(row.id, `/api/leads/${row.id}/archive`, { action: 'archive' })}
            onOutcome={(row, outcome) => void runAction(row.id, `/api/leads/${row.id}/outcome`, { outcome })}
          />
        ),
      },
    ]

    if (orgView) {
      base.splice(1, 0, {
        key: 'owner',
        header: 'Owner',
        hideBelow: 'xl',
        render: (lead) => (
          <span className="block truncate text-[13px] text-ops-graphite">{lead.ownerName ?? 'Unassigned'}</span>
        ),
      })
    }

    return base
  }, [now, orgView, runAction, from])

  const renderCard = useCallback(
    (lead: LeadRow) => (
      <div className="space-y-2.5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <V4Avatar name={lead.contactName ?? lead.company ?? '?'} size="sm" />
            <div className="min-w-0">
              <p className="truncate text-[13px] font-medium text-ops-ink">
                {lead.contactName ?? 'Unnamed prospect'}
              </p>
              <p className="truncate text-[11px] text-ops-graphite">
                {[formatRoleLine(lead.contactTitle, null), lead.company].filter(Boolean).join(' · ') || '—'}
              </p>
              <p className="mt-0.5 flex items-center gap-1 text-[11px] text-ops-graphite">
                {lead.senderProfileChannel ? <ChannelBadge channel={lead.senderProfileChannel} /> : null}
                <span className="truncate">{lead.senderProfileName ?? 'No profile'}</span>
              </p>
            </div>
          </div>
          {typeof lead.score === 'number' ? (
            <span className="shrink-0 text-[13px] tabular-nums text-ops-ink">{lead.score}/10</span>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <StageText stage={derivePipelineStage(lead)} />
          {/* The watch stage and the watch priority share a label; never print it twice. */}
          {leadPriority(lead) !== 'watch' || derivePipelineStage(lead) !== 'observe' ? (
            <PriorityText priority={leadPriority(lead)} />
          ) : null}
        </div>
        <div className="flex items-center justify-between gap-3">
          <NextActionCell lead={lead} from={from} />
          <ProfileCell lead={lead} />
        </div>
      </div>
    ),
    [from],
  )

  const hasFilters = Boolean(query.q || query.stage || query.priority || query.intent || query.owner || query.source || query.status)

  /** Active filters as removable chips — the URL stays the only filter state. */
  const chips = useMemo<FilterChip[]>(() => {
    const out: FilterChip[] = []
    if (query.q) out.push({ key: 'q', label: `Search: ${query.q}`, onRemove: () => navigate({ q: undefined }) })
    if (query.stage) {
      const label = STAGE_LABELS[query.stage as PipelineStage] ?? query.stage
      out.push({ key: 'stage', label: `Stage: ${label}`, onRemove: () => navigate({ stage: undefined }) })
    }
    if (query.priority) {
      const label = LEAD_PRIORITY_LABELS[query.priority as LeadPriority] ?? query.priority
      out.push({ key: 'priority', label: `Priority: ${label}`, onRemove: () => navigate({ priority: undefined }) })
    }
    if (query.intent === 'negative') {
      out.push({ key: 'intent', label: 'Client declined', onRemove: () => navigate({ intent: undefined }) })
    }
    if (query.owner) {
      const label = query.owner === 'unassigned'
        ? 'Unassigned'
        : reps.find((rep) => rep.id === query.owner)?.name ?? query.owner
      out.push({ key: 'owner', label: `Owner: ${label}`, onRemove: () => navigate({ owner: undefined }) })
    }
    if (query.profile) {
      const label = query.profile === 'unassigned' ? 'No profile' : query.profile
      out.push({ key: 'profile', label: `Profile: ${label}`, onRemove: () => navigate({ profile: undefined }) })
    }
    return out
  }, [query, reps, navigate])

  const clearAll = useCallback(() => {
    navigate({ q: undefined, stage: undefined, priority: undefined, intent: undefined, owner: undefined, profile: undefined, source: undefined, status: undefined })
  }, [navigate])

  const empty = hasFilters ? (
    <EmptyState
      icon={SearchX}
      title="No leads match this view."
      description="You have leads in other views. Clear a filter or switch the saved view above."
    />
  ) : (
    <EmptyState
      icon={Inbox}
      title={workspaceName ? `No leads captured under ${workspaceName}.` : 'No leads yet.'}
      description={
        workspaceName
          ? `Nothing was captured while ${workspaceName} was selected. Switch workspace to see your other identities, or check a new prospect.`
          : 'Paste a LinkedIn profile, add a company, or import from Upwork. Relay scores them and tells you who is worth contacting.'
      }
      action={
        <Link
          href="/prospect"
          className="inline-flex items-center gap-2 rounded-lg bg-ops-accent px-4 py-2 text-[13px] font-medium text-ops-surface transition-colors hover:bg-ops-accent-dark"
        >
          <Plus className="size-4" aria-hidden="true" />
          Check a prospect
        </Link>
      }
    />
  )

  const footer = (
    <div className="flex flex-wrap items-center justify-between gap-3 px-1 pb-16 pr-20">
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-[12px] text-ops-graphite">
          {total} {total === 1 ? 'lead' : 'leads'}
          {pageCount > 1 ? ` · page ${page} of ${pageCount}` : ''}
        </p>
        <label className="flex items-center gap-1.5 text-[12px] text-ops-graphite">
          Per page
          <select
            aria-label="Rows per page"
            value={pageSize}
            onChange={(event) => navigate({ pageSize: event.target.value })}
            className="rounded-md border border-ops-line bg-ops-surface px-1.5 py-1 text-[12px] text-ops-ink"
          >
            {[25, 50, 100, 200].map((size) => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="flex items-center gap-2">
        <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => goToPage(page - 1)}>
          <ChevronLeft className="size-3.5" aria-hidden="true" />
          Previous
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={page >= pageCount}
          onClick={() => goToPage(page + 1)}
        >
          Next
          <ChevronRight className="size-3.5" aria-hidden="true" />
        </Button>
      </div>
    </div>
  )

  return (
    <div className="space-y-5">
      <SalesHeader
        title="Leads"
        description={
          orgView
            ? `Every active opportunity in the organisation — ${total} total${
                pageCount > 1 ? `, page ${page} of ${pageCount}` : ''
              }. Archived leads are not counted.`
            : workspaceName
              ? `Every active opportunity for ${workspaceName} — ${total} total${
                  pageCount > 1 ? `, page ${page} of ${pageCount}` : ''
                }. Switch workspace to change the set.`
              : `Every active opportunity for the selected profile — ${total} total${
                  pageCount > 1 ? `, page ${page} of ${pageCount}` : ''
                }.`
        }
        filters={
          <FilterBar
            chips={chips}
            onClearAll={clearAll}
            searchValue={query.q ?? ''}
            onSearchChange={(value) => navigate({ q: value })}
            searchPlaceholder="Search name, company or title…"
          >
            <div className="flex flex-wrap items-center gap-2">
              <ListFilter className="size-3.5 text-ops-stone" aria-hidden="true" />
              <select
                aria-label="Stage"
                value={query.stage ?? 'all'}
                onChange={(event) => navigate({ stage: event.target.value === 'all' ? undefined : event.target.value })}
                className="rounded-lg border border-ops-line bg-ops-surface px-2 py-1.5 text-[12px] text-ops-ink"
              >
                <option value="all">All stages</option>
                <option value="to_contact">Qualified</option>
                <option value="waiting">Connection sent</option>
                <option value="needs_reply">Conversation</option>
                <option value="follow_up_due">Follow-up due</option>
                <option value="observe">Watch</option>
                <option value="cold">Cold</option>
                <option value="done">Won</option>
              </select>
              <select
                aria-label="Priority"
                value={query.priority ?? 'all'}
                onChange={(event) => navigate({ priority: event.target.value === 'all' ? undefined : event.target.value })}
                className="rounded-lg border border-ops-line bg-ops-surface px-2 py-1.5 text-[12px] text-ops-ink"
              >
                <option value="all">All priorities</option>
                <option value="critical">Critical</option>
                <option value="high">High</option>
                <option value="normal">Normal</option>
                <option value="watch">Watch</option>
              </select>
              {profiles.length > 0 ? (
                <select
                  aria-label="Profile"
                  value={query.profile ?? 'all'}
                  onChange={(event) => navigate({ profile: event.target.value === 'all' ? undefined : event.target.value })}
                  className="rounded-lg border border-ops-line bg-ops-surface px-2 py-1.5 text-[12px] text-ops-ink"
                >
                  <option value="all">{orgView ? 'All profiles' : 'All my profiles'}</option>
                  <option value="unassigned">No profile</option>
                  {profiles.map((profile) => (
                    <option key={profile.id} value={profile.id}>{profile.identity_name}</option>
                  ))}
                </select>
              ) : null}
              {orgView ? (
                <select
                  aria-label="Owner"
                  value={query.owner ?? 'all'}
                  onChange={(event) => navigate({ owner: event.target.value === 'all' ? undefined : event.target.value })}
                  className="rounded-lg border border-ops-line bg-ops-surface px-2 py-1.5 text-[12px] text-ops-ink"
                >
                  <option value="all">All owners</option>
                  <option value="unassigned">Unassigned</option>
                  {reps.map((rep) => (
                    <option key={rep.id} value={rep.id}>{rep.name}</option>
                  ))}
                </select>
              ) : null}
            </div>
          </FilterBar>
        }
        meta={
          <div className="flex flex-wrap items-center gap-3">
            {viewToggle}
            <Tabs
              items={LEADS_VIEWS.map((item) => ({ value: item.id, label: item.label, hint: item.hint }))}
              value={view}
              onChange={selectView}
              ariaLabel="Lead views"
            />
          </div>
        }
      />

      {error ? (
        <p role="alert" className="rounded-lg border border-status-danger/30 bg-status-danger/10 px-3 py-2 text-[13px] text-ops-danger">
          {error}
        </p>
      ) : null}

      <DataTable
        caption="Leads"
        columns={columns}
        rows={leads}
        rowKey={(lead) => lead.id}
        sort={query.sort ? { key: query.sort, dir: query.dir === 'asc' ? 'asc' : 'desc' } : null}
        onSortChange={onSortChange}
        selectable
        selectedKeys={selected}
        onSelectionChange={setSelected}
        bulkActions={
          <>
            <Button variant="secondary" size="sm" onClick={() => setTaskLeads(leads.filter((lead) => selected.has(lead.id)))}>
              Create task
            </Button>
            <Button variant="outline" size="sm" onClick={() => setOwnerLeads(leads.filter((lead) => selected.has(lead.id)))}>
              <ArrowRight className="size-3.5" aria-hidden="true" />
              Reassign owner
            </Button>
            {profiles.length > 0 ? (
              <Button variant="outline" size="sm" onClick={() => setProfileLeads(leads.filter((lead) => selected.has(lead.id)))}>
                <UserCheck className="size-3.5" aria-hidden="true" />
                Assign profile
              </Button>
            ) : null}
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                const ids = leads.filter((lead) => selected.has(lead.id)).map((lead) => lead.id)
                void Promise.all(ids.map((id) => fetch(`/api/leads/${id}/archive`, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ action: 'archive' }),
                }))).then(() => router.refresh())
              }}
            >
              <Archive className="size-3.5" aria-hidden="true" />
              Archive
            </Button>
          </>
        }
        empty={empty}
        renderCard={renderCard}
        onRowClick={(lead) => setPreviewLeadId(lead.id)}
        footer={footer}
      />

      {taskLeads ? (
        <AssignTaskDialog leads={taskLeads} currentRepId={currentRepId} onClose={() => setTaskLeads(null)} />
      ) : null}
      {ownerLeads ? <ReassignOwnerDialog leads={ownerLeads} reps={reps} onClose={() => setOwnerLeads(null)} /> : null}
      {profileLeads ? (
        <AssignProfileDialog leads={profileLeads} profiles={profiles} onClose={() => setProfileLeads(null)} />
      ) : null}

      <LeadPreviewDrawer
        leadId={previewLeadId}
        open={previewLeadId !== null}
        onClose={() => setPreviewLeadId(null)}
        now={now}
      />
    </div>
  )
}
