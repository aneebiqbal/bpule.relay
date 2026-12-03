/**
 * V7 reporting period URL contract. Calendar business dates (YYYY-MM-DD),
 * resolved relative to the org's current business day — not browser TZ.
 */

import { addDays, diffDays, isDateString } from '@/lib/org-clock'

export type ReportingPeriodPreset =
  | 'today'
  | 'yesterday'
  | 'two_days_ago'
  | 'last_3'
  | 'last_7'
  | 'last_14'
  | 'last_30'
  | 'custom'

export interface ReportingPeriod {
  preset: ReportingPeriodPreset
  from: string
  to: string
  label: string
}

export const REPORTING_PRESETS: Array<{
  value: ReportingPeriodPreset
  label: string
  days: number | null
}> = [
  { value: 'today', label: 'Today', days: 1 },
  { value: 'yesterday', label: 'Yesterday', days: 1 },
  { value: 'two_days_ago', label: '2 days ago', days: 1 },
  { value: 'last_3', label: 'Last 3 days', days: 3 },
  { value: 'last_7', label: 'Last 7 days', days: 7 },
  { value: 'last_14', label: 'Last 14 days', days: 14 },
  { value: 'last_30', label: 'Last 30 days', days: 30 },
  { value: 'custom', label: 'Custom', days: null },
]

const PRESET_SET = new Set<string>(REPORTING_PRESETS.map((p) => p.value))

const MAX_SPAN_DAYS = 90

type SearchParams = Record<string, string | string[] | undefined>

function first(value: string | string[] | undefined): string | null {
  const raw = Array.isArray(value) ? value[0] : value
  const trimmed = raw?.trim()
  return trimmed ? trimmed : null
}

function labelForPreset(preset: ReportingPeriodPreset): string {
  return REPORTING_PRESETS.find((p) => p.value === preset)?.label ?? 'Today'
}

function labelForRange(preset: ReportingPeriodPreset, from: string, to: string): string {
  if (preset !== 'custom') return labelForPreset(preset)
  if (from === to) return from
  return `${from} – ${to}`
}

/** Resolve preset → inclusive [from, to] ending at or on `bizToday`. */
function rangeForPreset(preset: ReportingPeriodPreset, bizToday: string): { from: string; to: string } {
  switch (preset) {
    case 'today':
      return { from: bizToday, to: bizToday }
    case 'yesterday': {
      const d = addDays(bizToday, -1)
      return { from: d, to: d }
    }
    case 'two_days_ago': {
      const d = addDays(bizToday, -2)
      return { from: d, to: d }
    }
    case 'last_3':
      return { from: addDays(bizToday, -2), to: bizToday }
    case 'last_7':
      return { from: addDays(bizToday, -6), to: bizToday }
    case 'last_14':
      return { from: addDays(bizToday, -13), to: bizToday }
    case 'last_30':
      return { from: addDays(bizToday, -29), to: bizToday }
    case 'custom':
      return { from: bizToday, to: bizToday }
    default:
      return { from: bizToday, to: bizToday }
  }
}

function clampRange(
  from: string,
  to: string,
  bizToday: string,
): { from: string; to: string } {
  let f = from
  let t = to

  if (diffDays(f, t) < 0) {
    ;[f, t] = [t, f]
  }

  if (diffDays(bizToday, t) > 0) {
    t = bizToday
  }

  if (diffDays(bizToday, f) > 0) {
    f = bizToday
  }

  const span = diffDays(f, t) + 1
  if (span > MAX_SPAN_DAYS) {
    f = addDays(t, -(MAX_SPAN_DAYS - 1))
  }

  return { from: f, to: t }
}

function todayPeriod(bizToday: string): ReportingPeriod {
  return {
    preset: 'today',
    from: bizToday,
    to: bizToday,
    label: labelForPreset('today'),
  }
}

export function parseReportingPeriod(
  searchParams: SearchParams,
  todayBusinessDate: string,
): ReportingPeriod {
  if (!isDateString(todayBusinessDate)) {
    throw new Error(`Invalid todayBusinessDate: ${String(todayBusinessDate)}`)
  }

  const periodRaw = first(searchParams.period)
  const preset: ReportingPeriodPreset =
    periodRaw && PRESET_SET.has(periodRaw) ? (periodRaw as ReportingPeriodPreset) : 'today'

  if (preset === 'custom') {
    const fromRaw = first(searchParams.from)
    const toRaw = first(searchParams.to)
    if (!fromRaw || !toRaw || !isDateString(fromRaw) || !isDateString(toRaw)) {
      return todayPeriod(todayBusinessDate)
    }
    const { from, to } = clampRange(fromRaw, toRaw, todayBusinessDate)
    return {
      preset: 'custom',
      from,
      to,
      label: labelForRange('custom', from, to),
    }
  }

  const { from, to } = clampRange(
    ...(() => {
      const r = rangeForPreset(preset, todayBusinessDate)
      return [r.from, r.to] as const
    })(),
    todayBusinessDate,
  )

  return {
    preset,
    from,
    to,
    label: labelForPreset(preset),
  }
}

/**
 * Build an href that keeps the current query and applies `patch`.
 * Null / empty patch values remove the key.
 */
export function reportingHref(
  basePath: string,
  current: Record<string, string | null | undefined>,
  patch: Record<string, string | null | undefined> = {},
): string {
  const merged: Record<string, string | null | undefined> = { ...current, ...patch }
  const qs = new URLSearchParams()
  for (const [key, value] of Object.entries(merged)) {
    if (value === null || value === undefined || value === '') continue
    qs.set(key, value)
  }
  const s = qs.toString()
  return s ? `${basePath}?${s}` : basePath
}

/** Inclusive list of business calendar dates from `period.from` through `period.to`. */
export function periodDays(period: ReportingPeriod): string[] {
  const days: string[] = []
  let cursor = period.from
  const last = period.to
  while (diffDays(cursor, last) >= 0) {
    days.push(cursor)
    if (cursor === last) break
    cursor = addDays(cursor, 1)
  }
  return days
}

/** Shift the whole window by its span (length in days). Direction −1 = earlier, +1 = later. */
export function shiftPeriod(
  period: ReportingPeriod,
  direction: -1 | 1,
  today: string,
): ReportingPeriod {
  if (!isDateString(today)) {
    throw new Error(`Invalid today: ${String(today)}`)
  }

  const span = diffDays(period.from, period.to) + 1
  const delta = direction * span

  const from = addDays(period.from, delta)
  const to = addDays(period.to, delta)

  const clamped = clampRange(from, to, today)

  const stillCustom = period.preset === 'custom'
  return {
    preset: stillCustom ? 'custom' : period.preset,
    from: clamped.from,
    to: clamped.to,
    label: stillCustom
      ? labelForRange('custom', clamped.from, clamped.to)
      : labelForPreset(period.preset),
  }
}