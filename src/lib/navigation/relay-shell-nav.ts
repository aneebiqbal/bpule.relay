/**
 * Relay ERP navigation — one canonical, role-aware information architecture.
 *
 * Five operating domains answer "where am I?": Today, Team, Sales, Projects,
 * Studio. Everything else is a function inside one of them (secondary rail) or
 * utility (Settings, Admin). The resolvers below are the single authority for
 * the exactly-one-active-item contract.
 */

import {
  House,
  Target,
  Users,
  PenLine,
  Settings,
  ShieldCheck,
  Briefcase,
  ChartLine,
  ChartColumn,
  IdCard,
  Plug,
  type LucideIcon,
} from 'lucide-react'
import { INBOX_PRIMARY_VIEWS, inboxViewHref } from '@/lib/navigation/inbox-nav'

export type RelayNavDomain =
  | 'home'
  | 'team'
  | 'sales'
  | 'jobs'
  | 'content'
  | 'profiles'
  | 'reports'
  | 'integrations'
  | 'growth'
  | 'settings'
  | 'admin'

/** A channel the organization actually operates, derived from its identities. */
export interface SalesChannelRef {
  /** Canonical channel key (registry id when configured). */
  key: string
  label: string
}

export interface RelayNavRoleFlags {
  isOwner: boolean
  isAdmin: boolean
  isManager: boolean
  /** Growth marketing access without unrestricted admin rights. */
  canGrowth: boolean
}

export interface RelaySecondaryItem {
  id: string
  label: string
  /** May include a query string, e.g. `/leads?view=pipeline`. */
  href: string
  visible?: (role: RelayNavRoleFlags) => boolean
  /** Optional group heading inside the secondary rail. */
  group?: string
}

export interface RelayPrimaryDomain {
  id: RelayNavDomain
  label: string
  /** Representative href for the domain itself. */
  href: string
  icon: LucideIcon
  visible: (role: RelayNavRoleFlags) => boolean
  secondary: RelaySecondaryItem[]
}

const everyone = () => true
const managerUp = (role: RelayNavRoleFlags) => role.isManager || role.isAdmin || role.isOwner
/** Managers only — admins reach the same surface through the Admin domain. */
const adminUp = (role: RelayNavRoleFlags) => role.isAdmin || role.isOwner

export const NAV_DOMAINS: RelayPrimaryDomain[] = [
  {
    id: 'home',
    label: 'Today',
    href: '/dashboard',
    icon: House,
    visible: everyone,
    secondary: [
      // Personal work belongs to Today for reps. Managers reach the same
      // /tasks surface through Team → Work, where team scope is the default.
      { id: 'my-tasks', label: 'My Tasks', href: '/tasks', visible: (role) => !managerUp(role), group: 'Daily' },
      { id: 'today', label: 'Due Today', href: '/tasks?view=today', visible: (role) => !managerUp(role), group: 'Daily' },
      { id: 'overdue', label: 'Overdue', href: '/tasks?view=overdue', visible: (role) => !managerUp(role), group: 'Daily' },
      { id: 'upcoming', label: 'Upcoming', href: '/tasks?view=upcoming', visible: (role) => !managerUp(role), group: 'Daily' },
      { id: 'completed', label: 'Completed', href: '/tasks?view=completed', visible: (role) => !managerUp(role), group: 'Daily' },
      { id: 'training', label: 'Training', href: '/training', visible: (role) => !managerUp(role), group: 'Daily' },
      // Rep consistency surface ("Your Consistency") — a personal view, not a
      // manager report, so it stays under Today.
      { id: 'consistency', label: 'Consistency', href: '/performance', visible: (role) => !managerUp(role), group: 'Daily' },
      // One canonical Inbox contract: the four primary views. Secondary
      // conditions live in the /chats Filters drawer, not in global navigation.
      ...INBOX_PRIMARY_VIEWS.map((view) => ({
        id: view.id,
        label: view.label,
        href: inboxViewHref(view.value),
        group: 'Inbox',
      })),
    ],
  },
  {
    id: 'team',
    label: 'Team',
    href: '/team',
    icon: Users,
    visible: managerUp,
    secondary: [
      { id: 'people', label: 'People', href: '/team', group: 'People' },
      { id: 'team-training', label: 'Training', href: '/team/training', group: 'People' },
      { id: 'groups', label: 'Structure', href: '/team/groups', group: 'People' },
      { id: 'work', label: 'Work', href: '/tasks', group: 'Work' },
      { id: 'performance', label: 'Performance', href: '/team/performance', group: 'Insights' },
      // Organization-wide communication quality: directory, flags, review,
      // coaching and approved learning. Replaces the old /manager/feedback.
      { id: 'quality', label: 'Quality', href: '/team/quality', group: 'Insights' },
    ],
  },
  {
    id: 'sales',
    label: 'Sales',
    href: '/sales',
    icon: Target,
    visible: everyone,
    secondary: [
      { id: 'sales-overview', label: 'Overview', href: '/sales' },
      { id: 'prospects', label: 'Prospects', href: '/prospect', group: 'Prospecting' },
      { id: 'leads', label: 'Leads', href: '/leads', group: 'Prospecting' },
      { id: 'pipeline', label: 'Pipeline', href: '/leads?view=pipeline', group: 'Prospecting' },
      // Qualified opportunity pipeline — dossiers with evidence, fit and next action.
      { id: 'opportunities', label: 'Opportunities', href: '/opportunities', group: 'Prospecting' },
      { id: 'companies', label: 'Companies', href: '/accounts', visible: adminUp, group: 'Prospecting' },
      { id: 'import', label: 'Import Leads', href: '/leads/import', group: 'Prospecting' },
      // Channel-level navigation: each channel appears exactly once, no matter
      // how many professional profiles sit on it. The accounts live inside the
      // channel workspace behind a searchable selector.
      { id: 'channel-linkedin', label: 'LinkedIn', href: '/sales?channel=linkedin', group: 'Channels' },
      { id: 'channel-upwork', label: 'Upwork', href: '/sales?channel=upwork', group: 'Channels' },
      { id: 'channel-email', label: 'Email', href: '/sales?channel=email', group: 'Channels' },
      { id: 'channel-direct-apply', label: 'Direct Apply', href: '/sales?channel=direct-apply', group: 'Channels' },
      { id: 'channel-optimization', label: 'Optimization', href: '/admin/profile-optimization', visible: adminUp, group: 'Channels' },
    ],
  },
  {
    id: 'jobs',
    label: 'Projects',
    href: '/jobs',
    icon: Briefcase,
    visible: everyone,
    secondary: [
      { id: 'shortlist', label: 'Ready Today', href: '/jobs?view=shortlist', group: 'Discover' },
      { id: 'prepared', label: 'Prepared', href: '/jobs?view=prepared', group: 'Pipeline' },
      { id: 'in-progress', label: 'In Progress', href: '/jobs?view=in-progress', group: 'Pipeline' },
      { id: 'history', label: 'History', href: '/jobs?view=history', group: 'Pipeline' },
      { id: 'latest', label: 'Discover', href: '/jobs?view=latest', group: 'Discover' },
      { id: 'sources', label: 'Sources & Health', href: '/jobs?view=sources', visible: adminUp, group: 'System' },
    ],
  },
  {
    id: 'content',
    label: 'Studio',
    href: '/content',
    icon: PenLine,
    visible: everyone,
    secondary: [
      { id: 'ideas', label: 'Ideas', href: '/content/ideas' },
      { id: 'drafts', label: 'Drafts', href: '/content/drafts' },
      { id: 'growth', label: 'Growth', href: '/content/growth', visible: adminUp },
      { id: 'review', label: 'Review', href: '/content/review' },
      { id: 'research', label: 'Research', href: '/content/research' },
    ],
  },
  {
    id: 'profiles',
    label: 'Profiles',
    href: '/team/profiles',
    icon: IdCard,
    visible: managerUp,
    secondary: [
      { id: 'profiles-directory', label: 'Directory', href: '/team/profiles' },
      { id: 'profiles-intelligence', label: 'Intelligence', href: '/profile-intelligence' },
      { id: 'profiles-optimization', label: 'Optimization', href: '/admin/profile-optimization', visible: adminUp },
    ],
  },
  {
    id: 'reports',
    label: 'Reports',
    href: '/reports/business',
    icon: ChartColumn,
    visible: managerUp,
    secondary: [
      { id: 'report-business', label: 'Business', href: '/reports/business' },
      { id: 'report-sales', label: 'Sales', href: '/reports/sales' },
      { id: 'report-pipeline', label: 'Pipeline', href: '/reports/pipeline' },
      { id: 'report-revenue', label: 'Revenue', href: '/reports/revenue' },
      { id: 'report-activity', label: 'Activity', href: '/reports/activity' },
    ],
  },
  {
    id: 'integrations',
    label: 'Integrations',
    href: '/admin/integrations',
    icon: Plug,
    visible: adminUp,
    secondary: [{ id: 'integrations-connections', label: 'Connections', href: '/admin/integrations' }],
  },
  {
    id: 'settings',
    label: 'Settings',
    href: '/settings',
    icon: Settings,
    visible: everyone,
    secondary: [
      { id: 'account', label: 'My Account', href: '/settings', group: 'Account' },
      { id: 'notifications', label: 'Notifications', href: '/notifications', group: 'Account' },
    ],
  },
  {
    id: 'admin',
    label: 'Admin',
    href: '/admin/command',
    icon: ShieldCheck,
    visible: adminUp,
    secondary: [
      // The Admin overview is the landing: organization, AI operations,
      // commercial intelligence and system health. Issues & Data is secondary.
      { id: 'control-center', label: 'Overview', href: '/admin/command', group: 'Operations' },
      // Secondary diagnostic view (assignment drift, data tools) — not the landing.
      { id: 'issues-data', label: 'Issues & Data', href: '/admin/control-center', group: 'Operations' },
      { id: 'people-roles', label: 'People & Roles', href: '/admin/people', group: 'Operations' },
      // Admin configures who works what and how much; Team reviews progress.
      { id: 'admin-targets', label: 'Work Setup', href: '/admin/targets', group: 'Operations' },
      // Channel + activity catalog feeding Work Setup; no separate system.
      { id: 'admin-channels', label: 'Channels', href: '/admin/channels', group: 'Operations' },
      // Reusable requirement shapes applied through the canonical Work Setup writer.
      { id: 'admin-work-templates', label: 'Work Templates', href: '/admin/work-templates', group: 'Operations' },
      // Assigned profile-field improvements, driven from Profile 360.
      { id: 'admin-profile-optimization', label: 'Profile Optimization', href: '/admin/profile-optimization', group: 'Operations' },
      // Manual Fiverr / Contra preparation. No external publishing.
      { id: 'admin-marketplace', label: 'Marketplaces', href: '/admin/marketplace', group: 'Operations' },
      // Departure / reassignment transfer of operational ownership.
      { id: 'admin-handoff', label: 'Handoffs', href: '/admin/handoff', group: 'Operations' },
      { id: 'revenue-intelligence', label: 'Revenue Intelligence', href: '/admin/revenue-intelligence', group: 'Intelligence' },
      { id: 'ai-operations', label: 'AI Operations', href: '/admin/ai-operations', group: 'Intelligence' },
      { id: 'admin-intelligence', label: 'Executive Brief', href: '/admin/intelligence', group: 'Intelligence' },
      // Marketing analytics: visitors, sources, conversions, activation,
      // retention and campaigns. Reached through the Growth domain, which a
      // marketing specialist can hold without admin rights.
      { id: 'admin-knowledge', label: 'Knowledge', href: '/admin/knowledge', group: 'Intelligence' },
      // Engineering / quality tooling lives behind one secondary entry, never
      // beside the daily operating surfaces.
      { id: 'system-quality', label: 'System / Quality', href: '/admin/system', group: 'System' },
      { id: 'admin-deployments', label: 'Deployment', href: '/admin/deployments', group: 'System' },
    ],
  },
  {
    // Dedicated marketing workspace. Visible to anyone holding the growth
    // capability, so a marketing specialist never needs admin rights.
    id: 'growth',
    label: 'Growth',
    href: '/admin/growth',
    icon: ChartLine,
    visible: (role) => role.canGrowth,
    secondary: [
      { id: 'growth-home', label: 'Growth Home', href: '/admin/growth', group: 'Analytics' },
      { id: 'growth-dashboard', label: 'Analytics', href: '/admin/growth-dashboard', group: 'Analytics' },
      { id: 'growth-marketing', label: 'Marketing Ops', href: '/admin/marketing', group: 'Analytics' },
      { id: 'seo', label: 'SEO Metadata', href: '/admin/seo', group: 'Analytics' },
    ],
  },
]

/** Primary domains shown above the divider; Settings, Admin and Growth sit below it. */
export const PRIMARY_MAIN_IDS: RelayNavDomain[] = ['home', 'team', 'sales', 'jobs', 'content']
export const PRIMARY_UTILITY_IDS: RelayNavDomain[] = [
  'profiles',
  'reports',
  'integrations',
  'settings',
  'admin',
  'growth',
]

/** Channels that always lead Sales when the organization operates them. */
const STATIC_SALES_CHANNEL_KEYS = ['linkedin', 'upwork', 'email', 'direct-apply']

/** Channels that are represented by a static Sales destination already. */
const RESERVED_SALES_CHANNELS = new Set([
  ...STATIC_SALES_CHANNEL_KEYS,
  'other',
  'general',
  'direct_replies',
])

/**
 * Additional enabled channels, each rendered exactly once at the end of the
 * Sales rail. Derived from the identities the caller is authorized to work, so
 * a custom channel appears once no matter how many profiles use it.
 */
export function salesChannelItems(channels: readonly SalesChannelRef[] = []): RelaySecondaryItem[] {
  const seen = new Set<string>()
  const items: RelaySecondaryItem[] = []
  for (const channel of channels) {
    const key = channel.key.trim()
    if (!key || seen.has(key) || RESERVED_SALES_CHANNELS.has(key)) continue
    seen.add(key)
    items.push({
      id: `sales-channel-${key}`,
      label: channel.label || key,
      href: `/sales?channel=${encodeURIComponent(key)}`,
      group: 'Channels',
    })
  }
  return items
}

// ─── Domain resolution ──────────────────────────────────────────────────────

/**
 * Pathname → domain. This is the role-neutral default; `resolvePrimaryActiveId`
 * applies the role split for shared work surfaces (`/tasks`).
 */
export function domainForPathname(pathname: string): RelayNavDomain | null {
  if (
    pathname === '/dashboard' ||
    pathname === '/chats' ||
    pathname.startsWith('/chats/')
  ) {
    return 'home'
  }
  // /tasks is Today for reps and Team for managers — see resolvePrimaryActiveId.
  if (pathname === '/tasks' || pathname.startsWith('/tasks/')) return 'home'
  if (pathname === '/training') return 'home'
  if (pathname === '/sales' || pathname.startsWith('/sales/')) return 'sales'
  if (pathname === '/opportunities' || pathname.startsWith('/opportunities/')) return 'sales'
  // Profile management is its own primary destination; the legacy routes keep
  // their deep links but resolve to Profiles.
  if (
    pathname === '/team/profiles' ||
    pathname.startsWith('/team/profiles/') ||
    pathname.startsWith('/profile-intelligence') ||
    pathname.startsWith('/profiles') ||
    pathname.startsWith('/manage-profiles')
  ) {
    return 'profiles'
  }
  if (pathname === '/jobs' || pathname.startsWith('/jobs/')) return 'jobs'
  // Profiles and identities are Team capabilities; /profile-intelligence is the
  // implementation route behind Team → Profiles, and the legacy /profiles and
  // /manage-profiles URLs resolve there too.
  if (
    pathname.startsWith('/team') ||
    pathname.startsWith('/manager') ||
    pathname.startsWith('/accountability') ||
    pathname.startsWith('/profile-intelligence') ||
    pathname.startsWith('/profiles') ||
    pathname.startsWith('/manage-profiles')
  ) {
    return 'team'
  }
  if (pathname.startsWith('/content') || pathname.startsWith('/studio')) return 'content'
  // Analytics live in their own primary destination, out of Today's first viewport.
  if (pathname.startsWith('/reports')) return 'reports'
  // /performance is the rep's personal consistency view; managers reach team
  // performance through /team/performance.
  if (pathname.startsWith('/performance')) return 'home'
  if (pathname === '/settings' || pathname === '/account' || pathname === '/notifications') return 'settings'
  if (
    pathname === '/accounts' ||
    pathname.startsWith('/accounts/') ||
    pathname.startsWith('/prospect') ||
    pathname.startsWith('/leads') ||
    pathname.startsWith('/upwork') ||
    pathname.startsWith('/archive') ||
    pathname.startsWith('/revenue/email')
  ) {
    return 'sales'
  }
  if (pathname === '/admin/integrations') return 'integrations'
  if (
    pathname === '/admin/growth' ||
    pathname === '/admin/growth-dashboard' ||
    pathname === '/admin/marketing' ||
    pathname === '/admin/seo'
  ) {
    return 'growth'
  }
  // /workspace/[id] is a rep's assigned-channel workspace, not an Admin
  // surface: the derived "My workspaces" rail owns its active state, so the
  // domain resolver stays silent and never highlights Admin for a rep.
  if (pathname.startsWith('/admin') || pathname.startsWith('/facts')) {
    return 'admin'
  }
  return null
}

/**
 * Routes whose page renders its own sub-navigation. The shell's secondary rail
 * steps aside on exactly these, so a page never shows two competing sub-navs.
 *
 * This is the single authority for rail visibility — the shell has no
 * page-specific logic of its own. Anything not listed keeps the domain rail.
 */
const PAGE_OWNED_SUB_NAV: RegExp[] = [
  // Today is the home domain itself: it owns its period/date controls, so the
  // shell's inbox-only section rail would be a redundant second navigation.
  /^\/dashboard(\/|$)/,
  /^\/chats(\/|$)/,
  /^\/notifications(\/|$)/,
  /^\/team\/?$/,
  /^\/team\/targets(\/|$)/,
  /^\/content\/ideas(\/|$)/,
  // Company keys are names, not ids, so any /accounts/<key> owns its tabs.
  /^\/accounts\/[^/]+/,
  // A team group owns its own section tabs (overview / people / leads / ...).
  /^\/team\/groups\/[^/]+/,
  // Job detail owns its own match/document/application workflow.
  /^\/jobs\/[^/]+/,
  // Record details own tabs only when the segment is a record, not a list page.
  /^\/leads\/(?!import$|new$)[^/]+/,
  /^\/team\/(?!people$|profiles$|coverage$|workload$|targets$|activity$|performance$|groups$|eval$|quality$|fixture-)[^/]+/,
]

/** True when the active page renders its own sub-nav and the shell rail must hide. */
export function pageOwnsSubNav(pathname: string): boolean {
  return PAGE_OWNED_SUB_NAV.some((pattern) => pattern.test(pathname))
}

export function visibleDomains(role: RelayNavRoleFlags): RelayPrimaryDomain[] {
  return NAV_DOMAINS.filter((d) => d.visible(role))
}

export function secondaryItems(
  domain: RelayNavDomain,
  role: RelayNavRoleFlags,
  channels?: readonly SalesChannelRef[],
): RelaySecondaryItem[] {
  const config = NAV_DOMAINS.find((d) => d.id === domain)
  if (!config || !config.visible(role)) return []
  const items = config.secondary.filter((item) => !item.visible || item.visible(role))
  return domain === 'sales' ? [...items, ...salesChannelItems(channels)] : items
}

export interface RelaySecondaryGroup {
  label: string | null
  items: RelaySecondaryItem[]
}

/** Secondary items grouped for the contextual rail. Consecutive `group` values merge. */
export function secondaryGroups(
  domain: RelayNavDomain,
  role: RelayNavRoleFlags,
  channels?: readonly SalesChannelRef[],
): RelaySecondaryGroup[] {
  const items = secondaryItems(domain, role, channels)
  const groups: RelaySecondaryGroup[] = []
  for (const item of items) {
    const label = item.group ?? null
    const last = groups[groups.length - 1]
    if (last && last.label === label) last.items.push(item)
    else groups.push({ label, items: [item] })
  }
  return groups
}

/** Exactly one active primary domain — the one whose routes contain this pathname. */
export function resolvePrimaryActiveId(
  pathname: string,
  role: RelayNavRoleFlags,
): RelayNavDomain | null {
  // One route, two front doors: managers reach the Command Center as
  // Team → People, admins as Admin → Control Center. Resolve it to the domain
  // the role actually reached it from, so the rail the user clicked is the rail
  // they see.
  if (pathname === '/admin/command' || pathname.startsWith('/admin/command/')) {
    const domain: RelayNavDomain = role.isAdmin || role.isOwner ? 'admin' : 'team'
    return visibleDomains(role).some((d) => d.id === domain) ? domain : null
  }
  const base = domainForPathname(pathname)
  if (!base) return null
  // Work lives in Today for reps and in Team for managers; /tasks serves both
  // scopes, so the active domain follows the role that opened it.
  const domain: RelayNavDomain =
    base === 'home' && (pathname === '/tasks' || pathname.startsWith('/tasks/')) && managerUp(role)
      ? 'team'
      : base
  return visibleDomains(role).some((d) => d.id === domain) ? domain : null
}

// ─── Secondary resolution ───────────────────────────────────────────────────

function splitHref(href: string): { path: string; params: URLSearchParams } {
  const [path, query] = href.split('?')
  return { path, params: new URLSearchParams(query ?? '') }
}

function matchesHref(
  href: string,
  pathname: string,
  search: URLSearchParams,
): { pathLen: number; paramCount: number } | null {
  const { path, params } = splitHref(href)
  const hasParams = params.toString().length > 0
  // A plain destination also owns its descendants (/leads owns /leads/:id), so a
  // record detail keeps its parent's context. Query-scoped destinations are
  // exact: /leads?view=pipeline must not claim /leads/import.
  const pathMatches = hasParams ? path === pathname : pathname === path || pathname.startsWith(`${path}/`)
  if (!pathMatches) return null
  for (const [key, value] of params) {
    if (search.get(key) !== value) return null
  }
  return { pathLen: path.length, paramCount: hasParams ? [...params.keys()].length : 0 }
}

/**
 * Exactly one active secondary item. Most specific match wins: longest path,
 * then most query params, then declaration order.
 */
export function resolveSecondaryActiveId(
  domain: RelayNavDomain,
  pathname: string,
  search: URLSearchParams,
  role: RelayNavRoleFlags,
  channels?: readonly SalesChannelRef[],
): string | null {
  let best: { id: string; pathLen: number; paramCount: number } | null = null
  const items = secondaryItems(domain, role, channels)
  for (const item of items) {
    const match = matchesHref(item.href, pathname, search)
    if (!match) continue
    if (
      !best ||
      match.pathLen > best.pathLen ||
      (match.pathLen === best.pathLen && match.paramCount > best.paramCount)
    ) {
      best = { id: item.id, pathLen: match.pathLen, paramCount: match.paramCount }
    }
  }
  if (best) return best.id
  // /chats with no view resolves immediately to the role default, so the
  // active state is correct without waiting for a URL normalization pass.
  if (domain === 'home' && pathname === '/chats' && !search.has('view')) {
    return managerUp(role) ? 'all' : 'needs-reply'
  }
  return null
}

export interface RelayBreadcrumb {
  domain: RelayNavDomain
  domainLabel: string
  itemLabel: string | null
}

/** Canonical breadcrumb, e.g. `{ domainLabel: 'Sales', itemLabel: 'Leads' }`. */
export function navBreadcrumb(
  pathname: string,
  search: URLSearchParams,
  role: RelayNavRoleFlags,
): RelayBreadcrumb | null {
  const domain = resolvePrimaryActiveId(pathname, role)
  if (!domain) return null
  const config = NAV_DOMAINS.find((d) => d.id === domain)!
  const activeId = resolveSecondaryActiveId(domain, pathname, search, role)
  const item = config.secondary.find((i) => i.id === activeId)
  return { domain, domainLabel: config.label, itemLabel: item ? item.label : null }
}

// ─── Mobile ─────────────────────────────────────────────────────────────────

export interface MobileNavItem {
  id: RelayNavDomain | 'more'
  label: string
  href: string
}

/**
 * Bottom bar: Today, Team, Sales, More. Reps cannot open Team, so their third
 * slot carries the next visible operating domain (Projects) instead of a dead
 * link. Everything else lives behind "More".
 */
export function mobileNavItems(role: RelayNavRoleFlags): MobileNavItem[] {
  const main = visibleDomains(role).filter((d) => PRIMARY_MAIN_IDS.includes(d.id))
  const bar = main.slice(0, 3).map((d) => ({ id: d.id, label: d.label, href: d.href }))
  return [...bar, { id: 'more', label: 'More', href: '' }]
}

/** Contents of the mobile "More" sheet — every role-valid domain the bottom bar omits. */
export function moreSheetSections(role: RelayNavRoleFlags): Array<{
  id: RelayNavDomain
  label: string
  href: string
  items: Array<{ id: string; label: string; href: string }>
}> {
  const bottomBar = new Set(mobileNavItems(role).map((item) => item.id))
  return visibleDomains(role)
    .filter((d) => !bottomBar.has(d.id))
    .map((d) => ({
      id: d.id,
      label: d.label,
      href: d.href,
      items: secondaryItems(d.id, role),
    }))
}
