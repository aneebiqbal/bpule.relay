/**
 * Relative-time helpers take the caller's clock, never `Date.now()`: a
 * server render and the hydration pass must use the same instant or React
 * raises #418. Passing a non-finite clock yields `''` rather than `NaNm`.
 */
export function timeAgo(iso: string | null, now: number): string {
  if (!iso || !Number.isFinite(now)) return ''
  const diff = now - new Date(iso).getTime()
  if (diff < 60_000) return 'just now'
  const mins = Math.floor(diff / 60_000)
  if (mins < 60) return `${mins}m ago`
  const hrs = Math.floor(mins / 60)
  if (hrs < 24) return `${hrs}h ago`
  const days = Math.floor(hrs / 24)
  return `${days}d ago`
}

/**
 * Full wall-clock rendering in an explicit IANA timezone. Sales records need
 * the exact date, time and zone, not a relative "2h ago". The stored instant is
 * UTC; this never invents an offset.
 */
export function formatFullTimestamp(iso: string | null | undefined, timezone: string): string | null {
  if (!iso) return null
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  try {
    const date = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      month: 'long',
      day: 'numeric',
      year: 'numeric',
    }).format(d)
    const time = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      hour: 'numeric',
      minute: '2-digit',
      second: '2-digit',
      hour12: true,
    }).format(d)
    return `${date}, ${time} ${timezone}`
  } catch {
    return d.toISOString()
  }
}

/**
 * Date-only wall-clock rendering in an explicit IANA timezone. This is the
 * hydration-safe replacement for `new Date(iso).toLocaleDateString()`, which
 * uses the runtime's local zone and therefore renders a different date on the
 * server (UTC) than in the viewer's browser — the React #418 seen on the
 * manager Today screen. Same instant + same zone ⇒ same string everywhere.
 */
export function formatDateInTimezone(iso: string | null | undefined, timezone: string): string | null {
  if (!iso) return null
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      month: 'numeric',
      day: 'numeric',
      year: 'numeric',
    }).format(d)
  } catch {
    return null
  }
}

export function formatRelativeTime(iso: string | null | undefined, now: number): string {
  if (!iso || !Number.isFinite(now)) return ''
  const diff = now - new Date(iso).getTime()
  if (diff < 0) return 'just now'
  if (diff < 60_000) return 'just now'
  const mins = Math.floor(diff / 60_000)
  if (mins < 60) return `${mins}m`
  const hrs = Math.floor(mins / 60)
  if (hrs < 24) return `${hrs}h`
  const days = Math.floor(hrs / 24)
  if (days < 7) return `${days}d`
  return `${Math.floor(days / 7)}w`
}

export function formatMinutesAgo(min: number | null): string {
  if (min === null) return '—'
  if (min < 60) return `${min}m ago`
  if (min < 1440) return `${Math.floor(min / 60)}h ago`
  return `${Math.floor(min / 1440)}d ago`
}
