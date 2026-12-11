/**
 * Organization operating policy — the shape of an organization's clock.
 *
 * Pure data and parsing only. No database, no `Date.now()`. Everything that
 * needs "now" takes it as an argument, so the whole clock is testable and the
 * browser's timezone can never leak into accountability.
 */

/** 0 = Sunday … 6 = Saturday, matching Postgres `extract(dow)`. */
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6

export interface WarningThresholds {
  /** Fraction of the workday after which pace is evaluated. */
  riskStartPct: number
  /** completed/expected below this is AT_RISK. */
  riskPaceRatio: number
  /** Fraction of the workday after which a bigger miss is CRITICAL. */
  criticalStartPct: number
  /** completed/expected below this (after criticalStart) is CRITICAL. */
  criticalPaceRatio: number
  /** Fraction of the workday after which "final" warnings fire. */
  finalStartPct: number
}

export interface TargetPackEntry {
  key: string
  label: string
  target: number
  unit: 'count' | 'percent'
}

/** One organization-wide non-working day, durable on `organizations.holidays`. */
export interface OrgHoliday {
  date: string
  label?: string
}

export interface OperatingPolicy {
  organizationId: string
  timezone: string
  /** 'HH:MM' 24-hour, organization-local. */
  workdayStart: string
  /** 'HH:MM' 24-hour, organization-local. */
  workdayEnd: string
  workingDays: number[]
  /** Organization-wide closures; a holiday is never a working day. */
  holidays: OrgHoliday[]
  /** 'HH:MM' 24-hour, organization-local. */
  dailyResetTime: string
  warningThresholds: WarningThresholds
  targetPack: TargetPackEntry[]
  /** First business date the organization-local boundary is authoritative. */
  cutoverDate: string
}

export const DEFAULT_WARNING_THRESHOLDS: WarningThresholds = {
  riskStartPct: 25,
  riskPaceRatio: 0.8,
  criticalStartPct: 75,
  criticalPaceRatio: 0.6,
  finalStartPct: 90,
}

export const DEFAULT_POLICY: OperatingPolicy = {
  organizationId: '',
  timezone: 'UTC',
  workdayStart: '09:00',
  workdayEnd: '18:00',
  workingDays: [1, 2, 3, 4, 5],
  holidays: [],
  dailyResetTime: '00:00',
  warningThresholds: DEFAULT_WARNING_THRESHOLDS,
  targetPack: [],
  cutoverDate: '1970-01-01',
}

/** '09:30' → 570. Returns null for anything that is not a valid clock time. */
export function parseClock(value: string | null | undefined): number | null {
  if (!value) return null
  const match = /^(\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?$/.exec(value.trim())
  if (!match) return null
  const hours = Number(match[1])
  const minutes = Number(match[2])
  if (!Number.isInteger(hours) || !Number.isInteger(minutes)) return null
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null
  return hours * 60 + minutes
}

/** 570 → '09:30'. */
export function formatClock(minutes: number): string {
  const safe = Math.max(0, Math.min(24 * 60, Math.round(minutes)))
  const hours = Math.floor(safe / 60) % 24
  const mins = safe % 60
  return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}`
}

function clampFraction(value: unknown, fallback: number): number {
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(1, Math.max(0, n))
}

/** A percentage (0–100), not a fraction. */
function percent(value: unknown, fallback: number): number {
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(100, Math.max(0, n))
}

function normalizeThresholds(raw: unknown): WarningThresholds {
  const input = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  return {
    riskStartPct: percent(input.riskStartPct, DEFAULT_WARNING_THRESHOLDS.riskStartPct),
    riskPaceRatio: clampFraction(input.riskPaceRatio, DEFAULT_WARNING_THRESHOLDS.riskPaceRatio),
    criticalStartPct: percent(input.criticalStartPct, DEFAULT_WARNING_THRESHOLDS.criticalStartPct),
    criticalPaceRatio: clampFraction(input.criticalPaceRatio, DEFAULT_WARNING_THRESHOLDS.criticalPaceRatio),
    finalStartPct: percent(input.finalStartPct, DEFAULT_WARNING_THRESHOLDS.finalStartPct),
  }
}

function normalizePack(raw: unknown): TargetPackEntry[] {
  if (!Array.isArray(raw)) return []
  const out: TargetPackEntry[] = []
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue
    const row = entry as Record<string, unknown>
    if (typeof row.key !== 'string' || !row.key) continue
    const target = Number(row.target)
    if (!Number.isFinite(target) || target < 0) continue
    out.push({
      key: row.key,
      label: typeof row.label === 'string' && row.label ? row.label : row.key,
      target,
      unit: row.unit === 'percent' ? 'percent' : 'count',
    })
  }
  return out
}

/**
 * Keep valid, unique, chronological holidays and drop everything else. The
 * canonical store is a JSONB array, so a malformed entry must never break the
 * working-day calculation.
 */
export function normalizeHolidays(raw: unknown): OrgHoliday[] {
  if (!Array.isArray(raw)) return []
  const byDate = new Map<string, string | undefined>()
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue
    const row = entry as Record<string, unknown>
    if (typeof row.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(row.date)) continue
    if (byDate.has(row.date)) continue
    const label = typeof row.label === 'string' && row.label.trim() ? row.label.trim() : undefined
    byDate.set(row.date, label)
  }
  return [...byDate.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([date, label]) => (label ? { date, label } : { date }))
}

/** Coerce a database row (or partial config) into a complete policy. */
export function normalizePolicy(input: Partial<OperatingPolicy> & { organizationId?: string }): OperatingPolicy {
  const start = parseClock(input.workdayStart) ?? parseClock(DEFAULT_POLICY.workdayStart)!
  const end = parseClock(input.workdayEnd) ?? parseClock(DEFAULT_POLICY.workdayEnd)!
  const workingDays = Array.isArray(input.workingDays)
    ? input.workingDays.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
    : DEFAULT_POLICY.workingDays

  return {
    organizationId: input.organizationId ?? DEFAULT_POLICY.organizationId,
    timezone: typeof input.timezone === 'string' && input.timezone.trim() ? input.timezone.trim() : DEFAULT_POLICY.timezone,
    // A reversed window is a configuration error, not a zero-length day.
    workdayStart: formatClock(Math.min(start, end - 1)),
    workdayEnd: formatClock(Math.max(end, start + 1)),
    workingDays: workingDays.length > 0 ? [...new Set(workingDays)].sort() : DEFAULT_POLICY.workingDays,
    holidays: normalizeHolidays(input.holidays),
    dailyResetTime: formatClock(parseClock(input.dailyResetTime) ?? 0),
    warningThresholds: normalizeThresholds(input.warningThresholds),
    targetPack: normalizePack(input.targetPack),
    cutoverDate: typeof input.cutoverDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.cutoverDate)
      ? input.cutoverDate
      : DEFAULT_POLICY.cutoverDate,
  }
}

/** Convert the Postgres `time` column ('09:00:00') to the policy shape. */
export function timeColumnToClock(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const minutes = parseClock(value)
  return minutes === null ? undefined : formatClock(minutes)
}

/**
 * Validate an operating-policy edit from an admin.
 * Returns a human error message, or null when the input is acceptable.
 * Pure, so the API and the tests share exactly one rule set.
 */
export function validatePolicyInput(input: {
  timezone?: unknown
  workdayStart?: unknown
  workdayEnd?: unknown
  workingDays?: unknown
  holidays?: unknown
}): string | null {
  if (input.timezone !== undefined) {
    if (typeof input.timezone !== 'string' || !input.timezone.trim()) return 'A timezone is required.'
    if (!isValidTimeZone(input.timezone)) return `Unknown timezone: ${input.timezone}`
  }

  if (input.workdayStart !== undefined || input.workdayEnd !== undefined) {
    const start = parseClock(typeof input.workdayStart === 'string' ? input.workdayStart : null)
    const end = parseClock(typeof input.workdayEnd === 'string' ? input.workdayEnd : null)
    if (start === null || end === null) return 'Workday start and end must be valid times.'
    if (start >= end) return 'The workday must start before it ends.'
  }

  if (input.workingDays !== undefined) {
    if (!Array.isArray(input.workingDays) || input.workingDays.length === 0) {
      return 'At least one working day is required.'
    }
    if (input.workingDays.some((day) => !Number.isInteger(day) || day < 0 || day > 6)) {
      return 'Working days must be between Sunday (0) and Saturday (6).'
    }
  }

  if (input.holidays !== undefined) {
    if (!Array.isArray(input.holidays)) return 'Holidays must be a list.'
    const seen = new Set<string>()
    for (const entry of input.holidays) {
      if (!entry || typeof entry !== 'object') return 'Each holiday needs a date.'
      const row = entry as Record<string, unknown>
      if (typeof row.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(row.date)) {
        return 'Holiday dates must be YYYY-MM-DD.'
      }
      if (seen.has(row.date)) return `Duplicate holiday date: ${row.date}`
      seen.add(row.date)
      if (row.label != null && typeof row.label !== 'string') return 'Holiday labels must be text.'
    }
  }

  return null
}

/** True when the runtime knows the IANA zone. */
export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone }).format(new Date(0))
    return true
  } catch {
    return false
  }
}
