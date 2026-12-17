'use client'

/**
 * Marketplace preparation — Fiverr gigs and Contra opportunities.
 *
 * Both platforms are manual, so Relay prepares material, routes it through a
 * human approval, and records the confirmation and outcome. Nothing is
 * published automatically.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { V4Empty, V4Error, V4Panel } from '@/components/v4/primitives'
import type {
  MarketplaceKind,
  MarketplacePreparationRow,
  MarketplaceStatus,
} from '@/lib/operations/marketplace-preparations'

interface FieldDef {
  key: string
  label: string
  kind: 'text' | 'textarea' | 'list'
}

const FIVERRR_FIELDS: FieldDef[] = [
  { key: 'gig_title', label: 'Gig title', kind: 'text' },
  { key: 'gig_description', label: 'Description', kind: 'textarea' },
  { key: 'category', label: 'Category', kind: 'text' },
  { key: 'tags', label: 'Tags', kind: 'list' },
  { key: 'packages', label: 'Packages', kind: 'textarea' },
  { key: 'pricing', label: 'Pricing', kind: 'text' },
  { key: 'faqs', label: 'FAQs', kind: 'textarea' },
  { key: 'requirements', label: 'Buyer requirements', kind: 'textarea' },
]

const CONTRA_FIELDS: FieldDef[] = [
  { key: 'opportunity_title', label: 'Opportunity', kind: 'text' },
  { key: 'opportunity_url', label: 'Opportunity URL', kind: 'text' },
  { key: 'suitability_note', label: 'Suitability review', kind: 'textarea' },
  { key: 'service_description', label: 'Service description', kind: 'textarea' },
  { key: 'rates', label: 'Rates', kind: 'text' },
]

const STATUS_TONE: Record<MarketplaceStatus, string> = {
  draft: 'bg-bone-raised text-graphite ring-line',
  prepared: 'bg-bone-raised text-graphite ring-line',
  review: 'bg-status-warning/10 text-status-warning ring-status-warning/20',
  approved: 'bg-status-success/10 text-status-success ring-status-success/20',
  applied: 'bg-status-success/10 text-status-success ring-status-success/20',
  rejected: 'bg-status-danger/10 text-status-danger ring-status-danger/20',
}

const inputClass =
  'h-9 w-full rounded-lg border border-line bg-bone px-3 text-[13px] text-ink outline-none transition-colors focus:border-orange/50'
const labelClass = 'text-[11px] font-medium uppercase tracking-[0.12em] text-stone'

export function MarketplaceWorkspace() {
  const [tab, setTab] = useState<MarketplaceKind>('fiverr_gig')
  const [items, setItems] = useState<MarketplacePreparationRow[]>([])
  const [reps, setReps] = useState<Array<{ id: string; name: string }>>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [editorOpen, setEditorOpen] = useState(false)

  const load = useCallback(async () => {
    setError(null)
    try {
      const [prepRes, setupRes] = await Promise.all([
        fetch('/api/marketplace/preparations', { cache: 'no-store' }),
        fetch('/api/admin/work-setup', { cache: 'no-store' }),
      ])
      const prepData = await prepRes.json()
      if (!prepRes.ok) throw new Error(prepData.error || 'Failed to load preparations')
      const setupData = await setupRes.json()
      setItems(prepData.items ?? [])
      setReps(setupData.reps ?? [])
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load')
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const visible = useMemo(() => items.filter((item) => item.kind === tab), [items, tab])

  async function patch(id: string, body: Record<string, unknown>) {
    setBusy(true)
    setError(null)
    try {
      const response = await fetch(`/api/marketplace/preparations/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || 'Request failed')
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Request failed')
    } finally {
      setBusy(false)
    }
  }

  const fields = tab === 'fiverr_gig' ? FIVERRR_FIELDS : CONTRA_FIELDS

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-[10px] font-medium uppercase tracking-[0.18em] text-stone">Admin · Marketplaces</p>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight text-ink">Fiverr & Contra preparation</h1>
          <p className="mt-1 max-w-2xl text-[13px] text-graphite">
            Prepare gig and service material, have a manager approve it, then confirm what was actually applied.
            Relay never publishes to either platform.
          </p>
        </div>
        <Button variant="orange" size="sm" disabled={busy} onClick={() => setEditorOpen(true)}>
          <Plus /> New {tab === 'fiverr_gig' ? 'gig' : 'opportunity'}
        </Button>
      </div>

      <div className="mt-5 flex gap-1.5">
        {(['fiverr_gig', 'contra_opportunity'] as const).map((kind) => (
          <button
            key={kind}
            type="button"
            onClick={() => setTab(kind)}
            className={`rounded-full px-3 py-1 text-[11px] ring-1 transition-colors ${tab === kind ? 'bg-ink text-bone ring-ink' : 'bg-bone text-graphite ring-line hover:text-ink'}`}
          >
            {kind === 'fiverr_gig' ? 'Fiverr' : 'Contra'}
          </button>
        ))}
      </div>

      {error && <div className="mt-4"><V4Error message={error} onRetry={() => void load()} /></div>}

      <div className="mt-5 space-y-3">
        {visible.length === 0 && !error && (
          <V4Empty title="Nothing prepared yet" body="Create a draft, prepare it, and submit it for approval." />
        )}
        {visible.map((item) => (
          <V4Panel key={item.id} className="p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-[14px] font-medium text-ink">{item.title}</p>
                  <span className={`rounded-full px-2 py-0.5 text-[10px] uppercase tracking-wide ring-1 ${STATUS_TONE[item.status]}`}>
                    {item.status}
                  </span>
                </div>
                <p className="mt-1 text-[12px] text-graphite">
                  {item.kind === 'fiverr_gig' ? 'Fiverr gig' : 'Contra opportunity'} · rep {item.rep_id.slice(0, 8)}
                </p>
                {item.portfolio_evidence.length > 0 && (
                  <p className="mt-1 text-[12px] text-stone">{item.portfolio_evidence.length} portfolio evidence item(s)</p>
                )}
                {item.rejection_reason && <p className="mt-1 text-[12px] text-status-danger">Requested: {item.rejection_reason}</p>}
                {item.outcome && (
                  <p className="mt-1 text-[12px] text-graphite">
                    Last outcome: {String((item.outcome as Record<string, unknown>).last_kind ?? 'recorded')}
                  </p>
                )}
              </div>
              <div className="flex shrink-0 flex-wrap gap-1.5">
                {item.status === 'draft' && (
                  <Button size="xs" variant="outline" disabled={busy} onClick={() => void patch(item.id, { status: 'prepared' })}>Mark prepared</Button>
                )}
                {item.status === 'prepared' && (
                  <Button size="xs" variant="outline" disabled={busy} onClick={() => void patch(item.id, { status: 'review' })}>Submit for approval</Button>
                )}
                {item.status === 'review' && (
                  <>
                    <Button size="xs" variant="outline" disabled={busy} onClick={() => void patch(item.id, { status: 'approved' })}>Approve</Button>
                    <Button
                      size="xs"
                      variant="destructive"
                      disabled={busy}
                      onClick={() => {
                        const reason = window.prompt('What should change?')
                        if (reason) void patch(item.id, { status: 'rejected', reason })
                      }}
                    >
                      Request changes
                    </Button>
                  </>
                )}
                {item.status === 'approved' && (
                  <Button size="xs" variant="orange" disabled={busy} onClick={() => void patch(item.id, { status: 'applied' })}>
                    Confirm applied
                  </Button>
                )}
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => {
                    const note = window.prompt('Record a buyer inquiry, reply or outcome:')
                    if (!note) return
                    const kind = window.prompt('Kind (buyer_inquiry / reply / interview / offer / won / lost):', 'buyer_inquiry') ?? 'buyer_inquiry'
                    setBusy(true)
                    fetch(`/api/marketplace/preparations/${item.id}`, {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ kind, note }),
                    })
                      .then(async (response) => ({ response, data: await response.json().catch(() => ({})) }))
                      .then(({ response, data }) => {
                        if (!response.ok) throw new Error((data as { error?: string }).error || 'Could not record')
                        return load()
                      })
                      .catch((err) => setError(err instanceof Error ? err.message : 'Could not record'))
                      .finally(() => setBusy(false))
                  }}
                >
                  Record outcome
                </Button>
              </div>
            </div>
          </V4Panel>
        ))}
      </div>

      {editorOpen && (
        <PreparationEditor
          kind={tab}
          fields={fields}
          reps={reps}
          busy={busy}
          onClose={() => setEditorOpen(false)}
          onSave={async (payload) => {
            setBusy(true)
            try {
              const response = await fetch('/api/marketplace/preparations', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
              })
              const data = await response.json().catch(() => ({}))
              if (!response.ok) throw new Error(data.error || 'Could not save')
              setEditorOpen(false)
              await load()
            } catch (err) {
              setError(err instanceof Error ? err.message : 'Could not save')
            } finally {
              setBusy(false)
            }
          }}
        />
      )}
    </div>
  )
}

function PreparationEditor({
  kind,
  fields,
  reps,
  busy,
  onClose,
  onSave,
}: {
  kind: MarketplaceKind
  fields: FieldDef[]
  reps: Array<{ id: string; name: string }>
  busy: boolean
  onClose: () => void
  onSave: (payload: Record<string, unknown>) => Promise<void>
}) {
  const [title, setTitle] = useState('')
  const [repId, setRepId] = useState('')
  const [values, setValues] = useState<Record<string, string>>({})
  const [portfolio, setPortfolio] = useState('')
  const [error, setError] = useState<string | null>(null)

  async function save() {
    setError(null)
    if (!title.trim()) return setError('A title is required.')
    if (!repId) return setError('Choose a responsible representative.')
    const payload: Record<string, unknown> = {}
    for (const field of fields) {
      const value = (values[field.key] ?? '').trim()
      if (!value) continue
      payload[field.key] = field.kind === 'list' ? value.split(',').map((entry) => entry.trim()).filter(Boolean) : value
    }
    try {
      await onSave({
        kind,
        title: title.trim(),
        repId,
        payload,
        portfolioEvidence: portfolio.split('\n').map((entry) => entry.trim()).filter(Boolean),
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed')
    }
  }

  return (
    <Dialog open onClose={onClose} title={kind === 'fiverr_gig' ? 'New Fiverr gig preparation' : 'New Contra opportunity'} description="Prepared here, approved by a manager, applied by a human on the platform.">
      <div className="space-y-4">
        <div>
          <label className={labelClass}>Title</label>
          <input className={inputClass} value={title} onChange={(event) => setTitle(event.target.value)} />
        </div>
        <div>
          <label className={labelClass}>Responsible representative</label>
          <select className={inputClass} value={repId} onChange={(event) => setRepId(event.target.value)}>
            <option value="">Choose a rep</option>
            {reps.map((rep) => <option key={rep.id} value={rep.id}>{rep.name}</option>)}
          </select>
        </div>
        {fields.map((field) => (
          <div key={field.key}>
            <label className={labelClass}>{field.label}</label>
            {field.kind === 'textarea' ? (
              <textarea
                className="mt-1 min-h-[64px] w-full rounded-lg border border-line bg-bone px-3 py-2 text-[13px] text-ink outline-none focus:border-orange/50"
                value={values[field.key] ?? ''}
                onChange={(event) => setValues((current) => ({ ...current, [field.key]: event.target.value }))}
              />
            ) : (
              <input
                className={inputClass}
                value={values[field.key] ?? ''}
                onChange={(event) => setValues((current) => ({ ...current, [field.key]: event.target.value }))}
                placeholder={field.kind === 'list' ? 'Comma separated' : undefined}
              />
            )}
          </div>
        ))}
        <div>
          <label className={labelClass}>Portfolio evidence (one per line)</label>
          <textarea
            className="mt-1 min-h-[56px] w-full rounded-lg border border-line bg-bone px-3 py-2 text-[13px] text-ink outline-none focus:border-orange/50"
            value={portfolio}
            onChange={(event) => setPortfolio(event.target.value)}
          />
        </div>
        {error && <p className="text-[12px] text-status-danger">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="outline" size="sm" onClick={onClose}>Cancel</Button>
          <Button variant="orange" size="sm" disabled={busy} onClick={() => void save()}>Save draft</Button>
        </div>
      </div>
    </Dialog>
  )
}
