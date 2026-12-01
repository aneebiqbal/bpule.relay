/**
 * Intervention deep links must open the exact records the alert describes.
 *
 * A "Resolve" that lands on an unrelated dashboard is worse than no button, so
 * these pin the contract between each attention category and the query its
 * destination honours.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { attentionCtaLabel } from '@/lib/admin/v3-command-present'

const ROOT = process.cwd()
const read = (rel: string) => readFileSync(path.join(ROOT, rel), 'utf8')

describe('intervention deep links', () => {
  const policy = read('src/lib/team/attention-policy.ts')

  it('every signal links to a destination that honours the rep', () => {
    const hrefs = [...policy.matchAll(/href: `([^`]+)`/g)].map((match) => match[1])
    expect(hrefs.length).toBeGreaterThan(0)
    for (const href of hrefs) {
      // Rep-scoped signals carry the rep id; org-level signals go to a filtered list.
      if (href.includes('${snap.repId}')) continue
      expect(href, href).toMatch(/^\/(leads|tasks|chats|team)/)
    }
    expect(hrefs).toContainEqual(expect.stringContaining('view=followups'))
    expect(hrefs).toContainEqual(expect.stringContaining('view=waiting_me'))
    expect(hrefs).toContainEqual(expect.stringContaining('view=overdue'))
  })

  it('overdue follow-ups open the rep-scoped follow-up queue', () => {
    expect(attentionCtaLabel('FOLLOWUPS_OVERDUE')).toBe('View follow-ups')
    expect(read('src/lib/navigation/inbox-nav.ts')).toContain('followups')
  })

  it('unassigned leads open the unassigned-profile filter', () => {
    const summary = read('src/lib/team/admin-command-summary.ts')
    expect(summary).toContain("href: '/leads?filter=missing_profile'")
    const pipeline = read('src/components/leads/pipeline-utils.ts')
    expect(pipeline).toContain("missing_profile: { profile: 'unassigned' }")
    // The CTA must not claim a one-click resolve that does not exist.
    expect(attentionCtaLabel('NO_PROFILE_ASSIGNMENT')).toBe('Assign profile')
  })

  it('high-priority leads open the rep-scoped high-priority view', () => {
    expect(policy).toContain('href: `/leads?view=high_priority&owner=${snap.repId}`')
    const pipeline = read('src/components/leads/pipeline-utils.ts')
    expect(pipeline).toContain("id: 'high_priority'")
  })

  it('overdue tasks open the rep-scoped overdue queue', () => {
    expect(policy).toContain('href: `/tasks?assignee=${snap.repId}&view=overdue`')
    const tasks = read('src/components/tasks/task-workspace-view.tsx')
    expect(tasks).toContain("searchParams.get('assignee')")
  })
})
