'use client'

/**
 * Direct Apply — reply / interview / outcome capture.
 *
 * The status dropdown records that a stage happened. These records capture what
 * happened, and an outcome must declare personal employment vs a company
 * service contract so the two pipelines are never merged.
 */
import { useCallback, useEffect, useState } from 'react'
import { Briefcase, Reply, CalendarClock } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type {
  ApplicationContractKind,
  ApplicationOutcomeType,
  ApplicationRecordKind,
  ApplicationRecordRow,
} from '@/lib/job-discovery/application-records'

const inputClass =
  'h-9 w-full rounded-lg border border-line bg-bone px-3 text-[13px] text-ink outline-none transition-colors focus:border-orange/50'
const labelClass = 'text-[11px] font-medium uppercase tracking-[0.12em] text-stone'

const KINDS: Array<{ key: ApplicationRecordKind; label: string; icon: typeof Briefcase }> = [
  { key: 'reply', label: 'Reply', icon: Reply },
  { key: 'interview', label: 'Interview', icon: CalendarClock },
  { key: 'outcome', label: 'Outcome', icon: Briefcase },
]

export function ApplicationRecordsPanel({ jobId, applicationId }: { jobId: string; applicationId: string | null }) {
  const [records, setRecords] = useState<ApplicationRecordRow[]>([])
  const [kind, setKind] = useState<ApplicationRecordKind>('reply')
  const [note, setNote] = useState('')
  const [outcomeType, setOutcomeType] = useState<ApplicationOutcomeType>('offer')
  const [contractKind, setContractKind] = useState<ApplicationContractKind>('personal_employment')
  const [valueAmount, setValueAmount] = useState('')
  const [occurredAt, setOccurredAt] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    const response = await fetch(`/api/jobs/${jobId}/records`, { cache: 'no-store' })
    const data = await response.json().catch(() => ({}))
    if (response.ok) setRecords(data.records ?? [])
  }, [jobId])

  useEffect(() => {
    void load()
  }, [load])

  async function submit() {
    setBusy(true)
    setError(null)
    try {
      const response = await fetch(`/api/jobs/${jobId}/records`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          applicationId,
          kind,
          note,
          occurredAt: occurredAt || undefined,
          outcomeType: kind === 'outcome' ? outcomeType : undefined,
          contractKind: kind === 'outcome' ? contractKind : undefined,
          valueAmount: kind === 'outcome' && valueAmount ? Number(valueAmount) : null,
          valueCurrency: kind === 'outcome' ? 'USD' : null,
        }),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || 'Could not record this update')
      setNote('')
      setValueAmount('')
      setOccurredAt('')
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not record this update')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="rounded-2xl border border-line bg-bone-raised p-5">
      <h2 className="text-sm font-semibold text-ink">Reply, interview & outcome</h2>
      <p className="mt-1 text-[11px] text-stone">
        Records what actually happened. Preparation and status changes are not outcomes.
      </p>

      <div className="mt-3 flex gap-1.5">
        {KINDS.map((option) => {
          const Icon = option.icon
          return (
            <button
              key={option.key}
              type="button"
              onClick={() => setKind(option.key)}
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] ring-1 transition-colors ${kind === option.key ? 'bg-ink text-bone ring-ink' : 'bg-bone text-graphite ring-line hover:text-ink'}`}
            >
              <Icon className="size-3" aria-hidden /> {option.label}
            </button>
          )
        })}
      </div>

      <div className="mt-3 space-y-2.5">
        {kind === 'outcome' && (
          <>
            <div>
              <label className={labelClass}>Result</label>
              <select className={inputClass} value={outcomeType} onChange={(event) => setOutcomeType(event.target.value as ApplicationOutcomeType)}>
                <option value="offer">Offer</option>
                <option value="hired">Hired / won</option>
                <option value="rejected">Rejected</option>
                <option value="withdrawn">Withdrawn</option>
              </select>
            </div>
            <div>
              <label className={labelClass}>Contract kind</label>
              <select className={inputClass} value={contractKind} onChange={(event) => setContractKind(event.target.value as ApplicationContractKind)}>
                <option value="personal_employment">Personal employment</option>
                <option value="company_service">Company service contract</option>
              </select>
            </div>
            <div>
              <label className={labelClass}>Value (USD)</label>
              <input className={inputClass} type="number" min={0} value={valueAmount} onChange={(event) => setValueAmount(event.target.value)} placeholder="Optional" />
            </div>
          </>
        )}
        <div>
          <label className={labelClass}>When</label>
          <input className={inputClass} type="date" value={occurredAt} onChange={(event) => setOccurredAt(event.target.value)} />
        </div>
        <div>
          <label className={labelClass}>What happened</label>
          <textarea
            className="min-h-[64px] w-full rounded-lg border border-line bg-bone px-3 py-2 text-[13px] text-ink outline-none focus:border-orange/50"
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder={kind === 'reply' ? 'Who replied, and what did they say?' : kind === 'interview' ? 'Format, panel, next step' : 'Outcome detail'}
          />
        </div>
        {error && <p className="text-[12px] text-status-danger">{error}</p>}
        <Button size="sm" variant="orange" className="w-full" disabled={busy || !applicationId || !note.trim()} onClick={() => void submit()}>
          Record {kind}
        </Button>
        {!applicationId && <p className="text-[11px] text-stone">Save the application first, then record what happens.</p>}
      </div>

      {records.length > 0 && (
        <ul className="mt-4 space-y-2 border-t border-line pt-3">
          {records.map((record) => (
            <li key={record.id} className="text-[12px]">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-ink">{record.kind}</span>
                <span className="text-[11px] text-stone">{new Date(record.occurred_at).toLocaleDateString()}</span>
              </div>
              {record.outcome_type && (
                <p className="text-[11px] text-graphite">
                  {record.outcome_type} · {record.contract_kind === 'company_service' ? 'company service' : 'personal employment'}
                  {record.value_amount !== null ? ` · $${Number(record.value_amount).toLocaleString()}` : ''}
                </p>
              )}
              {record.note && <p className="mt-0.5 text-graphite">{record.note}</p>}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
