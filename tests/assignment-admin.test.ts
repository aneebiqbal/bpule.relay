import { describe, expect, it } from 'vitest'
import { classifyRemoval } from '@/lib/operations/assignment-admin'

describe('classifyRemoval', () => {
  it('allows a hard delete only for an unstarted, non-primary seat', () => {
    expect(classifyRemoval({ completedTotal: 0, openTasks: 0, seat: 'OPERATOR' })).toEqual({
      classification: 'unstarted',
      hardDeleteAllowed: true,
    })
  })

  it('never hard-deletes a primary owner, even with no history', () => {
    expect(classifyRemoval({ completedTotal: 0, openTasks: 0, seat: 'PRIMARY' })).toEqual({
      classification: 'unstarted',
      hardDeleteAllowed: false,
    })
  })

  it('preserves history when completed records exist', () => {
    expect(classifyRemoval({ completedTotal: 4, openTasks: 0, seat: 'OPERATOR' })).toEqual({
      classification: 'history',
      hardDeleteAllowed: false,
    })
  })

  it('blocks deletion while open tasks remain', () => {
    expect(classifyRemoval({ completedTotal: 4, openTasks: 2, seat: 'OPERATOR' })).toEqual({
      classification: 'commitments',
      hardDeleteAllowed: false,
    })
  })
})
