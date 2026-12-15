/**
 * Employee 360 — Performance.
 *
 * Daily and weekly executed activity, the personal target allocation, commercial
 * effectiveness (funnel / profile / source) and the underlying event timeline.
 * Every figure is the canonical performance contract; nothing is recomputed.
 */
import Link from 'next/link'
import { InlineError, TimelineTable } from '@/components/operations/ops-primitives'
import { OpsFilters } from '@/components/operations/ops-filters'
import { ProfileComparison } from '@/components/operations/performance-views'
import { ContributionHeatmap } from '@/components/performance/contribution-heatmap'
import {
  OpsBarRow,
  OpsMeter,
  OpsPanel,
  OpsPanelHeader,
  OpsRing,
  OpsStages,
} from '@/components/ops/kit'
import type { PerformanceData } from '@/lib/operations/performance'
import type { TimelineRow } from '@/lib/operations/activity'
import type { RepActivityResult } from '@/lib/performance/activity-model'
import { OPS_RANGES, opsHref, type OpsFilters as Filters } from '@/lib/operations/filters'

const RANGE_LABEL: Record<string, string> = {
  today: 'Today',
  '7d': 'Last 7 days',
  '30d': 'Last 30 days',
  custom: 'Selected range',
}

export function RepPerformance({
  repId,
  filters,
  today,
  window,
  timeline,
  heatmap,
  timezone,
  target,
}: {
  repId: string
  filters: Filters
  today: PerformanceData
  window: PerformanceData
  timeline: TimelineRow[] | null
  heatmap: RepActivityResult | null
  timezone: string
  target: { completedToday: number; totalTarget: number; targetPct: number; hasTarget: boolean } | null
}) {
  const base = `/team/${repId}`
  const href = (range: string, event: string | null) => opsHref(base, { tab: 'performance', range }, { event })
  const selected = filters.range
  const selectedTotals = selected === 'today' ? today.totals : window.totals
  const maxActivity = Math.max(1, selectedTotals.connections, selectedTotals.messages, selectedTotals.repliesSent, selectedTotals.applications, selectedTotals.meetings)

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <OpsFilters
          basePath={base}
          current={{ tab: 'performance', range: filters.range }}
          filters={[{ key: 'range', label: 'Date range', options: OPS_RANGES.map((r) => ({ value: r.value, label: r.label })) }]}
        />
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-3">
        <OpsPanel>
          <OpsPanelHeader
            eyebrow="Today"
            title="Daily completion"
            hint="Executed since the operating-day reset · drafts excluded"
          />
          <div className="mt-4 flex items-center gap-4">
            <OpsRing
              value={target?.hasTarget ? target.targetPct : 0}
              size={92}
              stroke={8}
              tone={target?.hasTarget ? (target.targetPct >= 100 ? 'success' : 'accent') : 'cobalt'}
              label={target?.hasTarget ? `${Math.round(target.targetPct)} percent of today's target` : 'No daily target'}
            >
              <span className="text-[19px] font-medium leading-none tabular-nums text-ops-ink">
                {target?.hasTarget ? `${Math.round(target.targetPct)}%` : '—'}
              </span>
            </OpsRing>
            <div className="min-w-0">
              <p className="text-[13px] font-medium tabular-nums text-ops-ink">
                {target?.hasTarget ? `${target.completedToday} / ${target.totalTarget}` : `${target?.completedToday ?? 0} recorded`}
              </p>
              <p className="mt-0.5 text-[12px] text-ops-stone">
                {target?.hasTarget ? 'Personal allocation today' : 'No target allocated; completion is not scored'}
              </p>
            </div>
          </div>
          <div className="mt-4">
            <OpsMeter
              value={target?.completedToday ?? 0}
              max={target?.hasTarget ? target.totalTarget : Math.max(1, target?.completedToday ?? 1)}
              tone={target?.hasTarget ? (target.completedToday >= target.totalTarget ? 'success' : 'accent') : 'cobalt'}
              label="Today's target progress"
            />
          </div>
        </OpsPanel>

        <OpsPanel className="lg:col-span-2">
          <OpsPanelHeader
            eyebrow={RANGE_LABEL[selected] ?? 'Selected range'}
            title="Executed activity"
            hint="Every canonical event the person sent or completed in this window"
          />
          <div className="mt-3 space-y-0.5">
            {[
              { label: 'Connections', value: selectedTotals.connections, event: 'CONNECTION_SENT' },
              { label: 'Messages', value: selectedTotals.messages, event: 'DM_SENT' },
              { label: 'Replies handled', value: selectedTotals.repliesSent, event: 'REPLY_SENT' },
              { label: 'Applications', value: selectedTotals.applications, event: 'UPWORK_APPLIED' },
              { label: 'Meetings', value: selectedTotals.meetings, event: 'MEETING_BOOKED' },
              { label: 'Tasks completed', value: selectedTotals.tasksCompleted, event: 'TASKS' },
            ].map((item) => (
              <OpsBarRow
                key={item.label}
                href={href(selected, item.event)}
                label={item.label}
                value={item.value}
                max={maxActivity}
                tone={item.value > 0 ? 'accent' : 'neutral'}
                valueLabel={item.value}
              />
            ))}
          </div>
        </OpsPanel>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <OpsPanel>
          <OpsPanelHeader
            eyebrow="Commercial"
            title="Outcomes in this window"
            hint="Furthest known stage per lead created in the window"
          />
          <div className="mt-3">
            <OpsStages
              label="Commercial outcomes"
              stages={[
                { label: 'Meetings', value: selectedTotals.meetings, tone: 'cobalt' },
                { label: 'Proposals', value: selectedTotals.proposals, tone: 'accent' },
                { label: 'Wins', value: selectedTotals.wins, tone: 'success' },
              ]}
            />
          </div>
        </OpsPanel>

        <OpsPanel>
          <OpsPanelHeader
            eyebrow="Allocation"
            title="Eligible target"
            hint="Personal allocation, distinct from the organization requirement"
          />
          {target ? (
            <div className="mt-3">
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-[12px] text-ops-stone">Completed / allocated</span>
                <span className="text-[14px] tabular-nums text-ops-ink">
                  {target.completedToday} / {target.hasTarget ? target.totalTarget : '—'}
                </span>
              </div>
              <OpsMeter
                className="mt-2"
                value={target.completedToday}
                max={target.hasTarget ? target.totalTarget : Math.max(1, target.completedToday)}
                tone={target.hasTarget ? (target.completedToday >= target.totalTarget ? 'success' : 'accent') : 'cobalt'}
                label="Personal allocation progress"
              />
              <p className="mt-2 text-[11px] text-ops-stone">
                {target.hasTarget
                  ? `${Math.max(0, target.totalTarget - target.completedToday)} remaining against the personal allocation.`
                  : 'No personal target allocated for this date. Completion is recorded, not scored.'}
              </p>
            </div>
          ) : (
            <p className="mt-3 text-[13px] text-ops-stone">No target data for this person.</p>
          )}
        </OpsPanel>
      </div>

      <OpsPanel>
        <OpsPanelHeader
          eyebrow="Profiles"
          title="By sending profile"
          hint="Which channel accounts produced the work in this window"
        />
        <div className="mt-3">
          <ProfileComparison rows={window.byProfile} rangeQuery={`tab=performance&range=${filters.range}`} basePath={base} />
        </div>
      </OpsPanel>

      {heatmap ? (
        <OpsPanel>
          <OpsPanelHeader
            eyebrow="Consistency"
            title="Daily executed activity"
            hint="Last 12 weeks · drafts and failures never count"
          />
          <div className="mt-3">
            <ContributionHeatmap daily={heatmap.daily} timezone={timezone} />
          </div>
        </OpsPanel>
      ) : null}

      <OpsPanel>
        <OpsPanelHeader
          eyebrow="Records"
          title="Underlying events"
          hint="The operational events behind these totals"
        />
        <div className="mt-3">
          {timeline === null ? (
            <InlineError>Activity could not be loaded.</InlineError>
          ) : (
            <TimelineTable rows={timeline} now={Date.now()} empty="No operational activity in this window." />
          )}
        </div>
      </OpsPanel>

      {window.truncated ? (
        <p className="text-[12px] text-ops-warning">
          This window hit the read limit; totals may be incomplete. Narrow the range.
        </p>
      ) : null}
      <Link href={`${base}?tab=work`} className="inline-flex text-[12px] font-medium text-ops-graphite hover:text-ops-ink">
        Open assigned work →
      </Link>
    </div>
  )
}