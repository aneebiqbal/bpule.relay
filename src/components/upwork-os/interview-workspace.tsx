'use client'

import { useState } from 'react'
import {
  ArrowRight,
  Calendar,
  Check,
  CircleDollarSign,
  ClipboardList,
  MessageSquare,
  ShieldAlert,
  Target,
} from 'lucide-react'
import { cn } from 'cn'
import type { InterviewPrepBrief } from '@/lib/upwork/interview-prep'
import type { CommercialOutcome, ConversationContext } from '@/lib/upwork-os/types'

interface Props {
  jobId: string
  jobTitle: string
  jobDescription: string
  requiredSkills: string[]
  screeningQuestions: string[]
  applicationRequirements: string[]
  status: string
  profileName: string
  prep: InterviewPrepBrief
  conversation: ConversationContext | null
  outcome: CommercialOutcome | null
  messages: Array<{ id: string; body: string | null; sentAt: string | null }>
}

const STATES = [
  { key: 'needs_reply', label: 'Needs reply' },
  { key: 'interview', label: 'Interview' },
  { key: 'waiting_on_client', label: 'Waiting on client' },
  { key: 'offer', label: 'Offer review' },
  { key: 'negotiation', label: 'Negotiation' },
  { key: 'won', label: 'Won' },
  { key: 'lost', label: 'Lost' },
  { key: 'closed', label: 'Closed' },
]

export function InterviewWorkspace(props: Props) {
  const { jobId, prep } = props
  const [busy, setBusy] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  // The canonical status arrives as a server prop; a confirmed PATCH must be
  // reflected immediately or the next legal action never appears.
  const [status, setStatus] = useState(props.status)
  const [state, setState] = useState(props.conversation?.relationshipState ?? 'applied')
  const [agreed, setAgreed] = useState(props.conversation?.agreedRequirements.join('\n') ?? '')
  const [unresolved, setUnresolved] = useState(props.conversation?.unresolvedQuestions.join('\n') ?? '')
  const [promises, setPromises] = useState(props.conversation?.promises.join('\n') ?? '')
  const [stage, setStage] = useState<string>(props.outcome?.stage ?? 'offer')
  const [rate, setRate] = useState(props.outcome?.agreedRate?.toString() ?? '')
  const [scope, setScope] = useState(props.outcome?.agreedScope ?? '')
  const [revenueAgreed, setRevenueAgreed] = useState(props.outcome?.revenueAgreed?.toString() ?? '')
  const [revenueCollected, setRevenueCollected] = useState(props.outcome?.revenueCollected?.toString() ?? '')
  const [notes, setNotes] = useState(props.outcome?.notes ?? '')

  async function run(kind: string, fn: () => Promise<Response>) {
    if (busy) return
    setBusy(kind)
    setMessage(null)
    try {
      const res = await fn()
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error ?? 'Could not save.')
      return data
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not save.')
      return null
    } finally {
      setBusy(null)
    }
  }

  async function saveContext() {
    const data = await run('context', () => fetch(`/api/upwork-os/jobs/${jobId}/conversation`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        relationshipState: state,
        agreedRequirements: agreed.split('\n').map((line) => line.trim()).filter(Boolean),
        unresolvedQuestions: unresolved.split('\n').map((line) => line.trim()).filter(Boolean),
        promises: promises.split('\n').map((line) => line.trim()).filter(Boolean),
      }),
    }))
    if (data) setMessage('Conversation context saved. It survives reload.')
  }

  async function saveOutcome() {
    const data = await run('outcome', () => fetch(`/api/upwork-os/jobs/${jobId}/outcome`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        stage,
        agreedRate: rate === '' ? null : Number(rate),
        agreedScope: scope || null,
        revenueAgreed: revenueAgreed === '' ? null : Number(revenueAgreed),
        revenueCollected: revenueCollected === '' ? null : Number(revenueCollected),
        notes: notes || null,
      }),
    }))
    if (data) setMessage('Commercial outcome recorded. A contract is only won after the client confirms it.')
  }

  async function recordClientReply() {
    const data = await run('reply', () => fetch(`/api/upwork/jobs/${jobId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'CLIENT_REPLIED' }),
    }))
    if (data) {
      setStatus('CLIENT_REPLIED')
      setMessage('Client reply recorded. The canonical lifecycle now allows an interview.')
    }
  }

  async function markInterview() {
    const data = await run('interview', () => fetch(`/api/upwork/jobs/${jobId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'INTERVIEW' }),
    }))
    if (data) {
      setStatus('INTERVIEW')
      setMessage('Job moved to Interview. The canonical lifecycle and timestamps are updated.')
    }
  }

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-[10px] font-medium uppercase tracking-[0.18em] text-ops-stone">Upwork / Interview and closing</p>
          <h1 className="mt-1.5 text-[24px] font-medium leading-tight tracking-[-0.02em] text-ops-ink">{props.jobTitle}</h1>
          <p className="mt-1 text-[12px] text-ops-graphite">
            {props.profileName} · {status.toLowerCase().replace(/_/g, ' ')} · {prep.questions.length} prepared questions
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {status === 'APPLIED' ? (
            <button
              type="button"
              onClick={() => void recordClientReply()}
              disabled={busy != null}
              className="inline-flex items-center gap-1.5 rounded-full bg-ops-surface px-3.5 py-2 text-[12px] font-medium text-ops-ink ring-1 ring-ops-line transition-transform active:scale-[0.98] disabled:opacity-60"
            >
              <MessageSquare className="size-3.5" aria-hidden /> Record client reply
            </button>
          ) : null}
          {status === 'CLIENT_REPLIED' || status === 'INTERVIEW' ? (
            <button
              type="button"
              onClick={() => void markInterview()}
              disabled={busy != null || status === 'INTERVIEW'}
              className="inline-flex items-center gap-1.5 rounded-full bg-ops-ink px-3.5 py-2 text-[12px] font-medium text-ops-surface transition-transform active:scale-[0.98] disabled:opacity-60"
            >
              <Calendar className="size-3.5" aria-hidden /> {status === 'INTERVIEW' ? 'Interview recorded' : 'Mark interview'}
            </button>
          ) : null}
        </div>
      </header>

      {message ? (
        <div role="status" className="rounded-xl bg-ops-cobalt/5 px-4 py-3 text-[13px] text-ops-cobalt ring-1 ring-ops-cobalt/20">{message}</div>
      ) : null}

      <div className="grid gap-5 xl:grid-cols-12">
        <div className="space-y-5 xl:col-span-7">
          <section className="rounded-2xl bg-ops-surface p-1.5 ring-1 ring-ops-line">
            <div className="rounded-[calc(1rem-0.375rem)] bg-ops-surface-2 p-4">
              <h2 className="text-[13px] font-medium text-ops-ink">Interview preparation</h2>
              <p className="mt-1 text-[11px] text-ops-stone">Grounded in the client&apos;s own questions and approved proof. Gaps are named, never invented.</p>
              <ul className="mt-3 space-y-2.5">
                {prep.questions.map((item, index) => (
                  <li key={`${item.question}-${index}`} className="rounded-xl bg-ops-surface px-3.5 py-3 ring-1 ring-ops-line">
                    <p className="text-[12px] font-medium text-ops-ink">Q{index + 1}. {item.question}</p>
                    <p className="mt-1 text-[11px] text-ops-graphite">{item.why}</p>
                    {item.proofClaim ? (
                      <p className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-ops-success/10 px-2 py-0.5 text-[10px] text-ops-success ring-1 ring-ops-success/20">
                        <Check className="size-3" aria-hidden /> Proof: {item.proofClaim}
                      </p>
                    ) : null}
                  </li>
                ))}
              </ul>
              {prep.gaps.length > 0 && (
                <div className="mt-3 rounded-xl bg-ops-warning/5 px-3.5 py-3 ring-1 ring-ops-warning/20">
                  <p className="inline-flex items-center gap-1.5 text-[11px] font-medium text-ops-warning">
                    <ShieldAlert className="size-3.5" aria-hidden /> Prepare an honest answer — no approved proof covers: {prep.gaps.join(', ')}
                  </p>
                </div>
              )}
            </div>
          </section>

          <section className="rounded-2xl bg-ops-surface p-1.5 ring-1 ring-ops-line">
            <div className="rounded-[calc(1rem-0.375rem)] bg-ops-surface-2 p-4">
              <h2 className="text-[13px] font-medium text-ops-ink">Client requirements and logistics</h2>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <div>
                  <p className="text-[10px] font-medium uppercase tracking-[0.16em] text-ops-stone">Required skills</p>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {props.requiredSkills.length === 0 ? <span className="text-[12px] text-ops-graphite">None stated</span> : props.requiredSkills.map((skill) => (
                      <span key={skill} className="rounded-full bg-ops-surface px-2 py-0.5 text-[10px] text-ops-graphite ring-1 ring-ops-line">{skill}</span>
                    ))}
                  </div>
                </div>
                <div>
                  <p className="text-[10px] font-medium uppercase tracking-[0.16em] text-ops-stone">Logistics</p>
                  <ul className="mt-1.5 space-y-1 text-[12px] text-ops-graphite">
                    {prep.logistics.length === 0 ? <li>Not stated in the post</li> : prep.logistics.map((row) => <li key={row.label}>{row.label}: <span className="text-ops-ink">{row.value}</span></li>)}
                  </ul>
                </div>
              </div>
              {props.screeningQuestions.length > 0 && (
                <div className="mt-3 border-t border-ops-line pt-3">
                  <p className="text-[10px] font-medium uppercase tracking-[0.16em] text-ops-stone">Screening questions</p>
                  <ul className="mt-1.5 space-y-1 text-[12px] text-ops-graphite">
                    {props.screeningQuestions.map((question, index) => <li key={question}>Q{index + 1}. {question}</li>)}
                  </ul>
                </div>
              )}
              {props.applicationRequirements.length > 0 && (
                <div className="mt-3 border-t border-ops-line pt-3">
                  <p className="text-[10px] font-medium uppercase tracking-[0.16em] text-ops-stone">Client instructions</p>
                  <ul className="mt-1.5 space-y-1 text-[12px] text-ops-graphite">
                    {props.applicationRequirements.map((item) => <li key={item}>· {item}</li>)}
                  </ul>
                </div>
              )}
            </div>
          </section>

          {props.messages.length > 0 && (
            <section className="rounded-2xl bg-ops-surface p-1.5 ring-1 ring-ops-line">
              <div className="rounded-[calc(1rem-0.375rem)] bg-ops-surface-2 p-4">
                <h2 className="inline-flex items-center gap-1.5 text-[13px] font-medium text-ops-ink">
                  <MessageSquare className="size-3.5" aria-hidden /> Client messages
                </h2>
                <ul className="mt-3 space-y-2">
                  {props.messages.map((row) => (
                    <li key={row.id} className="rounded-xl bg-ops-surface px-3.5 py-3 ring-1 ring-ops-line">
                      <p className="text-[12px] text-ops-ink">{row.body ?? '—'}</p>
                      <p className="mt-1 text-[10px] text-ops-stone">{row.sentAt ? new Date(row.sentAt).toLocaleString() : ''}</p>
                    </li>
                  ))}
                </ul>
              </div>
            </section>
          )}
        </div>

        <div className="space-y-5 xl:col-span-5">
          <section className="rounded-2xl bg-ops-surface p-1.5 ring-1 ring-ops-line">
            <div className="rounded-[calc(1rem-0.375rem)] bg-ops-surface-2 p-4">
              <h2 className="inline-flex items-center gap-1.5 text-[13px] font-medium text-ops-ink">
                <Target className="size-3.5" aria-hidden /> Relationship state
              </h2>
              <label className="mt-3 block">
                <span className="text-[10px] font-medium uppercase tracking-[0.16em] text-ops-stone">State</span>
                <select
                  value={state}
                  onChange={(e) => setState(e.target.value)}
                  className="mt-1 w-full rounded-xl bg-ops-surface px-3 py-2 text-[12px] text-ops-ink ring-1 ring-ops-line focus:outline-none focus:ring-2 focus:ring-ops-cobalt"
                >
                  {STATES.map((option) => <option key={option.key} value={option.key}>{option.label}</option>)}
                </select>
              </label>
              <div className="mt-3 space-y-3">
                <TextArea label="Agreed requirements" value={agreed} onChange={setAgreed} placeholder="One per line" />
                <TextArea label="Unresolved questions" value={unresolved} onChange={setUnresolved} placeholder="One per line" />
                <TextArea label="Promises made" value={promises} onChange={setPromises} placeholder="One per line" />
              </div>
              <button
                type="button"
                onClick={() => void saveContext()}
                disabled={busy != null}
                className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-ops-ink px-3.5 py-2 text-[12px] font-medium text-ops-surface transition-transform active:scale-[0.98] disabled:opacity-60"
              >
                <Check className="size-3.5" aria-hidden /> Save context
              </button>
            </div>
          </section>

          <section className="rounded-2xl bg-ops-surface p-1.5 ring-1 ring-ops-line">
            <div className="rounded-[calc(1rem-0.375rem)] bg-ops-surface-2 p-4">
              <h2 className="inline-flex items-center gap-1.5 text-[13px] font-medium text-ops-ink">
                <CircleDollarSign className="size-3.5" aria-hidden /> Offer, negotiation and contract
              </h2>
              <p className="mt-1 text-[11px] text-ops-stone">Record only what the client actually agreed. Nothing here sends a message.</p>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <label className="block">
                  <span className="text-[10px] font-medium uppercase tracking-[0.16em] text-ops-stone">Stage</span>
                  <select
                    value={stage}
                    onChange={(e) => setStage(e.target.value)}
                    className="mt-1 w-full rounded-xl bg-ops-surface px-3 py-2 text-[12px] text-ops-ink ring-1 ring-ops-line focus:outline-none focus:ring-2 focus:ring-ops-cobalt"
                  >
                    {['offer', 'negotiation', 'won', 'lost'].map((option) => <option key={option} value={option}>{option}</option>)}
                  </select>
                </label>
                <label className="block">
                  <span className="text-[10px] font-medium uppercase tracking-[0.16em] text-ops-stone">Agreed rate</span>
                  <input
                    value={rate}
                    onChange={(e) => setRate(e.target.value)}
                    inputMode="decimal"
                    placeholder="e.g. 95"
                    className="mt-1 w-full rounded-xl bg-ops-surface px-3 py-2 text-[12px] text-ops-ink ring-1 ring-ops-line focus:outline-none focus:ring-2 focus:ring-ops-cobalt"
                  />
                </label>
              </div>
              <label className="mt-3 block">
                <span className="text-[10px] font-medium uppercase tracking-[0.16em] text-ops-stone">Agreed scope</span>
                <textarea
                  value={scope}
                  onChange={(e) => setScope(e.target.value)}
                  rows={2}
                  className="mt-1 w-full resize-y rounded-xl bg-ops-surface px-3 py-2 text-[12px] text-ops-ink ring-1 ring-ops-line focus:outline-none focus:ring-2 focus:ring-ops-cobalt"
                />
              </label>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <label className="block">
                  <span className="text-[10px] font-medium uppercase tracking-[0.16em] text-ops-stone">Revenue agreed</span>
                  <input
                    value={revenueAgreed}
                    onChange={(e) => setRevenueAgreed(e.target.value)}
                    inputMode="decimal"
                    className="mt-1 w-full rounded-xl bg-ops-surface px-3 py-2 text-[12px] text-ops-ink ring-1 ring-ops-line focus:outline-none focus:ring-2 focus:ring-ops-cobalt"
                  />
                </label>
                <label className="block">
                  <span className="text-[10px] font-medium uppercase tracking-[0.16em] text-ops-stone">Revenue collected</span>
                  <input
                    value={revenueCollected}
                    onChange={(e) => setRevenueCollected(e.target.value)}
                    inputMode="decimal"
                    className="mt-1 w-full rounded-xl bg-ops-surface px-3 py-2 text-[12px] text-ops-ink ring-1 ring-ops-line focus:outline-none focus:ring-2 focus:ring-ops-cobalt"
                  />
                </label>
              </div>
              <label className="mt-3 block">
                <span className="text-[10px] font-medium uppercase tracking-[0.16em] text-ops-stone">Notes</span>
                <textarea
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  rows={2}
                  className="mt-1 w-full resize-y rounded-xl bg-ops-surface px-3 py-2 text-[12px] text-ops-ink ring-1 ring-ops-line focus:outline-none focus:ring-2 focus:ring-2 focus:ring-ops-cobalt"
                />
              </label>
              <button
                type="button"
                onClick={() => void saveOutcome()}
                disabled={busy != null}
                className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-ops-ink px-3.5 py-2 text-[12px] font-medium text-ops-surface transition-transform active:scale-[0.98] disabled:opacity-60"
              >
                <ClipboardList className="size-3.5" aria-hidden /> Record outcome
              </button>
            </div>
          </section>

          <section className="rounded-2xl bg-ops-surface p-1.5 ring-1 ring-ops-line">
            <div className="rounded-[calc(1rem-0.375rem)] bg-ops-surface-2 p-4">
              <h2 className="text-[13px] font-medium text-ops-ink">Next step</h2>
              <p className="mt-1.5 text-[12px] leading-relaxed text-ops-graphite">
                {stage === 'won'
                  ? 'Hand off the agreed scope and revenue into Projects; never mark a contract won before the client confirms it.'
                  : stage === 'lost'
                    ? 'Record what you learned. A lost contract is evidence, not a rejection of the profile.'
                    : 'Confirm the scope, rate and start date in writing on Upwork before any work begins.'}
              </p>
              <a href={`/upwork/${jobId}`} className="mt-2 inline-flex items-center gap-1 text-[11px] text-ops-cobalt hover:underline">
                Open job workspace <ArrowRight className="size-3" aria-hidden />
              </a>
            </div>
          </section>
        </div>
      </div>
    </div>
  )
}

function TextArea({ label, value, onChange, placeholder }: { label: string; value: string; onChange: (next: string) => void; placeholder?: string }) {
  return (
    <label className="block">
      <span className="text-[10px] font-medium uppercase tracking-[0.16em] text-ops-stone">{label}</span>
      <textarea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        rows={3}
        placeholder={placeholder}
        className={cn('mt-1 w-full resize-y rounded-xl bg-ops-surface px-3 py-2 text-[12px] text-ops-ink ring-1 ring-ops-line focus:outline-none focus:ring-2 focus:ring-ops-cobalt')}
      />
    </label>
  )
}
