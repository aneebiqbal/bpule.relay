/**
 * Turn anything a data/provider layer throws into a human-readable message.
 *
 * The DB adapters throw plain objects (`{ message, details, hint, code }`), not
 * `Error` instances, so `String(error)` produced the literal
 * "[object Object]" in the Studio banner. Always extract a real message.
 */
export function errorMessage(error: unknown, fallback = 'research failed'): string {
  if (error instanceof Error && error.message.trim()) return error.message
  if (typeof error === 'string' && error.trim()) return error
  if (error && typeof error === 'object') {
    const message = (error as { message?: unknown }).message
    if (typeof message === 'string' && message.trim()) return message
    try {
      const json = JSON.stringify(error)
      if (json && json !== '{}') return json
    } catch {
      // A circular payload falls through to the fallback.
    }
  }
  return fallback
}
