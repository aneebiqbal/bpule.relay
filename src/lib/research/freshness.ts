/**
 * ENH-04 — canonical freshness eligibility.
 *
 * One definition of "current" for every research-to-message surface: scoring,
 * evidence selection and generation. Before this, each surface invented its
 * own window (or had none), so a two-month-old post or a closed job could be
 * presented as current prospect activity.
 *
 * Rules:
 *  - The actionable research window is 30 days by default.
 *  - A dated item inside the window is `current`; older is `historical`.
 *  - An undated item is `unknown` — never fabricated into a date and never
 *    presented as verified recent.
 *  - Jobs must also be open/active: expired and closed jobs are never current.
 *  - Profile identity is exempt: a legitimate professional profile is not
 *    discarded because the profile row is older than the window.
 */

export const ACTIONABLE_RESEARCH_WINDOW_DAYS = 30

export type FreshnessStatus = 'current' | 'historical' | 'unknown'

/** Bucket a dated/undated item into current, historical or unknown. */
export function freshnessStatus(ageDays: number | null): FreshnessStatus {
  if (ageDays === null || ageDays === undefined || !Number.isFinite(ageDays)) return 'unknown'
  return ageDays <= ACTIONABLE_RESEARCH_WINDOW_DAYS ? 'current' : 'historical'
}

/** True only when a real publication date proves the item is inside the window. */
export function isVerifiedRecent(ageDays: number | null): boolean {
  return ageDays !== null && Number.isFinite(ageDays) && ageDays <= ACTIONABLE_RESEARCH_WINDOW_DAYS
}

/**
 * Whether an item may be used as current outreach evidence. Undated items are
 * allowed but stay `unknown` — they are never labelled recent.
 */
export function isActionableEvidence(ageDays: number | null): boolean {
  const status = freshnessStatus(ageDays)
  return status === 'current' || status === 'unknown'
}

/**
 * Jobs: inside the window AND still open/active. `status` is the canonical
 * Upwork lifecycle status when one exists; expired/closed/archived jobs are
 * excluded regardless of age.
 */
export function isActionableJob(input: {
  ageDays?: number | null
  status?: string | null
  expired?: boolean | null
  closed?: boolean | null
}): boolean {
  if (input.expired === true || input.closed === true) return false
  const status = (input.status ?? '').toUpperCase()
  if (status === 'EXPIRED' || status === 'CLOSED' || status === 'ARCHIVED') return false
  return isActionableEvidence(input.ageDays ?? null)
}

/** Human label that never claims an undated item is recent. */
export function freshnessLabel(ageDays: number | null): string {
  const status = freshnessStatus(ageDays)
  if (status === 'unknown' || ageDays === null) return 'Date unknown — not verified recent'
  return ageDays <= ACTIONABLE_RESEARCH_WINDOW_DAYS
    ? `Current (${ageDays}d old)`
    : `Historical (${ageDays}d old)`
}
