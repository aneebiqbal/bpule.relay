import { describe, expect, it } from 'vitest'
import { managerPresence } from '@/lib/team/manager-presence'

const NOW = Date.parse('2026-12-19T09:00:00Z')

describe('manager presence vocabulary', () => {
  it('shows explicit leave instead of collapsing it to available', () => {
    const presence = managerPresence({ availability: 'ON_LEAVE' }, NOW, true)
    expect(presence.label).toBe('On leave')
    expect(presence.tone).toBe('cobalt')
  })

  it('distinguishes unavailable, not scheduled and checked out', () => {
    expect(managerPresence({ availability: 'UNAVAILABLE' }, NOW, true).label).toBe('Unavailable')
    expect(managerPresence({ availability: 'OFFLINE' }, NOW, true).label).toBe('Not scheduled')
    expect(managerPresence({ availability: 'CHECKED_OUT' }, NOW, true).label).toBe('Checked out')
  })

  it('an explicitly started task beats a check-in', () => {
    const presence = managerPresence(
      { availability: 'WORKING', currentWork: 'Preparing Upwork proposal', checkInAt: '2026-12-19T08:00:00Z' },
      NOW,
      true,
    )
    expect(presence.label).toBe('Working on task')
    expect(presence.detail).toBe('Preparing Upwork proposal')
  })

  it('WORKING without a task still reads as explicitly working', () => {
    expect(managerPresence({ availability: 'WORKING' }, NOW, true).label).toBe('Working on task')
  })

  it('check-in alone is checked in', () => {
    expect(managerPresence({ availability: 'AVAILABLE', checkInAt: '2026-12-19T08:00:00Z' }, NOW, true).label).toBe('Checked in')
  })

  it('recorded activity ages are separated', () => {
    expect(managerPresence({ lastActivityAt: '2026-12-19T08:58:00Z' }, NOW, true).label).toBe('Active now')
    expect(managerPresence({ lastActivityAt: '2026-12-19T08:30:00Z' }, NOW, true).label).toBe('Recently active')
    expect(managerPresence({ lastActivityAt: '2026-12-19T06:00:00Z' }, NOW, true).label).toBe('Last active')
  })

  it('no evidence never claims unavailability', () => {
    const workingDay = managerPresence({}, NOW, true)
    expect(workingDay.label).toBe('No activity recorded')
    expect(workingDay.tone).toBe('neutral')
    expect(managerPresence({}, NOW, false).label).toBe('Not working')
  })
})
