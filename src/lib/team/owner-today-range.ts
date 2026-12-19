/**
 * Owner Today period vocabulary. Client-safe: the dashboard (a client
 * component) and the server loader must share it without pulling the server
 * data layer into the browser bundle.
 */
export type OwnerTodayRange = 'today' | 'yesterday' | 'week' | 'month'

export const OWNER_TODAY_RANGES: OwnerTodayRange[] = ['today', 'yesterday', 'week', 'month']

export function resolveOwnerTodayRange(value: unknown): OwnerTodayRange {
  return OWNER_TODAY_RANGES.includes(value as OwnerTodayRange) ? (value as OwnerTodayRange) : 'today'
}

const MS_PER_DAY = 86_400_000

/** Whole calendar-day arithmetic on a 'YYYY-MM-DD' business date. */
export function addCalendarDays(date: string, days: number): string {
  const [year, month, day] = date.split('-').map(Number)
  const next = new Date(Date.UTC(year, month - 1, day) + days * MS_PER_DAY)
  return `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, '0')}-${String(next.getUTCDate()).padStart(2, '0')}`
}

/**
 * The business date a dashboard request snapshots.
 *
 * An explicit calendar selection wins. Otherwise only "yesterday" moves the
 * snapshot; today/week/month intentionally leave it undefined so the server
 * reads the live day (and judges today's tasks as of now, not day close).
 */
export function resolveOwnerTodaySnapshotDate(
  range: OwnerTodayRange,
  todayBusinessDate: string,
  explicitDate?: string,
): string | undefined {
  if (explicitDate && /^\d{4}-\d{2}-\d{2}$/.test(explicitDate)) return explicitDate
  if (range === 'yesterday') return addCalendarDays(todayBusinessDate, -1)
  return undefined
}
