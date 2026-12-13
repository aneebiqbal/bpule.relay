/**
 * Team Live must not decide targets from its own seat derivation.
 *
 * Production evidence (2026-12-14): Team showed Ahmad 5/92 while Work Setup
 * showed Ahmad allocated 179. Both read `daily_target_plans`, but Team rebuilt
 * seats/targets without schedule_overrides and with a different seat source.
 * The canonical authority is getOrganizationDailySummary; this pins that Team
 * Live's per-person totals come from it.
 */
import { describe, expect, it } from 'vitest'
import { applyCanonicalLedger } from '@/lib/admin/apply-canonical-ledger'
import type { TeamLivePayload } from '@/lib/admin/team-live'
import type { AccountabilityLedger } from '@/lib/execution/accountability'

const live: TeamLivePayload = {
  date: '2026-12-14',
  people: [
    {
      repId: 'ahmad',
      repName: 'Ahmad',
      role: 'rep',
      identities: [],
      goals: [],
      openLeads: [],
      openLeadCount: 0,
      outreachSent: 0,
      repliesHandled: 0,
      leadsSaved: 0,
      extractionsCount: 0,
      extractionFailures: 0,
      // The divergent in-memory derivation.
      totalTarget: 92,
      totalCompleted: 5,
      totalRemaining: 87,
      sharedTarget: 0,
      lastActivityAt: null,
      identityCount: 0,
    },
  ],
}

const ledger: AccountabilityLedger = {
  businessDate: '2026-12-14',
  populations: {
    tracked: 179,
    requirement: 179,
    trackedNonTargetable: 0,
    assigned: 179,
    personal: 179,
    unseatedAllocationUnits: 0,
    unallocated: 0,
    requirementAssigned: 179,
    requirementUnallocated: 0,
    completed: 5,
  },
  rows: [
    {
      businessDate: '2026-12-14',
      planId: 'plan-1',
      identityId: 'identity-1',
      identityName: 'Fizza',
      channel: 'linkedin',
      channelId: null,
      profileId: null,
      activityType: 'INVITATION',
      targetCount: 179,
      targetable: true,
      seats: ['ahmad'],
      shared: false,
      allocated: true,
      allocations: [],
      lanePersonal: 179,
      completed: 5,
    },
  ],
  reps: [
    {
      repId: 'ahmad',
      repName: 'Ahmad',
      assigned: 179,
      completed: 5,
      remaining: 174,
      sharedTarget: 0,
      lanes: [
        {
          identityId: 'identity-1',
          activityType: 'INVITATION',
          targetCount: 179,
          completed: 5,
          allocation: null,
          personal: 179,
        },
      ],
    },
  ],
}

describe('applyCanonicalLedger', () => {
  it('replaces the divergent in-memory target with the canonical ledger figure', () => {
    const result = applyCanonicalLedger(live, ledger)
    const ahmad = result.people.find((person) => person.repId === 'ahmad')
    expect(ahmad?.totalTarget).toBe(179)
    expect(ahmad?.totalCompleted).toBe(5)
    expect(ahmad?.totalRemaining).toBe(174)
    expect(ahmad?.goals[0]).toMatchObject({
      identityId: 'identity-1',
      activityType: 'INVITATION',
      target: 179,
      completed: 5,
      personal: 179,
    })
  })

  it('zeroes a rep with no canonical expectation instead of keeping a stale target', () => {
    const result = applyCanonicalLedger(
      {
        date: '2026-12-14',
        people: [
          { ...live.people[0], repId: 'outsider', totalTarget: 50, totalCompleted: 1, totalRemaining: 49 },
        ],
      },
      ledger,
    )
    const outsider = result.people.find((person) => person.repId === 'outsider')
    expect(outsider?.totalTarget).toBe(0)
    expect(outsider?.totalCompleted).toBe(0)
    expect(outsider?.goals).toEqual([])
  })

  it('is a no-op when the ledger is unavailable', () => {
    const result = applyCanonicalLedger(live, null)
    expect(result.people[0].totalTarget).toBe(92)
  })
})
