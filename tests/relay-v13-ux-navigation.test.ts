/**
 * V13 UX audit — navigation guards for the surfaces owned by this audit slice:
 * shell, operations, jobs, admin health/system, notifications, studio drafts.
 *
 * These are pure resolver assertions: exactly one domain/rail item per route,
 * and the no-dead-end rule for notification deep links.
 */
import { describe, expect, it } from 'vitest'
import {
  domainForPathname,
  mobileNavItems,
  moreSheetSections,
  pageOwnsSubNav,
  resolvePrimaryActiveId,
  resolveSecondaryActiveId,
  visibleDomains,
  type RelayNavRoleFlags,
} from '@/lib/navigation/relay-shell-nav'
import { buildGlobalCreateItems } from '@/lib/navigation/global-create-items'
import { toRelayNotification } from '@/lib/notifications/model'

const rep: RelayNavRoleFlags = { isOwner: false, isAdmin: false, isManager: false, canGrowth: false }
const admin: RelayNavRoleFlags = { isOwner: false, isAdmin: true, isManager: true, canGrowth: true }

describe('V13_OWNED_SURFACES_RESOLVE_TO_ONE_DOMAIN', () => {
  const cases: Array<[string, string]> = [
    ['/admin/health', 'admin'],
    ['/admin/system', 'admin'],
    ['/notifications', 'settings'],
    ['/jobs', 'jobs'],
    ['/jobs/abc123', 'jobs'],
    ['/studio/drafts/new', 'content'],
    ['/studio/drafts/abc123', 'content'],
  ]

  it('resolves each owned route to its canonical domain', () => {
    for (const [pathname, expected] of cases) {
      expect(domainForPathname(pathname), pathname).toBe(expected)
      expect(resolvePrimaryActiveId(pathname, admin), pathname).toBe(expected)
    }
  })

  it('never resolves two primary domains for an owned route', () => {
    for (const [pathname] of cases) {
      expect(
        visibleDomains(admin).filter((d) => resolvePrimaryActiveId(pathname, admin) === d.id),
        pathname,
      ).toHaveLength(1)
    }
  })
})

describe('V13_OWNED_SURFACES_RAIL_VISIBILITY', () => {
  it('notifications and job detail own their sub-nav; the draft editor does not', () => {
    expect(pageOwnsSubNav('/notifications')).toBe(true)
    expect(pageOwnsSubNav('/jobs/abc123')).toBe(true)
    expect(pageOwnsSubNav('/studio/drafts/abc123')).toBe(false)
  })

  it('jobs view params resolve to exactly one rail item', () => {
    const search = (query: string) => new URLSearchParams(query)
    expect(resolveSecondaryActiveId('jobs', '/jobs', search('view=shortlist'), admin)).toBe('shortlist')
    expect(resolveSecondaryActiveId('jobs', '/jobs', search('view=sources'), admin)).toBe('sources')
    // Sources is admin-only: a rep cannot reach it through the rail.
    expect(resolveSecondaryActiveId('jobs', '/jobs', search('view=sources'), rep)).toBeNull()
  })

  it('notification centre resolves to the Notifications account item', () => {
    expect(resolveSecondaryActiveId('settings', '/notifications', new URLSearchParams(''), rep)).toBe('notifications')
  })
})

describe('V13_OWNED_SURFACES_MOBILE', () => {
  it('the More sheet never exposes Admin to a rep', () => {
    expect(moreSheetSections(rep).map((s) => s.id)).not.toContain('admin')
    expect(mobileNavItems(rep).map((i) => i.id)).toEqual(['home', 'sales', 'jobs', 'more'])
  })
})

describe('V13_GLOBAL_CREATE_DESTINATIONS', () => {
  it('every role gets only in-app destinations, capped at five', () => {
    for (const [isAdmin, isManager] of [[false, false], [true, false], [false, true]] as const) {
      const items = buildGlobalCreateItems(isAdmin, isManager)
      expect(items.length, JSON.stringify([isAdmin, isManager])).toBeLessThanOrEqual(5)
      for (const item of items) expect(item.href.startsWith('/'), item.key).toBe(true)
    }
  })

  it('a rep never sees organisation configuration', () => {
    const hrefs = buildGlobalCreateItems(false, false).map((item) => item.href)
    expect(hrefs).not.toContain('/admin/people')
    expect(hrefs).not.toContain('/team/profiles?view=unassigned')
  })
})

describe('V13_NOTIFICATION_DEEP_LINKS_NEVER_DEAD_END', () => {
  it('rows without a relative link fall back to the notifications centre', () => {
    const base = { id: 'n1', notification_type: 'reply_received', title: 'Replied', body: null, read: false, created_at: '2026-12-10T00:00:00Z' }
    expect(toRelayNotification({ ...base, link: null }).href).toBe('/notifications')
    expect(toRelayNotification({ ...base, link: 'https://evil.example' }).href).toBe('/notifications')
    expect(toRelayNotification({ ...base, link: '/leads/l1' }).href).toBe('/leads/l1')
  })
})
