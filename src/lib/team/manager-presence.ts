/**
 * Manager Today presence vocabulary.
 *
 * Presence is a different dimension from the rep-day operational state: it is
 * built only from explicit check-ins, explicitly started work and recorded
 * events. A missing check-in never proves unavailability.
 */
import type { OpsTone } from '@/components/ops/kit'
import { relativeWait } from '@/lib/rep-home/action-presentation'

export interface ManagerPresenceRow {
  availability?: string | null
  currentWork?: string | null
  checkInAt?: string | null
  lastActivityAt?: string | null
}

export interface ManagerPresence {
  tone: OpsTone
  label: string
  detail: string
}

export function managerPresence(
  row: ManagerPresenceRow,
  now: number,
  isWorkingDay: boolean,
): ManagerPresence {
  const availability = (row.availability ?? '').toUpperCase()
  if (availability === 'ON_LEAVE') return { tone: 'cobalt', label: 'On leave', detail: 'Unavailable today' }
  if (availability === 'UNAVAILABLE') return { tone: 'cobalt', label: 'Unavailable', detail: 'Explicitly unavailable' }
  if (availability === 'OFFLINE') return { tone: 'neutral', label: 'Not scheduled', detail: 'Offline for this business date' }
  if (availability === 'CHECKED_OUT') return { tone: 'neutral', label: 'Checked out', detail: 'Done for this business date' }
  // An explicitly started task is stronger evidence than a check-in.
  if (row.currentWork || availability === 'WORKING') {
    return { tone: 'accent', label: 'Working on task', detail: row.currentWork || 'Explicitly working' }
  }
  if (row.checkInAt && Number.isFinite(Date.parse(row.checkInAt))) {
    return { tone: 'success', label: 'Checked in', detail: relativeWait(row.checkInAt, now) }
  }
  if (row.lastActivityAt && Number.isFinite(Date.parse(row.lastActivityAt))) {
    const age = now - Date.parse(row.lastActivityAt)
    if (age < 5 * 60_000) return { tone: 'accent', label: 'Active now', detail: 'Recorded just now' }
    if (age < 60 * 60_000) return { tone: 'cobalt', label: 'Recently active', detail: relativeWait(row.lastActivityAt, now) }
    return { tone: 'neutral', label: 'Last active', detail: relativeWait(row.lastActivityAt, now) }
  }
  return {
    tone: 'neutral',
    label: isWorkingDay ? 'No activity recorded' : 'Not working',
    detail: isWorkingDay ? 'No check-in or recorded operation yet' : 'Non-working day',
  }
}
