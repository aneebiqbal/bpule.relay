'use client'

/**
 * Commercial lifecycle recorder for the lead workspace.
 *
 * One control for the events around a deal: meeting proposed / scheduled /
 * rescheduled / completed / cancelled / no-show, opportunity qualified, proposal
 * prepared / sent, negotiation, deferred, and the three separate money values
 * (agreed, invoiced, collected). Every action is an explicit human record; the
 * route never derives one value from another.
 */
import { useState, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import { Loader2 } from 'lucide-react'
import { COMMERCIAL_CURRENCIES } from '@/lib/revenue/service'

const EVENT_OPTIONS = [
  { value: 'meeting_proposed', label: 'Meeting proposed' },
  { value: 'meeting_scheduled', label: 'Meeting scheduled' },
  { value: 'meeting_rescheduled', label: 'Meeting rescheduled' },
  { value: 'meeting_completed', label: 'Meeting completed' },
  { value: 'meeting_cancelled', label: 'Meeting cancelled' },
  { value: 'meeting_no_show', label: 'Meeting no-show' },
  { value: 'opportunity_qualified', label: 'Opportunity qualified' },
  { value: 'proposal_prepared', label: 'Proposal prepared' },
  { value: 'proposal_sent', label: 'Proposal sent' },
  { value: 'negotiation_started', label: 'Negotiation started' },
  { value: 'deferred', label: 'Deferred' },
  { value: 'contract_value', label: 'Agreed contract value' },
  { value: 'contract_invoiced', label: 'Invoiced value' },
  { value: 'revenue_collected', label: 'Collected revenue' },
] as const

const VALUE_EVENTS = new Set(['contract_value', 'contract_invoiced', 'revenue_collected'])

const BUTTON_CLASS =
  'inline-flex items-center gap-1.5 rounded-full bg-black/5 px-3 py-1.5 text-[12px] font-medium text-ink transition-colors hover:bg-black/10 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50'

export function CommercialLifecycleActions({ leadId }: { leadId: string }) {
  const [event, setEvent] = useState<string>('meeting_proposed')
  const [evidence, setEvidence] = useState('')
  const [amount, setAmount] = useState('')
  const [currency, setCurrency] = useState('USD')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const router = useRouter()

  const isValue = VALUE_EVENTS.has(event)

  async function record(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const response = await fetch(`/api/leads/${leadId}/commercial`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          event,
          evidence: evidence.trim() ? [evidence.trim()] : [],
          amount: isValue ? Number(amount) : undefined,
          currency: isValue ? currency : undefined,
        }),
      })
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(body.error ?? `Request failed (${response.status})`)
      setNotice('Commercial event recorded.')
      setEvidence('')
      setAmount('')
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The commercial event could not be recorded.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section aria-label="Commercial lifecycle" className="space-y-3 rounded-2xl bg-bone p-4 ring-1 ring-line">
      <p className="text-[10px] font-medium uppercase tracking-[0.16em] text-stone">Commercial lifecycle</p>
      <form onSubmit={record} className="flex flex-wrap items-end gap-2">
        <label className="space-y-1 text-[11px] text-stone">
          Event
          <select
            value={event}
            onChange={(e) => setEvent(e.target.value)}
            className="rounded-lg bg-bone-raised px-3 py-1.5 text-[13px] text-ink ring-1 ring-line focus:outline-none focus:ring-2 focus:ring-cobalt"
          >
            {EVENT_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>
        </label>
        {isValue ? (
          <>
            <label className="space-y-1 text-[11px] text-stone">
              Amount
              <input
                type="number"
                min="0"
                step="0.01"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                required
                placeholder="0.00"
                className="w-28 rounded-lg bg-bone-raised px-3 py-1.5 text-[13px] text-ink ring-1 ring-line focus:outline-none focus:ring-2 focus:ring-cobalt"
              />
            </label>
            <label className="space-y-1 text-[11px] text-stone">
              Currency
              <select
                value={currency}
                onChange={(e) => setCurrency(e.target.value)}
                className="rounded-lg bg-bone-raised px-3 py-1.5 text-[13px] text-ink ring-1 ring-line focus:outline-none focus:ring-2 focus:ring-cobalt"
              >
                {COMMERCIAL_CURRENCIES.map((code) => <option key={code} value={code}>{code}</option>)}
              </select>
            </label>
          </>
        ) : null}
        <label className="min-w-40 flex-1 space-y-1 text-[11px] text-stone">
          Evidence <span className="text-stone/70">(optional)</span>
          <input
            type="text"
            value={evidence}
            onChange={(e) => setEvidence(e.target.value)}
            placeholder="Quoted client language or source"
            className="w-full rounded-lg bg-bone-raised px-3 py-1.5 text-[13px] text-ink ring-1 ring-line focus:outline-none focus:ring-2 focus:ring-cobalt"
          />
        </label>
        <button type="submit" disabled={busy || (isValue && amount === '')} className={BUTTON_CLASS}>
          {busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : null}
          Record event
        </button>
      </form>
      {isValue ? (
        <p className="text-[11px] text-stone">
          Agreed, invoiced and collected values are recorded separately. A manager must record money.
        </p>
      ) : null}
      {error ? <p role="alert" className="text-[12px] text-status-danger">{error}</p> : null}
      {notice ? <p className="text-[12px] text-status-success">{notice}</p> : null}
    </section>
  )
}
