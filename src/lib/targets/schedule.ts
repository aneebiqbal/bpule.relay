/**
 * Channel target schedule math (V15).
 *
 * The canonical plan is effective-dated (`daily_target_plans.effective_from` /
 * `effective_until` / `active`), and history lives in `daily_accountability`.
 * This module is the ONE pure resolver that answers: "what is the requirement
 * for this channel lane on this business date?" It layers working-day
 * schedules, pauses and one-day exceptions on top of that plan WITHOUT creating
 * a second target store — an override is a dated intent, never a second
 * requirement, and it never rewrites a completed day.
 *
 * Pure module: explicit dates and policy, no clock. Tests need no database.
 */
import {
  addDays,
  isOrgWorkingDay,
  weekdayOfDate,
  type OperatingPolicy,
} from '@/lib/org-clock'

/** One effective-dated plan lane, as stored on `daily_target_plans`. */
export interface ScheduledTargetLane {
  activityType: string
  targetCount: number
  targetable: boolean
  effectiveFrom: string
  effectiveUntil: string | null
  active: boolean
}

/**
 * A dated override. `targetCount: null` is a PAUSE (no expectation that day);
 * a number is a one-day exception. An override never changes the base plan.
 */
export interface TargetOverride {
  activityType: string
  /** 'YYYY-MM-DD' business date. */
  date: string
  targetCount: number | null
  reason?: string
}

export type LaneScheduleState = 'plan' | 'override' | 'paused' | 'inactive' | 'none'

export interface ResolvedTargetLane {
  activityType: string
  /** Null when the lane is paused, inactive or absent on this date. */
  targetCount: number | null
  targetable: boolean
  state: LaneScheduleState
  effectiveFrom: string | null
  effectiveUntil: string | null
  reason: string | null
}

export interface ScheduleDayResolution {
  date: string
  workingDay: boolean
  lanes: ResolvedTargetLane[]
  /** Sum of targetable lanes with a non-null target. */
  requirement: number
}

export function compareDates(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

/** The canonical applicability rule, shared with the plan loader. */
export function isLaneEffectiveOn(
  row: { effectiveFrom: string; effectiveUntil: string | null; active: boolean },
  day: string,
): boolean {
  if (!row.active) return false
  if (row.effectiveFrom > day) return false
  return row.effectiveUntil == null || row.effectiveUntil >= day
}

/** Open-ended rows sort after any closed row; ISO dates compare lexicographically. */
function endRank(row: ScheduledTargetLane): string {
  return row.effectiveUntil == null ? '9999-12-31' : row.effectiveUntil
}

/** The base lane effective on `day`: the latest effective_from wins. */
export function baseLaneForDate(
  lanes: readonly ScheduledTargetLane[],
  activityType: string,
  day: string,
): ScheduledTargetLane | null {
  let best: ScheduledTargetLane | null = null
  for (const lane of lanes) {
    if (lane.activityType !== activityType) continue
    if (!isLaneEffectiveOn(lane, day)) continue
    if (!best) {
      best = lane
      continue
    }
    const byStart = compareDates(lane.effectiveFrom, best.effectiveFrom)
    if (byStart > 0 || (byStart === 0 && endRank(lane) > endRank(best))) best = lane
  }
  return best
}

export function findOverride(
  overrides: readonly TargetOverride[],
  activityType: string,
  date: string,
): TargetOverride | null {
  return overrides.find((row) => row.activityType === activityType && row.date === date) ?? null
}

/**
 * Resolve one lane on one date. Precedence: a dated override (pause or
 * exception) beats the effective plan; an inactive plan lane is no target.
 */
export function resolveLaneSchedule(input: {
  lanes: readonly ScheduledTargetLane[]
  activityType: string
  date: string
  overrides?: readonly TargetOverride[]
}): ResolvedTargetLane {
  const base = baseLaneForDate(input.lanes, input.activityType, input.date)
  const override = input.overrides
    ? findOverride(input.overrides, input.activityType, input.date)
    : null

  if (override) {
    return {
      activityType: input.activityType,
      targetCount: override.targetCount,
      targetable: base?.targetable ?? true,
      state: override.targetCount == null ? 'paused' : 'override',
      effectiveFrom: override.targetCount == null ? base?.effectiveFrom ?? null : override.date,
      effectiveUntil: override.targetCount == null ? base?.effectiveUntil ?? null : override.date,
      reason: override.reason ?? null,
    }
  }

  if (!base) {
    return {
      activityType: input.activityType,
      targetCount: null,
      targetable: true,
      state: 'none',
      effectiveFrom: null,
      effectiveUntil: null,
      reason: null,
    }
  }

  return {
    activityType: input.activityType,
    targetCount: base.active ? base.targetCount : null,
    targetable: base.targetable,
    state: base.active ? 'plan' : 'inactive',
    effectiveFrom: base.effectiveFrom,
    effectiveUntil: base.effectiveUntil,
    reason: null,
  }
}

export function isWorkingDay(day: string, policy?: OperatingPolicy | null): boolean {
  if (policy) return isOrgWorkingDay(policy, day)
  const weekday = weekdayOfDate(day)
  return weekday >= 1 && weekday <= 5
}

/** Resolve every lane on one date. Activity types come from the plan AND overrides. */
export function resolveScheduleDay(input: {
  lanes: readonly ScheduledTargetLane[]
  date: string
  overrides?: readonly TargetOverride[]
  policy?: OperatingPolicy | null
}): ScheduleDayResolution {
  const activityTypes = [
    ...new Set([
      ...input.lanes.map((lane) => lane.activityType),
      ...(input.overrides ?? []).map((row) => row.activityType),
    ]),
  ].sort()

  const resolved = activityTypes.map((activityType) =>
    resolveLaneSchedule({
      lanes: input.lanes,
      activityType,
      date: input.date,
      overrides: input.overrides,
    }),
  )

  return {
    date: input.date,
    workingDay: isWorkingDay(input.date, input.policy),
    lanes: resolved,
    requirement: resolved.reduce(
      (sum, lane) => sum + (lane.targetable && lane.targetCount != null ? lane.targetCount : 0),
      0,
    ),
  }
}

/** The next `count` calendar dates from `start`, inclusive. */
export function buildScheduleWindow(start: string, count: number): string[] {
  const days: string[] = []
  for (let offset = 0; offset < count; offset += 1) days.push(addDays(start, offset))
  return days
}

export function resolveSchedule(input: {
  lanes: readonly ScheduledTargetLane[]
  start: string
  count: number
  overrides?: readonly TargetOverride[]
  policy?: OperatingPolicy | null
}): ScheduleDayResolution[] {
  return buildScheduleWindow(input.start, input.count).map((date) =>
    resolveScheduleDay({
      lanes: input.lanes,
      date,
      overrides: input.overrides,
      policy: input.policy,
    }),
  )
}

/** Next working date strictly after `day`. */
export function nextWorkingDay(day: string, policy?: OperatingPolicy | null): string {
  for (let offset = 1; offset <= 30; offset += 1) {
    const candidate = addDays(day, offset)
    if (isWorkingDay(candidate, policy)) return candidate
  }
  return addDays(day, 1)
}

/** Every working date in [from, until], inclusive. */
export function workingDatesBetween(
  from: string,
  until: string,
  policy?: OperatingPolicy | null,
): string[] {
  const out: string[] = []
  let cursor = from
  while (compareDates(cursor, until) <= 0) {
    if (isWorkingDay(cursor, policy)) out.push(cursor)
    cursor = addDays(cursor, 1)
  }
  return out
}

/** A pause is one dated intent per day, so a partial-day edit stays explicit. */
export function pauseLane(
  activityType: string,
  from: string,
  until: string,
  reason?: string,
): TargetOverride[] {
  const out: TargetOverride[] = []
  let cursor = from
  while (compareDates(cursor, until) <= 0) {
    out.push({ activityType, date: cursor, targetCount: null, reason })
    cursor = addDays(cursor, 1)
  }
  return out
}

export function setLaneException(
  activityType: string,
  date: string,
  targetCount: number | null,
  reason?: string,
): TargetOverride {
  return { activityType, date, targetCount, reason }
}

export interface OverrideSummary {
  total: number
  pauses: number
  exceptions: number
  dates: string[]
}

export function summarizeOverrides(overrides: readonly TargetOverride[]): OverrideSummary {
  return {
    total: overrides.length,
    pauses: overrides.filter((row) => row.targetCount == null).length,
    exceptions: overrides.filter((row) => row.targetCount != null).length,
    dates: [...new Set(overrides.map((row) => row.date))].sort(),
  }
}
