'use client'

import { useEffect, useState } from 'react'
import { Check, Lightbulb, Save, X } from 'lucide-react'
import { cn } from 'cn'

interface Finding {
  code: string
  category: string
  severity: 'recurring' | 'isolated'
  observedCount: number
  examples: string[]
  recommendation: string
  hypothesis: string
  learningCategory: string | null
}

interface Approach {
  approach: string
  applications: number
  replies: number
  interviews: number
  wins: number
  replyRate: number | null
  sampleAdequate: boolean
}

interface Recommendation {
  id: string
  code: string
  category: string
  severity: string
  observed_count: number
  hypothesis: string
  recommendation: string
  status: string
}

interface Report {
  applicationsConsidered: number
  confirmedSubmissions: number
  replies: number
  interviews: number
  wins: number
  connectsSpent: number
  findings: Finding[]
  approaches: Approach[]
  observations: string[]
  sampleLimited: boolean
}

export function LearningPanel() {
  const [report, setReport] = useState<Report | null>(null)
  const [recommendations, setRecommendations] = useState<Recommendation[]>([])
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  async function load() {
    try {
      const res = await fetch('/api/upwork-os/learning')
      if (!res.ok) return
      const data = await res.json()
      setReport(data.report)
      setRecommendations(data.recommendations ?? [])
    } catch {
      // Learning is advisory; a load failure must not block the page.
    }
  }

  useEffect(() => { void load() }, [])

  async function save() {
    if (busy) return
    setBusy(true)
    setMessage(null)
    try {
      const res = await fetch('/api/upwork-os/learning', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'save' }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? 'Could not save recommendations.')
      setMessage(`${data.saved} recommendation(s) saved for human review. Nothing was applied automatically.`)
      await load()
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not save recommendations.')
    } finally {
      setBusy(false)
    }
  }

  async function decide(id: string, decision: 'approved' | 'dismissed') {
    if (busy) return
    setBusy(true)
    setMessage(null)
    try {
      const res = await fetch(`/api/upwork-os/learning/${id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? 'Could not record the decision.')
      setRecommendations(data.recommendations ?? [])
      setMessage(decision === 'approved'
        ? 'Approved. A writing preference was recorded through the canonical learning authority; no profile fact changed.'
        : 'Dismissed. The recommendation was not applied.')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not record the decision.')
    } finally {
      setBusy(false)
    }
  }

  if (!report) return null

  return (
    <section className="rounded-2xl bg-ops-surface p-1.5 ring-1 ring-ops-line">
      <div className="rounded-[calc(1rem-0.375rem)] bg-ops-surface-2 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="inline-flex items-center gap-1.5 text-[13px] font-medium text-ops-ink">
              <Lightbulb className="size-3.5" aria-hidden /> Acquisition learning
            </h2>
            <p className="mt-1 text-[11px] text-ops-stone">
              {report.confirmedSubmissions} confirmed submission(s) · {report.replies} replies · {report.interviews} interviews · {report.wins} wins · {report.connectsSpent} Connects.
              Only confirmed submissions are analysed.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void save()}
            disabled={busy || report.findings.length === 0}
            className="inline-flex items-center gap-1.5 rounded-full bg-ops-ink px-3.5 py-2 text-[12px] font-medium text-ops-surface transition-transform active:scale-[0.98] disabled:opacity-60"
          >
            <Save className="size-3.5" aria-hidden /> Save recommendations
          </button>
        </div>

        {message ? <p role="status" className="mt-3 rounded-xl bg-ops-cobalt/5 px-3.5 py-2.5 text-[12px] text-ops-cobalt ring-1 ring-ops-cobalt/20">{message}</p> : null}

        {report.sampleLimited ? (
          <p className="mt-3 rounded-xl bg-ops-warning/5 px-3.5 py-2.5 text-[12px] text-ops-warning ring-1 ring-ops-warning/20">
            Fewer than 5 confirmed submissions — patterns are provisional and no approach comparison is reliable yet.
          </p>
        ) : null}

        {report.observations.length > 0 && (
          <ul className="mt-3 space-y-1.5">
            {report.observations.map((note) => (
              <li key={note} className="text-[12px] text-ops-graphite">· {note}</li>
            ))}
          </ul>
        )}

        {report.findings.length === 0 ? (
          <p className="mt-3 text-[12px] text-ops-graphite">No recurring proposal weaknesses detected in the confirmed submissions.</p>
        ) : (
          <ul className="mt-3 space-y-2">
            {report.findings.map((finding) => (
              <li key={finding.code} className="rounded-xl bg-ops-surface px-3.5 py-3 ring-1 ring-ops-line">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-medium ring-1', finding.severity === 'recurring' ? 'bg-ops-warning/10 text-ops-warning ring-ops-warning/20' : 'bg-ops-surface-2 text-ops-stone ring-ops-line')}>
                    {finding.severity}
                  </span>
                  <span className="text-[12px] font-medium text-ops-ink">{finding.category.replace(/_/g, ' ')}</span>
                  <span className="text-[11px] text-ops-stone">{finding.observedCount} application(s)</span>
                </div>
                <p className="mt-1.5 text-[12px] text-ops-ink">{finding.recommendation}</p>
                <p className="mt-0.5 text-[11px] text-ops-graphite">Hypothesis, not proven: {finding.hypothesis}</p>
                {finding.examples.length > 0 && <p className="mt-1 text-[11px] text-ops-stone">e.g. {finding.examples.slice(0, 2).join(' · ')}</p>}
              </li>
            ))}
          </ul>
        )}

        {report.approaches.length > 0 && (
          <div className="mt-4 border-t border-ops-line pt-3">
            <p className="text-[10px] font-medium uppercase tracking-[0.16em] text-ops-stone">Approach comparison</p>
            <ul className="mt-2 space-y-1.5">
              {report.approaches.map((row) => (
                <li key={row.approach} className="flex items-center justify-between gap-3 text-[12px]">
                  <span className="text-ops-graphite">{row.approach}</span>
                  <span className="tabular-nums text-ops-ink">
                    {row.applications} app · {row.replies} replies{row.sampleAdequate ? ` · ${row.replyRate}%` : ' · sample too small'}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {recommendations.length > 0 && (
          <div className="mt-4 border-t border-ops-line pt-3">
            <p className="text-[10px] font-medium uppercase tracking-[0.16em] text-ops-stone">Recommendations awaiting review</p>
            <ul className="mt-2 space-y-2">
              {recommendations.map((row) => (
                <li key={row.id} className="rounded-xl bg-ops-surface px-3.5 py-3 ring-1 ring-ops-line">
                  <p className="text-[12px] text-ops-ink">{row.recommendation}</p>
                  <p className="mt-0.5 text-[11px] text-ops-graphite">{row.hypothesis}</p>
                  {row.status === 'proposed' ? (
                    <div className="mt-2 flex gap-2">
                      <button type="button" onClick={() => void decide(row.id, 'approved')} disabled={busy} className="inline-flex items-center gap-1 rounded-full bg-ops-success/10 px-2.5 py-1 text-[11px] font-medium text-ops-success ring-1 ring-ops-success/20 hover:bg-ops-success/20 disabled:opacity-60">
                        <Check className="size-3" aria-hidden /> Approve
                      </button>
                      <button type="button" onClick={() => void decide(row.id, 'dismissed')} disabled={busy} className="inline-flex items-center gap-1 rounded-full bg-ops-surface-2 px-2.5 py-1 text-[11px] font-medium text-ops-ink ring-1 ring-ops-line hover:text-ops-danger disabled:opacity-60">
                        <X className="size-3" aria-hidden /> Dismiss
                      </button>
                    </div>
                  ) : (
                    <span className={cn('mt-2 inline-block rounded-full px-2 py-0.5 text-[10px] font-medium ring-1', row.status === 'approved' ? 'bg-ops-success/10 text-ops-success ring-ops-success/20' : 'bg-ops-surface-2 text-ops-stone ring-ops-line')}>
                      {row.status}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  )
}
