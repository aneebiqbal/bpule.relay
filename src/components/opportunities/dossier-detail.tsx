'use client'

import { useState, type ReactNode } from 'react'
import Link from 'next/link'
import { ArrowRight, Loader2, TriangleAlert } from 'lucide-react'
import { V4Chip, V4Empty, V4Error, V4Eyebrow, V4Panel, V4PanelHeader, type V4Tone } from '@/components/v4/primitives'
import type { OpportunityDossierRow } from '@/lib/opportunities/service'

const URGENCY_TONE: Record<string, V4Tone> = {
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
  UNKNOWN: 'Unknown',
  ESTIMATE: 'Estimate',
  VERIFIED: 'Verified',
}

function formatDate(value: string | null | undefined): string {
  if (!value) return '—'
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) return '—'
  return parsed.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}

function formatMoney(value: string | null, currency: string | null): string {
  if (value == null || value === '') return '—'
  const amount = Number(value)
  if (!Number.isFinite(amount)) return value
  return new Intl.NumberFormat(undefined, {
    style: 'currency',
    currency: currency && currency.length === 3 ? currency : 'USD',
    maximumFractionDigits: 0,
  }).format(amount)
}

function Section({
  eyebrow,
  title,
  children,
}: {
  eyebrow: string
  title: string
  children: ReactNode
}) {
  return (
    <V4Panel>
      <V4PanelHeader eyebrow={eyebrow} title={title} />
      <div className="mt-3">{children}</div>
    </V4Panel>
  )
}

export function DossierDetail({ dossier }: { dossier: OpportunityDossierRow }) {
  const [assigneeRepId, setAssigneeRepId] = useState('')
  const [state, setState] = useState<'idle' | 'loading' | 'done' | 'error'>(
    dossier.converted_lead_id ? 'done' : 'idle',
  )
  const [error, setError] = useState<string | null>(null)
  const [leadId, setLeadId] = useState<string | null>(dossier.converted_lead_id)

  async function convert() {
    setState('loading')
    setError(null)
    try {
      const response = await fetch(`/api/opportunities/${dossier.id}/convert`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ assigneeRepId: assigneeRepId.trim() || undefined }),
      })
      const payload = (await response.json()) as {
        lead?: { id?: string } | null
        reason?: string
        alreadyConverted?: boolean
      }
      if (!response.ok) throw new Error(payload.reason ?? `Request failed (${response.status})`)
      setLeadId(payload.lead?.id ?? dossier.converted_lead_id ?? null)
      setState('done')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not convert this opportunity.')
      setState('error')
    }
  }

  const evidence = dossier.evidence ?? []
  const decisionMakers = dossier.decision_makers ?? []
  const risks = dossier.risks ?? []
  const contradictions = dossier.contradictions ?? []
  const context = dossier.context ?? {}

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <V4Eyebrow>{dossier.source}{dossier.domain ? ` · ${dossier.domain}` : ''}</V4Eyebrow>
          <h1 className="mt-1 text-[24px] font-light leading-tight tracking-[-0.02em] text-ink">
            {dossier.company_name ?? 'Unknown company'}
          </h1>
          {dossier.title ? <p className="mt-1 text-[13px] text-graphite">{dossier.title}</p> : null}
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <V4Chip tone={URGENCY_TONE[dossier.urgency] ?? 'neutral'}>{dossier.urgency}</V4Chip>
            <V4Chip tone={FRESHNESS_TONE[dossier.freshness?.overall] ?? 'neutral'}>
              {dossier.freshness?.overall ?? 'STALE'} · {dossier.freshness?.evidenceMaxAgeDays ?? 0}d old
            </V4Chip>
            <V4Chip tone={BASIS_TONE[dossier.potential_value_basis] ?? 'neutral'}>
              {BASIS_LABEL[dossier.potential_value_basis] ?? 'Unknown'} value
            </V4Chip>
            <V4Chip tone="neutral">{dossier.confidence} confidence</V4Chip>
            <V4Chip tone={dossier.status === 'CONVERTED' ? 'success' : 'neutral'}>{dossier.status}</V4Chip>
          </div>
        </div>
      </div>

      {error ? <V4Error message={error} onRetry={() => void convert()} /> : null}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Section eyebrow="Recommended" title="Next action">
          <p className="text-[14px] leading-relaxed text-ink">{dossier.recommended_action ?? 'Research the account before deciding'}</p>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {dossier.signals?.slice(0, 6).map((signal, index) => (
              <V4Chip
                key={`${signal.topic}-${index}`}
                tone={signal.polarity === 'positive' ? 'success' : signal.polarity === 'negative' ? 'danger' : 'neutral'}
              >
                {signal.topic}
              </V4Chip>
            ))}
          </div>
        </Section>

        <Section eyebrow="Commercial" title="Value">
          <p className="text-[22px] font-medium tracking-tight text-ink">
            {formatMoney(dossier.potential_value, (context.currency as string) ?? null)}
          </p>
          <p className="mt-1 text-[12px] text-graphite">
            {BASIS_LABEL[dossier.potential_value_basis] ?? 'Unknown'} —{' '}
            {dossier.potential_value_basis === 'VERIFIED'
              ? 'stated by the source'
              : dossier.potential_value_basis === 'ESTIMATE'
                ? 'derived, not verified revenue'
                : 'no value evidence stored'}
          </p>
          <dl className="mt-3 grid grid-cols-2 gap-2 text-[12px]">
            <div className="rounded-lg bg-bone-raised px-3 py-2 ring-1 ring-line">
              <dt className="text-stone">Service fit</dt>
              <dd className="mt-0.5 font-medium text-ink">
                {dossier.service_fit?.level ?? 'Unscored'}
                {dossier.service_fit?.score != null ? ` · ${dossier.service_fit.score}/100` : ''}
              </dd>
            </div>
            <div className="rounded-lg bg-bone-raised px-3 py-2 ring-1 ring-line">
              <dt className="text-stone">Evidence</dt>
              <dd className="mt-0.5 font-medium text-ink">{evidence.length} stored</dd>
            </div>
          </dl>
        </Section>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Section eyebrow="Evidence" title="Source record">
          {evidence.length === 0 ? (
            <V4Empty title="No evidence stored" body="Every dossier field must be traceable to stored evidence." />
          ) : (
            <ul className="flex flex-col gap-2">
              {evidence.map((item, index) => (
                <li key={`${item.source}-${index}`} className="rounded-lg bg-bone-raised px-3 py-2 ring-1 ring-line">
                  <p className="text-[13px] leading-relaxed text-ink">{item.text}</p>
                  <p className="mt-1 text-[11px] text-stone">
                    {item.source} · {formatDate(item.observedAt)}
                    {item.topic ? ` · ${item.topic}` : ''}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </Section>

        <div className="flex flex-col gap-4">
          <Section eyebrow="People" title="Decision makers">
            {decisionMakers.length === 0 ? (
              <p className="text-[13px] text-graphite">No named decision maker.</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {decisionMakers.map((person, index) => (
                  <li key={`${person.name ?? 'person'}-${index}`} className="rounded-lg bg-bone-raised px-3 py-2 ring-1 ring-line">
                    <p className="text-[13px] font-medium text-ink">{person.name ?? 'Unknown'}</p>
                    {person.title ? <p className="text-[12px] text-graphite">{person.title}</p> : null}
                    {person.evidence ? <p className="mt-1 text-[11px] text-stone">{person.evidence}</p> : null}
                  </li>
                ))}
              </ul>
            )}
          </Section>

          <Section eyebrow="Risk" title="Risks">
            {risks.length === 0 ? (
              <p className="text-[13px] text-graphite">No risks recorded.</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {risks.map((risk, index) => (
                  <li key={`${risk.topic}-${index}`} className="flex items-start gap-2 rounded-lg bg-bone-raised px-3 py-2 ring-1 ring-line">
                    <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-status-warning" aria-hidden />
                    <div>
                      <p className="text-[13px] text-ink">{risk.detail}</p>
                      <p className="text-[11px] text-stone">{risk.topic} · {risk.severity}</p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </div>
      </div>

      <Section eyebrow="Contradictions" title="Opposing evidence">
        {contradictions.length === 0 ? (
          <p className="text-[13px] text-graphite">No opposing evidence on the same topic.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {contradictions.map((item, index) => (
              <li key={`${item.topic}-${index}`} className="rounded-lg bg-status-warning/5 px-3 py-2 ring-1 ring-status-warning/20">
                <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-status-warning">{item.topic}</p>
                <p className="mt-1 text-[13px] text-ink">{item.detail}</p>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section eyebrow="Convert" title="Convert to assigned lead">
        {state === 'done' && leadId ? (
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-[13px] text-status-success">Converted. The lead is on the board.</p>
            <Link
              href={`/leads/${leadId}`}
              className="inline-flex items-center gap-1.5 rounded-full bg-ink px-3 py-1.5 text-[12px] font-medium text-bone transition-colors hover:bg-cobalt-ink"
            >
              Open lead
              <ArrowRight className="size-3.5" aria-hidden />
            </Link>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <label className="flex flex-col gap-1 text-[12px] text-graphite">
              Assignee rep id (optional)
              <input
                value={assigneeRepId}
                onChange={(event) => setAssigneeRepId(event.target.value)}
                placeholder="Defaults to you"
                className="rounded-lg bg-bone-raised px-3 py-2 text-[13px] text-ink ring-1 ring-line focus:outline-none focus:ring-2 focus:ring-cobalt"
              />
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void convert()}
                disabled={state === 'loading'}
                className="inline-flex items-center gap-1.5 rounded-full bg-ink px-3 py-1.5 text-[12px] font-medium text-bone transition-colors hover:bg-cobalt-ink disabled:opacity-50"
              >
                {state === 'loading' ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <ArrowRight className="size-3.5" aria-hidden />}
                Convert to lead
              </button>
              <p className="text-[11px] text-stone">Conversion is idempotent — running it twice will not create a second lead.</p>
            </div>
          </div>
        )}
      </Section>
    </div>
  )
}
