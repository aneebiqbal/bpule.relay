'use client'

import { useCallback, useMemo, useState } from 'react'
import Link from 'next/link'
import { ArrowRight, Loader2, Plus, RefreshCw } from 'lucide-react'
import { V4Chip, V4Empty, V4Error, V4Panel, type V4Tone } from '@/components/v4/primitives'
import { OpsStages, OpsStatStrip } from '@/components/ops/kit'
import type { OpportunityDossierRow } from '@/lib/opportunities/service'
import type { DossierStatus, DossierUrgency } from '@/lib/opportunities/dossier'

const URGENCY_TONE: Record<DossierUrgency, V4Tone> = {
  URGENT: 'danger',
  CURRENT: 'warning',
  WEAK: 'info',
  NONE: 'neutral',
  UNKNOWN: 'neutral',
}

const FRESHNESS_TONE: Record<string, V4Tone> = {
  FRESH: 'success',
  RECENT: 'info',
  AGING: 'warning',
  STALE: 'neutral',
}

const BASIS_TONE: Record<string, V4Tone> = {
  UNKNOWN: 'neutral',
  ESTIMATE: 'warning',
  VERIFIED: 'success',
}

const BASIS_LABEL: Record<string, string> = {
  UNKNOWN: 'Value unknown',
  ESTIMATE: 'Value estimate',
  VERIFIED: 'Verified value',
}

const STATUS_OPTIONS: Array<{ value: ''; label: string } | { value: DossierStatus; label: string }> = [
  { value: '', label: 'All statuses' },
  { value: 'OPEN', label: 'Open' },
  { value: 'QUALIFIED', label: 'Qualified' },
  { value: 'CONVERTED', label: 'Converted' },
  { value: 'ARCHIVED', label: 'Archived' },
]

const URGENCY_OPTIONS: Array<{ value: ''; label: string } | { value: DossierUrgency; label: string }> = [
  { value: '', label: 'All urgency' },
  { value: 'URGENT', label: 'Urgent' },
  { value: 'CURRENT', label: 'Current' },
  { value: 'WEAK', label: 'Weak' },
  { value: 'NONE', label: 'None' },
  { value: 'UNKNOWN', label: 'Unknown' },
]

function formatDate(value: string | null | undefined): string {
  if (!value) return '—'
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) return '—'
  return parsed.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}

export function OpportunityCard({
  dossier,
  converted,
  converting,
  leadId,
  onConvert,
}: {
  dossier: OpportunityDossierRow
  converted: boolean
  converting: boolean
  leadId?: string | null
  onConvert: (dossier: OpportunityDossierRow) => void
}) {
  return (
    <V4Panel className="h-full transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] hover:-translate-y-0.5">
      <div className="flex h-full flex-col gap-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[10px] font-medium uppercase tracking-[0.18em] text-stone">
              {dossier.source}
              {dossier.domain ? ` · ${dossier.domain}` : ''}
            </p>
            <Link
              href={`/opportunities/${dossier.id}`}
              className="mt-1 block truncate text-[16px] font-medium tracking-[-0.01em] text-ink transition-colors hover:text-cobalt-ink"
            >
              {dossier.company_name ?? 'Unknown company'}
            </Link>
            {dossier.title ? <p className="mt-0.5 line-clamp-2 text-[12px] text-graphite">{dossier.title}</p> : null}
          </div>
          <V4Chip tone={URGENCY_TONE[dossier.urgency] ?? 'neutral'}>{dossier.urgency}</V4Chip>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <V4Chip tone={FRESHNESS_TONE[dossier.freshness?.overall] ?? 'neutral'}>
            {dossier.freshness?.overall ?? 'STALE'}
          </V4Chip>
          <V4Chip tone={BASIS_TONE[dossier.potential_value_basis] ?? 'neutral'}>
            {BASIS_LABEL[dossier.potential_value_basis] ?? 'Value unknown'}
          </V4Chip>
          {dossier.contradictions?.length ? (
            <V4Chip tone="warning">{dossier.contradictions.length} contradiction{dossier.contradictions.length === 1 ? '' : 's'}</V4Chip>
          ) : null}
        </div>

        {dossier.recommended_action ? (
          <p className="text-[13px] leading-relaxed text-graphite">{dossier.recommended_action}</p>
        ) : null}

        <div className="mt-auto flex items-center justify-between gap-3 pt-1">
          <span className="text-[11px] text-stone">
            Updated {formatDate(dossier.updated_at)}
          </span>
          <div className="flex items-center gap-2">
            {converted && leadId ? (
              <Link
                href={`/leads/${leadId}`}
                className="inline-flex items-center gap-1.5 rounded-full bg-ink px-3 py-1.5 text-[12px] font-medium text-bone transition-colors hover:bg-cobalt-ink"
              >
                Open lead
                <ArrowRight className="size-3.5" aria-hidden />
              </Link>
            ) : null}
            <button
              type="button"
              onClick={() => onConvert(dossier)}
              disabled={converted || converting}
              className="inline-flex items-center gap-1.5 rounded-full bg-ink px-3 py-1.5 text-[12px] font-medium text-bone transition-colors hover:bg-cobalt-ink disabled:cursor-not-allowed disabled:opacity-50"
            >
              {converting ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <ArrowRight className="size-3.5" aria-hidden />}
              {converted ? 'Converted' : 'Convert'}
            </button>
          </div>
        </div>
      </div>
    </V4Panel>
  )
}

export function OpportunityList({ initialDossiers }: { initialDossiers: OpportunityDossierRow[] }) {
  const [dossiers, setDossiers] = useState(initialDossiers)
  const [status, setStatus] = useState<DossierStatus | ''>('')
  const [urgency, setUrgency] = useState<DossierUrgency | ''>('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [convertingIds, setConvertingIds] = useState<ReadonlySet<string>>(new Set())
  const [convertedIds, setConvertedIds] = useState<ReadonlySet<string>>(
    () => new Set(initialDossiers.filter((d) => d.converted_lead_id).map((d) => d.id)),
  )
  const [leadIdsById, setLeadIdsById] = useState<Readonly<Record<string, string>>>(() =>
    Object.fromEntries(initialDossiers.filter((d) => d.converted_lead_id).map((d) => [d.id, d.converted_lead_id as string])),
  )
  const [showCreate, setShowCreate] = useState(false)

  const refresh = useCallback(async (nextStatus: string, nextUrgency: string) => {
    setLoading(true)
    setError(null)
    try {
      const params = new URLSearchParams()
      if (nextStatus) params.set('status', nextStatus)
      if (nextUrgency) params.set('urgency', nextUrgency)
      const response = await fetch(`/api/opportunities?${params.toString()}`, { cache: 'no-store' })
      if (!response.ok) throw new Error(`Request failed (${response.status})`)
      const payload = (await response.json()) as { dossiers: OpportunityDossierRow[] }
      setDossiers(payload.dossiers)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load opportunities.')
    } finally {
      setLoading(false)
    }
  }, [])

  const changeStatus = useCallback(
    (value: DossierStatus | '') => {
      setStatus(value)
      void refresh(value, urgency)
    },
    [refresh, urgency],
  )

  const changeUrgency = useCallback(
    (value: DossierUrgency | '') => {
      setUrgency(value)
      void refresh(status, value)
    },
    [refresh, status],
  )

  const convert = useCallback(async (dossier: OpportunityDossierRow) => {
    setConvertingIds((prev) => new Set(prev).add(dossier.id))
    setError(null)
    try {
      const response = await fetch(`/api/opportunities/${dossier.id}/convert`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })
      const payload = (await response.json()) as {
        lead?: { id?: string } | null
        converted_lead_id?: string | null
        reason?: string
      }
      if (!response.ok) throw new Error(payload.reason ?? `Request failed (${response.status})`)
      // The convert route returns the canonical lead under `lead`; the legacy
      // `converted_lead_id` mirror is only a fallback.
      const leadId = payload.lead?.id ?? payload.converted_lead_id ?? null
      setConvertedIds((prev) => new Set(prev).add(dossier.id))
      if (leadId) setLeadIdsById((prev) => ({ ...prev, [dossier.id]: leadId }))
      setDossiers((prev) =>
        prev.map((row) =>
          row.id === dossier.id
            ? { ...row, converted_lead_id: leadId ?? row.converted_lead_id, status: 'CONVERTED' }
            : row,
        ),
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not convert this opportunity.')
    } finally {
      setConvertingIds((prev) => {
        const next = new Set(prev)
        next.delete(dossier.id)
        return next
      })
    }
  }, [])

  const create = useCallback(async (input: { company: string; title?: string; domain?: string; evidence?: string }) => {
    setError(null)
    const response = await fetch('/api/opportunities', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        company: input.company,
        title: input.title ?? null,
        domain: input.domain ?? null,
        evidence: input.evidence
          ? [{ text: input.evidence, source: 'manual', observedAt: new Date().toISOString(), topic: 'manual', polarity: 'neutral' }]
          : [],
      }),
    })
    const payload = (await response.json()) as { dossier?: OpportunityDossierRow; error?: string }
    if (!response.ok || !payload.dossier) throw new Error(payload.error ?? `Request failed (${response.status})`)
    setDossiers((prev) => [payload.dossier as OpportunityDossierRow, ...prev])
    setShowCreate(false)
  }, [])

  const counts = useMemo(() => {
    const open = dossiers.filter((d) => d.status === 'OPEN').length
    const urgent = dossiers.filter((d) => d.urgency === 'URGENT').length
    const qualified = dossiers.filter((d) => d.status === 'QUALIFIED').length
    const converted = dossiers.filter((d) => d.status === 'CONVERTED' || d.converted_lead_id).length
    const highConfidence = dossiers.filter((d) => d.confidence === 'HIGH').length
    const byIntent = ['HIGH', 'MEDIUM', 'LOW', 'UNKNOWN'].map((intent) => ({
      label: intent === 'UNKNOWN' ? 'Unknown intent' : `${intent.charAt(0)}${intent.slice(1).toLowerCase()} intent`,
      value: dossiers.filter((d) => (d.intent ?? 'UNKNOWN') === intent).length,
      tone: intent === 'HIGH' ? ('success' as const) : intent === 'MEDIUM' ? ('cobalt' as const) : intent === 'LOW' ? ('warning' as const) : ('neutral' as const),
    }))
    return { open, urgent, qualified, converted, highConfidence, byIntent }
  }, [dossiers])

  return (
    <div className="flex flex-col gap-4">
      <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,1fr)_320px]">
        <OpsStatStrip
          label="Opportunity population"
          items={[
            { key: 'open', label: 'Open', value: counts.open, definition: 'Dossiers still available to convert.' },
            { key: 'urgent', label: 'Urgent', value: counts.urgent, tone: counts.urgent > 0 ? 'warning' : 'neutral', definition: 'Open dossiers with an urgent buying signal.' },
            { key: 'qualified', label: 'Qualified', value: counts.qualified, tone: 'cobalt', definition: 'Dossiers marked qualified.' },
            { key: 'converted', label: 'Converted', value: counts.converted, tone: 'success', definition: 'Dossiers converted into an assigned lead.' },
            { key: 'confidence', label: 'High confidence', value: counts.highConfidence, tone: 'success', definition: 'Dossiers with a HIGH confidence rating.' },
          ]}
        />
        <V4Panel>
          <p className="text-[10px] font-medium uppercase tracking-[0.18em] text-ops-stone">Intent distribution</p>
          <div className="mt-2">
            <OpsStages label="Dossiers by buying intent" stages={counts.byIntent} />
          </div>
        </V4Panel>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <label className="sr-only" htmlFor="dossier-status">Status</label>
        <select
          id="dossier-status"
          value={status}
          onChange={(event) => changeStatus(event.target.value as DossierStatus | '')}
          className="rounded-full bg-bone-raised px-3 py-1.5 text-[12px] text-ink ring-1 ring-line focus:outline-none focus:ring-2 focus:ring-cobalt"
        >
          {STATUS_OPTIONS.map((option) => (
            <option key={option.value || 'all'} value={option.value}>{option.label}</option>
          ))}
        </select>
        <label className="sr-only" htmlFor="dossier-urgency">Urgency</label>
        <select
          id="dossier-urgency"
          value={urgency}
          onChange={(event) => changeUrgency(event.target.value as DossierUrgency | '')}
          className="rounded-full bg-bone-raised px-3 py-1.5 text-[12px] text-ink ring-1 ring-line focus:outline-none focus:ring-2 focus:ring-cobalt"
        >
          {URGENCY_OPTIONS.map((option) => (
            <option key={option.value || 'all'} value={option.value}>{option.label}</option>
          ))}
        </select>
        <div className="ml-auto flex items-center gap-2">
          <span className="text-[12px] text-stone">
            {counts.open} open · {counts.urgent} urgent
          </span>
          <button
            type="button"
            onClick={() => setShowCreate((value) => !value)}
            className="inline-flex items-center gap-1.5 rounded-full bg-ink px-3 py-1.5 text-[12px] font-medium text-bone transition-colors hover:bg-cobalt-ink"
          >
            <Plus className="size-3.5" aria-hidden />
            New dossier
          </button>
        </div>
      </div>

      {showCreate ? <ManualDossierForm onCreate={create} onCancel={() => setShowCreate(false)} /> : null}

      {error ? <V4Error message={error} onRetry={() => void refresh(status, urgency)} /> : null}

      {loading && dossiers.length === 0 ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, index) => (
            <div key={index} className="h-44 animate-pulse rounded-2xl bg-bone-raised ring-1 ring-line" />
          ))}
        </div>
      ) : null}

      {!loading && dossiers.length === 0 && !error ? (
        <V4Empty
          title="No opportunities yet"
          body="Convert discovery, research and scoring into an actionable dossier. Create one manually or connect a permitted discovery provider."
        >
          <button
            type="button"
            onClick={() => setShowCreate(true)}
            className="inline-flex items-center gap-1.5 rounded-full bg-ink px-3 py-1.5 text-[12px] font-medium text-bone transition-colors hover:bg-cobalt-ink"
          >
            <Plus className="size-3.5" aria-hidden />
            New dossier
          </button>
        </V4Empty>
      ) : null}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {dossiers.map((dossier) => (
          <OpportunityCard
            key={dossier.id}
            dossier={dossier}
            converted={convertedIds.has(dossier.id) || Boolean(dossier.converted_lead_id)}
            converting={convertingIds.has(dossier.id)}
            leadId={leadIdsById[dossier.id] ?? dossier.converted_lead_id}
            onConvert={convert}
          />
        ))}
      </div>
    </div>
  )
}

function ManualDossierForm({
  onCreate,
  onCancel,
}: {
  onCreate: (input: { company: string; title?: string; domain?: string; evidence?: string }) => Promise<void>
  onCancel: () => void
}) {
  const [company, setCompany] = useState('')
  const [title, setTitle] = useState('')
  const [domain, setDomain] = useState('')
  const [evidence, setEvidence] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (!company.trim()) return
    setSaving(true)
    setError(null)
    try {
      await onCreate({ company: company.trim(), title: title.trim() || undefined, domain: domain.trim() || undefined, evidence: evidence.trim() || undefined })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create the dossier.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <V4Panel>
      <form onSubmit={submit} className="flex flex-col gap-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-[12px] text-graphite">
            Company *
            <input
              value={company}
              onChange={(event) => setCompany(event.target.value)}
              required
              className="rounded-lg bg-bone-raised px-3 py-2 text-[13px] text-ink ring-1 ring-line focus:outline-none focus:ring-2 focus:ring-cobalt"
            />
          </label>
          <label className="flex flex-col gap-1 text-[12px] text-graphite">
            Domain
            <input
              value={domain}
              onChange={(event) => setDomain(event.target.value)}
              placeholder="acme.com"
              className="rounded-lg bg-bone-raised px-3 py-2 text-[13px] text-ink ring-1 ring-line focus:outline-none focus:ring-2 focus:ring-cobalt"
            />
          </label>
        </div>
        <label className="flex flex-col gap-1 text-[12px] text-graphite">
          Title
          <input
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="Head of Engineering · Acme"
            className="rounded-lg bg-bone-raised px-3 py-2 text-[13px] text-ink ring-1 ring-line focus:outline-none focus:ring-2 focus:ring-cobalt"
          />
        </label>
        <label className="flex flex-col gap-1 text-[12px] text-graphite">
          Evidence
          <textarea
            value={evidence}
            onChange={(event) => setEvidence(event.target.value)}
            rows={3}
            placeholder="What was observed, and where? Every stored field must be traceable to evidence."
            className="rounded-lg bg-bone-raised px-3 py-2 text-[13px] text-ink ring-1 ring-line focus:outline-none focus:ring-2 focus:ring-cobalt"
          />
        </label>
        {error ? <p role="alert" className="text-[12px] text-status-danger">{error}</p> : null}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="submit"
            disabled={saving || !company.trim()}
            className="inline-flex items-center gap-1.5 rounded-full bg-ink px-3 py-1.5 text-[12px] font-medium text-bone transition-colors hover:bg-cobalt-ink disabled:opacity-50"
          >
            {saving ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : null}
            Create dossier
          </button>
          <button
            type="button"
            onClick={onCancel}
            className="inline-flex items-center gap-1.5 rounded-full bg-bone-raised px-3 py-1.5 text-[12px] font-medium text-ink ring-1 ring-line transition-colors hover:bg-bone"
          >
            <RefreshCw className="size-3.5" aria-hidden />
            Cancel
          </button>
        </div>
      </form>
    </V4Panel>
  )
}
