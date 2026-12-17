/**
 * V15 — Rep daily surface contracts.
 *
 * The surface is a pure projection over the canonical workspace payload. These
 * tests pin the eight elements, the deep-link routing (Upwork → job workspace,
 * LinkedIn conversation → scoped /chats, commercial → Prepare surface), the one
 * contextual completion action, and the manual-vs-system label.
 */
import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { RepWorkspaceData } from '@/lib/rep-home/rep-workspace-data'
import type { UnifiedTask } from '@/lib/tasks/types'
import type { RepDayView } from '@/lib/rep-day/load'
import {
  RELATIONSHIP_LABELS,
  deriveRepDailySurface,
  repCompletionForTarget,
  repCompletionForTask,
  repNextActionLabel,
  repTaskDeepLink,
  relationshipForLead,
  waitedText,
} from '@/lib/rep-day/surface'
import { V142_LEAD_IDS } from '@/lib/opportunities/recovery-dossiers'
import { isManualCredit } from '@/lib/rep-day/completed-activities'

const NOW = Date.parse('2026-12-11T12:00:00.000Z')
const PAST = '2026-12-11T09:00:00.000Z'

function task(overrides: Partial<UnifiedTask> & Pick<UnifiedTask, 'id' | 'kind' | 'title'>): UnifiedTask {
  return {
    source: 'DERIVED',
    reason: 'Canonical why',
    organizationId: 'org-1',
    assigneeRepId: 'rep-1',
    priority: 'NORMAL',
    status: 'OPEN',
    createdAt: PAST,
    action: { label: 'Open', href: `/leads/${overrides.id}` },
    ...overrides,
  }
}

function workspace(overrides: Partial<RepWorkspaceData> = {}): RepWorkspaceData {
  return {
    rep: { id: 'rep-1', name: 'Rep One' },
    isWorkingDay: true,
    hasAssignments: true,
    identities: [
      {
        assignmentId: 'a1',
        revenueIdentityId: 'id-1',
        identityName: 'Mehak',
        title: null,
        channel: 'linkedin',
        targets: [
          { targetId: 'p1', activityType: 'prospect_extracted', targetCount: 5, personalTargetCount: 5, completedCount: 2, remaining: 3, status: 'on_track' },
        ],
      },
    ],
    targetSummary: {
      totalTarget: 5,
      totalCompleted: 2,
      totalRemaining: 3,
      overallStatus: 'on_track',
      byIdentity: [
        {
          assignmentId: 'a1',
          revenueIdentityId: 'id-1',
          identityName: 'Mehak',
          title: null,
          channel: 'linkedin',
          targets: [
            { targetId: 'p1', activityType: 'prospect_extracted', targetCount: 5, personalTargetCount: 5, completedCount: 2, remaining: 3, status: 'on_track' },
          ],
        },
      ],
    },
    profilesToday: [
      {
        profileId: 'profile-1',
        name: 'Mehak',
        title: null,
        channels: ['linkedin'],
        channelNames: ['LinkedIn'],
        identityIds: ['id-1'],
        targetCount: 5,
        completedCount: 2,
        profileCompletedCount: 2,
        remaining: 3,
        allocatedTarget: 0,
        personalTarget: 5,
        status: 'ON_TRACK',
        targets: [],
        assignedAt: null,
      },
    ],
    day: {
      totalRemaining: 1,
      repliesWaiting: 1,
      waitingOnClient: 0,
      followUpsDue: 0,
      outreachRemaining: 0,
      isComplete: false,
    },
    nextAction: null,
    upNext: [],
    allActions: [],
    notifications: [],
    unifiedTasks: [],
    ...overrides,
  } as RepWorkspaceData
}

function repDay(overrides: Partial<RepDayView> = {}): RepDayView {
  return {
    repId: 'rep-1',
    repName: 'Rep One',
    organizationId: 'org-1',
    businessDate: '2026-12-11',
    timezone: 'UTC',
    localHour: 12,
    isWorkingDay: true,
    applicable: true,
    state: 'ACTIVE',
    reason: 'on_pace',
    checkInAt: PAST,
    closedAt: null,
    workdayProgress: 0.5,
    commitmentProgress: 0.4,
    paceRatio: 0.8,
    minutesRemaining: 60,
    minutesRemainingLabel: '1h',
    requiredRemaining: 1,
    mandatoryRemaining: 1,
    commitments: [
      { key: 'profiles_supplied', label: 'Profiles', target: 5, completed: 2, remaining: 3, unit: 'count', measured: true, seeded: false, sources: ['prospect_extracted'] },
    ],
    exception: { state: 'NONE', reason: null, note: null, reviewedBy: null, reviewedAt: null },
    shortfall: {},
    carryover: {},
    persisted: true,
    policy: {} as RepDayView['policy'],
    ...overrides,
  } as RepDayView
}

describe('REP_SURFACE eight elements', () => {
  it('derives all eight elements from canonical workspace data', () => {
    const surface = deriveRepDailySurface({
      data: workspace({
        unifiedTasks: [
          task({ id: 'lead-1', kind: 'REPLY', title: 'Client replied', leadId: 'lead-1', channel: 'linkedin', createdAt: PAST }),
          task({ id: 'assigned-1', kind: 'REVIEW', title: 'Manager task', source: 'ASSIGNED', status: 'OPEN', dueAt: '2026-12-10T12:00:00.000Z', createdAt: PAST }),
        ],
      }),
      repDay: repDay(),
      now: NOW,
    })
    expect(surface.profiles).toHaveLength(1)
    expect(surface.channels).toHaveLength(1)
    expect(surface.targets).toHaveLength(1)
    expect(surface.completed).toEqual([])
    expect(surface.remaining).toHaveLength(4)
    expect(surface.replies).toHaveLength(1)
    expect(surface.overdue).toHaveLength(1)
    expect(surface.opportunities).toEqual([])
    expect(surface.counts.profiles).toBe(1)
    expect(surface.counts.channels).toBe(1)
    expect(surface.counts.targetDone).toBe(2)
    expect(surface.counts.targetTotal).toBe(5)
    expect(surface.counts.overdue).toBe(1)
  })

  it('labels completed activity system by default and honours manual entries', () => {
    const systemOnly = deriveRepDailySurface({
      data: workspace({
        activity: [{ id: 'ae:1', at: PAST, actorRepId: null, actorName: null, profileName: null, leadId: null, leadLabel: null, company: null, companyKey: null, event: 'Message sent', category: 'outreach', result: 'sent', href: null, source: null } as never],
      }),
      repDay: repDay(),
      now: NOW,
    })
    expect(systemOnly.completed[0].origin).toBe('system')

    const manual = deriveRepDailySurface({
      data: workspace({
        completedActivities: [
          { id: 'manual:prospect_extracted', label: 'Profiles', detail: '1 logged by you', at: PAST, origin: 'manual', href: null },
        ],
      }),
      repDay: repDay(),
      now: NOW,
    })
    expect(manual.completed[0].origin).toBe('manual')
    expect(manual.counts.completed).toBe(1)
  })

  it('separates manual credit from system credit', () => {
    expect(isManualCredit(null)).toBe(true)
    expect(isManualCredit([])).toBe(true)
    expect(isManualCredit(['manual:id-1:dm:2026-12-11'])).toBe(true)
    expect(isManualCredit(['activity:lead-1:msg:id-1'])).toBe(false)
    expect(isManualCredit(['canonical:upwork:job-1:rep-1'])).toBe(false)
    // A lane carrying both keeps the manual entry visible.
    expect(isManualCredit(['activity:lead-1:msg:id-1', 'manual:id-1:dm:2026-12-11'])).toBe(true)
  })

  it('ages are computed against the supplied now, not the wall clock', () => {
    expect(waitedText(PAST, NOW)).toBe('3h')
    expect(waitedText('2026-12-11T11:30:00.000Z', NOW)).toBe('30m')
    expect(waitedText(null, NOW)).toBe('—')
  })
})

describe('REP_SURFACE deep links', () => {
  it('opens an Upwork task in its job workspace', () => {
    expect(repTaskDeepLink({ jobId: 'job-9' }).href).toBe('/upwork/job-9')
    expect(repTaskDeepLink({ type: 'UPWORK', href: '/upwork/job-7', destination: '/upwork/job-7' }).href).toBe('/upwork/job-7')
    expect(repTaskDeepLink({ channel: 'upwork', href: '/upwork/job-8' }).href).toBe('/upwork/job-8')
  })

  it('opens a LinkedIn conversation scoped in /chats', () => {
    const link = repTaskDeepLink({ kind: 'REPLY', channel: 'linkedin', leadId: 'lead-1', href: '/leads/lead-1' })
    expect(link.href).toBe('/chats?lead=lead-1&view=waiting_me')
    expect(link.prepare).toBe(false)
    const followUp = repTaskDeepLink({ type: 'FOLLOW_UP', leadId: 'lead-2', href: '/leads/lead-2' })
    expect(followUp.href).toBe('/chats?lead=lead-2&view=followups')
  })

  it('opens a commercial opportunity on the existing Prepare surface', () => {
    const link = repTaskDeepLink({ id: 'dossier:d-1', type: 'OPPORTUNITY', href: '/opportunities/d-1', destination: '/opportunities/d-1' })
    expect(link.href).toBe('/opportunities/d-1')
    expect(link.prepare).toBe(true)
    const intent = repTaskDeepLink({ kind: 'RESEARCH', commercialIntent: 'opportunity', leadId: 'lead-3', href: '/leads/lead-3' })
    expect(intent.href).toBe('/leads/lead-3')
    expect(intent.prepare).toBe(true)
  })

  it('keeps an assigned task on the task surface', () => {
    expect(repTaskDeepLink({ id: 'assigned:task-1', source: 'ASSIGNED', href: '/leads/lead-1' }).href).toBe('/tasks?task=assigned:task-1')
  })
})

describe('REP_SURFACE one completion action', () => {
  it('completes an assigned task through the canonical task API', () => {
    const action = repCompletionForTask({ id: 'assigned:task-1', source: 'ASSIGNED', status: 'OPEN' })
    expect(action).not.toBeNull()
    expect(action!.endpoint).toBe('/api/tasks/task-1')
    expect(action!.method).toBe('PATCH')
    expect(action!.body).toEqual({ action: 'complete' })
    expect(action!.credits).toBe('task')
    expect(action!.origin).toBe('manual')
  })

  it('never offers manual completion for derived work', () => {
    expect(repCompletionForTask({ id: 'derived:lead-1', source: 'DERIVED', status: 'OPEN' })).toBeNull()
    expect(repCompletionForTask({ id: 'assigned:task-1', source: 'ASSIGNED', status: 'DONE' })).toBeNull()
  })

  it('logs target completion through the single accountability writer', () => {
    const action = repCompletionForTarget({
      identityId: 'id-1',
      activityType: 'prospect_extracted',
      businessDate: '2026-12-11',
      idempotencyKey: 'manual:key:1',
    })
    expect(action.endpoint).toBe('/api/accountability/event')
    expect(action.method).toBe('POST')
    expect(action.body).toEqual({
      revenueIdentityId: 'id-1',
      activityType: 'prospect_extracted',
      sourceEventId: 'manual:key:1',
    })
    expect(action.credits).toBe('activity')
  })

  it('derives a stable exactly-once key when none is supplied', () => {
    const action = repCompletionForTarget({ identityId: 'id-1', activityType: 'dm', businessDate: '2026-12-11' })
    expect(action.body.sourceEventId).toBe('manual:id-1:dm:2026-12-11')
  })
})

describe('REP_SURFACE next action labels', () => {
  it('names one obvious action per task kind', () => {
    expect(repNextActionLabel({ jobId: 'j', type: 'UPWORK' })).toBe('Open job')
    expect(repNextActionLabel({ type: 'OPPORTUNITY', href: '/opportunities/d' })).toBe('Prepare')
    expect(repNextActionLabel({ kind: 'REPLY', leadId: 'l' })).toBe('Reply')
    expect(repNextActionLabel({ kind: 'FOLLOW_UP', leadId: 'l' })).toBe('Follow up')
    expect(repNextActionLabel({ id: 'assigned:t', source: 'ASSIGNED' })).toBe('Open')
  })
})

describe('REP_SURFACE relationship honesty', () => {
  it('keeps the recovered relationships distinct from confirmed deals', () => {
    // OneQ is a referral channel, KostWire a talent relationship.
    expect(relationshipForLead('28803085-b63a-4a41-9a2f-a58e8ade80b6')).toBe('partnership')
    expect(relationshipForLead('b0e6834c-3f18-45ed-8522-08f88fb38a52')).toBe('talent')
    expect(RELATIONSHIP_LABELS.partnership).toBe('Partnership / referral channel')
    expect(RELATIONSHIP_LABELS.talent).toBe('Talent relationship')
    expect(RELATIONSHIP_LABELS.channel).toBe('Channel preference')
    expect(relationshipForLead('unknown')).toBe('unknown')
    expect(V142_LEAD_IDS).toHaveLength(6)
  })

  it('labels a partnership opportunity as a partnership, not a deal', () => {
    const surface = deriveRepDailySurface({
      data: workspace({
        unifiedTasks: [
          task({
            id: 'derived:28803085-b63a-4a41-9a2f-a58e8ade80b6',
            kind: 'RESEARCH',
            title: 'OneQ referral channel',
            commercialIntent: 'opportunity',
            leadId: '28803085-b63a-4a41-9a2f-a58e8ade80b6',
            companyName: 'OneQ',
          }),
        ],
      }),
      repDay: repDay(),
      now: NOW,
    })
    expect(surface.opportunities).toHaveLength(1)
    expect(surface.opportunities[0].relationship).toBe('partnership')
    expect(surface.opportunities[0].prepare).toBe(true)
  })
})

// ── Render: the eight elements and one action per task reach the DOM ─────────

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => {}, refresh: () => {}, replace: () => {}, back: () => {} }),
}))

vi.mock('@/components/shell/profile-switcher', () => ({ ProfileSwitcher: () => null }))

import { V4RepHome } from '@/components/v4/v4-rep-home'

describe('REP_SURFACE render', () => {
  it('renders the eight elements and one primary action per ranked task', () => {
    const data = workspace({
      unifiedTasks: [
        task({ id: 'lead-1', kind: 'REPLY', title: 'Client replied', leadId: 'lead-1', channel: 'linkedin', createdAt: PAST }),
        task({ id: 'assigned:task-1', kind: 'REVIEW', title: 'Manager task', source: 'ASSIGNED', status: 'OPEN', createdAt: PAST }),
      ],
      activity: [
        { id: 'ae:1', at: PAST, actorRepId: null, actorName: null, profileName: null, leadId: null, leadLabel: null, company: null, companyKey: null, event: 'Message sent', category: 'outreach', result: 'sent', href: null, source: null } as never,
      ],
    })
    const html = renderToStaticMarkup(
      createElement(V4RepHome, { data, role: 'rep', greeting: 'morning', now: NOW }),
    )
    for (const label of [
      'Daily target',
      'Client replies',
      'Follow-ups due',
      'Overdue',
      'Recorded today',
      'Do this next',
      'Needs your manager',
      'Feedback &amp; learning',
      'Manager-assigned work',
      'Today by profile',
      'Progress over time',
    ]) {
      expect(html).toContain(label)
    }
    expect(html).toContain('client waiting')
    expect(html).toContain('Client replied')
    expect(html).toContain('Manager task')
    // Completed work is labelled manual vs system, never merged.
    expect(html).toContain('0 manual · 1 system')
    // The assigned task carries its one completion control.
    expect(html).toContain('Mark done')
    // The reply deep-links to the scoped conversation.
    expect(html).toContain('/chats?lead=lead-1&amp;view=waiting_me')
  })
})
