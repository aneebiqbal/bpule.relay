'use client'

/**
 * Admin → Profile 360 optimization.
 *
 * Assign individual profile fields and improvement activities to representatives.
 * The dossier supplies the current value; the proposal is always authored by a
 * human (or explicitly labelled as an AI suggestion) and APPLIED is a human
 * confirmation.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { V4Empty, V4Error, V4Panel } from '@/components/v4/primitives'
import {
  OPTIMIZATION_FIELDS,
  optimizationFieldsForChannel,
  type OptimizationItemRow,
  type OptimizationStatus,
  type OptimizationVersionRow,
} from '@/lib/operations/profile-optimization'

interface IdentityRow {
  identityId: string
  identityName: string
  channelId: string | null
  profileId: string | null
  profileName: string | null
  status: string
}

interface RepRow {
  id: string
  name: string
}

interface CatalogChannel {
  id: string
  slug: string
  name: string
}

const STATUSES: OptimizationStatus[] = ['ASSIGNED', 'IN_PROGRESS', 'PREPARED', 'REVIEW', 'APPROVED', 'APPLIED', 'REJECTED']

const inputClass =
  'h-9 w-full rounded-lg border border-line bg-bone px-3 text-[13px] text-ink outline-none transition-colors focus:border-orange/50'
const labelClass = 'text-[11px] font-medium uppercase tracking-[0.12em] text-stone'

export function ProfileOptimizationAdmin() {
  const [items, setItems] = useState<OptimizationItemRow[]>([])
  const [identities, setIdentities] = useState<IdentityRow[]>([])
  const [reps, setReps] = useState<RepRow[]>([])
  const [channels, setChannels] = useState<CatalogChannel[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [editorOpen, setEditorOpen] = useState(false)
  const [statusFilter, setStatusFilter] = useState<string>('')
  const [historyFor, setHistoryFor] = useState<string | null>(null)
  const [history, setHistory] = useState<OptimizationVersionRow[] | null>(null)
  const [historyError, setHistoryError] = useState<string | null>(null)

  async function openHistory(id: string) {
    setHistoryFor(id)
    setHistory(null)
    setHistoryError(null)
    try {
      const response = await fetch(`/api/profile-optimization/${id}`, { cache: 'no-store' })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || 'Failed to load history')
      setHistory(data.versions ?? [])
    } catch (err) {
      setHistoryError(err instanceof Error ? err.message : 'Failed to load history')
    }
  }

  const load = useCallback(async () => {
    setError(null)
    try {
      const [optimizationRes, setupRes] = await Promise.all([
        fetch('/api/profile-optimization', { cache: 'no-store' }),
        fetch('/api/admin/work-setup', { cache: 'no-store' }),
      ])
      const optimizationData = await optimizationRes.json()
      if (!optimizationRes.ok) throw new Error(optimizationData.error || 'Failed to load optimization')
      const setupData = await setupRes.json()
      if (!setupRes.ok) throw new Error(setupData.error || 'Failed to load accounts')
      setItems(optimizationData.items ?? [])
      setIdentities(setupData.rows ?? [])
      setReps(setupData.reps ?? [])
      setChannels(setupData.catalog?.channels ?? [])
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load')
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const visible = useMemo(
    () => (statusFilter ? items.filter((item) => item.status === statusFilter) : items),
    [items, statusFilter],
  )

  async function call(url: string, method: string, body?: unknown) {
    setBusy(true)
    setError(null)
    try {
      const response = await fetch(url, {
        method,
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || 'Request failed')
      return data
    } finally {
      setBusy(false)
    }
  }

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-[10px] font-medium uppercase tracking-[0.18em] text-stone">Admin · Profile 360</p>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight text-ink">Profile optimization</h1>
          <p className="mt-1 max-w-2xl text-[13px] text-graphite">
            Assign profile fields and improvement activities to representatives. The dossier is the source of the
            current value; applied means a human confirmed the change on the platform.
          </p>
        </div>
        <Button variant="orange" size="sm" disabled={busy} onClick={() => setEditorOpen(true)}>
          <Plus /> Assign optimization
        </Button>
      </div>

      <div className="mt-5 flex flex-wrap gap-1.5">
        <button
          type="button"
          onClick={() => setStatusFilter('')}
          className={`rounded-full px-3 py-1 text-[11px] ring-1 transition-colors ${statusFilter === '' ? 'bg-ink text-bone ring-ink' : 'bg-bone text-graphite ring-line hover:text-ink'}`}
        >
          All
        </button>
        {STATUSES.map((status) => (
          <button
            key={status}
            type="button"
            onClick={() => setStatusFilter(status)}
            className={`rounded-full px-3 py-1 text-[11px] ring-1 transition-colors ${statusFilter === status ? 'bg-ink text-bone ring-ink' : 'bg-bone text-graphite ring-line hover:text-ink'}`}
          >
            {status.replaceAll('_', ' ')}
          </button>
        ))}
      </div>

      {error && <div className="mt-4"><V4Error message={error} onRetry={() => void load()} /></div>}

      <div className="mt-5 space-y-3">
        {visible.length === 0 && !error && (
          <V4Empty title="No optimization work" body="Assign a profile field to a representative to start." />
        )}
        {visible.map((item) => (
          <V4Panel key={item.id} className="p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-[14px] font-medium text-ink">{item.field_label}</p>
                  <span className="rounded-full bg-bone-raised px-2 py-0.5 text-[10px] uppercase tracking-wide text-stone ring-1 ring-line">
                    {item.status.replaceAll('_', ' ')}
                  </span>
                  {item.source === 'ai_suggestion' && (
                    <span className="rounded-full bg-bone-raised px-2 py-0.5 text-[10px] uppercase tracking-wide text-stone ring-1 ring-line">
                      Suggestion
                    </span>
                  )}
                </div>
                <p className="mt-1 text-[12px] text-graphite">
                  {item.profile_id.slice(0, 8)} · rep {item.rep_id.slice(0, 8)} · revision {item.revision}
                </p>
                {item.current_value && <p className="mt-2 text-[12px] text-stone">Current: <span className="text-graphite">{item.current_value}</span></p>}
                {item.proposed_value && <p className="mt-1 text-[12px] text-stone">Proposed: <span className="text-graphite">{item.proposed_value}</span></p>}
                {item.rejection_reason && <p className="mt-1 text-[12px] text-status-danger">Requested: {item.rejection_reason}</p>}
                {item.applied_at && <p className="mt-1 text-[12px] text-graphite">Applied {new Date(item.applied_at).toLocaleString()}</p>}
              </div>
              <div className="flex shrink-0 flex-wrap gap-1.5">
                {item.status === 'REVIEW' && (
                  <>
                    <Button size="xs" variant="outline" disabled={busy} onClick={() => void call(`/api/profile-optimization/${item.id}`, 'PATCH', { action: 'approve' }).then(load)}>
                      Approve
                    </Button>
                    <Button
                      size="xs"
                      variant="destructive"
                      disabled={busy}
                      onClick={() => {
                        const reason = window.prompt('What should change?')
                        if (reason) void call(`/api/profile-optimization/${item.id}`, 'PATCH', { action: 'reject', reason }).then(load)
                      }}
                    >
                      Request changes
                    </Button>
                  </>
                )}
                {item.status === 'APPROVED' && (
                  <Button size="xs" variant="outline" disabled={busy} onClick={() => void call(`/api/profile-optimization/${item.id}`, 'PATCH', { action: 'apply' }).then(load)}>
                    Mark applied
                  </Button>
                )}
                <Button size="xs" variant="ghost" disabled={busy} onClick={() => void openHistory(item.id)}>History</Button>
              </div>
            </div>
          </V4Panel>
        ))}
      </div>

      {editorOpen && (
        <AssignmentEditor
          identities={identities}
          reps={reps}
          channels={channels}
          busy={busy}
          onClose={() => setEditorOpen(false)}
          onSave={async (payload) => {
            await call('/api/profile-optimization', 'POST', payload)
            setEditorOpen(false)
            await load()
          }}
        />
      )}

      {historyFor && (
        <Dialog open onClose={() => setHistoryFor(null)} title="Optimization history" description="Append-only: every content or state change is preserved.">
          <div className="space-y-2">
            {historyError && <p className="text-[12px] text-status-danger">{historyError}</p>}
            {!history && !historyError && <p className="text-[12px] text-stone">Loading…</p>}
            {history && history.length === 0 && <p className="text-[12px] text-stone">No versions recorded.</p>}
            {history && history.map((version) => (
              <div key={version.id} className="rounded-lg border border-line bg-bone px-3 py-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[12px] font-medium text-ink">v{version.version} · {version.field_label}</p>
                  <span className="text-[10px] uppercase tracking-wide text-stone">{version.status.replaceAll('_', ' ')}</span>
                </div>
                {version.proposed_value && <p className="mt-1 text-[12px] text-graphite">Proposed: {version.proposed_value}</p>}
                {version.rejection_reason && <p className="mt-1 text-[12px] text-status-danger">Requested: {version.rejection_reason}</p>}
                <p className="mt-1 text-[10px] text-stone">{new Date(version.created_at).toLocaleString()}</p>
              </div>
            ))}
          </div>
        </Dialog>
      )}
    </div>
  )
}

function AssignmentEditor({
  identities,
  reps,
  channels,
  busy,
  onClose,
  onSave,
}: {
  identities: IdentityRow[]
  reps: RepRow[]
  channels: CatalogChannel[]
  busy: boolean
  onClose: () => void
  onSave: (payload: Record<string, unknown>) => Promise<void>
}) {
  const [profileId, setProfileId] = useState('')
  const [identityId, setIdentityId] = useState('')
  const [channelId, setChannelId] = useState('')
  const [fieldKey, setFieldKey] = useState('')
  const [currentValue, setCurrentValue] = useState('')
  const [proposedValue, setProposedValue] = useState('')
  const [evidence, setEvidence] = useState('')
  const [repId, setRepId] = useState('')
  const [source, setSource] = useState<'manual' | 'ai_suggestion'>('manual')
  const [error, setError] = useState<string | null>(null)

  const selectedIdentity = identities.find((row) => row.identityId === identityId)
  const effectiveProfileId = profileId || selectedIdentity?.profileId || ''
  const effectiveChannelId = channelId || selectedIdentity?.channelId || ''
  const channelSlug = channels.find((channel) => channel.id === effectiveChannelId)?.slug ?? null
  const fields = optimizationFieldsForChannel(channelSlug)
  const field = fields.find((candidate) => candidate.key === fieldKey)
  const knownFields = useMemo(() => new Set(Object.keys(OPTIMIZATION_FIELDS)), [])

  async function save() {
    setError(null)
    if (!effectiveProfileId) return setError('Choose a profile or account.')
    if (!fieldKey) return setError('Choose a field.')
    if (!repId) return setError('Choose a responsible representative.')
    if (field?.required && !proposedValue.trim() && !currentValue.trim()) {
      return setError('Provide the current value or a proposed value.')
    }
    try {
      await onSave({
        profileId: effectiveProfileId,
        revenueIdentityId: identityId || undefined,
        channelId: effectiveChannelId || undefined,
        fieldKey,
        currentValue: currentValue.trim() || undefined,
        proposedValue: proposedValue.trim() || undefined,
        evidence: evidence.trim() || undefined,
        repId,
        source,
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed')
    }
  }

  return (
    <Dialog open onClose={onClose} title="Assign profile optimization" description="The current value comes from the verified dossier; the proposal is authored here.">
      <div className="space-y-4">
        <div>
          <label className={labelClass}>Account</label>
          <select
            className={inputClass}
            value={identityId}
            onChange={(event) => {
              setIdentityId(event.target.value)
              const match = identities.find((row) => row.identityId === event.target.value)
              if (match?.profileId) setProfileId(match.profileId)
            }}
          >
            <option value="">Choose an account</option>
            {identities.map((row) => (
              <option key={row.identityId} value={row.identityId}>{row.identityName}</option>
            ))}
          </select>
        </div>

        <div>
          <label className={labelClass}>Channel</label>
          <select className={inputClass} value={effectiveChannelId} onChange={(event) => setChannelId(event.target.value)} disabled={Boolean(selectedIdentity?.channelId)}>
            <option value="">Profile-wide</option>
            {channels.map((channel) => (
              <option key={channel.id} value={channel.id}>{channel.name}</option>
            ))}
          </select>
        </div>

        <div>
          <label className={labelClass}>Field</label>
          <select className={inputClass} value={fieldKey} onChange={(event) => setFieldKey(event.target.value)}>
            <option value="">Choose a field</option>
            {fields.map((candidate) => (
              <option key={candidate.key} value={candidate.key}>{candidate.label}</option>
            ))}
          </select>
          {!knownFields.has(channelSlug ?? '') && (
            <p className="mt-1 text-[11px] text-stone">This channel uses the general profile field set.</p>
          )}
        </div>

        <div>
          <label className={labelClass}>Current value (from the dossier)</label>
          <textarea
            className="mt-1 min-h-[56px] w-full rounded-lg border border-line bg-bone px-3 py-2 text-[13px] text-ink outline-none focus:border-orange/50"
            value={currentValue}
            onChange={(event) => setCurrentValue(event.target.value)}
          />
        </div>

        <div>
          <label className={labelClass}>Proposed value</label>
          <textarea
            className="mt-1 min-h-[56px] w-full rounded-lg border border-line bg-bone px-3 py-2 text-[13px] text-ink outline-none focus:border-orange/50"
            value={proposedValue}
            onChange={(event) => setProposedValue(event.target.value)}
          />
        </div>

        <div>
          <label className={labelClass}>Supporting evidence</label>
          <input className={inputClass} value={evidence} onChange={(event) => setEvidence(event.target.value)} placeholder="Proof, client result, or source" />
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className={labelClass}>Responsible representative</label>
            <select className={inputClass} value={repId} onChange={(event) => setRepId(event.target.value)}>
              <option value="">Choose a rep</option>
              {reps.map((rep) => (
                <option key={rep.id} value={rep.id}>{rep.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className={labelClass}>Source</label>
            <select className={inputClass} value={source} onChange={(event) => setSource(event.target.value as 'manual' | 'ai_suggestion')}>
              <option value="manual">Manual</option>
              <option value="ai_suggestion">AI suggestion</option>
            </select>
          </div>
        </div>

        {error && <p className="text-[12px] text-status-danger">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="outline" size="sm" onClick={onClose}>Cancel</Button>
          <Button variant="orange" size="sm" disabled={busy} onClick={() => void save()}>Assign</Button>
        </div>
      </div>
    </Dialog>
  )
}
