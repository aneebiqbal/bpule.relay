/**
 * Period-aware execution matrix — personal assigned vs credited per rep × day.
 * Reuses the same personal-target rules as getOrganizationDailySummary
 * (lanePersonalTarget) so the matrix never invents a second accounting.
 */

import type { DbClient } from '@/lib/db/types'
import { isOrgWorkingDay } from '@/lib/org-clock'
import type { OperatingPolicy } from '@/lib/org-clock/policy'
import { isPlanEffectiveOn } from '@/lib/targets/load-plan-progress'
import { lanePersonalTarget } from '@/lib/execution/accountability'
import {
  buildDayMatrixCell,
  type DayMatrixRow,
  type DayMatrixSummary,
  summarizeMatrix,
} from '@/lib/reporting/day-matrix'
import { periodDays, type ReportingPeriod } from '@/lib/reporting/period'
import { aggregatePeriodDays, type PeriodDayPopulation, type PeriodTotals } from '@/lib/reporting/period-totals'

interface PlanRow {
  id: string
  revenue_identity_id: string
  activity_type: string
  target_count: number
  targetable: boolean
  effective_from: string
  effective_until: string | null
  active: boolean
}

interface SeatRow {
  profile_id: string
  rep_id: string
  role: string
}

interface AllocationRow {
  plan_id: string
  rep_id: string
  target_count: number
}

interface IdentityRow {
  id: string
  profile_id: string | null
}

interface CreditRow {
  revenue_identity_id: string
  activity_type: string
  rep_id: string
  target_date: string
  completed_count: number
}

function isMissingRelation(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false
  if (error.code === '42P01') return true
  return /does not exist|schema cache/i.test(String(error.message ?? ''))
}

export interface ExecutionMatrixResult {
  days: string[]
  rows: DayMatrixRow[]
  summary: DayMatrixSummary
  /** Org-level credited vs personal-assigned per day (for trend). */
  trend: Array<{ date: string; allocated: number; credited: number; missing: boolean }>
  /**
   * Selected-period totals (sum of daily populations). Multi-day presets such as
   * last_7 report seven-day aggregates — not the final day alone.
   */
  periodTotals: PeriodTotals & { from: string; to: string }
  /** Single-day snapshot for period.to — labelled separately when the window is multi-day. */
  focusDay: {
    businessDate: string
    tracked: number
    requirement: number
    assigned: number
    unallocated: number
    completed: number
    remaining: number
  }
  /** @deprecated Use periodTotals. Kept as an alias during V7.1 migration. */
  focus: PeriodTotals & { businessDate: string; from: string; to: string }
}

export async function loadExecutionMatrix(
  client: DbClient,
  input: {
    orgId: string
    period: ReportingPeriod
    policy: OperatingPolicy
  },
): Promise<ExecutionMatrixResult> {
  const days = periodDays(input.period)
  const emptyDay = {
    businessDate: input.period.to,
    tracked: 0,
    requirement: 0,
    assigned: 0,
    unallocated: 0,
    completed: 0,
    remaining: 0,
  }
  const emptyPeriod = {
    ...aggregatePeriodDays([]),
    from: input.period.from,
    to: input.period.to,
    businessDate: input.period.to,
  }
  if (days.length === 0) {
    return {
      days,
      rows: [],
      summary: summarizeMatrix([]),
      trend: [],
      periodTotals: emptyPeriod,
      focusDay: emptyDay,
      focus: emptyPeriod,
    }
  }

  const [plansRes, seatsRes, allocationsRes, creditsRes, identitiesRes, repsRes] = await Promise.all([
    client
      .from('daily_target_plans')
      .select('id, revenue_identity_id, activity_type, target_count, targetable, effective_from, effective_until, active')
      .eq('organization_id', input.orgId)
      .eq('active', true)
      .limit(2000),
    client
      .from('profile_coverage')
      .select('profile_id, rep_id, role')
      .eq('organization_id', input.orgId)
      .eq('active', true)
      .in('role', ['PRIMARY', 'OPERATOR'])
      .limit(2000),
    client
      .from('daily_plan_allocations')
      .select('plan_id, rep_id, target_count')
      .eq('organization_id', input.orgId)
      .eq('active', true)
      .limit(2000),
    client
      .from('daily_accountability')
      .select('revenue_identity_id, activity_type, rep_id, target_date, completed_count')
      .eq('organization_id', input.orgId)
      .gte('target_date', days[0])
      .lte('target_date', days[days.length - 1])
      .limit(20_000),
    client
      .from('revenue_identities')
      .select('id, profile_id')
      .eq('organization_id', input.orgId)
      .limit(2000),
    client.from('reps').select('id, name').eq('organization_id', input.orgId).limit(500),
  ])

  if (plansRes.error) throw plansRes.error
  if (seatsRes.error) throw seatsRes.error
  if (allocationsRes.error && !isMissingRelation(allocationsRes.error)) throw allocationsRes.error
  if (creditsRes.error) throw creditsRes.error
  if (identitiesRes.error) throw identitiesRes.error
  if (repsRes.error) throw repsRes.error

  const plans = (plansRes.data ?? []) as PlanRow[]
  const identities = (identitiesRes.data ?? []) as IdentityRow[]
  const identityById = new Map(identities.map((row) => [row.id, row]))

  const seatsByProfile = new Map<string, string[]>()
  for (const seat of (seatsRes.data ?? []) as SeatRow[]) {
    const list = seatsByProfile.get(seat.profile_id) ?? []
    if (!list.includes(seat.rep_id)) list.push(seat.rep_id)
    seatsByProfile.set(seat.profile_id, list)
  }

  const allocationsByPlan = new Map<string, Array<{ repId: string; targetCount: number }>>()
  for (const row of (allocationsRes.data ?? []) as AllocationRow[]) {
    const list = allocationsByPlan.get(row.plan_id) ?? []
    const existing = list.find((entry) => entry.repId === row.rep_id)
    if (existing) existing.targetCount += row.target_count
    else list.push({ repId: row.rep_id, targetCount: row.target_count })
    allocationsByPlan.set(row.plan_id, list)
  }

  // credit key: `${date}|${identity}|${activity}|${repId}`
  const creditByKey = new Map<string, number>()
  const datesWithCredit = new Set<string>()
  for (const row of (creditsRes.data ?? []) as CreditRow[]) {
    const date = String(row.target_date).slice(0, 10)
    datesWithCredit.add(date)
    const key = `${date}|${row.revenue_identity_id}|${row.activity_type}|${row.rep_id}`
    creditByKey.set(key, (creditByKey.get(key) ?? 0) + (row.completed_count ?? 0))
  }

  const repNameById = new Map(
    ((repsRes.data ?? []) as Array<{ id: string; name: string }>).map((row) => [row.id, row.name]),
  )

  // Per day × rep accumulators
  const assignedByDayRep = new Map<string, number>()
  const creditedByDayRep = new Map<string, number>()
  const repsSeen = new Set<string>()
  const trend: ExecutionMatrixResult['trend'] = []
  const dayPopulations: PeriodDayPopulation[] = []
  let focusDay = { ...emptyDay }

  for (const date of days) {
    const effectivePlans = plans.filter((plan) =>
      isPlanEffectiveOn(
        { effectiveFrom: plan.effective_from, effectiveUntil: plan.effective_until, active: plan.active },
        date,
      ),
    )

    let dayTracked = 0
    let dayRequirement = 0
    let dayAssigned = 0
    let dayCompleted = 0
    const countedLanes = new Set<string>()
    const creditedThisDay = new Set<string>()

    for (const plan of effectivePlans) {
      const identity = identityById.get(plan.revenue_identity_id)
      const profileId = identity?.profile_id ?? null
      const seats = profileId ? (seatsByProfile.get(profileId) ?? []) : []
      const allocations = allocationsByPlan.get(plan.id) ?? []
      const lane = { targetCount: plan.target_count, seats, allocations }
      dayTracked += plan.target_count
      if (plan.targetable) dayRequirement += plan.target_count

      for (const repId of seats) {
        repsSeen.add(repId)
        const personal = lanePersonalTarget(lane, repId)
        const creditKey = `${date}|${plan.revenue_identity_id}|${plan.activity_type}|${repId}`
        const contribution = creditByKey.get(creditKey) ?? 0
        const arKey = `${date}|${repId}`
        assignedByDayRep.set(arKey, (assignedByDayRep.get(arKey) ?? 0) + personal)
        if (!creditedThisDay.has(creditKey)) {
          creditedThisDay.add(creditKey)
          creditedByDayRep.set(arKey, (creditedByDayRep.get(arKey) ?? 0) + contribution)
        }
        dayAssigned += personal
      }

      // Org completed: each identity+activity lane once (same as ledger contributions).
      const laneKey = `${plan.revenue_identity_id}:${plan.activity_type}`
      if (!countedLanes.has(laneKey)) {
        countedLanes.add(laneKey)
        let laneCompleted = 0
        const prefix = `${date}|${plan.revenue_identity_id}|${plan.activity_type}|`
        for (const [key, count] of creditByKey) {
          if (!key.startsWith(prefix)) continue
          laneCompleted += count
          const repId = key.slice(prefix.length)
          if (!creditedThisDay.has(key)) {
            creditedThisDay.add(key)
            repsSeen.add(repId)
            creditedByDayRep.set(`${date}|${repId}`, (creditedByDayRep.get(`${date}|${repId}`) ?? 0) + count)
          }
        }
        dayCompleted += laneCompleted
      }
    }

    const missing = effectivePlans.length === 0 && !datesWithCredit.has(date)
    const dayUnallocated = Math.max(0, dayTracked - dayAssigned)
    trend.push({
      date,
      allocated: dayAssigned,
      credited: dayCompleted,
      missing,
    })
    dayPopulations.push({
      tracked: dayTracked,
      requirement: dayRequirement,
      assigned: dayAssigned,
      unallocated: dayUnallocated,
      completed: dayCompleted,
      isWorkingDay: isOrgWorkingDay(input.policy, date),
      missing,
    })

    if (date === input.period.to) {
      focusDay = {
        businessDate: date,
        tracked: dayTracked,
        requirement: dayRequirement,
        assigned: dayAssigned,
        unallocated: dayUnallocated,
        completed: dayCompleted,
        remaining: Math.max(0, dayAssigned - dayCompleted),
      }
    }
  }

  const periodTotals = {
    ...aggregatePeriodDays(dayPopulations),
    from: input.period.from,
    to: input.period.to,
  }

  // Include every org rep so the matrix is stable even with zero work.
  for (const repId of repNameById.keys()) repsSeen.add(repId)

  const rows: DayMatrixRow[] = [...repsSeen]
    .map((repId) => {
      const cells = days.map((date) => {
        const key = `${date}|${repId}`
        const credited = creditedByDayRep.get(key) ?? 0
        const allocated = assignedByDayRep.get(key) ?? 0
        const hasPlan = plans.some((plan) =>
          isPlanEffectiveOn(
            { effectiveFrom: plan.effective_from, effectiveUntil: plan.effective_until, active: plan.active },
            date,
          ),
        )
        const missing = !hasPlan && !datesWithCredit.has(date) && credited === 0 && allocated === 0
        return buildDayMatrixCell({
          date,
          credited,
          allocated,
          isWorkingDay: isOrgWorkingDay(input.policy, date),
          missing,
        })
      })
      return {
        repId,
        repName: repNameById.get(repId) ?? 'Unknown',
        cells,
        totalCredited: cells.reduce((sum, cell) => sum + cell.credited, 0),
        totalAllocated: cells.reduce((sum, cell) => sum + cell.allocated, 0),
      }
    })
    .filter((row) => row.totalCredited > 0 || row.totalAllocated > 0 || repNameById.has(row.repId))
    .sort((a, b) => b.totalCredited - a.totalCredited || a.repName.localeCompare(b.repName))

  return {
    days,
    rows,
    summary: summarizeMatrix(rows),
    trend,
    periodTotals,
    focusDay,
    focus: { ...periodTotals, businessDate: input.period.to },
  }
}
