/**
 * Job freshness — a configurable company policy, not a hardcoded guess.
 *
 * The owner's rapid-application workflow prioritises jobs captured within
 * roughly 20–25 minutes of posting, and blocks new applications once a post is
 * past the 30-minute cutoff. This module is the single source for that policy
 * and for the difference between a source-reported posting time and the moment
 * Relay captured the text.
 *
 * Pure: same inputs in → same freshness out. No clock, no database.
 */
import type { Freshness, FreshnessPolicy, FreshnessState } from './types'

export const DEFAULT_FRESHNESS_POLICY: FreshnessPolicy = {
  enabled: true,
  // 0–10 min is the priority window; 10–30 min is still actionable ("active",
  // then "approaching cutoff"). Past 30 min the job moves to the research
  // library and new applications are blocked unless an override is active.
  freshMinutes: 10,
  priorityMinutes: 30,
}

export const FRESHNESS_POLICY_VERSION = 'upwork_freshness_v1'

const MINUTE = 60_000

export function normalizePolicy(input: Partial<FreshnessPolicy> | null | undefined): FreshnessPolicy {
  if (!input) return { ...DEFAULT_FRESHNESS_POLICY }
  const freshMinutes = Number.isFinite(input.freshMinutes) ? Math.max(0, Math.round(input.freshMinutes!)) : DEFAULT_FRESHNESS_POLICY.freshMinutes
  const priorityMinutes = Number.isFinite(input.priorityMinutes)
    ? Math.max(freshMinutes, Math.round(input.priorityMinutes!))
    : DEFAULT_FRESHNESS_POLICY.priorityMinutes
  return { enabled: input.enabled !== false, freshMinutes, priorityMinutes }
}

/**
 * Freshness from the SOURCE-REPORTED posting time only.
 *
 * `postedAt` is the time the client said the job was posted (derived from
 * "posted 8 minutes ago" at capture, or an explicit timestamp). `capturedAt` is
 * when Relay saw it. Capture time is never substituted for posting time, so a
 * job reposted from an old listing cannot look fresh.
 */
export function freshnessOf(
  postedAt: string | null | undefined,
  capturedAt: string | null | undefined,
  now: Date | number = Date.now(),
  policy: FreshnessPolicy = DEFAULT_FRESHNESS_POLICY,
): Freshness {
  const nowMs = typeof now === 'number' ? now : now.getTime()
  const postedMs = postedAt ? Date.parse(postedAt) : NaN
  const capturedMs = capturedAt ? Date.parse(capturedAt) : NaN

  if (!policy.enabled) {
    const ageMinutes = Number.isFinite(postedMs) ? Math.max(0, Math.round((nowMs - postedMs) / MINUTE)) : null
    return {
      state: 'fresh',
      ageMinutes,
      postedAt: Number.isFinite(postedMs) ? new Date(postedMs).toISOString() : null,
      capturedAt: Number.isFinite(capturedMs) ? new Date(capturedMs).toISOString() : null,
      reason: 'Freshness policy is disabled by your organization.',
      minutesRemaining: null,
    }
  }

  if (!Number.isFinite(postedMs)) {
    return {
      state: 'unverified',
      ageMinutes: null,
      postedAt: null,
      capturedAt: Number.isFinite(capturedMs) ? new Date(capturedMs).toISOString() : null,
      reason: 'The post did not state a posting time — freshness is unverified.',
      minutesRemaining: null,
    }
  }

  const ageMinutes = Math.max(0, Math.round((nowMs - postedMs) / MINUTE))
  let state: FreshnessState
  let reason: string
  if (ageMinutes <= policy.freshMinutes) {
    state = 'fresh'
    reason = `Posted ${ageMinutes} min ago — inside the ${policy.freshMinutes}-minute rapid window.`
  } else if (ageMinutes <= policy.priorityMinutes) {
    state = 'priority'
    reason = `Posted ${ageMinutes} min ago — priority review before the ${policy.priorityMinutes}-minute rapid window closes.`
  } else {
    state = 'stale'
    reason = `Posted ${ageMinutes} min ago — past the ${policy.priorityMinutes}-minute rapid window.`
  }

  return {
    state,
    ageMinutes,
    postedAt: new Date(postedMs).toISOString(),
    capturedAt: Number.isFinite(capturedMs) ? new Date(capturedMs).toISOString() : null,
    reason,
    // The cutoff is inclusive: a job exactly at the limit is still actionable.
    minutesRemaining: state === 'stale' ? null : Math.max(0, policy.priorityMinutes - ageMinutes),
  }
}

/** True when the job may enter the default rapid-apply queue. */
export function isRapidEligible(freshness: Freshness, overrideActive: boolean): boolean {
  if (overrideActive) return true
  // Unverified is not stale: the source did not say. A rep may still choose to
  // prepare, but the rapid queue must not claim it is fresh.
  return freshness.state === 'fresh' || freshness.state === 'priority'
}

/** True when a deliberate requalification is required before preparation. */
export function requiresRequalification(freshness: Freshness, overrideActive: boolean): boolean {
  return freshness.state === 'stale' && !overrideActive
}

/**
 * True when a job is provably past the rapid cutoff and may not take a new
 * application without an override or an attested pre-cutoff submission.
 * Unverified stays eligible: the source did not state a time, so Relay must
 * not claim it is stale — but it is never labelled fresh either.
 */
export function isPastRapidCutoff(freshness: Freshness, overrideActive: boolean): boolean {
  return freshness.state === 'stale' && !overrideActive
}

/**
 * True when an attested submission time proves the application went in before
 * the rapid cutoff. Logging late is allowed; claiming a time after the cutoff
 * (or in the future) is not.
 */
export function submittedBeforeCutoff(
  attestedSubmittedAt: string | null | undefined,
  postedAt: string | null | undefined,
  now: Date | number,
  policy: FreshnessPolicy = DEFAULT_FRESHNESS_POLICY,
): boolean {
  const submittedMs = attestedSubmittedAt ? Date.parse(attestedSubmittedAt) : NaN
  const postedMs = postedAt ? Date.parse(postedAt) : NaN
  if (!Number.isFinite(submittedMs) || !Number.isFinite(postedMs)) return false
  const nowMs = typeof now === 'number' ? now : now.getTime()
  const cutoffMs = postedMs + policy.priorityMinutes * 60_000
  return submittedMs <= cutoffMs && submittedMs <= nowMs
}

export function overrideActive(overrideUntil: string | null | undefined, now: Date | number = Date.now()): boolean {
  if (!overrideUntil) return false
  const until = Date.parse(overrideUntil)
  if (!Number.isFinite(until)) return false
  const nowMs = typeof now === 'number' ? now : now.getTime()
  return until > nowMs
}

/**
 * Derive a posting timestamp from the source's own relative wording.
 * `hoursAgo` is what `readUpworkJobFacts` parsed ("posted 8 minutes ago").
 * Returns null when the source stated nothing — never a fabricated countdown.
 */
export function postedAtFromHoursAgo(hoursAgo: number | null | undefined, capturedAt: string | Date): string | null {
  if (hoursAgo == null || !Number.isFinite(hoursAgo)) return null
  const base = typeof capturedAt === 'string' ? Date.parse(capturedAt) : capturedAt.getTime()
  if (!Number.isFinite(base)) return null
  return new Date(base - hoursAgo * 3_600_000).toISOString()
}
