import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Admin command gates and the canonical Team workspace loader.
 *
 * The Admin Team Command Center was removed: routine people, profile, channel,
 * target and task management lives in `/team`. Its merge invariants now belong
 * to `deriveCommandCenter` / `buildCommandActions` (pinned in
 * `tests/team-command-center.test.ts`) and the shared capacity projection
 * (pinned in `tests/capacity-projection.test.ts`).
 */

describe('Admin command and Team workspace contracts', () => {
  const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8')

  it('the page is admin-gated and redirects into the V7 dashboard', () => {
    const page = read('src/app/(app)/admin/command-center/page.tsx')
    expect(page).toContain('requireAdminOpsContext')
    expect(page).toContain("redirect('/dashboard')")
  })

  it('the Team workspace reads the canonical aggregate loader, never a second ledger', () => {
    const loader = read('src/lib/team/load-command-center.ts')
    expect(loader).toContain('loadTeamDay')
    expect(loader).toContain('getPeopleDirectory')
    expect(loader).not.toContain('daily_accountability')
  })

  it('bulk task reassignment previews before it writes and reports per item', () => {
    const route = read('src/app/api/admin/tasks/bulk-reassign/route.ts')
    expect(route).toContain('dryRun')
    expect(route).toContain('results')
    expect(route).toContain('reassignAssignedTask')
  })

  it('the surface is reachable from navigation', () => {
    const nav = read('src/lib/navigation/relay-shell-nav.ts')
    // V15: the operating dashboard is the Today domain, not an Admin alias.
    expect(nav).toMatch(/label: 'Today'[\s\S]*href: '\/dashboard'/)
  })
})

describe('Lead ownership reassignment contracts', () => {
  const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8')

  it('moves only ownership: compare-and-set, follow-ups, LEAD_REASSIGNED', () => {
    const source = read('src/lib/leads/ownership.ts')
    expect(source).toContain('owner_rep_id: toRepId')
    expect(source).toContain('.eq(\'owner_rep_id\', fromRepId)')
    expect(source).toContain('reassignAssignedTask')
    expect(source).toContain('LEAD_REASSIGNED')
    // It must not reset status or overwrite referral attribution.
    expect(source).not.toContain('status:')
    expect(source).not.toContain('referred_to_rep_id')
  })

  it('the ledger accepts LEAD_REASSIGNED and the code union matches', () => {
    const migration = read('supabase/migrations/20261130000000_lead_reassigned_event.sql')
    expect(migration).toContain('LEAD_REASSIGNED')
    const ledger = read('src/lib/action-ledger.ts')
    expect(ledger).toContain('LEAD_REASSIGNED')
  })

  it('bulk and single owner routes are manager-gated', () => {
    const bulk = read('src/app/api/leads/bulk-reassign/route.ts')
    expect(bulk).toContain('isManager')
    expect(bulk).toContain('dryRun')
    const single = read('src/app/api/leads/[id]/owner/route.ts')
    expect(single).toContain('isManager')
  })

  it('capacity is one shared service across Work Setup and People', () => {
    expect(read('src/lib/operations/work-setup.ts')).toContain('projectRepCapacity')
    expect(read('src/lib/operations/people.ts')).toContain('loadRepCapacity')
    expect(read('src/lib/execution/capacity-projection.ts')).toContain('export function projectRepCapacity')
  })
})

describe('Assignment audit RLS contracts', () => {
  const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8')

  it('audit rows carry actor_id, which aal_insert requires', () => {
    expect(read('src/lib/profiles/assignment.ts')).toContain('actor_id: input.actorRepId')
    expect(read('src/lib/handoff/service.ts')).toContain('actor_id: input.actorRepId')
  })

  it('the history page is admin-gated and redirects into the V7 matrix', () => {
    const page = read('src/app/(app)/admin/activity/page.tsx')
    expect(page).toContain('requireAdminOpsContext')
    expect(page).toContain("redirect('/dashboard?focus=matrix')")
  })
})
