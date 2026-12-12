'use client'

/**
 * Executive brief — the daily management workspace.
 *
 * Every tile links to the source records it counts. Revenue is never
 * estimated silently: actual revenue reads "Not tracked" and the pipeline
 * figure is labelled with its basis. No AI is called; the API aggregates
 * stored rows deterministically.
 */
import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { AlertTriangle, Briefcase, CircleDollarSign, TrendingUp, Users } from 'lucide-react'
import { cn } from 'cn'
import { PageHeader } from '@/components/ui/page-header'
import { EmptyNote, Initials, Meter, Pill, Panel, StatTile, type Tone } from '@/components/dashboard/kit'
import type { ExecutiveBrief, Urgency } from '@/lib/executive/brief'
import type { ExecutiveEffectiveness } from '@/lib/executive/effectiveness'

const DAY_OPTIONS = [
  { value: 7, label: '7 days' },
  { value: 30, label: '30 days' },
  { value: 90, label: '90 days' },
]

const URGENCY_TONE: Record<Urgency, Tone> = {
  critical: 'danger',
  high: 'warning',
  normal: 'cobalt',
  low: 'neutral',
}

const DECISION_TONE: Record<string, Tone> = {
  OVERDUE_TASKS: 'danger',
  TASK_UNASSIGNED: 'danger',
  TASK_BLOCKED_ADMIN: 'warning',
  TRANSFER_REQUEST: 'warning',
  TRAINING_COACHING: 'cobalt',
  QUALIFIED_UPWORK: 'cobalt',
  QUALIFIED_LEAD: 'cobalt',
  SCORING_FEEDBACK: 'neutral',
  RESEARCH_RUN: 'warning',
}

const pct = (value: number | null): string => (value === null ? '—' : `${value}%`)
const money = (value: number): string => `$${Math.round(value).toLocaleString()}`

export function ExecutiveBriefView() {
  const [data, setData] = useState<ExecutiveBrief | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [days, setDays] = useState(30)
  const [generating, setGenerating] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

  const fetchBrief = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/executive/brief?days=${days}`, { credentials: 'include' })
      if (!res.ok) {
        throw new Error(res.status === 403 ? 'You do not have access to the executive brief.' : 'The executive brief could not load.')
      }
      setData(await res.json())
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load')
    } finally {
      setLoading(false)
    }
  }, [days])

  const generate = useCallback(async () => {
    setGenerating(true)
    setNotice(null)
    try {
      const res = await fetch(`/api/executive/brief/generate?days=${days}`, { method: 'POST', credentials: 'include' })
      if (!res.ok) throw new Error(res.status === 403 ? 'You do not have access.' : 'The brief could not be generated.')
      setNotice('Stored for today.')
      await fetchBrief()
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Generation failed.')
    } finally {
      setGenerating(false)
    }
  }, [days, fetchBrief])

  useEffect(() => {
    void fetchBrief()
  }, [fetchBrief])

  const unavailable = data ? Object.entries(data.health).filter(([, value]) => value !== 'ok').map(([key]) => key) : []

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Admin · Intelligence"
        title="Executive brief"
        description="Revenue, pipeline, team workload and decisions from stored records. Every figure links to its source."
        action={
          <div className="flex items-center gap-2">
            <div role="group" aria-label="Time window" className="inline-flex rounded-lg border border-line bg-bone p-0.5">
              {DAY_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={days === option.value}
                  onClick={() => setDays(option.value)}
                  className={cn(
                    'rounded-md px-3 py-1 text-[12px] font-medium transition-colors',
                    days === option.value ? 'bg-bone-raised text-ink shadow-sm' : 'text-stone hover:text-ink',
                  )}
                >
                  {option.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={generate}
              disabled={generating}
              className="inline-flex h-8 items-center rounded-lg border border-line bg-bone px-3 text-[13px] font-medium text-ink transition-colors hover:bg-bone-raised disabled:opacity-50"
            >
              {generating ? 'Generating…' : 'Generate today'}
            </button>
            {notice ? <span className="text-xs text-graphite">{notice}</span> : null}
          </div>
        }
      />

      {unavailable.length > 0 && (
        <div role="alert" className="flex items-start gap-2 rounded-xl border border-status-warning/30 bg-status-warning/5 px-4 py-3 text-[12px] text-graphite">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-status-warning" aria-hidden="true" />
          <span>Some metrics could not be read: {unavailable.join(', ')}. The figures below exclude them.</span>
        </div>
      )}

      {loading && !data ? (
        <BriefSkeleton />
      ) : error ? (
        <EmptyNote className="rounded-xl border border-dashed border-line">{error}</EmptyNote>
      ) : data ? (
        <div className={cn('space-y-6 transition-opacity', loading && 'opacity-60')}>
          <RevenueSection brief={data} />
          <EffectivenessSection brief={data} />
          <OpportunitiesSection brief={data} />
          <FunnelSection brief={data} />
          <TeamSection brief={data} />
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <SourcesSection brief={data} />
            <UpworkSection brief={data} />
          </div>
          <TrainingSection brief={data} />
          <DecisionsSection brief={data} />
        </div>
      ) : null}
    </div>
  )
}

function RevenueSection({ brief }: { brief: ExecutiveBrief }) {
  const r = brief.revenue
  return (
    <section aria-label="Revenue" className="space-y-3">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        <StatTile label="Won" value={r.wonCount} href={r.wonHref} tone="success" icon={<TrendingUp className="size-3.5" />} sub="Closed in window" />
        <StatTile label="Lost" value={r.lostCount} href={r.lostHref} tone="neutral" sub="Closed in window" />
        <StatTile label="Win rate" value={pct(r.winRatePct)} href={r.wonHref} sub={`${r.wonCount} won · ${r.lostCount} lost`} />
        <StatTile
          label="Revenue"
          value={r.actualRevenue === 'NOT_TRACKED' ? 'Not tracked' : money(r.actualRevenue)}
          icon={<CircleDollarSign className="size-3.5" />}
          tone={r.actualRevenue === 'NOT_TRACKED' ? 'neutral' : 'success'}
          sub={r.actualRevenue === 'NOT_TRACKED' ? 'No collected revenue recorded' : (r.actualRevenueLabel ?? 'Collected revenue')}
        />
        <StatTile
          label="Pipeline estimate"
          value={r.pipelineEstimatedValue === null ? 'Unknown' : money(r.pipelineEstimatedValue)}
          href={r.pipelineHref}
          tone={r.pipelineBasis === 'ESTIMATE' ? 'cobalt' : 'neutral'}
          sub={r.pipelineBasis === 'ESTIMATE' ? 'Estimate · Upwork budgets' : 'Unknown basis'}
        />
      </div>
      <Panel title="Revenue unknowns" subtitle="Why actual revenue is not reported">
        <ul className="space-y-1.5">
          {r.unknownReasons.map((reason) => (
            <li key={reason} className="flex items-start gap-2 text-[12px] text-graphite">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-status-warning" aria-hidden="true" />
              {reason}
            </li>
          ))}
        </ul>
      </Panel>
      {brief.commercial && brief.commercial.basis !== 'NOT_TRACKED' ? (
        <Panel title="Commercial outcomes" subtitle="Agreed contract value versus collected revenue, by acquisition source">
          <div className="flex flex-wrap gap-6 px-4 py-3">
            <div>
              <p className="text-[10px] font-medium uppercase tracking-[0.14em] text-stone">Contract value</p>
              <p className="text-[15px] font-medium text-ink">
                {money(brief.commercial.contractValue)} <span className="text-xs text-stone">{brief.commercial.currency ?? ''}</span>
              </p>
            </div>
            <div>
              <p className="text-[10px] font-medium uppercase tracking-[0.14em] text-stone">Collected</p>
              <p className="text-[15px] font-medium text-status-success">{money(brief.commercial.collectedValue)}</p>
            </div>
            <div>
              <p className="text-[10px] font-medium uppercase tracking-[0.14em] text-stone">Won</p>
              <p className="text-[15px] font-medium text-ink">{brief.commercial.wonCount}</p>
            </div>
          </div>
          {brief.commercial.bySource.length > 0 ? (
            <ul className="divide-y divide-line/70 border-t border-line/70">
              {brief.commercial.bySource.map((row) => (
                <li key={row.source} className="flex items-center justify-between gap-3 px-4 py-2 text-[13px]">
                  <span className="text-graphite">{row.source}</span>
                  <span className="text-ink">
                    {money(row.contractValue)} · {money(row.collectedValue)} collected
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
        </Panel>
      ) : null}
    </section>
  )
}

function OpportunitiesSection({ brief }: { brief: ExecutiveBrief }) {
  const o = brief.qualifiedOpportunities
  const urgencySummary = (Object.keys(o.byUrgency) as Urgency[])
    .filter((key) => o.byUrgency[key] > 0)
    .map((key) => `${o.byUrgency[key]} ${key}`)
    .join(' · ')
  return (
    <section aria-label="Qualified opportunities" className="space-y-3">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        <StatTile label="Qualified open" value={o.count} href={o.href} tone="cobalt" icon={<Briefcase className="size-3.5" />} sub={urgencySummary || 'Upwork opportunities'} />
        <StatTile label="Critical" value={o.byUrgency.critical} href={o.href} tone="danger" />
        <StatTile label="High" value={o.byUrgency.high} href={o.href} tone="warning" />
        <StatTile label="Normal" value={o.byUrgency.normal} href={o.href} tone="cobalt" />
        <StatTile label="Low" value={o.byUrgency.low} href={o.href} />
      </div>
      <Panel title="Top qualified opportunities" subtitle="Highest stored score first" flush>
        {o.top.length === 0 ? (
          <EmptyNote>No qualified open Upwork opportunities.</EmptyNote>
        ) : (
          <ul className="divide-y divide-line/70">
            {o.top.map((job) => (
              <li key={job.id}>
                <Link href={job.href} className="flex items-center gap-3 px-4 py-2.5 hover:bg-bone sm:px-5">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-medium text-ink">{job.title}</p>
                    <p className="truncate text-[11px] text-stone">{job.company}</p>
                  </div>
                  <Pill tone={URGENCY_TONE[job.urgency]}>{job.urgency}</Pill>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </section>
  )
}

function EffectivenessSection({ brief }: { brief: ExecutiveBrief }) {
  const e = brief.effectiveness
  const p = e.progression
  const moneyOrTracked = (value: number | 'NOT_TRACKED'): string =>
    value === 'NOT_TRACKED' ? 'Not tracked' : money(value)
  const countOrTracked = (value: number | 'NOT_TRACKED'): string =>
    value === 'NOT_TRACKED' ? 'Not tracked' : String(value)

  return (
    <section aria-label="Operational effectiveness" className="space-y-3">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        <StatTile
          label="Open actionable"
          value={e.openActionable.count}
          href={e.openActionable.hrefs.upwork}
          tone="cobalt"
          icon={<Briefcase className="size-3.5" />}
          sub={`${e.openActionable.upworkJobs} Upwork · ${e.openActionable.dossiers} dossiers · ${e.openActionable.qualifiedLeads} leads`}
        />
        <StatTile
          label="Overdue commitments"
          value={e.commitments.overdue}
          href={e.commitments.href}
          tone={e.commitments.overdue > 0 ? 'danger' : 'success'}
          sub={e.commitments.basis === 'RECORDED' ? 'Past due or at risk' : 'Not tracked'}
        />
        <StatTile
          label="Progressed in window"
          value={countOrTracked(p.opportunitiesProgressed)}
          href={p.hrefs.progressed}
          sub="Reached qualified or later"
        />
        <StatTile label="Meetings scheduled" value={countOrTracked(p.meetingsScheduled)} href={p.hrefs.meetings} sub="Booked, not completed" />
        <StatTile label="Meetings completed" value={countOrTracked(p.meetingsCompleted)} sub="No tracking authority" />
        <StatTile label="Proposals" value={countOrTracked(p.proposals)} href={p.hrefs.proposals} sub="Recorded proposal stage" />
        <StatTile label="Won contracts" value={countOrTracked(p.wonContracts)} href={p.hrefs.won} tone="success" sub="client_contracts" />
        <StatTile label="Agreed value" value={moneyOrTracked(p.agreedValue)} sub="Recorded, not revenue" />
        <StatTile label="Collected revenue" value={moneyOrTracked(p.collectedRevenue)} tone="success" sub="Money received" />
        <StatTile
          label="Cost per qualified"
          value={e.cost.costPerQualified === 'NOT_TRACKED' ? 'Not tracked' : money(e.cost.costPerQualified)}
          href={e.cost.href}
          tone={e.cost.basis === 'PARTIAL_ESTIMATE' ? 'warning' : 'cobalt'}
          sub={e.cost.basis === 'NOT_TRACKED' ? 'Not tracked' : `${e.cost.basis === 'ESTIMATE' ? 'Estimate' : 'Partial estimate'} · ${e.cost.totalCost.toFixed(2)} spend`}
        />
        <StatTile
          label="Draft corrections"
          value={e.communication.draftCorrections}
          href="/manager/feedback"
          sub={e.communication.draftCorrectionRate === null ? 'No reviewed drafts' : `${(e.communication.draftCorrectionRate * 100).toFixed(2)}% of ${e.communication.reviewedDrafts} reviewed`}
        />
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <ProgressionPanel effectiveness={e} />
        <CommitmentsPanel effectiveness={e} />
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <CommunicationPanel effectiveness={e} />
        <MissingTrackingPanel effectiveness={e} />
      </div>
    </section>
  )
}

function ProgressionPanel({ effectiveness }: { effectiveness: ExecutiveEffectiveness }) {
  const p = effectiveness.progression
  return (
    <Panel title="Where commercial progression fails" subtitle="Recorded-stage drop-offs, largest first" flush>
      {p.failurePoints.length === 0 ? (
        <EmptyNote>{p.qualifiedOpportunities === 'NOT_TRACKED' ? 'Commercial progression is not tracked.' : 'No recorded stage drop-off.'}</EmptyNote>
      ) : (
        <ul className="divide-y divide-line/70">
          {p.failurePoints.map((point) => (
            <li key={`${point.from}-${point.to}`} className="px-4 py-2.5 sm:px-5">
              <p className="text-[13px] font-medium text-ink">
                {point.from} → {point.to}: <span className="text-status-danger">{point.count}</span>
              </p>
              <p className="mt-0.5 text-[11px] text-stone">{point.note}</p>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  )
}

function CommitmentsPanel({ effectiveness }: { effectiveness: ExecutiveEffectiveness }) {
  const c = effectiveness.commitments
  return (
    <Panel title="Overdue commercial commitments" subtitle="Daily targets past due or flagged at risk" flush>
      {c.rows.length === 0 ? (
        <EmptyNote>{c.basis === 'RECORDED' ? 'No overdue commitments in the records read.' : 'Commitments are not tracked.'}</EmptyNote>
      ) : (
        <ul className="divide-y divide-line/70">
          {c.rows.map((row) => (
            <li key={`${row.repId}-${row.activityType}-${row.targetDate}`}>
              <Link href={row.href} className="flex items-center gap-3 px-4 py-2.5 hover:bg-bone sm:px-5">
                <Initials name={row.repName} size="sm" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] font-medium text-ink">{row.repName}</p>
                  <p className="truncate text-[11px] text-stone">{row.activityType} · due {row.targetDate}</p>
                </div>
                <Pill tone="danger">{row.shortfall} short</Pill>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  )
}

function CommunicationPanel({ effectiveness }: { effectiveness: ExecutiveEffectiveness }) {
  const c = effectiveness.communication
  return (
    <Panel title="Communication weaknesses and coaching" subtitle="Recurring weak-message reasons and coaching follow-through" flush>
      <div className="px-4 py-3 text-[12px] text-graphite sm:px-5">
        <span className="font-medium text-ink">{c.coaching.completed}</span> of <span className="font-medium text-ink">{c.coaching.tasks}</span> coaching tasks
        completed{c.coaching.completionRate !== null ? ` (${Math.round(c.coaching.completionRate * 100)}%)` : ''}.
        <Link href={c.coaching.href} className="ml-1 text-cobalt-ink hover:underline">Open training</Link>
      </div>
      {c.recurring.length === 0 ? (
        <EmptyNote>{c.basis === 'RECORDED' ? 'No recurring weak-message reason recorded.' : 'Communication feedback is not tracked.'}</EmptyNote>
      ) : (
        <ul className="divide-y divide-line/70 border-t border-line/70">
          {c.recurring.map((row) => (
            <li key={row.reason}>
              <Link href={row.href} className="flex items-center gap-3 px-4 py-2.5 hover:bg-bone sm:px-5">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] font-medium text-ink">{row.reason}</p>
                  <p className="text-[11px] text-stone">Raised {row.count} times · review in Feedback</p>
                </div>
                <Pill tone="warning">{row.count}×</Pill>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  )
}

function MissingTrackingPanel({ effectiveness }: { effectiveness: ExecutiveEffectiveness }) {
  return (
    <Panel title="Missing tracking" subtitle="Metrics with no authority in this window" flush>
      {effectiveness.missingTracking.length === 0 ? (
        <EmptyNote>Every effectiveness metric has a recorded authority.</EmptyNote>
      ) : (
        <ul className="divide-y divide-line/70">
          {effectiveness.missingTracking.map((key) => (
            <li key={key} className="flex items-center gap-2 px-4 py-2 text-[12px] text-graphite sm:px-5">
              <AlertTriangle className="size-3.5 shrink-0 text-status-warning" aria-hidden="true" />
              <span className="font-mono text-[11px]">{key}</span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  )
}

function FunnelSection({ brief }: { brief: ExecutiveBrief }) {
  const f = brief.funnel
  const steps = [
    { key: 'extracted' as const, label: 'Extracted', value: f.extracted, tone: 'neutral' as Tone },
    { key: 'qualified' as const, label: 'Qualified', value: f.qualified, tone: 'cobalt' as Tone },
    { key: 'contacted' as const, label: 'Contacted', value: f.contacted, tone: 'cobalt' as Tone },
    { key: 'replied' as const, label: 'Replied', value: f.replied, tone: 'cobalt' as Tone },
    { key: 'won' as const, label: 'Won', value: f.won, tone: 'success' as Tone },
    { key: 'lost' as const, label: 'Lost', value: f.lost, tone: 'neutral' as Tone },
  ]
  const max = Math.max(...steps.map((step) => step.value), 1)
  return (
    <Panel title="Funnel" subtitle="Leads created in the window, at their furthest stored state">
      {steps.every((step) => step.value === 0) ? (
        <EmptyNote>No leads created in this window.</EmptyNote>
      ) : (
        <ol className="space-y-2">
          {steps.map((step) => (
            <li key={step.key}>
              <Link href={f.hrefs[step.key]} className="group grid grid-cols-[88px_1fr_44px] items-center gap-2 text-[12px]">
                <span className="truncate text-graphite group-hover:text-ink">{step.label}</span>
                <Meter value={step.value} max={max} tone={step.tone} label={step.label} />
                <span className="text-right font-medium tabular-nums text-ink">{step.value}</span>
              </Link>
            </li>
          ))}
        </ol>
      )}
    </Panel>
  )
}

function TeamSection({ brief }: { brief: ExecutiveBrief }) {
  return (
    <Panel title="Team workload and blockers" subtitle="Open assigned work and training gaps" flush>
      {brief.team.length === 0 ? (
        <EmptyNote>No reps in this organization.</EmptyNote>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-[12px]">
            <thead>
              <tr className="border-b border-line text-right text-[10px] uppercase tracking-[0.1em] text-stone">
                <th scope="col" className="px-4 py-2 text-left font-medium sm:px-5">Rep</th>
                <th scope="col" className="px-2 py-2 font-medium">Open</th>
                <th scope="col" className="px-2 py-2 font-medium">Overdue</th>
                <th scope="col" className="px-2 py-2 font-medium">Weak days</th>
                <th scope="col" className="px-4 py-2 text-left font-medium sm:px-5">Blockers</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line/60 text-right tabular-nums text-graphite">
              {brief.team.map((rep) => (
                <tr key={rep.repId} className="hover:bg-bone/60">
                  <th scope="row" className="px-4 py-2.5 text-left font-normal sm:px-5">
                    <Link href={rep.href} className="flex items-center gap-2 hover:underline">
                      <Initials name={rep.name} size="sm" />
                      <span className="truncate text-[13px] text-ink">{rep.name}</span>
                    </Link>
                  </th>
                  <td className="px-2 py-2.5">{rep.openTasks}</td>
                  <td className={cn('px-2 py-2.5', rep.overdue > 0 && 'font-medium text-status-danger')}>{rep.overdue}</td>
                  <td className={cn('px-2 py-2.5', rep.weakTrainingDays > 0 && 'text-status-warning')}>{rep.weakTrainingDays}</td>
                  <td className="px-4 py-2.5 text-left text-[11px] sm:px-5">
                    {rep.blockers.length === 0 ? <span className="text-stone">—</span> : rep.blockers.join(' · ')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  )
}

function SourcesSection({ brief }: { brief: ExecutiveBrief }) {
  return (
    <Panel title="Source effectiveness" subtitle="Leads created in the window by source" flush>
      {brief.sources.length === 0 ? (
        <EmptyNote>No sources recorded.</EmptyNote>
      ) : (
        <div className="overflow-x-auto">
        <table className="w-full min-w-[520px] text-[12px]">
          <thead>
            <tr className="border-b border-line text-right text-[10px] uppercase tracking-[0.1em] text-stone">
              <th scope="col" className="px-4 py-2 text-left font-medium sm:px-5">Source</th>
              <th scope="col" className="px-2 py-2 font-medium">Leads</th>
              <th scope="col" className="px-2 py-2 font-medium">Qualified</th>
              <th scope="col" className="px-2 py-2 font-medium">Contacted</th>
              <th scope="col" className="px-2 py-2 font-medium">Replies</th>
              <th scope="col" className="px-4 py-2 font-medium sm:px-5">Win rate</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line/60 text-right tabular-nums text-graphite">
            {brief.sources.map((row) => (
              <tr key={row.source}>
                <th scope="row" className="px-4 py-2 text-left font-normal sm:px-5">
                  <Link href={row.href} className="text-[13px] text-ink hover:underline">{row.label}</Link>
                </th>
                <td className="px-2 py-2">{row.extracted}</td>
                <td className="px-2 py-2">{row.qualified}</td>
                <td className="px-2 py-2">{row.contacted}</td>
                <td className="px-2 py-2">{row.replies}</td>
                <td className="px-4 py-2 font-medium text-ink sm:px-5">{pct(row.winRatePct)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      )}
    </Panel>
  )
}

function UpworkSection({ brief }: { brief: ExecutiveBrief }) {
  const u = brief.upwork
  return (
    <section aria-label="Upwork" className="space-y-3">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        <StatTile label="Connects spent" value={u.spendConnects} href={u.href} icon={<CircleDollarSign className="size-3.5" />} sub="Applications in window" />
        <StatTile label="Applied" value={u.outcomes.applied} href={u.href} tone="cobalt" />
        <StatTile label="Interviews" value={u.outcomes.interview} href={u.href} tone="cobalt" />
        <StatTile label="Won" value={u.outcomes.won} href={u.href} tone="success" />
        <StatTile label="Jobs saved" value={u.jobsSaved} href={u.href} icon={<Briefcase className="size-3.5" />} sub="Awaiting action" />
      </div>
      {u.outcomes.lost > 0 && (
        <p className="text-[12px] text-graphite">{u.outcomes.lost} Upwork application(s) closed as lost in this window.</p>
      )}
    </section>
  )
}

function TrainingSection({ brief }: { brief: ExecutiveBrief }) {
  const t = brief.training
  const known = t.readyPcts.filter((row) => row.pct !== null)
  const average = known.length > 0 ? Math.round(known.reduce((sum, row) => sum + (row.pct ?? 0), 0) / known.length) : null
  return (
    <section aria-label="Training" className="space-y-3">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        <StatTile label="Reps" value={t.totalReps} href={t.href} icon={<Users className="size-3.5" />} sub="Onboarding program" />
        <StatTile label="Average readiness" value={pct(average)} href={t.href} tone={average !== null && average >= 60 ? 'cobalt' : 'orange'} sub="Passed exercises" />
        <StatTile label="Needing work" value={t.weakest.length} href={t.href} tone={t.weakest.length > 0 ? 'warning' : 'success'} sub="Below 100% readiness" />
      </div>
      <Panel title="Weakest training readiness" subtitle="Lowest readiness first" flush>
        {t.weakest.length === 0 ? (
          <EmptyNote>Every rep has passed the program.</EmptyNote>
        ) : (
          <ul className="divide-y divide-line/70">
            {t.weakest.map((row) => (
              <li key={row.repId} className="flex items-center gap-3 px-4 py-2.5 sm:px-5">
                <Initials name={row.name} size="sm" />
                <div className="min-w-0 flex-1">
                  <Link href={row.href} className="text-[13px] font-medium text-ink hover:underline">{row.name}</Link>
                  <p className="text-[11px] text-stone">{row.weakDays} weak day(s)</p>
                </div>
                <Pill tone={row.pct !== null && row.pct < 40 ? 'warning' : 'cobalt'}>{pct(row.pct)}</Pill>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </section>
  )
}

function DecisionsSection({ brief }: { brief: ExecutiveBrief }) {
  return (
    <Panel title="Decisions needing attention" subtitle="Derived from overdue work, blockers, training and qualified pipeline" flush>
      {brief.decisionsNeeded.length === 0 ? (
        <EmptyNote>Nothing needs a management decision right now.</EmptyNote>
      ) : (
        <ul className="divide-y divide-line/70">
          {brief.decisionsNeeded.map((item, index) => (
            <li key={`${item.kind}-${item.subject}-${index}`}>
              <Link href={item.href} className="flex items-start gap-3 px-4 py-3 hover:bg-bone sm:px-5">
                <Pill tone={DECISION_TONE[item.kind] ?? 'neutral'}>{item.kind.replace(/_/g, ' ').toLowerCase()}</Pill>
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-medium text-ink">{item.subject}</p>
                  <p className="text-[12px] text-graphite">{item.reason}</p>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  )
}

function BriefSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading executive brief">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        {[0, 1, 2, 3, 4].map((i) => <div key={i} className="h-[92px] animate-pulse rounded-xl border border-line bg-bone-raised" />)}
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="h-[280px] animate-pulse rounded-xl border border-line bg-bone-raised" />
        <div className="h-[280px] animate-pulse rounded-xl border border-line bg-bone-raised" />
      </div>
      <div className="h-[220px] animate-pulse rounded-xl border border-line bg-bone-raised" />
    </div>
  )
}
