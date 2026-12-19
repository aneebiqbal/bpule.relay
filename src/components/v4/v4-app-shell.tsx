'use client'

/**
 * Relay V4 app shell — ONE primary navigation system.
 *
 *   HEADER        search, create, notifications, account
 *   SIDEBAR       the product domains, always visible on desktop
 *   SECTION TABS  the active domain's sections, inside the work surface
 *   WORK          the active workspace, full width
 *
 * There is no second sidebar and no global tab bar: the sidebar is the only
 * navigation, and section tabs belong to the page they switch. At desktop
 * sizes the work surface owns ~85% of the width.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { usePathname, useSearchParams } from 'next/navigation'
import { Command, Menu, PanelLeftClose, PanelLeftOpen, Search, X } from 'lucide-react'
import { cn } from 'cn'
import { RelayBrand } from '@/components/brand'
import { NotificationCenter } from '@/components/notification-center'
import { GlobalCreateMenu } from '@/components/shell/global-create-menu'
import { UserMenu } from '@/components/shell/user-menu'
import { useCommandPalette } from '@/components/command-palette'
import {
  PRIMARY_MAIN_IDS,
  mobileNavItems,
  moreSheetSections,
  pageOwnsSubNav,
  resolvePrimaryActiveId,
  resolveSecondaryActiveId,
  secondaryGroups,
  visibleDomains,
  type RelayNavDomain,
  type RelayNavRoleFlags,
} from '@/lib/navigation/relay-shell-nav'
import { sidebarBadge, type SidebarCounts } from '@/lib/operations/sidebar-counts'
import {
  groupWorkspaceNavItems,
  type WorkspaceNavItem,
} from '@/lib/navigation/workspace-nav'
import { ChannelLogo } from '@/components/ui/channel-logo'
import { useModalA11y } from '@/components/ui/use-modal-a11y'
import type { RepRole } from '@/lib/domain/types'

export interface V4AppShellProps {
  organizationName: string
  repName: string
  role: RepRole
  isOwner: boolean
  isAdmin: boolean
  isManager: boolean
  canGrowth: boolean
  demo: boolean
  todaySends: number
  dailyLimit: number
  sidebarCounts?: SidebarCounts
  /** Assigned executable channels, derived server-side from canonical assignments. */
  workspaces?: WorkspaceNavItem[]
  children: React.ReactNode
}

const COLLAPSE_KEY = 'relay.v4.collapsed'
/** Sidebar cap before "Show more"; search always sees the full list. */
const WORKSPACE_RENDER_CAP = 24

function domainBadge(id: RelayNavDomain, counts?: SidebarCounts) {
  // Inbox and tasks both live in Today; one badge slot shows whichever needs
  // attention first.
  if (id === 'home') return sidebarBadge(counts?.inboxNeedsReply ?? counts?.actionableTasks)
  return null
}

export function V4AppShell({
  organizationName,
  repName,
  role,
  isOwner,
  isAdmin,
  isManager,
  canGrowth,
  demo,
  todaySends,
  dailyLimit,
  sidebarCounts,
  workspaces = [],
  children,
}: V4AppShellProps) {
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const [navOpen, setNavOpen] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const [workspaceQuery, setWorkspaceQuery] = useState('')
  const [showAllWorkspaces, setShowAllWorkspaces] = useState(false)
  const { setOpen: openPalette } = useCommandPalette()
  const navPanelRef = useRef<HTMLDivElement | null>(null)
  const morePanelRef = useRef<HTMLDivElement | null>(null)
  useModalA11y(navOpen, () => setNavOpen(false), navPanelRef)
  useModalA11y(moreOpen, () => setMoreOpen(false), morePanelRef)

  const roleFlags: RelayNavRoleFlags = useMemo(
    () => ({ isOwner, isAdmin, isManager, canGrowth }),
    [isOwner, isAdmin, isManager, canGrowth],
  )

  const search = useMemo(() => new URLSearchParams(searchParams.toString()), [searchParams])
  const activeDomain = resolvePrimaryActiveId(pathname, roleFlags)
  const domains = useMemo(() => visibleDomains(roleFlags), [roleFlags])
  const mobileItems = useMemo(() => mobileNavItems(roleFlags), [roleFlags])
  const moreSections = useMemo(() => moreSheetSections(roleFlags), [roleFlags])

  const main = domains.filter((d) => PRIMARY_MAIN_IDS.includes(d.id))
  const utility = domains.filter((d) => !PRIMARY_MAIN_IDS.includes(d.id))

  const secondary = activeDomain ? secondaryGroups(activeDomain, roleFlags) : []
  const activeSecondaryId = activeDomain
    ? resolveSecondaryActiveId(activeDomain, pathname, search, roleFlags)
    : null
  const activeDomainConfig = domains.find((d) => d.id === activeDomain) ?? null
  const activeWorkspace = workspaces.find((item) => pathname === item.href) ?? null
  const activeSecondary = activeSecondaryId
    ? secondary
        .flatMap((group) => group.items)
        .find((item) => item.id === activeSecondaryId) ?? null
    : null
  const showSectionTabs = Boolean(
    activeDomain &&
      secondary.length > 0 &&
      !pageOwnsSubNav(pathname),
  )

  useEffect(() => {
    try {
      if (localStorage.getItem(COLLAPSE_KEY) === '1') setCollapsed(true)
    } catch {
      /* storage unavailable */
    }
  }, [])

  useEffect(() => {
    if (!navOpen && !moreOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setNavOpen(false)
        setMoreOpen(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [navOpen, moreOpen])

  function toggleCollapsed() {
    setCollapsed((prev) => {
      const next = !prev
      try {
        localStorage.setItem(COLLAPSE_KEY, next ? '1' : '0')
      } catch {
        /* storage unavailable */
      }
      return next
    })
  }

  function renderDomainNav(onNavigate?: () => void) {
    const renderItem = (item: (typeof domains)[number]) => {
      const active = activeDomain === item.id
      const badge = domainBadge(item.id, sidebarCounts)
      const Icon = item.icon
      return (
        <Link
          key={item.id}
          href={item.href}
          onClick={onNavigate}
          aria-current={active ? 'page' : undefined}
          aria-label={collapsed ? (badge ? `${item.label}, ${badge.value} needing attention` : item.label) : undefined}
          title={collapsed ? item.label : undefined}
          className={cn(
            'group relative flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium transition-colors',
            active ? 'bg-bone-raised text-ink shadow-sm' : 'text-graphite hover:bg-bone-raised hover:text-ink',
          )}
        >
          {active && (
            <span className="absolute left-0 top-1/2 h-5 w-0.5 -translate-y-1/2 rounded-full bg-orange" aria-hidden />
          )}
          <Icon className="size-4 shrink-0" aria-hidden strokeWidth={active ? 2 : 1.75} />
          <span className={cn('flex-1 truncate text-left', collapsed && 'hidden')}>{item.label}</span>
          {badge && !collapsed && (
            <span className="rounded-full bg-orange-faint px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-orange-ink">
              {badge.label}
            </span>
          )}
          {badge && collapsed && (
            <span className="absolute right-1.5 top-1.5 size-1.5 rounded-full bg-orange" aria-hidden />
          )}
        </Link>
      )
    }
    return (
      <nav className="flex flex-col gap-0.5 px-2 py-2" aria-label="Domains">
        {main.length > 0 && (
          <>
            <p
              className={cn(
                'px-2.5 pb-1 text-[9px] font-medium uppercase tracking-[0.16em] text-stone',
                collapsed && 'sr-only',
              )}
            >
              Operate
            </p>
            {main.map(renderItem)}
          </>
        )}
        {renderWorkspaceNav(onNavigate)}
        {utility.length > 0 && (
          <>
            <div className={cn('my-2 border-t border-line', collapsed && 'my-1')} aria-hidden />
            <p
              className={cn(
                'px-2.5 pb-1 text-[9px] font-medium uppercase tracking-[0.16em] text-stone',
                collapsed && 'sr-only',
              )}
            >
              System
            </p>
            {utility.map(renderItem)}
          </>
        )}
      </nav>
    )
  }

  function renderWorkspaceNav(onNavigate?: () => void) {
    if (workspaces.length === 0) return null
    const query = workspaceQuery.trim().toLowerCase()
    // One row per channel: a custom channel used by ten profiles is still one
    // destination, with its accounts nested underneath.
    const matches = groupWorkspaceNavItems(workspaces)
      .map((group) => ({
        ...group,
        items: query
          ? group.items.filter(
              (item) =>
                item.label.toLowerCase().includes(query) ||
                item.channelName.toLowerCase().includes(query),
            )
          : group.items,
      }))
      .filter((group) => group.items.length > 0)

    const limited: typeof matches = []
    let rendered = 0
    for (const group of matches) {
      if (!showAllWorkspaces) {
        const remaining = WORKSPACE_RENDER_CAP - rendered
        if (remaining <= 0) break
        limited.push({ ...group, items: group.items.slice(0, remaining) })
        rendered += Math.min(group.items.length, remaining)
      } else {
        limited.push(group)
        rendered += group.items.length
      }
    }
    const hidden = matches.reduce((sum, group) => sum + group.items.length, 0) - rendered

    return (
      <>
        <div className={cn('my-2 border-t border-line', collapsed && 'my-1')} aria-hidden />
        <p
          className={cn(
            'px-2.5 pb-1 text-[9px] font-medium uppercase tracking-[0.16em] text-stone',
            collapsed && 'sr-only',
          )}
        >
          My workspaces
        </p>
        {!collapsed && (
          <div className="px-2 pb-1.5">
            <input
              type="search"
              value={workspaceQuery}
              onChange={(event) => setWorkspaceQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') setWorkspaceQuery('')
              }}
              placeholder="Search workspaces"
              aria-label="Search workspaces"
              className="h-8 w-full rounded-md bg-bone-raised px-2 text-[12px] text-ink ring-1 ring-line placeholder:text-stone focus:outline-none focus:ring-2 focus:ring-orange/40"
            />
          </div>
        )}
        {limited.map((group) => (
          <div key={group.channel}>
            <p
              className={cn(
                'truncate px-2.5 pb-0.5 pt-1.5 text-[9px] font-medium uppercase tracking-[0.16em] text-stone',
                collapsed && 'sr-only',
              )}
              title={group.channelName}
            >
              {group.channelName}
            </p>
            {group.items.map((item) => {
              const active = pathname === item.href
              return (
                <Link
                  key={item.id}
                  href={item.href}
                  onClick={onNavigate}
                  aria-current={active ? 'page' : undefined}
                  aria-label={collapsed ? `${item.label}, ${group.channelName}` : undefined}
                  title={collapsed ? `${item.label} · ${group.channelName}` : undefined}
                  className={cn(
                    'group relative flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium transition-colors',
                    active ? 'bg-bone-raised text-ink shadow-sm' : 'text-graphite hover:bg-bone-raised hover:text-ink',
                  )}
                >
                  {active && (
                    <span className="absolute left-0 top-1/2 h-5 w-0.5 -translate-y-1/2 rounded-full bg-orange" aria-hidden />
                  )}
                  <ChannelLogo channel={item.channel} className="size-4 shrink-0" />
                  <span className={cn('flex-1 truncate text-left', collapsed && 'hidden')}>{item.label}</span>
                  {!collapsed && (
                    <span className="max-w-[7rem] truncate text-[10px] text-stone group-hover:text-graphite">
                      {item.access === 'coverage' ? 'coverage' : 'assigned'}
                    </span>
                  )}
                </Link>
              )
            })}
          </div>
        ))}
        {!collapsed && limited.length === 0 ? (
          <p className="px-2.5 pb-1 text-[11px] text-stone">No workspace matches that search.</p>
        ) : null}
        {!collapsed && hidden > 0 ? (
          <button
            type="button"
            onClick={() => setShowAllWorkspaces(true)}
            className="mt-1 w-full rounded-md px-2.5 py-1.5 text-left text-[11px] font-medium text-graphite transition-colors hover:bg-bone-raised hover:text-ink"
          >
            Show {hidden} more workspace{hidden === 1 ? '' : 's'}
          </button>
        ) : null}
        {!collapsed && showAllWorkspaces && hidden === 0 && matches.length > 0 ? (
          <button
            type="button"
            onClick={() => setShowAllWorkspaces(false)}
            className="mt-1 w-full rounded-md px-2.5 py-1.5 text-left text-[11px] font-medium text-graphite transition-colors hover:bg-bone-raised hover:text-ink"
          >
            Show fewer
          </button>
        ) : null}
      </>
    )
  }

  function renderSectionTabs() {
    if (!showSectionTabs || !activeDomain) return null
    const config = domains.find((d) => d.id === activeDomain)
    if (!config) return null
    return (
      <div className="mb-5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden [mask-image:linear-gradient(to_right,black_calc(100%-2rem),transparent)]">
        <nav
          aria-label={`${config.label} sections`}
          className="flex min-w-max items-center gap-0.5 rounded-xl bg-bone p-0.5 ring-1 ring-line"
        >
          {secondary.map((group) => (
            <div key={group.label ?? 'default'} className="flex items-center gap-0.5">
              {group.label && (
                <span className="mr-1 hidden px-1 text-[10px] font-medium uppercase tracking-[0.14em] text-stone lg:block">
                  {group.label}
                </span>
              )}
              {group.items.map((item) => {
                const active = activeSecondaryId === item.id
                return (
                  <Link
                    key={item.id}
                    href={item.href}
                    aria-current={activeSecondaryId === item.id ? 'page' : undefined}
                    className={cn(
                      'whitespace-nowrap rounded-lg px-2.5 py-1.5 text-[12px] transition-colors',
                      active
                        ? 'bg-bone-raised font-medium text-ink shadow-sm'
                        : 'text-graphite hover:bg-bone-raised hover:text-ink',
                    )}
                  >
                    {item.label}
                  </Link>
                )
              })}
            </div>
          ))}
        </nav>
      </div>
    )
  }

  function renderMobileNav() {
    return (
      <nav
        aria-label="Mobile"
        className="fixed inset-x-0 bottom-0 z-40 flex border-t border-line bg-bone-raised/95 backdrop-blur-sm lg:hidden"
        style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
      >
        {mobileItems.map((item) => {
          if (item.id === 'more') {
            return (
              <button
                key="more"
                type="button"
                onClick={() => setMoreOpen(true)}
                className="flex min-w-0 flex-1 flex-col items-center gap-0.5 py-2 text-[10px] font-medium text-stone"
              >
                <span className="h-0.5 w-6 rounded-full bg-transparent" aria-hidden />
                More
              </button>
            )
          }
          const active = activeDomain === item.id
          return (
            <Link
              key={item.id}
              href={item.href}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'flex min-w-0 flex-1 flex-col items-center gap-0.5 py-2 text-[10px] font-medium transition-colors',
                active ? 'text-ink' : 'text-stone',
              )}
            >
              <span className={cn('h-0.5 w-6 rounded-full', active ? 'bg-orange' : 'bg-transparent')} aria-hidden />
              {item.label}
            </Link>
          )
        })}
      </nav>
    )
  }

  function renderMoreSheet() {
    if (!moreOpen) return null
    return (
      <div ref={morePanelRef} tabIndex={-1} className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="More navigation">
        <div className="absolute inset-0 bg-ink/30" aria-hidden onClick={() => setMoreOpen(false)} />
        <div className="absolute inset-x-0 bottom-0 max-h-[80dvh] overflow-y-auto rounded-t-2xl border-t border-line bg-bone shadow-xl">
          <div className="flex items-center justify-between border-b border-line px-4 py-3">
            <span className="text-[13px] font-medium text-ink">More</span>
            <button type="button" aria-label="Close" autoFocus onClick={() => setMoreOpen(false)}>
              <X className="size-5" />
            </button>
          </div>
          <div className="px-4 py-3">
            {workspaces.length > 0 && (
              <div className="pb-4">
                <p className="text-[10px] font-medium uppercase tracking-[0.14em] text-stone">My workspaces</p>
                <div className="mt-1 flex flex-col">
                  {groupWorkspaceNavItems(workspaces).map((group) => (
                    <div key={group.channel}>
                      <p className="px-2 pt-1.5 text-[10px] font-medium uppercase tracking-[0.14em] text-stone">
                        {group.channelName}
                      </p>
                      {group.items.map((item) => (
                        <Link
                          key={item.id}
                          href={item.href}
                          onClick={() => setMoreOpen(false)}
                          aria-current={pathname === item.href ? 'page' : undefined}
                          className="flex items-center gap-2 rounded-md px-2 py-1.5 pl-4 text-[13px] text-graphite hover:bg-bone-raised hover:text-ink"
                        >
                          <ChannelLogo channel={item.channel} className="size-3.5 shrink-0" />
                          <span className="min-w-0 flex-1 truncate">{item.label}</span>
                          <span className="shrink-0 text-[10px] text-stone">
                            {item.access === 'coverage' ? 'coverage' : 'assigned'}
                          </span>
                        </Link>
                      ))}
                    </div>
                  ))}
                </div>
              </div>
            )}
            {moreSections.map((section) => (
              <div key={section.id} className="pb-4">
                <Link
                  href={section.href}
                  onClick={() => setMoreOpen(false)}
                  className="text-[10px] font-medium uppercase tracking-[0.14em] text-stone"
                >
                  {section.label}
                </Link>
                <div className="mt-1 flex flex-col">
                  {section.items.map((item) => (
                    <Link
                      key={item.id}
                      href={item.href}
                      onClick={() => setMoreOpen(false)}
                      className="rounded-md px-2 py-1.5 text-[13px] text-graphite hover:bg-bone-raised hover:text-ink"
                    >
                      {item.label}
                    </Link>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="relay-app min-h-dvh bg-ops-canvas pb-[calc(3.5rem+env(safe-area-inset-bottom))] lg:pb-0">
      <header className="sticky top-0 z-40 border-b border-line bg-bone/95 backdrop-blur-sm">
        <div className="flex h-12 items-center gap-2 px-4 sm:px-5">
          <button
            type="button"
            className="rounded-md p-1.5 text-graphite hover:bg-bone-raised lg:hidden"
            aria-label="Open navigation"
            onClick={() => setNavOpen(true)}
          >
            <Menu className="size-5" />
          </button>
          <Link href="/dashboard" className="shrink-0" aria-label="Relay home">
            <RelayBrand />
          </Link>

          {/* Page identity: the domain and section the rep is standing in. */}
          <div
            className="hidden min-w-0 items-center gap-1.5 border-l border-line pl-3 text-[12px] md:flex"
            aria-label="Current location"
          >
            <span className="shrink-0 text-stone">{activeDomainConfig?.label ?? (activeWorkspace ? 'Workspace' : 'Relay')}</span>
            {activeWorkspace && (
              <span className="truncate font-medium text-ink">{activeWorkspace.label}</span>
            )}
            {activeSecondary && (
              <>
                <span className="text-line" aria-hidden>
                  /
                </span>
                <span className="truncate font-medium text-ink">{activeSecondary.label}</span>
              </>
            )}
          </div>

          <button
            type="button"
            onClick={() => openPalette(true)}
            className="ml-2 hidden min-w-0 flex-1 items-center gap-2 rounded-lg border border-line bg-bone-raised px-2.5 py-1.5 text-left text-[12px] text-stone transition-colors hover:text-ink sm:flex sm:max-w-xs"
          >
            <Command className="size-3.5 shrink-0" aria-hidden />
            <span className="truncate">Search Relay</span>
            <kbd className="ml-auto hidden items-center gap-1 rounded border border-line px-1.5 py-0.5 text-[9px] text-stone md:inline-flex">
              K
            </kbd>
          </button>

          {/* Cmd-K has no keyboard on mobile: keep a visible search entry point. */}
          <button
            type="button"
            onClick={() => openPalette(true)}
            className="ml-2 rounded-md p-1.5 text-graphite hover:bg-bone-raised sm:hidden"
            aria-label="Search Relay"
          >
            <Search className="size-4" />
          </button>

          <div className="ml-auto flex items-center gap-1.5">
            <GlobalCreateMenu isAdmin={isAdmin || isOwner} isManager={isManager} />
            <NotificationCenter />
            <UserMenu
              name={repName}
              role={role}
              organizationName={organizationName}
              demo={demo}
              sends={todaySends}
              dailyLimit={dailyLimit}
            />
          </div>
        </div>
      </header>

      <div className="lg:flex">
        <aside
          className={cn(
            'sticky top-12 hidden h-[calc(100dvh-3rem)] shrink-0 flex-col border-r border-line bg-bone lg:flex',
            collapsed ? 'lg:w-[68px]' : 'lg:w-[216px]',
          )}
          aria-label="Primary navigation"
        >
          {/* Workspace identity: the tenant and the signed-in role. */}
          <div className={cn('shrink-0 border-b border-line', collapsed ? 'px-2 py-2' : 'px-3 py-3')}>
            {collapsed ? (
              <div
                className="flex size-7 items-center justify-center rounded-md bg-ink text-[11px] font-semibold text-bone"
                title={organizationName}
              >
                {organizationName.slice(0, 1).toUpperCase()}
              </div>
            ) : (
              <div className="flex items-center gap-2.5">
                <div className="flex size-7 shrink-0 items-center justify-center rounded-md bg-ink text-[11px] font-semibold text-bone">
                  {organizationName.slice(0, 1).toUpperCase()}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] font-medium leading-tight text-ink">{organizationName}</p>
                  <p className="truncate text-[9px] font-medium uppercase tracking-[0.14em] text-stone">
                    {role}
                  </p>
                </div>
              </div>
            )}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">{renderDomainNav()}</div>
          <div className="border-t border-line p-2">
            <button
              type="button"
              onClick={toggleCollapsed}
              aria-expanded={!collapsed}
              aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              className={cn(
                'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13px] font-medium text-graphite transition-colors hover:bg-bone-raised hover:text-ink',
                collapsed && 'justify-center px-0',
              )}
            >
              {collapsed ? (
                <PanelLeftOpen className="size-4 shrink-0" aria-hidden />
              ) : (
                <PanelLeftClose className="size-4 shrink-0" aria-hidden />
              )}
              {!collapsed && <span>Collapse</span>}
            </button>
          </div>
        </aside>

        {/* min-w-0: a flex item defaults to min-width:auto, so a wide table would
            widen the page instead of scrolling in its own container. */}
        <main className="mx-auto w-full min-w-0 max-w-[1600px] flex-1 px-4 py-6 pb-[calc(7.5rem+env(safe-area-inset-bottom))] sm:px-6 lg:px-8 lg:pb-10">
          {renderSectionTabs()}
          {children}
        </main>
      </div>

      {renderMobileNav()}
      {renderMoreSheet()}

      {navOpen && (
        <div ref={navPanelRef} tabIndex={-1} className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
          <div className="absolute inset-0 bg-ink/30" aria-hidden onClick={() => setNavOpen(false)} />
          <div className="absolute inset-y-0 left-0 flex w-80 max-w-[85vw] flex-col bg-bone shadow-xl">
            <div className="flex items-center justify-between border-b border-line px-4 py-3">
              <span className="text-[13px] font-medium text-ink">Relay</span>
              <button type="button" aria-label="Close" autoFocus onClick={() => setNavOpen(false)}>
                <X className="size-5" />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
              {renderDomainNav(() => setNavOpen(false))}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
