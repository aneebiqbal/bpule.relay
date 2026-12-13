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
