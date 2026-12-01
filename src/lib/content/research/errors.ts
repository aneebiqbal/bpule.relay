/**
 * Turn anything a data/provider layer throws into a human-readable message.
 *
 * The DB adapters throw plain objects (`{ message, details, hint, code }`), not
 * `Error` instances, so `String(error)` produced the literal
 * "[object Object]" in the Studio banner. Always extract a real message, and
 * treat that legacy serialization as "no message" rather than showing it.
 */
function usable(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed && trimmed !== '[object Object]' ? trimmed : null
}

export function errorMessage(error: unknown, fallback = 'research failed'): string {
  if (error instanceof Error) return usable(error.message) ?? fallback
  const direct = usable(error)
  if (direct) return direct
  if (error && typeof error === 'object') {
    const message = usable((error as { message?: unknown }).message)
    if (message) return message
    try {
      const json = JSON.stringify(error)
      if (json && json !== '{}' && json !== '{"message":"[object Object]"}') return json
    } catch {
      // A circular payload falls through to the fallback.
    }
  }
  return fallback
}
