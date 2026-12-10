/**
 * V15 channel target math: caps, working-day schedules, pauses and exceptions.
 *
 * Targets are manual work goals. These contracts pin the guardrails and the
 * dated resolution so a future target change can never rewrite completed work.
 */
import { describe, expect, it } from 'vitest'
import {
  ACTIVITY_CAPS,
  DEFAULT_ACTIVITY_CAP,
  activityCap,
  clampTargetCount,
  findCapViolations,
  findCeilingWarnings,
  isWithinCaps,
} from '@/lib/targets/caps'
import {
  baseLaneForDate,
  buildScheduleWindow,
  isLaneEffectiveOn,
  isWorkingDay,
  nextWorkingDay,
  pauseLane,
  resolveLaneSchedule,
  resolveScheduleDay,
  setLaneException,
  summarizeOverrides,
  workingDatesBetween,
  type ScheduledTargetLane,
} from '@/lib/targets/schedule'
import { planRequirement, type PlanLane } from '@/lib/targets/plan-model'
import { DEFAULT_POLICY, type OperatingPolicy } from '@/lib/org-clock'

function lane(over: Partial<ScheduledTargetLane> = {}): ScheduledTargetLane {
  return {
    activityType: 'connection_request',
    targetCount: 30,
    targetable: true,
    effectiveFrom: '2026-01-01',
    effectiveUntil: null,
    active: true,
    ...over,
  }
}

describe('TARGET_CAPS', () => {
  it('rounds a numeric target and applies the activity ceiling', () => {
    expect(clampTargetCount('connection_request', 20.6)).toBe(21)
    expect(clampTargetCount('connection_request', 500)).toBe(ACTIVITY_CAPS.connection_request)
  })

  it('treats invalid and non-positive input as no target', () => {
    expect(clampTargetCount('dm', Number.NaN)).toBe(0)
    expect(clampTargetCount('dm', -5)).toBe(0)
    expect(clampTargetCount('dm', 0)).toBe(0)
  })

  it('gives owner-defined activities the default ceiling instead of blocking them', () => {
    expect(activityCap('partner_intro')).toBe(DEFAULT_ACTIVITY_CAP)
    expect(clampTargetCount('partner_intro', 999)).toBe(DEFAULT_ACTIVITY_CAP)
  })

  it('reports every over-cap lane and stays quiet when safe', () => {
    const violations = findCapViolations([
      { activityType: 'connection_request', targetCount: 51 },
      { activityType: 'dm', targetCount: 100 },
    ])
    expect(violations).toEqual([
      { activityType: 'connection_request', requested: 51, cap: ACTIVITY_CAPS.connection_request },
    ])
    expect(isWithinCaps([{ activityType: 'dm', targetCount: 100 }])).toBe(true)
  })

  it('warns when a target exceeds the existing per-rep send ceilings', () => {
    const warnings = findCeilingWarnings(
      [
        { activityType: 'connection_request', targetCount: 21 },
        { activityType: 'dm', targetCount: 16 },
        { activityType: 'prospect_extracted', targetCount: 500 },
      ],
      { connection: 20, message: 15 },
    )
    expect(warnings.map((row) => row.kind)).toEqual(['connection', 'message'])
    // Extraction is not a send; it never carries a send warning.
    expect(warnings.some((row) => row.activityType === 'prospect_extracted')).toBe(false)
  })
})

describe('EFFECTIVE_DATED_PLAN', () => {
  it('is inclusive on both effective ends and refuses an inactive lane', () => {
    const row = lane({ effectiveFrom: '2026-03-01', effectiveUntil: '2026-03-31' })
    expect(isLaneEffectiveOn(row, '2026-02-28')).toBe(false)
    expect(isLaneEffectiveOn(row, '2026-03-01')).toBe(true)
    expect(isLaneEffectiveOn(row, '2026-03-31')).toBe(true)
    expect(isLaneEffectiveOn(row, '2026-04-01')).toBe(false)
    expect(isLaneEffectiveOn({ ...row, active: false }, '2026-03-15')).toBe(false)
  })

  it('the latest effective_from wins for a date', () => {
    const base = lane({ targetCount: 10, effectiveFrom: '2026-01-01' })
    const raise = lane({ targetCount: 20, effectiveFrom: '2026-02-01' })
    expect(baseLaneForDate([base, raise], 'connection_request', '2026-01-31')?.targetCount).toBe(10)
    expect(baseLaneForDate([base, raise], 'connection_request', '2026-02-01')?.targetCount).toBe(20)
  })
})

describe('PAUSE_AND_EXCEPTION', () => {
  it('an override beats the plan: exception sets a target, pause clears it', () => {
    const lanes = [lane({ targetCount: 30 })]
    const exception = resolveLaneSchedule({
      lanes,
      activityType: 'connection_request',
      date: '2026-03-10',
      overrides: [setLaneException('connection_request', '2026-03-10', 5, 'event')],
    })
    expect(exception.state).toBe('override')
    expect(exception.targetCount).toBe(5)
    expect(exception.reason).toBe('event')

    const paused = resolveLaneSchedule({
      lanes,
      activityType: 'connection_request',
      date: '2026-03-10',
      overrides: [setLaneException('connection_request', '2026-03-10', null)],
    })
    expect(paused.state).toBe('paused')
    expect(paused.targetCount).toBeNull()
  })

  it('an override never leaks into another date, so history is preserved', () => {
    const lanes = [lane({ targetCount: 30 })]
    const overrides = [setLaneException('connection_request', '2026-03-10', 5)]
    expect(
      resolveLaneSchedule({ lanes, activityType: 'connection_request', date: '2026-03-09', overrides }).targetCount,
    ).toBe(30)
    expect(
      resolveLaneSchedule({ lanes, activityType: 'connection_request', date: '2026-03-11', overrides }).targetCount,
    ).toBe(30)
  })

  it('a paused or inactive lane contributes nothing to the requirement', () => {
    const day = resolveScheduleDay({
      lanes: [
        lane({ activityType: 'connection_request', targetCount: 30 }),
        lane({ activityType: 'dm', targetCount: 20 }),
        lane({ activityType: 'proposal', targetCount: 4, targetable: false }),
      ],
      date: '2026-03-10',
      overrides: [
        setLaneException('connection_request', '2026-03-10', null),
        setLaneException('dm', '2026-03-10', 7),
      ],
    })
    expect(day.requirement).toBe(7)
    expect(day.lanes.find((row) => row.activityType === 'proposal')?.targetable).toBe(false)
  })

  it('expands a pause across the inclusive date range and summarizes it', () => {
    const overrides = pauseLane('dm', '2026-03-09', '2026-03-11')
    expect(overrides.map((row) => row.date)).toEqual(['2026-03-09', '2026-03-10', '2026-03-11'])
    const summary = summarizeOverrides([
      ...overrides,
      setLaneException('dm', '2026-03-12', 3),
    ])
    expect(summary.pauses).toBe(3)
    expect(summary.exceptions).toBe(1)
  })
})

describe('WORKING_DAY_SCHEDULE', () => {
  const policy: OperatingPolicy = { ...DEFAULT_POLICY, workingDays: [1, 2, 3, 4, 5] }

  it('resolves working days from the org policy and falls back to Mon–Fri', () => {
    // 2026-03-07 is a Saturday, 2026-03-09 a Monday.
    expect(isWorkingDay('2026-03-07', policy)).toBe(false)
    expect(isWorkingDay('2026-03-09', policy)).toBe(true)
    expect(isWorkingDay('2026-03-07')).toBe(false)
    expect(isWorkingDay('2026-03-09')).toBe(true)
  })

  it('returns the next working date and the working dates in a range', () => {
    expect(nextWorkingDay('2026-03-06', policy)).toBe('2026-03-09')
    expect(workingDatesBetween('2026-03-06', '2026-03-11', policy)).toEqual([
      '2026-03-06',
      '2026-03-09',
      '2026-03-10',
      '2026-03-11',
    ])
  })

  it('builds a dated window and resolves each day', () => {
    const days = buildScheduleWindow('2026-03-09', 3)
    expect(days).toEqual(['2026-03-09', '2026-03-10', '2026-03-11'])
    const resolved = resolveScheduleDay({
      lanes: [lane({ targetCount: 30 })],
      date: '2026-03-10',
      policy,
    })
    expect(resolved.workingDay).toBe(true)
    expect(resolved.requirement).toBe(30)
  })
})

describe('PLAN_REQUIREMENT_STILL_COUNTS_ONCE', () => {
  it('caps do not change the shared-requirement math', () => {
    const lanes: PlanLane[] = [
      { identityId: 'id-1', activityType: 'connection_request', targetCount: 30, targetable: true },
      { identityId: 'id-1', activityType: 'dm', targetCount: 20, targetable: true },
    ]
    expect(planRequirement(lanes)).toBe(50)
    expect(clampTargetCount('connection_request', 30)).toBe(30)
  })
})
