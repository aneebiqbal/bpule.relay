import Link from 'next/link'
import { OpsChip, OpsEmpty, OpsPanel, OpsPanelHeader } from '@/components/ops/kit'
import { ChannelBadge } from '@/components/ui/channel-badge'
import type { RepEligibleLanes, RepEligibleLane } from '@/lib/targets/rep-eligible-lanes'

/**
 * Actual versus eligible — every lane that applies to the rep, grouped by
 * professional identity → channel → activity requirement.
 *
 * The lane set is whatever the canonical plan and the rep's execution scope
 * produce; there is no hardcoded metric list, so a valid Email, LinkedIn,
 * Upwork or future activity can never be omitted. Assigned quantity is the
 * personal expectation (`lanePersonalTarget`), never the lane total for a shared
 * plan.
 */

const ALLOCATION_LABEL: Record<RepEligibleLane['allocationType'], string> = {
  allocated: 'Allocated',
  shared: 'Shared',
  solo: 'Solo',
  unseated: 'Unseated',
}

const ALLOCATION_TONE: Record<RepEligibleLane['allocationType'], 'accent' | 'cobalt' | 'neutral'> = {
  allocated: 'accent',
  shared: 'cobalt',
  solo: 'neutral',
  unseated: 'neutral',
}

function effectivePeriod(lane: RepEligibleLane): string {
  const from = lane.effectiveFrom ?? '—'
  const to = lane.effectiveUntil ?? 'open'
  return `${from} → ${to}`
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-lg bg-ops-surface px-3 py-2 ring-1 ring-ops-line">
      <p className="text-[16px] font-medium tabular-nums text-ops-ink">{value}</p>
      <p className="text-[10px] text-ops-stone">{label}</p>
    </div>
  )
}

function LaneRow({ lane, repId }: { lane: RepEligibleLane; repId: string }) {
  // The rep-scoped activity report is the canonical record list behind the
  // lane; Profile 360 shows the same lane's ledger events in context.
  const reportHref = `/reports/activity?range=today&rep=${encodeURIComponent(repId)}`
  return (
    <li className="border-t border-ops-line/70 pt-2.5 first:border-t-0 first:pt-0">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="text-[13px] font-medium text-ops-ink">{lane.label}</span>
        <OpsChip tone={ALLOCATION_TONE[lane.allocationType]}>{ALLOCATION_LABEL[lane.allocationType]}</OpsChip>
        {!lane.targetable && <OpsChip tone="neutral">Tracked</OpsChip>}
        <span className="ml-auto text-[12px] tabular-nums text-ops-graphite">
          <span className="font-medium text-ops-ink">{lane.completed}</span>
          <span> / {lane.assigned}</span>
          <span className="ml-1.5 text-ops-stone">· {lane.remaining} remaining</span>
          {lane.overCompleted > 0 && (
            <span className="ml-1.5 text-ops-success">· +{lane.overCompleted} over</span>
          )}
        </span>
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-ops-stone">
        <span>
          Effective {effectivePeriod(lane)}
          {lane.requirement !== lane.assigned ? ` · requirement ${lane.requirement}` : ''}
        </span>
        {lane.overrideReason && <span>· {lane.overrideReason}</span>}
        {lane.sourceEventIds.length > 0 && <span>· {lane.sourceEventIds.length} records</span>}
        {reportHref && (
          <Link href={reportHref} className="font-medium text-ops-accent-ink underline-offset-2 hover:underline">
            Inspect the records →
          </Link>
        )}
        {lane.profileId && (
          <Link
            href={`/team/profiles/${lane.profileId}`}
            className="font-medium text-ops-accent-ink underline-offset-2 hover:underline"
          >
            Profile →
          </Link>
        )}
      </div>
    </li>
  )
}

export function EligibleLanes({
  data,
  repId,
  channelLabels,
}: {
  data: RepEligibleLanes
  repId: string
  channelLabels?: Record<string, string>
}) {
  const hasLanes = data.identities.some((identity) => identity.lanes.length > 0)
  return (
    <OpsPanel>
      <OpsPanelHeader
        eyebrow="Targets"
        title="Actual versus eligible"
        hint={`Every eligible requirement for ${data.businessDate} · executed events only`}
      />
      {!hasLanes ? (
        <div className="mt-3">
          <OpsEmpty
            title="No eligible requirements"
            body="No plan lane applies to you on this date, so nothing here is scored against a goal."
          />
        </div>
      ) : (
        <>
          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Stat label="Assigned" value={data.totalAssigned} />
            <Stat label="Completed" value={data.totalCompleted} />
            <Stat label="Remaining" value={data.totalRemaining} />
            <Stat label="Over-completed" value={data.totalOverCompleted} />
          </div>
          <div className="mt-4 space-y-3">
            {data.identities.map((identity) => (
              <section
                key={identity.identityId}
                className="rounded-xl bg-ops-surface p-3 ring-1 ring-ops-line"
              >
                <header className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <div className="min-w-0">
                    <p className="truncate text-[13px] font-medium text-ops-ink">{identity.identityName}</p>
                    <p className="text-[11px] text-ops-stone">
                      {identity.personName} · {identity.assigned} assigned · {identity.completed} completed ·{' '}
                      {identity.remaining} remaining
                    </p>
                  </div>
                  <span className="ml-auto">
                    <ChannelBadge
                      channel={identity.channel}
                      label={identity.channelId ? channelLabels?.[identity.channelId] : undefined}
                    />
                  </span>
                </header>
                <ul className="mt-2.5 space-y-2.5">
                  {identity.lanes.map((lane) => (
                    <LaneRow
                      key={`${lane.identityId}:${lane.activityType}`}
                      lane={lane}
                      repId={repId}
                    />
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </>
      )}
    </OpsPanel>
  )
}
