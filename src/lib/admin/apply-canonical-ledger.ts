/**
 * Apply the canonical accountability ledger to a Team Live payload.
 *
 * `loadTeamLive` derives activity (messages, leads, extractions) in memory, but
 * target/completion must come from `getOrganizationDailySummary` — the one
 * authority Work Setup reads. Without this override the two surfaces disagreed
 * (production: Ahmad 92 on Team vs 179 in Work Setup).
 *
 * Pure and separately tested so the alignment cannot regress.
 */
import { activityLabel, type TeamLivePayload } from '@/lib/admin/team-live'
import type { AccountabilityLedger } from '@/lib/execution/accountability'

export function applyCanonicalLedger(
  live: TeamLivePayload,
  ledger: AccountabilityLedger | null,
): TeamLivePayload {
  if (!ledger) return live

  const laneByIdentityActivity = new Map(
    ledger.rows.map((lane) => [`${lane.identityId}:${lane.activityType}`, lane]),
  )
  const goalsByRep = new Map<string, TeamLivePayload['people'][number]['goals']>()
  for (const rep of ledger.reps) {
    const list: TeamLivePayload['people'][number]['goals'] = []
    for (const lane of rep.lanes) {
      const canonical = laneByIdentityActivity.get(`${lane.identityId}:${lane.activityType}`)
      list.push({
        activityType: lane.activityType,
        label: activityLabel(lane.activityType),
        target: lane.targetCount,
        completed: lane.completed,
        remaining: Math.max(0, lane.personal - lane.completed),
        identityId: lane.identityId,
        status: null,
        shared: canonical?.shared ?? false,
        allocation: lane.allocation,
        personal: lane.personal,
      })
    }
    goalsByRep.set(rep.repId, list)
  }
  const summaryByRep = new Map(ledger.reps.map((rep) => [rep.repId, rep]))

  const people = live.people.map((person) => {
    const summary = summaryByRep.get(person.repId)
    const totalTarget = summary?.assigned ?? 0
    const totalCompleted = summary?.completed ?? 0
    return {
      ...person,
      goals: goalsByRep.get(person.repId) ?? [],
      totalTarget,
      totalCompleted,
      totalRemaining: Math.max(0, totalTarget - totalCompleted),
      sharedTarget: summary?.sharedTarget ?? 0,
    }
  })
  return { ...live, people }
}
