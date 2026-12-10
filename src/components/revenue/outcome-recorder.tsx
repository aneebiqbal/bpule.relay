'use client'

import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Ban, CircleDollarSign, HandCoins, Trophy } from 'lucide-react'
import { cn } from 'cn'
import { EmptyNote, Panel, Pill, StatTile } from '@/components/dashboard/kit'
import { COMMERCIAL_CURRENCIES, type CommercialOutcome, type CommercialSummary, type WonLead } from '@/lib/revenue/service'

interface RevenuePayload {
  summary: CommercialSummary
  outcomes: CommercialOutcome[]
  wonLeads: WonLead[]
}

const STATUS_TONE: Record<CommercialOutcome['status'], { label: string; tone: 'cobalt' | 'success' | 'neutral' }> = {
  won: { label: 'Won', tone: 'cobalt' },
  collected: { label: 'Collected', tone: 'success' },
  written_off: { label: 'Written off', tone: 'neutral' },
}

function money(value: number | null, currency: string | null): string {
  if (value == null) return '—'
  const code = currency ?? 'USD'
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency: code }).format(value)
  } catch {
    return `${code} ${value.toFixed(2)}`
  }
}

function sourceLabel(source: string | null): string {
  const key = source?.trim().toLowerCase()
  if (!key) return 'Unknown'
  return key[0].toUpperCase() + key.slice(1)
}

/**
 * Compact commercial-outcome recorder. Agreed value and collected revenue are
 * shown side by side, never merged. Mobile collapses to one column.
 */
export function OutcomeRecorder() {
  const [data, setData] = useState<RevenuePayload | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [banner, setBanner] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [leadId, setLeadId] = useState('')
  const [amount, setAmount] = useState('')
  const [currency, setCurrency] = useState('USD')
  const [note, setNote] = useState('')
  const [collecting, setCollecting] = useState<{ id: string; kind: 'collected' | 'invoiced'; amount: string; currency: string } | null>(null)

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/revenue?days=365', { credentials: 'include' })
      if (!res.ok) throw new Error(res.status === 403 ? 'You do not have access to revenue data.' : 'Commercial outcomes could not load.')
      setData(await res.json())
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load.')
    }
  }, [])

  useEffect(() => { void load() }, [load])

  async function record(e: FormEvent) {
    e.preventDefault()
    if (!leadId || amount === '') return
    setBusy(true); setBanner(null)
    try {
      const res = await fetch('/api/revenue', {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ leadId, contractValue: Number(amount), currency, note: note || null }),
      })
      if (!res.ok) throw new Error('The agreed value could not be recorded.')
      setLeadId(''); setAmount(''); setNote(''); setCurrency('USD')
      setBanner('Agreed value recorded.')
      await load()
    } catch (err) {
      setBanner(err instanceof Error ? err.message : 'The agreed value could not be recorded.')
    } finally {
      setBusy(false)
    }
  }

  async function collect() {
    if (!collecting) return
    setBusy(true); setBanner(null)
    try {
      const res = await fetch(`/api/revenue/${collecting.id}`, {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: collecting.kind, amount: Number(collecting.amount), currency: collecting.currency }),
      })
      if (!res.ok) throw new Error('The value could not be recorded.')
      setCollecting(null)
      setBanner(collecting.kind === 'invoiced' ? 'Invoice recorded.' : 'Collection recorded.')
      await load()
    } catch (err) {
      setBanner(err instanceof Error ? err.message : 'The collection could not be recorded.')
    } finally {
      setBusy(false)
    }
  }

  async function writeOff(id: string) {
    if (!window.confirm('Write off this agreed deal? It will no longer count as expected revenue.')) return
    setBusy(true); setBanner(null)
    try {
      const res = await fetch(`/api/revenue/${id}`, {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'written_off' }),
      })
      if (!res.ok) throw new Error('The write-off could not be recorded.')
      setBanner('Deal written off.')
      await load()
    } catch (err) {
      setBanner(err instanceof Error ? err.message : 'The write-off could not be recorded.')
    } finally {
      setBusy(false)
    }
  }

  const summary = data?.summary
  const conversion = summary && summary.wonCount > 0 ? Math.round((summary.conversionCount / summary.wonCount) * 100) : null

  return (
    <Panel
      title="Commercial outcomes"
      subtitle="Agreed contract value and collected revenue are recorded separately."
      className="scroll-mt-6"
    >
      <div className="space-y-5">
        {error ? <EmptyNote className="rounded-xl border border-dashed border-line">{error}</EmptyNote> : null}
        {banner ? <p role="status" className="text-[12px] text-status-success">{banner}</p> : null}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <StatTile label="Agreed value" value={summary ? money(summary.contractValue, summary.currencies[0] ?? 'USD') : '—'} icon={<CircleDollarSign className="size-3.5" />} sub={`${summary?.wonCount ?? 0} recorded deal${summary?.wonCount === 1 ? '' : 's'}`} />
          <StatTile label="Collected" value={summary ? money(summary.collectedValue, summary.currencies[0] ?? 'USD') : '—'} tone="success" icon={<HandCoins className="size-3.5" />} sub={`${summary?.conversionCount ?? 0} collected`} />
          <StatTile label="Won" value={summary?.wonCount ?? 0} tone="cobalt" icon={<Trophy className="size-3.5" />} sub="Recorded outcomes" />
          <StatTile label="Collection rate" value={conversion == null ? '—' : `${conversion}%`} sub="Collected ÷ won" />
        </div>

        <form onSubmit={record} className="grid grid-cols-1 items-end gap-3 rounded-xl border border-line bg-bone p-3 sm:grid-cols-2 lg:grid-cols-5">
          <label className="space-y-1 text-[11px] text-stone">
            Won lead
            <select
              value={leadId}
              onChange={(e) => setLeadId(e.target.value)}
              required
              className="w-full rounded-lg border border-line bg-bone-raised px-2.5 py-2 text-[13px] text-ink"
            >
              <option value="">Select a won lead…</option>
              {(data?.wonLeads ?? []).map((lead) => (
                <option key={lead.id} value={lead.id}>{lead.company ?? 'Unknown company'}</option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-[11px] text-stone">
            Agreed value
            <input
              type="number"
              min="0"
              step="0.01"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              required
              placeholder="0.00"
              className="w-full rounded-lg border border-line bg-bone-raised px-2.5 py-2 text-[13px] text-ink"
            />
          </label>
          <label className="space-y-1 text-[11px] text-stone">
            Currency
            <select
              value={currency}
              onChange={(e) => setCurrency(e.target.value)}
              className="w-full rounded-lg border border-line bg-bone-raised px-2.5 py-2 text-[13px] text-ink"
            >
              {COMMERCIAL_CURRENCIES.map((code) => <option key={code} value={code}>{code}</option>)}
            </select>
          </label>
          <label className="space-y-1 text-[11px] text-stone">
            Note <span className="text-stone/70">(optional)</span>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Evidence or context"
              className="w-full rounded-lg border border-line bg-bone-raised px-2.5 py-2 text-[13px] text-ink"
            />
          </label>
          <button
            type="submit"
            disabled={busy || !leadId || amount === ''}
            className="rounded-lg bg-ink px-3 py-2 text-[13px] font-medium text-bone transition-opacity hover:opacity-90 disabled:opacity-40"
          >
            Record agreed value
          </button>
        </form>

        {summary && summary.bySource.length > 0 ? (
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            <div className="rounded-xl border border-line bg-bone p-3">
              <p className="mb-2 text-[11px] font-medium uppercase tracking-[0.16em] text-stone">Revenue by source</p>
              <ul className="space-y-1.5">
                {summary.bySource.map((row) => (
                  <li key={row.source} className="flex items-center justify-between gap-3 text-[12px]">
                    <span className="text-graphite">{sourceLabel(row.source)}</span>
                    <span className="tabular-nums text-ink">
                      {money(row.collectedValue, summary.currencies[0] ?? 'USD')} <span className="text-stone">/ {money(row.contractValue, summary.currencies[0] ?? 'USD')}</span>
                    </span>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-[10px] text-stone">Collected / agreed</p>
            </div>
            <div className="rounded-xl border border-line bg-bone p-3">
              <p className="mb-2 text-[11px] font-medium uppercase tracking-[0.16em] text-stone">Recorded outcomes</p>
              {data!.outcomes.length === 0 ? (
                <EmptyNote>No commercial outcomes recorded yet.</EmptyNote>
              ) : (
                <ul className="space-y-2">
                  {data!.outcomes.map((outcome) => {
                    const status = STATUS_TONE[outcome.status]
                    const isCollecting = collecting?.id === outcome.id
                    return (
                      <li key={outcome.id} className="rounded-lg border border-line/70 bg-bone-raised p-2.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-ink">
                            {outcome.lead?.company ?? outcome.clientName ?? 'Unknown lead'}
                          </span>
                          <Pill tone={status.tone}>{status.label}</Pill>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-graphite">
                          <span>Agreed <span className="font-medium text-ink">{money(outcome.contractValue, outcome.contractCurrency)}</span></span>
                          <span>Invoiced <span className="font-medium text-ink">{money(outcome.invoicedAmount, outcome.invoicedCurrency)}</span></span>
                          <span>Collected <span className={cn('font-medium', outcome.collectedAmount != null ? 'text-status-success' : 'text-ink')}>{money(outcome.collectedAmount, outcome.collectedCurrency)}</span></span>
                          {outcome.acquisitionSource ? <span>{sourceLabel(outcome.acquisitionSource)}</span> : null}
                          {outcome.overContract ? <span className="text-status-warning">Over agreed value</span> : null}
                        </div>
                        {isCollecting ? (
                          <div className="mt-2 flex flex-wrap items-center gap-2">
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              value={collecting.amount}
                              onChange={(e) => setCollecting({ ...collecting, amount: e.target.value })}
                              className="w-28 rounded-lg border border-line bg-bone px-2 py-1.5 text-[12px] text-ink"
                              aria-label="Collected amount"
                            />
                            <select
                              value={collecting.currency}
                              onChange={(e) => setCollecting({ ...collecting, currency: e.target.value })}
                              className="rounded-lg border border-line bg-bone px-2 py-1.5 text-[12px] text-ink"
                              aria-label="Collected currency"
                            >
                              {COMMERCIAL_CURRENCIES.map((code) => <option key={code} value={code}>{code}</option>)}
                            </select>
                            <button type="button" onClick={collect} disabled={busy || collecting.amount === ''} className="rounded-lg bg-status-success px-2.5 py-1.5 text-[12px] font-medium text-bone hover:opacity-90 disabled:opacity-40">Save</button>
                            <button type="button" onClick={() => setCollecting(null)} className="rounded-lg border border-line px-2.5 py-1.5 text-[12px] text-graphite">Cancel</button>
                          </div>
                        ) : (
                          <div className="mt-2 flex flex-wrap gap-2">
                            {outcome.status !== 'collected' && outcome.status !== 'written_off' ? (
                              <button
                                type="button"
                                onClick={() => setCollecting({ id: outcome.id, kind: 'collected', amount: String(outcome.contractValue ?? ''), currency: outcome.contractCurrency ?? 'USD' })}
                                className="rounded-lg border border-line px-2.5 py-1.5 text-[12px] text-ink hover:bg-bone"
                              >
                                Mark collected
                              </button>
                            ) : null}
                            {outcome.status !== 'written_off' ? (
                              <button
                                type="button"
                                onClick={() => setCollecting({ id: outcome.id, kind: 'invoiced', amount: String(outcome.invoicedAmount ?? outcome.contractValue ?? ''), currency: outcome.invoicedCurrency ?? outcome.contractCurrency ?? 'USD' })}
                                className="rounded-lg border border-line px-2.5 py-1.5 text-[12px] text-graphite hover:bg-bone"
                              >
                                Record invoice
                              </button>
                            ) : null}
                            {outcome.status !== 'written_off' && outcome.status !== 'collected' ? (
                              <button
                                type="button"
                                onClick={() => writeOff(outcome.id)}
                                className="inline-flex items-center gap-1 rounded-lg border border-line px-2.5 py-1.5 text-[12px] text-graphite hover:bg-bone"
                              >
                                <Ban className="size-3" aria-hidden="true" /> Write off
                              </button>
                            ) : null}
                          </div>
                        )}
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>
          </div>
        ) : null}
      </div>
    </Panel>
  )
}
