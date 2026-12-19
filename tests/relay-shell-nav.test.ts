import { describe, expect, it } from 'vitest'
import {
  NAV_DOMAINS,
  PRIMARY_MAIN_IDS,
  PRIMARY_UTILITY_IDS,
  domainForPathname,
  mobileNavItems,
  moreSheetSections,
  navBreadcrumb,
  pageOwnsSubNav,
  resolvePrimaryActiveId,
  resolveSecondaryActiveId,
  salesChannelItems,
  secondaryGroups,
  secondaryItems,
  visibleDomains,
  type RelayNavDomain,
  type RelayNavRoleFlags,
} from '@/lib/navigation/relay-shell-nav'

const rep: RelayNavRoleFlags = { isOwner: false, isAdmin: false, isManager: false, canGrowth: false }
const manager: RelayNavRoleFlags = { isOwner: false, isAdmin: false, isManager: true, canGrowth: false }
const admin: RelayNavRoleFlags = { isOwner: false, isAdmin: true, isManager: true, canGrowth: true }
const owner: RelayNavRoleFlags = { isOwner: true, isAdmin: true, isManager: true, canGrowth: true }

const search = (query = '') => new URLSearchParams(query)

// ─── V15 target information architecture ────────────────────────────────────

describe('V15_IA_FIVE_DOMAINS', () => {
  it('exposes exactly Today, Team, Sales, Projects, Studio + utility, in order', () => {
    expect(NAV_DOMAINS.map((d) => [d.label, d.href])).toEqual([
      ['Today', '/dashboard'],
      ['Team', '/team'],
      ['Sales', '/sales'],
      ['Projects', '/jobs'],
      ['Studio', '/content'],
      ['Profiles', '/team/profiles'],
      ['Reports', '/reports/business'],
      ['Integrations', '/admin/integrations'],
      ['Settings', '/settings'],
      ['Admin', '/admin/command'],
      ['Growth', '/admin/growth'],
    ])
  })

  it('splits the five operating domains from the utility domains', () => {
    expect(PRIMARY_MAIN_IDS).toEqual(['home', 'team', 'sales', 'jobs', 'content'])
    expect(PRIMARY_UTILITY_IDS).toEqual([
      'profiles',
      'reports',
      'integrations',
      'settings',
      'admin',
      'growth',
    ])
  })

  it('keeps every secondary destination inside its own domain', () => {
    const growth: RelayNavRoleFlags = { isOwner: false, isAdmin: false, isManager: false, canGrowth: true }
    const roleFor = (domain: RelayNavDomain): RelayNavRoleFlags =>
      domain === 'team' || domain === 'profiles' || domain === 'reports'
        ? manager
        : domain === 'admin' || domain === 'integrations'
          ? admin
          : domain === 'growth'
            ? growth
            : rep
    for (const domain of NAV_DOMAINS) {
      const role = roleFor(domain.id)
      for (const item of secondaryItems(domain.id, role)) {
        const path = new URL(item.href, 'https://relay.test').pathname
        expect(resolvePrimaryActiveId(path, role), `${domain.id} → ${item.href}`).toBe(domain.id)
      }
    }
  })

  it('puts Inbox, Work, Insights, Training and reports inside the five domains', () => {
    const flat = NAV_DOMAINS.flatMap((d) => d.secondary)
    const byHref = (href: string) => flat.find((i) => i.href === href)
    expect(byHref('/tasks')).toMatchObject({ label: 'My Tasks' })
    expect(byHref('/reports/sales')).toMatchObject({ label: 'Sales' })
    expect(byHref('/reports/pipeline')).toMatchObject({ label: 'Pipeline' })
    expect(byHref('/training')).toMatchObject({ label: 'Training' })
    // Inbox is a labelled group of the four canonical queues under Today.
    expect(secondaryGroups('home', rep).map((g) => g.label)).toContain('Inbox')
    expect(flat.filter((i) => i.group === 'Inbox').map((i) => i.id)).toEqual([
      'needs-reply',
      'waiting',
      'follow-ups',
      'all',
    ])
    // No removed top-level domain ids remain.
    expect(NAV_DOMAINS.map((d) => d.id)).not.toContain('inbox')
    expect(NAV_DOMAINS.map((d) => d.id)).not.toContain('work')
    expect(NAV_DOMAINS.map((d) => d.id)).not.toContain('insights')
  })
})

describe('V3_NAV_PRIMARY_SINGLE_ACTIVE', () => {
  const cases: Array<[string, string]> = [
    ['/dashboard', 'home'],
    ['/prospect', 'sales'],
    ['/leads', 'sales'],
    ['/leads/import', 'sales'],
    ['/upwork', 'sales'],
    ['/revenue/email', 'sales'],
    ['/opportunities', 'sales'],
    ['/chats', 'home'],
    ['/training', 'home'],
    ['/tasks', 'team'],
    ['/team', 'team'],
    ['/team/performance', 'team'],
    ['/team/profiles', 'profiles'],
    ['/team/targets', 'team'],
    ['/content', 'content'],
    ['/content/ideas', 'content'],
    ['/content/growth', 'content'],
    ['/reports/sales', 'reports'],
    ['/reports/pipeline', 'reports'],
    ['/performance', 'home'],
    ['/profile-intelligence', 'profiles'],
    ['/settings', 'settings'],
    ['/notifications', 'settings'],
    ['/admin/ai-usage', 'admin'],
    ['/admin/revenue-intelligence', 'admin'],
    ['/admin/command', 'admin'],
    ['/admin/people', 'admin'],
    ['/admin/scoring-qa', 'admin'],
  ]

  it('resolves exactly one primary domain per route', () => {
    for (const [pathname, expected] of cases) {
      expect(resolvePrimaryActiveId(pathname, admin), pathname).toBe(expected)
      // /admin/command is reached from two domains and /tasks follows the role.
      if (pathname !== '/admin/command' && pathname !== '/tasks') {
        expect(resolvePrimaryActiveId(pathname, admin), pathname).toBe(domainForPathname(pathname))
      }
    }
  })

  it('resolves /tasks to Today for reps and Team for managers', () => {
    expect(resolvePrimaryActiveId('/tasks', rep)).toBe('home')
    expect(resolvePrimaryActiveId('/tasks', manager)).toBe('team')
    expect(resolvePrimaryActiveId('/tasks', admin)).toBe('team')
    expect(domainForPathname('/tasks')).toBe('home')
  })

  it('maps routes with no dedicated domain to null, not a wrong guess', () => {
    expect(resolvePrimaryActiveId('/onboarding', admin)).toBeNull()
    expect(resolvePrimaryActiveId('/verify-email', admin)).toBeNull()
  })

  it('never exposes Team to a rep', () => {
    expect(resolvePrimaryActiveId('/team', rep)).toBeNull()
    expect(resolvePrimaryActiveId('/team/performance', rep)).toBeNull()
    expect(resolvePrimaryActiveId('/reports/sales', rep)).toBeNull()
  })

  it('keeps the rep consistency view reachable under Today', () => {
    expect(resolvePrimaryActiveId('/performance', rep)).toBe('home')
    expect(resolveSecondaryActiveId('home', '/performance', search(''), rep)).toBe('consistency')
    expect(secondaryItems('home', manager).map((i) => i.href)).not.toContain('/performance')
  })
})

describe('V3_NAV_SECONDARY_SINGLE_ACTIVE', () => {
  it('resolves /leads?view=pipeline to Pipeline, not its Leads alias', () => {
    expect(resolveSecondaryActiveId('sales', '/leads', search('view=pipeline'), rep)).toBe('pipeline')
    expect(resolveSecondaryActiveId('sales', '/leads', search(''), rep)).toBe('leads')
  })

  it('resolves Inbox view params to one queue item each under Today', () => {
    expect(resolveSecondaryActiveId('home', '/chats', search('view=waiting_me'), rep)).toBe('needs-reply')
    expect(resolveSecondaryActiveId('home', '/chats', search('view=followups'), rep)).toBe('follow-ups')
    expect(resolveSecondaryActiveId('home', '/chats', search('view=all'), rep)).toBe('all')
  })

  it('resolves the role default immediately when no view is in the URL', () => {
    expect(resolveSecondaryActiveId('home', '/chats', search(''), rep)).toBe('needs-reply')
    expect(resolveSecondaryActiveId('home', '/chats', search('lead=abc'), rep)).toBe('needs-reply')
    expect(resolveSecondaryActiveId('home', '/chats', search(''), admin)).toBe('all')
  })

  it('leaves secondary conditions to the Filters drawer (no sidebar item)', () => {
    for (const view of ['meeting_requests', 'proposal_requests', 'closed', 'over4h', 'over12h', 'unassigned', 'review']) {
      expect(resolveSecondaryActiveId('home', '/chats', search(`view=${view}`), admin)).toBeNull()
    }
  })

  it('resolves task views under the role-correct domain', () => {
    expect(secondaryItems('home', rep).map((i) => i.id)).toContain('my-tasks')
    expect(secondaryItems('team', admin).map((i) => i.id)).toContain('work')
    expect(resolveSecondaryActiveId('team', '/tasks', search(''), admin)).toBe('work')
    expect(resolveSecondaryActiveId('team', '/tasks', search('view=overdue'), admin)).toBe('work')
    expect(resolveSecondaryActiveId('home', '/tasks', search('view=overdue'), rep)).toBe('overdue')
    expect(resolveSecondaryActiveId('home', '/tasks', search('view=completed'), rep)).toBe('completed')
    // One destination per view: /tasks owns both personal and team work, so a
    // second "Team Tasks" item with the same href is a dead duplicate.
    expect(secondaryItems('team', admin).filter((item) => item.href === '/tasks')).toHaveLength(1)
    expect(secondaryItems('home', rep).filter((item) => item.href === '/tasks')).toHaveLength(1)
  })

  it('resolves Team surfaces to one item each', () => {
    expect(resolveSecondaryActiveId('team', '/team', search(''), manager)).toBe('people')
    expect(resolveSecondaryActiveId('profiles', '/team/profiles', search(''), manager)).toBe('profiles-directory')
    expect(resolveSecondaryActiveId('team', '/team/performance', search(''), manager)).toBe('performance')
    expect(resolveSecondaryActiveId('team', '/team/training', search(''), manager)).toBe('team-training')
    expect(resolveSecondaryActiveId('team', '/team/groups', search(''), manager)).toBe('groups')
    expect(resolveSecondaryActiveId('reports', '/reports/sales', search(''), admin)).toBe('report-sales')
    expect(resolveSecondaryActiveId('reports', '/reports/pipeline', search(''), admin)).toBe('report-pipeline')
    expect(resolveSecondaryActiveId('reports', '/reports/revenue', search(''), admin)).toBe('report-revenue')
    expect(resolveSecondaryActiveId('reports', '/reports/activity', search(''), admin)).toBe('report-activity')
  })

  it('resolves exactly one active secondary item across the route matrix', () => {
    const paths: Array<[string, string, RelayNavRoleFlags]> = [
      ['/prospect', '', rep],
      ['/leads', '', rep],
      ['/leads', 'view=pipeline', rep],
      ['/leads/import', '', rep],
      ['/upwork', '', rep],
      ['/revenue/email', '', rep],
      ['/opportunities', '', rep],
      ['/chats', 'view=closed', rep],
      ['/tasks', '', rep],
      ['/tasks', '', admin],
      ['/team', '', manager],
      ['/team/people', '', manager],
      ['/team/profiles', '', manager],
      ['/team/workload', '', manager],
      ['/team/activity', '', manager],
      ['/team/targets', '', manager],
      ['/team/performance', '', manager],
      ['/reports/sales', '', admin],
      ['/admin/command', '', manager],
      ['/content', '', rep],
      ['/content/ideas', '', rep],
      ['/content/growth', '', admin],
      ['/admin/ai-usage', '', admin],
      ['/admin/people', '', admin],
      ['/profile-intelligence', '', admin],
      ['/admin/scoring-qa', '', admin],
      ['/settings', '', rep],
    ]
    for (const [pathname, query, role] of paths) {
      const domain = resolvePrimaryActiveId(pathname, role)
      expect(domain, pathname).not.toBeNull()
      const active = resolveSecondaryActiveId(domain!, pathname, search(query), role)
      if (active === null) continue
      const matching = secondaryItems(domain!, role).filter((i) => i.id === active)
      expect(matching, pathname).toHaveLength(1)
    }
  })
})

describe('V3_NAV_CANONICAL_LABELS', () => {
  const banned = [
    'Chats',
    'Conversations',
    'Find leads',
    'Open Team',
    'Daily operations',
    'Search profile',
    'Relay Growth',
    'Home',
    'Jobs',
    'Content',
  ]

  it('uses no legacy alias as a navigation label', () => {
    const labels = NAV_DOMAINS.flatMap((d) => [d.label, ...d.secondary.map((i) => i.label)])
    for (const alias of banned) {
      expect(labels, alias).not.toContain(alias)
    }
  })

  it('gives every destination exactly one label within its domain', () => {
    for (const domain of NAV_DOMAINS) {
      const labels = [domain.label, ...domain.secondary.map((i) => i.label)]
      expect(new Set(labels).size, domain.id).toBe(labels.length)
    }
  })

  it('uses the canonical label for each mapped destination', () => {
    const byHref = (href: string) =>
      NAV_DOMAINS.flatMap((d) => d.secondary).find((i) => i.href === href)?.label
    expect(byHref('/leads')).toBe('Leads')
    expect(byHref('/leads?view=pipeline')).toBe('Pipeline')
    expect(byHref('/team')).toBe('People')
    expect(byHref('/team/profiles')).toBe('Directory')
    expect(byHref('/content/ideas')).toBe('Ideas')
    expect(byHref('/content/growth')).toBe('Growth')
    expect(byHref('/sales?channel=upwork')).toBe('Upwork')
    expect(byHref('/sales?channel=direct-apply')).toBe('Direct Apply')
    expect(byHref('/admin/profile-optimization')).toBe('Optimization')
    expect(byHref('/prospect')).toBe('Prospects')
    expect(byHref('/reports/sales')).toBe('Sales')
    const adminItem = (href: string) =>
      NAV_DOMAINS.find((d) => d.id === 'admin')!.secondary.find((i) => i.href === href)?.label
    expect(adminItem('/admin/command')).toBe('Overview')
    expect(adminItem('/admin/control-center')).toBe('Issues & Data')
    expect(adminItem('/admin/people')).toBe('People & Roles')
    expect(adminItem('/admin/system')).toBe('System / Quality')
    expect(adminItem('/admin/channels')).toBe('Channels')
    expect(adminItem('/admin/knowledge')).toBe('Knowledge')
    expect(adminItem('/admin/targets')).toBe('Work Setup')
  })
})

describe('V3_NAV_ROLE_VISIBILITY', () => {
  it('rep sees Today, Sales, Projects, Studio, Settings', () => {
    expect(visibleDomains(rep).map((d) => d.id)).toEqual(['home', 'sales', 'jobs', 'content', 'settings'])
  })

  it('manager adds Team but not Admin', () => {
    const ids = visibleDomains(manager).map((d) => d.id)
    expect(ids).toContain('team')
    expect(ids).not.toContain('admin')
  })

  it('admin and owner see Admin', () => {
    expect(visibleDomains(admin).map((d) => d.id)).toContain('admin')
    expect(visibleDomains(owner).map((d) => d.id)).toContain('admin')
  })

  it('growth access is independent of admin rights', () => {
    const growthOnly: RelayNavRoleFlags = { isOwner: false, isAdmin: false, isManager: false, canGrowth: true }
    const ids = visibleDomains(growthOnly).map((d) => d.id)
    expect(ids).toContain('growth')
    expect(ids).not.toContain('admin')
    expect(visibleDomains(rep).map((d) => d.id)).not.toContain('growth')
  })

  it('Team carries the consolidated operating surfaces', () => {
    const hrefs = secondaryItems('team', owner).map((i) => i.href)
    for (const href of ['/team', '/tasks', '/team/performance']) {
      expect(hrefs).toContain(href)
    }
  })

  it('managers reach People through Team; admins reach People & Roles through Admin', () => {
    expect(secondaryItems('team', manager).map((i) => i.href)).toContain('/team')
    expect(secondaryItems('team', admin).map((i) => i.href)).not.toContain('/admin/people')
    expect(secondaryItems('admin', admin).map((i) => i.href)).toContain('/admin/people')
  })

  it('admin-only secondary items are hidden from reps and managers', () => {
    for (const role of [rep, manager]) {
      expect(secondaryItems('sales', role).map((i) => i.href)).not.toContain('/accounts')
      expect(secondaryItems('content', role).map((i) => i.href)).not.toContain('/content/growth')
      expect(secondaryItems('jobs', role).map((i) => i.href)).not.toContain('/jobs?view=sources')
    }
  })

  it('profiles are a primary management capability, not an owner-only admin extra', () => {
    expect(secondaryItems('profiles', manager).map((i) => i.href)).toContain('/team/profiles')
    expect(secondaryItems('profiles', admin).map((i) => i.href)).toContain('/team/profiles')
    expect(NAV_DOMAINS.find((d) => d.id === 'admin')!.secondary.map((i) => i.href)).not.toContain(
      '/manage-profiles',
    )
  })
})

describe('V3_NAV_HIDDEN_FEATURES_EXPOSED', () => {
  const required: Array<[string, RelayNavRoleFlags]> = [
    ['/leads/import', rep],
    ['/sales?channel=upwork', rep],
    ['/team/groups', manager],
    ['/content/ideas', rep],
    ['/content/growth', admin],
    ['/admin/system', admin],
    ['/sales?channel=email', rep],
    ['/team/profiles', manager],
    ['/training', rep],
    ['/performance', rep],
    ['/tasks', rep],
    ['/tasks', admin],
    ['/reports/sales', admin],
    ['/opportunities', rep],
  ]

  it('every formerly hidden feature has a nav entry point', () => {
    for (const [href, role] of required) {
      const domain = resolvePrimaryActiveId(new URL(href, 'https://relay.test').pathname, role)
      expect(domain, href).not.toBeNull()
      const items = secondaryItems(domain!, role).map((i) => i.href)
      expect(items, `${href} for role ${JSON.stringify(role)}`).toContain(href)
    }
  })

  it('V3_STUDIO_NAV_VISIBLE: Studio is directly reachable', () => {
    const studio = visibleDomains(rep).find((d) => d.id === 'content')
    expect(studio).toBeDefined()
    expect(studio!.href).toBe('/content')
    expect(studio!.label).toBe('Studio')
  })

  it('V3_CONTENT_RAIL: Ideas for every role, Growth for admins', () => {
    const repHrefs = secondaryItems('content', rep).map((i) => i.href)
    expect(repHrefs).toContain('/content/ideas')
    expect(repHrefs).not.toContain('/content/growth')
    expect(secondaryItems('content', admin).map((i) => i.href)).toContain('/content/growth')
  })
})

describe('V3_NAV_BREADCRUMB', () => {
  it('builds a two-level breadcrumb from the canonical hierarchy', () => {
    expect(navBreadcrumb('/leads', search(''), rep)).toMatchObject({
      domainLabel: 'Sales',
      itemLabel: 'Leads',
    })
    expect(navBreadcrumb('/leads', search('view=pipeline'), rep)).toMatchObject({
      domainLabel: 'Sales',
      itemLabel: 'Pipeline',
    })
    expect(navBreadcrumb('/team/performance', search(''), manager)).toMatchObject({
      domainLabel: 'Team',
      itemLabel: 'Performance',
    })
    expect(navBreadcrumb('/reports/sales', search(''), admin)).toMatchObject({
      domainLabel: 'Reports',
      itemLabel: 'Sales',
    })
    expect(navBreadcrumb('/sales', search('channel=linkedin'), rep)).toMatchObject({
      domainLabel: 'Sales',
      itemLabel: 'LinkedIn',
    })
    expect(navBreadcrumb('/tasks', search(''), rep)).toMatchObject({
      domainLabel: 'Today',
      itemLabel: 'My Tasks',
    })
    expect(navBreadcrumb('/tasks', search(''), admin)).toMatchObject({
      domainLabel: 'Team',
      itemLabel: 'Work',
    })
    expect(navBreadcrumb('/admin/system', search(''), admin)).toMatchObject({
      domainLabel: 'Admin',
      itemLabel: 'System / Quality',
    })
  })

  it('omits the item level when the domain has no matching secondary item', () => {
    expect(navBreadcrumb('/dashboard', search(''), rep)).toMatchObject({
      domainLabel: 'Today',
      itemLabel: null,
    })
  })
})

describe('V3_NAV_MOBILE', () => {
  it('rep gets Today, Sales, Projects, More', () => {
    expect(mobileNavItems(rep).map((i) => i.id)).toEqual(['home', 'sales', 'jobs', 'more'])
    expect(mobileNavItems(rep).map((i) => i.label)).toEqual(['Today', 'Sales', 'Projects', 'More'])
  })

  it('manager gets Today, Team, Sales, More', () => {
    expect(mobileNavItems(manager).map((i) => i.id)).toEqual(['home', 'team', 'sales', 'more'])
    expect(mobileNavItems(manager).map((i) => i.label)).toEqual(['Today', 'Team', 'Sales', 'More'])
  })

  it('More sheet contains every domain the bottom bar omits, and nothing it already shows', () => {
    const repSheet = moreSheetSections(rep)
    const repBottomBar = mobileNavItems(rep).map((i) => i.id)
    expect(repSheet.map((s) => s.id)).toEqual(['content', 'settings'])
    for (const id of repSheet.map((s) => s.id)) {
      expect(repBottomBar).not.toContain(id)
    }

    expect(moreSheetSections(manager).map((s) => s.id)).toEqual([
      'jobs',
      'content',
      'profiles',
      'reports',
      'settings',
    ])
    expect(moreSheetSections(owner).map((s) => s.id)).toEqual([
      'jobs',
      'content',
      'profiles',
      'reports',
      'integrations',
      'settings',
      'admin',
      'growth',
    ])
  })

  it('More sheet never lists a domain the role cannot open', () => {
    expect(moreSheetSections(rep).map((s) => s.id)).not.toContain('admin')
    expect(moreSheetSections(manager).map((s) => s.id)).not.toContain('admin')
    expect(moreSheetSections(admin).map((s) => s.id)).toContain('admin')
  })
})

describe('domainForPathname', () => {
  it('routes admin-owned URLs to the domain that owns the feature', () => {
    expect(domainForPathname('/admin/command')).toBe('admin')
    expect(domainForPathname('/admin/command/abc')).toBe('admin')
    expect(domainForPathname('/admin/ai-usage')).toBe('admin')
    expect(domainForPathname('/admin/revenue-intelligence')).toBe('admin')
    expect(domainForPathname('/admin/people')).toBe('admin')
  })

  it('resolves the Admin entry to the admin domain', () => {
    expect(resolvePrimaryActiveId('/admin/command', admin)).toBe('admin')
    expect(resolvePrimaryActiveId('/admin/command/abc', admin)).toBe('admin')
    expect(resolvePrimaryActiveId('/admin/command', manager)).toBe('team')
    expect(resolvePrimaryActiveId('/admin/command', rep)).toBeNull()
    expect(domainForPathname('/admin/command')).toBe('admin')
  })

  it('keeps conversation surfaces under Today', () => {
    expect(domainForPathname('/chats')).toBe('home')
    // /inbound was retired as a second Inbox and now redirects to /chats.
    expect(domainForPathname('/inbound')).toBeNull()
    expect(domainForPathname('/archive')).toBe('sales')
  })

  it('no longer resolves deleted routes', () => {
    expect(domainForPathname('/relay')).toBeNull()
  })
})

// ─── Final shell contract (Phases 5–6, 24) ──────────────────────────────────

const ROUTE_MATRIX: Array<[string, string]> = [
  ['/dashboard', 'home'],
  ['/prospect', 'sales'],
  ['/leads', 'sales'],
  ['/leads/l1', 'sales'],
  ['/chats', 'home'],
  ['/tasks', 'team'],
  ['/team', 'team'],
  ['/team/m1', 'team'],
  ['/content', 'content'],
  ['/content/ideas', 'content'],
  ['/content/growth', 'content'],
  ['/reports/sales', 'reports'],
  ['/reports/pipeline', 'reports'],
  ['/team/performance', 'team'],
  ['/reports/revenue', 'reports'],
  ['/settings', 'settings'],
  ['/notifications', 'settings'],
  ['/admin/command', 'admin'],
  ['/admin/people', 'admin'],
]

describe('V3_PRIMARY_NAV_SINGLE_ACTIVE', () => {
  it('resolves exactly one primary domain for every route in the matrix', () => {
    for (const [pathname, expected] of ROUTE_MATRIX) {
      expect(resolvePrimaryActiveId(pathname, admin), pathname).toBe(expected)
    }
  })

  it('never resolves two primary domains for one route', () => {
    for (const [pathname] of ROUTE_MATRIX) {
      const active = visibleDomains(admin).filter((d) => resolvePrimaryActiveId(pathname, admin) === d.id)
      expect(active, pathname).toHaveLength(1)
    }
  })
})

describe('V3_SECONDARY_NAV_SINGLE_ACTIVE', () => {
  it('resolves at most one secondary item per route', () => {
    for (const [pathname] of ROUTE_MATRIX) {
      const domain = resolvePrimaryActiveId(pathname, admin)
      if (!domain) continue
      const active = resolveSecondaryActiveId(domain, pathname, search(''), admin)
      if (!active) continue
      expect(
        secondaryItems(domain, admin).filter((i) => i.id === active),
        pathname,
      ).toHaveLength(1)
    }
  })

  it('resolves query-scoped views to exactly one item', () => {
    expect(resolveSecondaryActiveId('sales', '/leads', search('view=pipeline'), admin)).toBe('pipeline')
    // /tasks owns both personal and team work, so a query view resolves to the
    // single Work entry rather than a second item.
    expect(resolveSecondaryActiveId('team', '/tasks', search('view=overdue'), admin)).toBe('work')
    expect(resolveSecondaryActiveId('home', '/chats', search('view=waiting_me'), admin)).toBe('needs-reply')
  })
})

describe('V3_NAV_ROUTE_MATRIX', () => {
  const expectations: Array<[string, string, string | null]> = [
    ['/dashboard', 'home', null],
    ['/prospect', 'sales', 'prospects'],
    ['/leads', 'sales', 'leads'],
    ['/leads/import', 'sales', 'import'],
    ['/chats', 'home', 'all'],
    ['/tasks', 'team', 'work'],
    ['/content', 'content', null],
    ['/content/ideas', 'content', 'ideas'],
    ['/content/growth', 'content', 'growth'],
    ['/reports/sales', 'reports', 'report-sales'],
    ['/reports/pipeline', 'reports', 'report-pipeline'],
    ['/team/performance', 'team', 'performance'],
    ['/reports/revenue', 'reports', 'report-revenue'],
    ['/settings', 'settings', 'account'],
    ['/admin/people', 'admin', 'people-roles'],
  ]

  it('maps every route to its domain and secondary destination', () => {
    for (const [pathname, domain, secondaryId] of expectations) {
      expect(resolvePrimaryActiveId(pathname, admin), pathname).toBe(domain)
      expect(resolveSecondaryActiveId(domain, pathname, search(''), admin), pathname).toBe(secondaryId)
    }
  })

  it('never leaves a real feature without a rail entry point', () => {
    for (const [pathname, domain] of ROUTE_MATRIX) {
      const items = secondaryItems(domain, admin).map((i) => i.href)
      const resolved = resolveSecondaryActiveId(domain, pathname, search(''), admin)
      if (!resolved) continue
      expect(items, pathname).toContain(
        secondaryItems(domain, admin).find((i) => i.id === resolved)!.href,
      )
    }
  })
})

describe('V3_NESTED_ROUTE_SELECTION', () => {
  it('keeps the parent destination active on record detail', () => {
    expect(resolvePrimaryActiveId('/leads/l1', rep)).toBe('sales')
    expect(resolveSecondaryActiveId('sales', '/leads/l1', search(''), rep)).toBe('leads')
    expect(resolvePrimaryActiveId('/accounts/acme', admin)).toBe('sales')
    expect(resolveSecondaryActiveId('sales', '/accounts/acme', search(''), admin)).toBe('companies')
    expect(resolvePrimaryActiveId('/profile-intelligence?tab=identities', admin)).toBe('profiles')
  })

  it('does not let a query-scoped alias claim a sibling route', () => {
    expect(resolveSecondaryActiveId('sales', '/leads/import', search(''), admin)).toBe('import')
    expect(resolveSecondaryActiveId('sales', '/leads/l1', search('view=pipeline'), admin)).toBe('leads')
  })

  it('hides the secondary rail only where the page owns its own sub-nav', () => {
    expect(pageOwnsSubNav('/chats')).toBe(true)
    expect(pageOwnsSubNav('/leads/l1')).toBe(true)
    expect(pageOwnsSubNav('/team')).toBe(true)
    expect(pageOwnsSubNav('/team/m1')).toBe(true)
    expect(pageOwnsSubNav('/leads')).toBe(false)
    expect(pageOwnsSubNav('/team/profiles')).toBe(false)
    expect(pageOwnsSubNav('/upwork/123')).toBe(false)
    expect(navBreadcrumb('/leads/l1', search(''), rep)).toMatchObject({
      domainLabel: 'Sales',
      itemLabel: 'Leads',
    })
  })
})

describe('ADMIN_ENTRY_IS_REACHABLE', () => {
  it('the Admin domain points at a real admin page, not a redirect into Team', () => {
    const adminDomain = NAV_DOMAINS.find((domain) => domain.id === 'admin')
    expect(adminDomain).toBeTruthy()
    expect(adminDomain!.href).toBe('/admin/command')
    expect(domainForPathname(adminDomain!.href)).toBe('admin')
  })

  it('the /admin landing resolves to the admin domain', () => {
    expect(domainForPathname('/admin')).toBe('admin')
    expect(resolvePrimaryActiveId('/admin', admin)).toBe('admin')
  })

  it('admin secondary items are admin routes or Today entry points', () => {
    const todayEntries = new Set(['/dashboard'])
    for (const item of secondaryItems('admin', admin)) {
      const path = item.href.split('?')[0]
      const domain = domainForPathname(path)
      expect(domain === 'admin' || todayEntries.has(path), item.href).toBe(true)
    }
  })
})

describe('V22 sales channel navigation', () => {
  it('exposes the required channels exactly once each', () => {
    const hrefs = secondaryItems('sales', rep).map((item) => item.href)
    for (const key of ['linkedin', 'upwork', 'email', 'direct-apply']) {
      expect(hrefs.filter((href) => href === `/sales?channel=${key}`)).toHaveLength(1)
    }
  })

  it('appends additional authorized channels once, no matter how many profiles use them', () => {
    const items = salesChannelItems([
      { key: 'acme', label: 'Acme Outreach' },
      { key: 'acme', label: 'Acme Outreach' },
      { key: 'acme', label: 'Acme Outreach' },
      { key: 'other', label: 'Other' },
      { key: 'linkedin', label: 'LinkedIn' },
    ])
    expect(items.map((item) => item.id)).toEqual(['sales-channel-acme'])
  })

  it('the overview destination does not collide with a channel filter', () => {
    expect(secondaryItems('sales', rep).find((item) => item.id === 'sales-overview')?.href).toBe('/sales')
  })
})
