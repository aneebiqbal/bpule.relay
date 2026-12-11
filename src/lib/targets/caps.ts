/**
 * Channel target guardrails (V15).
 *
 * Targets are MANUAL work goals. They are never an instruction to automate
 * external activity, so every lane has a hard daily ceiling and every ceiling is
 * reported next to the input rather than silently clamped. The ceiling is a
 * product guardrail, not a platform quota: it is deliberately above the
 * per-rep send ceilings (`dailySendLimit` / `dailyConnectionSendLimit`), which
 * only bound Relay-drafted sends.
 *
 * Pure module: no clock, no database, no environment. Tests are deterministic.
 */

export interface TargetCapLane {
  activityType: string
  targetCount: number
}

export interface CapViolation {
  activityType: string
  requested: number
  cap: number
}

/**
 * Hard daily ceilings per activity. `other` and unknown custom activities share
 * `DEFAULT_ACTIVITY_CAP`; an owner-defined activity is never blocked by a
 * missing entry.
 */
export const ACTIVITY_CAPS: Readonly<Record<string, number>> = {
  connection_request: 50,
  dm: 100,
  followup: 20,
  application: 50,
  proposal: 20,
  job_extracted: 100,
  prospect_extracted: 100,
  email: 100,
  other: 200,
}

export const DEFAULT_ACTIVITY_CAP = 200

export function activityCap(activityType: string): number {
  return ACTIVITY_CAPS[activityType] ?? DEFAULT_ACTIVITY_CAP
}

/** Round and bound one target. Invalid or negative input becomes 0 (no target). */
export function clampTargetCount(activityType: string, value: number): number {
  if (!Number.isFinite(value)) return 0
  const rounded = Math.round(value)
  if (rounded <= 0) return 0
  return Math.min(rounded, activityCap(activityType))
}

/** Every lane whose requested target exceeds its ceiling. Empty means safe. */
export function findCapViolations(lanes: readonly TargetCapLane[]): CapViolation[] {
  const violations: CapViolation[] = []
  for (const lane of lanes) {
    const requested = Math.round(Number(lane.targetCount))
    if (!Number.isFinite(requested) || requested <= 0) continue
    const cap = activityCap(lane.activityType)
    if (requested > cap) violations.push({ activityType: lane.activityType, requested, cap })
  }
  return violations
}

export function isWithinCaps(lanes: readonly TargetCapLane[]): boolean {
  return findCapViolations(lanes).length === 0
}

/**
 * The per-rep daily SEND ceilings that already exist in Relay. A target above
 * them is allowed (the work is manual) but the UI warns, so a goal never reads
 * as a promise the sending layer cannot keep.
 */
export interface SendCeilings {
  /** connection_request / upwork-style first-touch sends. */
  connection: number
  /** dm / followup / email sends. */
  message: number
}

export const DEFAULT_SEND_CEILINGS: SendCeilings = { connection: 20, message: 15 }

export interface CeilingWarning {
  activityType: string
  targetCount: number
  ceiling: number
  kind: 'connection' | 'message'
}

const CONNECTION_ACTIVITIES = new Set(['connection_request', 'application'])
const MESSAGE_ACTIVITIES = new Set(['dm', 'followup', 'email'])

export function findCeilingWarnings(
  lanes: readonly TargetCapLane[],
  ceilings: SendCeilings = DEFAULT_SEND_CEILINGS,
): CeilingWarning[] {
  const warnings: CeilingWarning[] = []
  for (const lane of lanes) {
    const target = Math.round(Number(lane.targetCount))
    if (!Number.isFinite(target) || target <= 0) continue
    if (CONNECTION_ACTIVITIES.has(lane.activityType) && target > ceilings.connection) {
      warnings.push({ activityType: lane.activityType, targetCount: target, ceiling: ceilings.connection, kind: 'connection' })
    } else if (MESSAGE_ACTIVITIES.has(lane.activityType) && target > ceilings.message) {
      warnings.push({ activityType: lane.activityType, targetCount: target, ceiling: ceilings.message, kind: 'message' })
    }
  }
  return warnings
}
