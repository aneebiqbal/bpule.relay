/**
 * Regression contracts for the Nov 27 bug sheet.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { normalizeClientGreeting } from '@/lib/ai/draft'
import type { DraftInput } from '@/lib/ai/draft'
import { deriveConversationRow } from '@/lib/operations/conversations'
import { ACTIVITY_REGISTRY } from '@/lib/responsibility/activity-registry'
import {
  businessDateRange,
  nextDateBoundary,
  orgDate,
  orgTodayRange,
} from '@/lib/org-clock'
import { defaultTargetsForChannel } from '@/lib/accountability/default-targets'
import { backLabelForFrom, leadsListHref, withFrom } from '@/components/leads/pipeline-utils'

function draftInput(overrides: Partial<DraftInput> = {}): DraftInput {
  return {
    leadId: 'lead-1',
    lead: { id: 'lead-1', contactName: 'Aneeb Iqbal' },
    extracted: { name: 'Aneeb Iqbal', signalType: 7, signalEvidence: 'hiring backend' },
    score: { total: 8 } as DraftInput['score'],
    type: 'connection',
    styleCard: null,
    facts: [],
    plays: [],
    ...overrides,
  } as DraftInput
}

describe('BUG-47 greeting consistency', () => {
  it('normalizes a model draft that opens with a different greeting', () => {
    expect(normalizeClientGreeting('Hi Aneeb — noticed the hiring search.', draftInput()))
      .toBe('Hey Aneeb, noticed the hiring search.')
  })

  it('adds the client name when the draft opened without any greeting', () => {
    expect(normalizeClientGreeting('Noticed the hiring search at your company.', draftInput()))
      .toMatch(/^Hey Aneeb, noticed the hiring search/)
  })

  it('uses the configured greeting when present', () => {
    expect(normalizeClientGreeting('Hello Aneeb — noted.', draftInput({ styleCard: { greeting: 'Hi' } as DraftInput['styleCard'] })))
      .toMatch(/^Hi Aneeb/)
  })

  it('omits the salutation when the recipient name is unknown', () => {
    // V11 identity integrity: an uncertain name must never become "there".
    expect(normalizeClientGreeting('Hey  — noted.', draftInput({ extracted: { name: '' }, lead: { id: 'l', contactName: null } })))
      .toBe('noted.')
  })
})

describe('BUG-46 live follow-up decision', () => {
  const now = Date.now()

  function row(overrides: Partial<Parameters<typeof deriveConversationRow>[1]> = {}) {
    return deriveConversationRow(
      { id: 'lead-1', contactName: 'Client', company: 'Acme', companyKey: 'acme', ownerRepId: null, profileName: null, status: 'followed_up' },
      {
        stage: 'contacted',
        lastSentAt: new Date(now - 7 * 86_400_000).toISOString(),
        lastReplyAt: null,
        nextFollowupAt: new Date(now - 86_400_000).toISOString(),
        wonAt: null,
        lostAt: null,
        ...overrides,
      },
      null,
      now,
    )
  }

  it('ignores a stale past snapshot once all follow-ups are used', () => {
    expect(row({ followupCount: 3 })?.state).toBe('waiting_on_prospect')
  })

  it('still surfaces a genuinely due follow-up under the live cadence', () => {
    // count 1, last outbound 5 days ago: the 6-day cadence is not met yet,
    // even though the stored snapshot says the past.
    const fiveDaysAgo = { lastSentAt: new Date(now - 5 * 86_400_000).toISOString() }
    expect(row({ followupCount: 1, ...fiveDaysAgo })?.state).toBe('waiting_on_prospect')
    // count 0, last outbound 3+ days ago: first follow-up is due.
    expect(row({ followupCount: 0, nextFollowupAt: null })?.state).toBe('follow_up_due')
  })
})

describe('BUG-44 extraction action', () => {
  it('has its own credited activity, separate from application submission', () => {
    expect(ACTIVITY_REGISTRY.job_extracted.targetable).toBe(true)
    expect(ACTIVITY_REGISTRY.job_extracted.sourceEventTypes).toContain('UPWORK_JOB_EXTRACTED')
    expect(ACTIVITY_REGISTRY.application_submitted.key).toBe('application_submitted')
  })

  it('is a default Upwork target lane, so the credit has somewhere to land', () => {
    expect(defaultTargetsForChannel('upwork')).toEqual(
      expect.arrayContaining([{ activityType: 'job_extracted', targetCount: 10 }]),
    )
  })
})

describe('BUG-45 configured daily reset', () => {
  // Asia/Karachi is UTC+5; the reset is 12:00 local.
  const tz = 'Asia/Karachi'
  const reset = '12:00'
  const at = (iso: string) => new Date(iso)

  it('keeps the pre-reset instant on the previous operating day', () => {
    // 2026-11-28 06:00 UTC = 11:00 PKT — still Nov 27 by the configured reset.
    expect(orgDate(at('2026-11-28T06:00:00Z'), tz, reset)).toBe('2026-11-27')
    // 07:00 UTC = 12:00 PKT — the new operating day has opened.
    expect(orgDate(at('2026-11-28T07:00:00Z'), tz, reset)).toBe('2026-11-28')
  })

  it('spans business-date ranges reset-to-reset, not midnight-to-midnight', () => {
    const range = businessDateRange('2026-11-28', tz, reset)
    expect(range.start).toBe('2026-11-28T07:00:00.000Z')
    expect(range.end).toBe('2026-11-29T07:00:00.000Z')
  })

  it('schedules the next refresh at the next configured reset', () => {
    const before = nextDateBoundary(tz, at('2026-11-28T06:00:00Z'), reset)
    expect(before.date).toBe('2026-11-28')
    expect(before.startIso).toBe('2026-11-28T07:00:00.000Z')

    const after = nextDateBoundary(tz, at('2026-11-28T08:00:00Z'), reset)
    expect(after.date).toBe('2026-11-29')
    expect(after.startIso).toBe('2026-11-29T07:00:00.000Z')
  })

  it('uses the org clock for the today range every surface shares', () => {
    const policy = { timezone: tz, dailyResetTime: reset } as Parameters<typeof orgTodayRange>[0]
    expect(orgTodayRange(policy, at('2026-11-28T06:00:00Z'))).toEqual({
      start: '2026-11-27T07:00:00.000Z',
      end: '2026-11-28T07:00:00.000Z',
    })
  })

  it('does not fall back to server-local midnight in the send-limit path', () => {
    const store = readFileSync('src/lib/store/supabase-store.ts', 'utf8')
    const method = store.slice(store.indexOf('private async countTodaysSends('))
    const body = method.slice(0, method.indexOf('private async todayRange'))
    expect(body).toContain('this.todayRange()')
    expect(body).not.toContain('setHours(0')
  })
})

describe('BUG-46 loader coverage', () => {
  const files = [
    'src/lib/operations/conversations.ts',
    'src/lib/operations/inbox-counts.ts',
    'src/lib/operations/chat-intelligence.ts',
    'src/lib/rep-day/team.ts',
    'src/lib/coverage/load.ts',
    'src/lib/operations/accounts.ts',
  ]

  it('every conversation loader passes the live follow-up count', () => {
    for (const file of files) {
      const source = readFileSync(file, 'utf8')
      expect(source, file).toMatch(/followup_count|followupCount/)
    }
  })
})

describe('BUG-47 production draft path', () => {
  it('normalizes the greeting in the streaming variants and fallback', () => {
    const source = readFileSync('src/lib/ai/draft-stream.ts', 'utf8')
    expect(source).toContain('normalizeClientGreeting')
    expect(source.match(/normalizeClientGreeting\(/g)?.length).toBeGreaterThanOrEqual(2)
  })
})

describe('BUG-48 back navigation', () => {
  it('the thread detail always shows a back link to the active view', () => {
    const source = readFileSync('src/app/(app)/chats/page.tsx', 'utf8')
    expect(source).toContain('backLabel')
    expect(source).toContain('Back to follow-ups')
    expect(source).not.toMatch(/md:hidden[^>]*>\s*<ArrowLeft/)
  })

  it('the detail shell owns one unconditional back link on every tab', () => {
    const shell = readFileSync('src/components/lead-workspace-async.tsx', 'utf8')
    expect(shell).toContain('backHref')
    expect(shell).toContain('ArrowLeft')
    // No second, conditional link left in the Overview-only composer.
    const simple = readFileSync('src/components/lead-workspace-simple.tsx', 'utf8')
    expect(simple).not.toContain('Back to follow-ups')
  })

  it('follow-up entry links carry the originating list', () => {
    const table = readFileSync('src/components/leads/leads-table.tsx', 'utf8')
    expect(table).toMatch(/from=/)
    expect(table).toContain('leadsListHref')
    const utils = readFileSync('src/components/leads/pipeline-utils.ts', 'utf8')
    expect(utils).toContain('withFrom')
    expect(utils).toContain('leadsListHref')
  })

  it('the detail page reads `from` and hands it to the shell', () => {
    const page = readFileSync('src/app/(app)/leads/[id]/page.tsx', 'utf8')
    expect(page).toContain('rawFrom')
    expect(page).toContain('backHref')
    expect(page).toContain('backLabelForFrom')
  })

  it('the href builder preserves the list filters', () => {
    expect(leadsListHref('/leads', { view: 'follow_ups', q: 'acme', page: 3 }, { tab: 'leads' }))
      .toBe('/leads?tab=leads&view=follow_ups&q=acme')
    expect(withFrom('/leads/lead-1?tab=conversation', '/leads?view=follow_ups'))
      .toBe('/leads/lead-1?tab=conversation&from=%2Fleads%3Fview%3Dfollow_ups')
    expect(backLabelForFrom('/chats?view=followups')).toBe('Back to follow-ups')
    expect(backLabelForFrom('/leads')).toBe('Back to leads')
  })
})

describe('BUG-43 automatic retry', () => {
  it('retries prospect extraction before surfacing an error', () => {
    const analyze = readFileSync('src/app/api/prospect/analyze/route.ts', 'utf8')
    expect(analyze).toContain('produceWithRetry')
    expect(analyze).toContain('Transient extraction failure')
  })

  it('retries Upwork job extraction on transient provider failures', () => {
    const extract = readFileSync('src/app/api/upwork/extract/route.ts', 'utf8')
    expect(extract).toContain('retrying once')
    expect(extract).toContain('AI_PROVIDER_FAILURE')
  })
})
