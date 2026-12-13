'use client'

/**
 * Lead lifecycle — won/lost outcome, handoff/proposal workflows and owner
 * transfer, all on the canonical lead id.
 *
 * The outcome endpoint streams SSE (it also emits the audit event), so the
 * response is read as a stream rather than parsed as one JSON body. The owner
 * control only renders for managers/admins/owners, matching the route's gate.
 */
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Loader2 } from 'lucide-react'
import { WorkflowActions } from '@/components/execution/workflow-actions'

const BUTTON_CLASS =
  'inline-flex items-center gap-1.5 rounded-full bg-black/5 px-3 py-1.5 text-[12px] font-medium text-ink transition-colors hover:bg-black/10 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50'

async function readOutcomeStream(response: Response): Promise<void> {
  if (!response.body) throw new Error('No response stream.')
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let sawTerminal = false
  let streamError: string | null = null
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    for (const line of decoder.decode(value).split('\n\n')) {
      if (!line.startsWith('data: ')) continue
      let event: { type?: string; message?: string }
      try {
        event = JSON.parse(line.slice(6))
      } catch {
        continue
      }
      if (event.type === 'done') sawTerminal = true
      if (event.type === 'error') streamError = event.message ?? 'The outcome could not be recorded.'
    }
  }
  if (streamError) throw new Error(streamError)
  if (!sawTerminal) throw new Error('The outcome did not finish. Please try again.')
}

export function LeadLifecycleActions({
  leadId,
  reps,
}: {
  leadId: string
  reps: Array<{ id: string; name: string }>
}) {
  const [status, setStatus] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [ownerRepId, setOwnerRepId] = useState('')
  const router = useRouter()

  useEffect(() => {
    fetch(`/api/leads/${leadId}`, { cache: 'no-store' })
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        if (data?.lead?.status) setStatus(data.lead.status)
      })
      .catch(() => {})
  }, [leadId])

  async function markOutcome(outcome: 'won' | 'lost') {
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const response = await fetch(`/api/leads/${leadId}/outcome`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ outcome }),
      })
      if (!response.ok) {
        const body = await response.json().catch(() => ({}))
        throw new Error(body.error ?? `Request failed (${response.status})`)
      }
      await readOutcomeStream(response)
      setStatus(outcome)
      setNotice(`Marked ${outcome}.`)
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The outcome could not be recorded.')
    } finally {
      setBusy(false)
    }
  }

  async function reassign() {
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const response = await fetch(`/api/leads/${leadId}/owner`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ toRepId: ownerRepId || null, reason: 'Ownership transfer from the lead workspace' }),
      })
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(body.error ?? 'Reassignment failed.')
      setNotice(ownerRepId ? 'Owner updated.' : 'Owner cleared.')
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reassignment failed.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section aria-label="Lead lifecycle" className="space-y-3 rounded-2xl bg-bone p-4 ring-1 ring-line">
      <p className="text-[10px] font-medium uppercase tracking-[0.16em] text-stone">Connected workflows</p>

      <WorkflowActions leadId={leadId} dossierKind="lead" only={['handoff', 'proposal-context']} />

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void markOutcome('won')}
          disabled={busy || status === 'won'}
          className={BUTTON_CLASS}
        >
          {busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : null}
          Mark won
        </button>
        <button
          type="button"
          onClick={() => void markOutcome('lost')}
          disabled={busy || status === 'lost'}
          className={BUTTON_CLASS}
        >
          Mark lost
        </button>
        {status ? <span className="text-[12px] text-graphite">Status: {status}</span> : null}
      </div>

      {reps.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor={`lead-owner-${leadId}`} className="text-[12px] text-graphite">
            Owner
          </label>
          <select
            id={`lead-owner-${leadId}`}
            value={ownerRepId}
            onChange={(event) => setOwnerRepId(event.target.value)}
            className="rounded-lg bg-bone-raised px-3 py-1.5 text-[13px] text-ink ring-1 ring-line focus:outline-none focus:ring-2 focus:ring-cobalt"
          >
            <option value="">Select a rep</option>
            {reps.map((rep) => (
              <option key={rep.id} value={rep.id}>{rep.name}</option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => void reassign()}
            disabled={busy || !ownerRepId}
            title={busy ? 'Reassigning…' : !ownerRepId ? 'Select a rep above to reassign this lead' : undefined}
            aria-describedby={!ownerRepId && !busy ? `lead-owner-${leadId}` : undefined}
            className={BUTTON_CLASS}
          >
            Reassign owner
          </button>
        </div>
      ) : null}

      {error ? <p role="alert" className="text-[12px] text-status-danger">{error}</p> : null}
      {notice ? <p className="text-[12px] text-status-success">{notice}</p> : null}
    </section>
  )
}
