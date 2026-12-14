import { addDays, orgDate, weekdayOfDate, type OperatingPolicy } from '@/lib/org-clock'

export type TeamPeriodKey =
  | 'today'
  | 'yesterday'
  | 'week'
  | 'last_week'
  | 'month'
  | 'last_month'
  | 'custom'

export interface TeamPeriod {
  key: TeamPeriodKey
  label: string
  /** Inclusive start of the reporting period (YYYY-MM-DD). */
  start: string
  /** Inclusive end of the reporting period (YYYY-MM-DD). */
  end: string
  /** The business day the day-scoped views (coverage, availability) represent. */
  businessDate: string
  /** True when the period ends today, so "current" labels are accurate. */
  isCurrent: boolean
}

export const TEAM_PERIOD_OPTIONS: Array<{ value: TeamPeriodKey; label: string }> = [
  { value: 'today', label: 'Today' },
  { value: 'yesterday', label: 'Yesterday' },
  { value: 'week', label: 'This week' },
  { value: 'last_week', label: 'Last week' },
  { value: 'month', label: 'This month' },
  { value: 'last_month', label: 'Last month' },
  { value: 'custom', label: 'Custom' },
]

function startOfWeek(date: string): string {
  const weekday = weekdayOfDate(date) // 0 = Sunday
  return addDays(date, weekday === 0 ? -6 : -(weekday - 1))
}

function endOfWeek(date: string): string {
  return addDays(startOfWeek(date), 6)
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

/**
 * Resolve the Team reporting period from the query string. Coverage and
 * availability stay day-scoped to `businessDate`; activity, quality and the
 * completion aggregate use the full [start, end] range.
 */
export function resolveTeamPeriod(
  params: { period?: string; from?: string; to?: string },
  policy: OperatingPolicy,
  now: Date = new Date(),
): TeamPeriod {
  const today = orgDate(now, policy.timezone, policy.dailyResetTime)
  const key = (params.period as TeamPeriodKey) || 'today'
  const valid = TEAM_PERIOD_OPTIONS.some((option) => option.value === key)

  if (valid && key !== 'custom') {
    switch (key) {
      case 'today':
        return { key, label: 'Today', start: today, end: today, businessDate: today, isCurrent: true }
      case 'yesterday': {
        const day = addDays(today, -1)
        return { key, label: 'Yesterday', start: day, end: day, businessDate: day, isCurrent: false }
      }
      case 'week':
        return { key, label: 'This week', start: startOfWeek(today), end: today, businessDate: today, isCurrent: true }
      case 'last_week': {
        const end = addDays(startOfWeek(today), -1)
        return { key, label: 'Last week', start: startOfWeek(end), end, businessDate: end, isCurrent: false }
      }
      case 'month':
        return { key, label: 'This month', start: `${today.slice(0, 8)}01`, end: today, businessDate: today, isCurrent: true }
      case 'last_month': {
        const end = addDays(`${today.slice(0, 8)}01`, -1)
        return { key, label: 'Last month', start: `${end.slice(0, 8)}01`, end, businessDate: end, isCurrent: false }
      }
      default:
        break
    }
  }

  const from = params.from && DATE_RE.test(params.from) ? params.from : today
  const to = params.to && DATE_RE.test(params.to) ? params.to : from
  const start = from <= to ? from : to
  const end = from <= to ? to : from
  return { key: 'custom', label: 'Custom', start, end, businessDate: end, isCurrent: end >= today }
}
