/**
 * Employee 360 — Performance.
 *
 * Daily and weekly executed activity, the personal target allocation, commercial
 * effectiveness (funnel / profile / source) and the underlying event timeline.
 * Every figure is the canonical performance contract; nothing is recomputed.
 */
import Link from 'next/link'
import { InlineError, MetricStrip, Section, TimelineTable } from '@/components/operations/ops-primitives'
import { OpsFilters } from '@/components/operations/ops-filters'
import { FunnelTable, ProfileComparison, metricsToStrip } from '@/components/operations/performance-views'
import { ContributionHeatmap } from '@/components/performance/contribution-heatmap'
import type { PerformanceData } from '@/lib/operations/performance'
import type { TimelineRow } from '@/lib/operations/activity'
import type { RepActivityResult } from '@/lib/performance/activity-model'
import { OPS_RANGES, opsHref, type OpsFilters as Filters } from '@/lib/operations/filters'

export function RepPerformance({
  repId,
  filters,
  today,
  week,
  window,
  timeline,
  heatmap,
  timezone,
  target,
}: {
  repId: string
  filters: Filters
  today: PerformanceData
  week: PerformanceData
  window: PerformanceData
  timeline: TimelineRow[] | null
  heatmap: RepActivityResult | null
  timezone: string
  target: { completedToday: number; totalTarget: number; targetPct: number } | null
}) {
  const base = `/team/${repId}`
  const href = (range: string, event: string | null) => opsHref(base, { tab: 'performance', range }, { event })
  return (
    <div className="space-y-5">
      <OpsFilters
        basePath={base}
        current={{ tab: 'performance', range: filters.range }}
        filters={[{ key: 'range', label: 'Date range', options: OPS_RANGES.map((r) => ({ value: r.value, label: r.label })) }]}
      />

      <Section title="Today" description="Executed since the operating-day reset. Drafts are not counted.">
        <MetricStrip metrics={metricsToStrip(today.totals, (event) => href('today', event))} />
      </Section>

      <Section title="Last 7 days" description="Rolling week across every channel this person operates.">
        <MetricStrip metrics={metricsToStrip(week.totals, (event) => href('7d', event))} />
      </Section>

      <Section title="Eligible target" description="Personal allocation for the selected business date — distinct from the organization requirement.">
        {target ? (
          <div className="rounded-xl border border-line bg-bone p-3">
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-[12px] text-graphite">Personal allocation</span>
              <span className="text-[14px] tabular-nums text-ink">
                {target.completedToday} / {target.totalTarget || '—'}
                {target.totalTarget ? <span className="ml-2 text-[12px] text-stone">{Math.round(target.targetPct)}%</span> : null}
              </span>
            </div>
            {target.totalTarget ? (
              <div
                className="mt-2 h-1.5 rounded-full bg-bone-raised"
                role="progressbar"
                aria-label="Personal target progress"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.min(100, Math.round(target.targetPct))}
              >
                <div className="h-1.5 rounded-full bg-orange/70" style={{ width: `${Math.min(100, Math.round(target.targetPct))}%` }} />
              </div>
            ) : (
              <p className="mt-2 text-[12px] text-stone">No personal target allocated for this date.</p>
            )}
          </div>
        ) : (
          <p className="text-[13px] text-stone">No target data for this person.</p>
        )}
      </Section>

      <Section title="Commercial effectiveness" description="Furthest known stage per lead created in the selected window.">
        <FunnelTable steps={window.funnel} />
      </Section>

      <Section title="By sending profile" description="Which identities produced the work in this window.">
        <ProfileComparison rows={window.byProfile} rangeQuery={`tab=performance&range=${filters.range}`} basePath={base} />
      </Section>

      {heatmap ? (
        <Section title="Consistency" description="Daily executed activity, last 12 weeks. Drafts and failures never count.">
          <ContributionHeatmap daily={heatmap.daily} timezone={timezone} />
        </Section>
      ) : null}

      <Section title="Underlying records" description="The operational events behind these totals.">
        {timeline === null ? (
          <InlineError>Activity could not be loaded.</InlineError>
        ) : (
          <TimelineTable rows={timeline} now={Date.now()} empty="No operational activity in this window." />
        )}
      </Section>

      {window.truncated ? (
        <p className="text-[12px] text-status-warning">
          This window hit the read limit; totals may be incomplete. Narrow the range.
        </p>
      ) : null}
      <Link href={`${base}?tab=work`} className="inline-flex text-[12px] font-medium text-graphite hover:text-ink">
        Open assigned work →
      </Link>
    </div>
  )
}
