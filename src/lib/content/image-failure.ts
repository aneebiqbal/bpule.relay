/**
 * Studio image failure classification.
 *
 * A failed regeneration must never destroy the existing image, and the rep must
 * be told why (REL-QA-007). The category comes from the provider response, so
 * the UI can show a real reason and a retry instead of a silent fallback.
 */

export type ImageFailureCategory =
  | 'auth'
  | 'provider'
  | 'unavailable'
  | 'rate_limit'
  | 'timeout'
  | 'invalid_response'
  | 'storage'
  | 'unknown'

export function imageFailureCategory(status: number | null | undefined, message?: string): ImageFailureCategory {
  if (status === 401 || status === 403) return 'auth'
  if (status === 503) return 'provider'
  if (status === 429) {
    // A 429 can be a transient rate limit or a billed account that is out of
    // credits. The provider body tells them apart; the rep must not be told to
    // "retry in a moment" when the account needs funding.
    return /credit|billing|insufficient|quota/i.test(message ?? '') ? 'unavailable' : 'rate_limit'
  }
  if (status === 408 || status === 504) return 'timeout'
  if (status === 502) return 'invalid_response'
  if (status === null || status === undefined) {
    return /network|fetch|failed to fetch|abort/i.test(message ?? '') ? 'timeout' : 'unknown'
  }
  return 'unknown'
}

/** A human reason for the failure banner. Always ends with a retry hint. */
export function imageFailureReason(status: number | null | undefined, message?: string): string {
  switch (imageFailureCategory(status, message)) {
    case 'auth':
      return 'Image regeneration failed: not signed in. Sign in and retry.'
    case 'provider':
      return 'Image regeneration failed: the image provider is not configured. Check the configuration and retry.'
    case 'unavailable':
      return 'Image generation is temporarily unavailable: the provider account needs credits. Try again later.'
    case 'rate_limit':
      return 'Image regeneration failed: rate limit reached. Retry in a moment.'
    case 'timeout':
      return 'Image regeneration failed: the provider timed out. Retry.'
    case 'invalid_response':
      return 'Image regeneration failed: the provider returned an invalid response. Retry.'
    case 'storage':
      return 'Image regeneration failed: the image could not be stored. Retry.'
    default:
      return `Image regeneration failed${message ? `: ${message}` : '. Retry.'}`
  }
}

export interface ImageRegenerationOutcome {
  /** True when the existing image must be retained (REL-QA-007). */
  keepExisting: boolean
  /** The reason to show the rep, when the existing image is kept. */
  reason: string | null
}

/**
 * The one decision a regeneration makes: only a successful response carrying a
 * URL replaces the existing image. Any failure keeps it and reports why, so a
 * failed regenerate can never destroy the rep's visual.
 */
export function imageRegenerationOutcome(
  status: number | null | undefined,
  nextUrl?: string | null,
): ImageRegenerationOutcome {
  const succeeded = typeof status === 'number' && status >= 200 && status < 300 && Boolean(nextUrl)
  if (succeeded) return { keepExisting: false, reason: null }
  return { keepExisting: true, reason: imageFailureReason(status) }
}
