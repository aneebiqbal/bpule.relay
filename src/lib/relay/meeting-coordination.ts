/**
 * Commercial progression detection — deterministic, no model calls.
 *
 * Reads the client's own latest message and answers one question: is there a
 * concrete progression the rep must act on (a meeting request, a disclosed
 * business problem), and if so what is the safest next action?
 *
 * Hard rules:
 * - A decline/deferral/opt-out is never turned into outreach (NO_ACTION).
 * - Only a DIRECT meeting request produces MEETING_COORDINATION. A vague
 *   "meeting" mention is not a request.
 * - A proposed time is never reported as confirmed. When the date or the time
 *   is missing, no instant is invented.
 * - A past proposed time becomes a review action, not a live meeting.
 */

import { getOffsetHours } from '@/lib/timezone/resolve'

export type CommercialProgressionAction =
  | 'MEETING_COORDINATION'
  | 'OPPORTUNITY_ASSESSMENT'
  | 'RESEARCH'
  | 'NO_ACTION'
  | null

export interface CommercialProgressionSignal {
  action: CommercialProgressionAction
  priority: number
  reason: string
  evidence: string | null
  /** Channel the client asked us to use, when they named one. */
  requestedChannel: 'EMAIL' | null
  meetingRequested: boolean
  /** Raw proposed time from their words. Never a confirmed booking. */
  proposedTime: string | null
  /** Resolved instant only when both a date and a time were stated. */
  proposedTimeIso: string | null
  timeZone: string | null
  expired: boolean
  problem: string | null
}

const DIRECT_MEETING_REQUEST: readonly RegExp[] = [
  /\blet'?s\s+(?:meet|talk|chat|call|zoom)\b/i,
  /\blets\s+(?:meet|talk|chat|call|zoom)\b/i,
  /\b(?:can|could|would|shall|should)\s+we\s+(?:meet|talk|chat|call|zoom|hop\s+on|jump\s+on)\b/i,
  /\b(?:meet|meeting|call|zoom|demo)\s+(?:at|on|this|next|tomorrow|today|upcoming)\b/i,
  /\b(?:schedule|book)\s+(?:a\s+|an\s+)?(?:call|meeting|demo|slot|time)\b/i,
  /\b(?:hop|jump)\s+on\s+(?:a\s+)?(?:call|meeting|zoom)\b/i,
  /\b(?:are|would|could|will)\s+you\s+(?:be\s+)?(?:free|available)\b/i,
  /\b(?:do\s+you|would\s+you|could\s+you)\s+want\s+to\s+(?:meet|talk|chat|call)\b/i,
]

const PROBLEM_PATTERNS: readonly RegExp[] = [
  /\b(?:my|our|the)\s+(?:\w+\s+){0,3}?(?:challenge|problem|pain(?:\s+point)?|issue|struggle|bottleneck)\b/i,
  /\b(?:we(?:'re| are)|i(?:'m| am))(?:\s+really)?\s+(?:struggling|having\s+(?:a\s+)?(?:hard|difficult)\s+time|finding\s+it\s+(?:hard|difficult))\b/i,
  /\b(?:costs?\s+(?:are|is|keep\s+)?(?:too\s+)?high|too\s+expensive|keeping\s+(?:our\s+|the\s+)?[^.!?\n]{0,60}?cost\s+down|reduce\s+(?:our\s+)?costs?|cost\s+(?:is|remains)\s+(?:a\s+)?(?:problem|issue|challenge))\b/i,
]

const MONTH_INDEX: Record<string, number> = {
  january: 0, jan: 0, february: 1, feb: 1, march: 2, mar: 2, april: 3, apr: 3,
  may: 4, june: 5, jun: 5, july: 6, jul: 6, august: 7, aug: 7,
  september: 8, sept: 8, sep: 8, october: 9, oct: 9, november: 10, nov: 10,
  december: 11, dec: 11,
}
const MONTH_ALT = 'january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sept|sep|october|oct|november|nov|december|dec'
const WEEKDAY_INDEX: Record<string, number> = {
  sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6,
}

const NAMED_TIMEZONES: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bswedish\b/, 'Europe/Stockholm'],
  [/\bstockholm\b/, 'Europe/Stockholm'],
  [/\bnew york\b|\beastern time\b|\best\b/, 'America/New_York'],
  [/\bcentral time\b|\bcst\b/, 'America/Chicago'],
  [/\bmountain time\b|\bmst\b/, 'America/Denver'],
  [/\bpacific time\b|\bpst\b/, 'America/Los_Angeles'],
  [/\blondon\b|\bgmt\b|\butc\b/, 'UTC'],
  [/\bberlin\b|\bparis\b|\bcet\b/, 'Europe/Berlin'],
  [/\bindia\b|\bindian\b|\bist\b/, 'Asia/Kolkata'],
  [/\bdubai\b/, 'Asia/Dubai'],
]

interface ParsedDate {
  year: number
  month: number
  day: number
  raw: string
}

interface ParsedTime {
  hour: number
  minute: number
  raw: string
}

function clip(text: string, max: number): string {
  const trimmed = text.replace(/\s+/g, ' ').trim()
  return trimmed.length <= max ? trimmed : `${trimmed.slice(0, max - 1).trim()}…`
}

/** The client's requested channel, when they named one. Email is the audit case. */
export function detectRequestedChannel(text: string): 'EMAIL' | null {
  if (!text) return null
  if (/\b(?:reply|respond|contact|reach|write|answer)\s+(?:to\s+)?(?:me|us|this)?\s*(?:through|via|on|at|using)\s+(?:your\s+)?(?:personal|private|own\s+)?email\b/i.test(text)) return 'EMAIL'
  if (/\bemail\s+(?:me|us|this|your\s+reply)\b/i.test(text)) return 'EMAIL'
  if (/\b(?:don'?t|do\s+not|please\s+don'?t|stop)\s+use\s+(?:the\s+)?linkedin\b/i.test(text)) return 'EMAIL'
  if (/\bnot\s+(?:on|through|via)\s+linkedin\b/i.test(text)) return 'EMAIL'
  if (/\b(?:my|our)\s+(?:personal|private)\s+email\b/i.test(text)) return 'EMAIL'
  if (/\breach\s+(?:me|us)\s+at\s+[^\s@]+@[^\s@]+\.[^\s@]+/i.test(text)) return 'EMAIL'
  return null
}

/**
 * A concrete business problem the client disclosed themselves. Questions are
 * excluded: "what is your biggest challenge?" is not a disclosure.
 */
export function detectDisclosedProblem(text: string): string | null {
  if (!text) return null
  const sentences = text.split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean)
  for (const sentence of sentences) {
    if (sentence.endsWith('?')) continue
    if (/^(?:what|how|why|when|where|which|who|whom|whose|do|does|did|are|is|can|could|would|will|have|has)\b/i.test(sentence)) continue
    for (const pattern of PROBLEM_PATTERNS) {
      if (pattern.test(sentence)) return clip(sentence, 200)
    }
  }
  return null
}

function detectDirectMeetingRequest(text: string): boolean {
  for (const pattern of DIRECT_MEETING_REQUEST) {
    const match = text.match(pattern)
    if (!match || match.index == null) continue
    // "I don't want to schedule a call" is not a request; a negation further
    // up the sentence ("we don't have a meeting, but let's meet") is not one.
    const before = text.slice(0, match.index)
    if (/\b(?:no|not|don'?t|do\s+not|never)\s+(?:\w+\s+){0,3}$/i.test(before)) continue
    return true
  }
  return false
}

function resolveTimeZone(text: string): { timeZone: string | null; offsetHours: number | null } {
  const lower = text.toLowerCase()
  for (const [pattern, timeZone] of NAMED_TIMEZONES) {
    if (pattern.test(lower)) return { timeZone, offsetHours: getOffsetHours(timeZone) }
  }
  const gmt = lower.match(/\b(?:gmt|utc)\s*([+-]\d{1,2})(?::(\d{2}))?\b/)
  if (gmt) {
    const offset = Number(gmt[1]) + (gmt[2] ? Number(gmt[2]) / 60 : 0)
    return { timeZone: null, offsetHours: offset }
  }
  return { timeZone: null, offsetHours: null }
}

function parseTimeOfDay(text: string): ParsedTime | null {
  const ampm = text.match(/\b(\d{1,2})(?::(\d{2}))?\s*(a\.?\s?m\.?|p\.?\s?m\.?)\b/i)
  if (ampm) {
    let hour = Number(ampm[1])
    const minute = ampm[2] ? Number(ampm[2]) : 0
    const meridiem = ampm[3].toLowerCase().startsWith('p') ? 'pm' : 'am'
    if (meridiem === 'pm' && hour < 12) hour += 12
    if (meridiem === 'am' && hour === 12) hour = 0
    if (hour > 23 || minute > 59) return null
    return { hour, minute, raw: ampm[0].trim() }
  }
  const military = text.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/)
  if (military) return { hour: Number(military[1]), minute: Number(military[2]), raw: military[0] }
  const noon = text.match(/\b(noon|midday)\b/i)
  if (noon) return { hour: 12, minute: 0, raw: noon[0].toLowerCase() }
  const midnight = text.match(/\bmidnight\b/i)
  if (midnight) return { hour: 0, minute: 0, raw: 'midnight' }
  return null
}

function wordNumber(raw: string): number {
  const map: Record<string, number> = {
    a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5,
    six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  }
  return /^\d+$/.test(raw) ? Number(raw) : map[raw.toLowerCase()] ?? 1
}

function shiftDate(anchor: Date, days: number, raw: string): ParsedDate {
  const shifted = new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth(), anchor.getUTCDate() + days))
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth(),
    day: shifted.getUTCDate(),
    raw,
  }
}

function parseDate(text: string, anchor: Date): ParsedDate | null {
  const lower = text.toLowerCase()

  if (/\bday after tomorrow\b/.test(lower)) return shiftDate(anchor, 2, 'day after tomorrow')
  if (/\btomorrow\b/.test(lower)) return shiftDate(anchor, 1, 'tomorrow')
  if (/\btoday\b/.test(lower)) return shiftDate(anchor, 0, 'today')
  if (/\byesterday\b/.test(lower)) return shiftDate(anchor, -1, 'yesterday')

  const inN = lower.match(/\bin\s+(\d+|a|an|one|two|three|four|five|six|seven|eight|nine|ten)\s+(days?|weeks?)\b/)
  if (inN) {
    const days = wordNumber(inN[1]) * (inN[2].startsWith('week') ? 7 : 1)
    return shiftDate(anchor, days, inN[0])
  }

  const next = lower.match(/\bnext\s+(week|month)\b/)
  if (next) return shiftDate(anchor, next[1] === 'week' ? 7 : 30, next[0])

  const nextWeekday = lower.match(/\bnext\s+(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/)
  if (nextWeekday) {
    const target = WEEKDAY_INDEX[nextWeekday[1]]
    let delta = (target - anchor.getUTCDay() + 7) % 7
    if (delta === 0) delta = 7
    return shiftDate(anchor, delta, nextWeekday[0])
  }

  const weekday = lower.match(/\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/)
  if (weekday) {
    const target = WEEKDAY_INDEX[weekday[1]]
    const delta = (target - anchor.getUTCDay() + 7) % 7
    return shiftDate(anchor, delta, weekday[0])
  }

  const monthDay = text.match(new RegExp(`\\b(${MONTH_ALT})\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?\\b`, 'i'))
  if (monthDay) {
    const month = MONTH_INDEX[monthDay[1].toLowerCase()]
    const day = Number(monthDay[2])
    const year = monthDay[3] ? Number(monthDay[3]) : anchor.getUTCFullYear()
    if (month != null && day >= 1 && day <= 31) return { year, month, day, raw: monthDay[0] }
  }

  const dayMonth = text.match(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${MONTH_ALT})\\.?(?:,?\\s+(\\d{4}))?\\b`, 'i'))
  if (dayMonth) {
    const month = MONTH_INDEX[dayMonth[2].toLowerCase()]
    const day = Number(dayMonth[1])
    const year = dayMonth[3] ? Number(dayMonth[3]) : anchor.getUTCFullYear()
    if (month != null && day >= 1 && day <= 31) return { year, month, day, raw: dayMonth[0] }
  }

  return null
}

function toInstant(date: ParsedDate, time: ParsedTime, offsetHours: number | null): string {
  const offset = offsetHours ?? 0
  return new Date(
    Date.UTC(date.year, date.month, date.day, time.hour, time.minute) - offset * 3_600_000,
  ).toISOString()
}

function isExpired(
  date: ParsedDate | null,
  time: ParsedTime | null,
  offsetHours: number | null,
  now: number,
): boolean {
  if (!date) return false
  const nowDate = new Date(now)
  const dateStart = Date.UTC(date.year, date.month, date.day)
  const todayStart = Date.UTC(nowDate.getUTCFullYear(), nowDate.getUTCMonth(), nowDate.getUTCDate())
  if (!time) return dateStart < todayStart
  return Date.parse(toInstant(date, time, offsetHours)) < now
}

function parseMeetingTime(text: string, sentAt: string | null, now: number): {
  proposedTime: string | null
  proposedTimeIso: string | null
  timeZone: string | null
  expired: boolean
} {
  const anchor = sentAt ? new Date(sentAt) : new Date(now)
  const safeAnchor = Number.isNaN(anchor.getTime()) ? new Date(now) : anchor
  const time = parseTimeOfDay(text)
  const date = parseDate(text, safeAnchor)
  const { timeZone, offsetHours } = resolveTimeZone(text)
  const proposedTime = [date?.raw, time?.raw].filter(Boolean).join(' ') || null
  const proposedTimeIso = date && time ? toInstant(date, time, offsetHours) : null
  return {
    proposedTime,
    proposedTimeIso,
    timeZone,
    expired: isExpired(date, time, offsetHours, now),
  }
}

/**
 * The one deterministic read of a client message for commercial progression.
 * Pure: same text, same sentAt, same now → same signal.
 */
export function detectMeetingCoordination(input: {
  text: string
  sentAt?: string | null
  now?: number
  declined?: boolean
  deferred?: boolean
}): CommercialProgressionSignal {
  const text = (input.text ?? '').trim()
  const now = input.now ?? Date.now()
  const requestedChannel = detectRequestedChannel(text)
  const base = {
    requestedChannel,
    evidence: null as string | null,
    problem: null as string | null,
    meetingRequested: false,
    proposedTime: null as string | null,
    proposedTimeIso: null as string | null,
    timeZone: null as string | null,
    expired: false,
  }

  if (!text) return { ...base, action: null, priority: 0, reason: '' }

  if (input.declined || input.deferred) {
    return {
      ...base,
      action: 'NO_ACTION',
      priority: 0,
      reason: input.declined
        ? 'They declined. No outreach.'
        : 'They asked to talk later. Hold — do not pitch.',
    }
  }

  const problem = detectDisclosedProblem(text)

  if (detectDirectMeetingRequest(text)) {
    const parsed = parseMeetingTime(text, input.sentAt ?? null, now)
    if (parsed.expired) {
      return {
        ...base,
        action: 'RESEARCH',
        priority: 50,
        reason: 'Their proposed meeting time has passed. Review the thread and agree a new time — never treat it as confirmed.',
        meetingRequested: true,
        expired: true,
        timeZone: parsed.timeZone,
        problem,
      }
    }
    return {
      ...base,
      action: 'MEETING_COORDINATION',
      priority: 100,
      reason: parsed.proposedTime
        ? `They asked to meet (proposed ${parsed.proposedTime}). Confirm the exact date and time — never assume it is booked.`
        : 'They asked to meet. Confirm a date and time — never assume it is booked.',
      evidence: text,
      meetingRequested: true,
      proposedTime: parsed.proposedTime,
      proposedTimeIso: parsed.proposedTimeIso,
      timeZone: parsed.timeZone,
      problem,
    }
  }

  if (problem) {
    return {
      ...base,
      action: 'OPPORTUNITY_ASSESSMENT',
      priority: 90,
      reason: `They disclosed a concrete problem: "${clip(problem, 120)}". Assess the opportunity against that evidence.`,
      evidence: problem,
      problem,
    }
  }

  return { ...base, action: null, priority: 0, reason: '' }
}
