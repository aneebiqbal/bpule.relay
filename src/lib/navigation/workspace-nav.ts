import { channelLabel, normalizeChannel } from '@/lib/profiles/channel'

/**
 * Sidebar "My workspaces" — derived, never hardcoded.
 *
 * The shell's domain list (`relay-shell-nav.ts`) is the IA authority; this is
 * the one place that turns *assigned executable revenue identities* into
 * navigation entries. An owner assignment, a temporary coverage seat, or a
 * custom channel therefore appears here without any nav code change, and
 * removing the responsibility removes the entry.
 *
 * Pure: the same identity list always yields the same order.
 */

/** The subset of an identity the nav needs. Structural, so both the domain
 *  `RevenueIdentity` and the shell's `WorkspaceIdentity` satisfy it. */
export interface WorkspaceNavIdentity {
  id: string
  identityName: string
  channel: string
  channelId?: string | null
  status?: string | null
  access?: 'assigned' | 'coverage'
}

export interface WorkspaceNavItem {
  /** Revenue identity id — also the route param. */
  id: string
  /** Human name of the identity. */
  label: string
  /** Normalized channel key, e.g. `upwork`. */
  channel: string
  /** Display channel name from the canonical registry, never the raw enum. */
  channelName: string
  href: string
  /** `assigned` ownership or active `coverage`. */
  access: 'assigned' | 'coverage'
  /** Upwork and Email lead the list; everything else follows alphabetically. */
  rank: number
}

/** Front-of-list channels. Absent keys rank after these, alphabetically. */
const CHANNEL_RANK: Record<string, number> = { upwork: 0, email: 1 }
const DEFAULT_RANK = 2

export interface WorkspaceNavGroup {
  /** Normalized channel key — the grouping identity. */
  channel: string
  channelName: string
  rank: number
  items: WorkspaceNavItem[]
}

/** Group resolved nav items by channel, preserving channel rank order. */
export function groupWorkspaceNavItems(items: readonly WorkspaceNavItem[]): WorkspaceNavGroup[] {
  const groups: WorkspaceNavGroup[] = []
  const byChannel = new Map<string, WorkspaceNavGroup>()
  for (const item of items) {
    let group = byChannel.get(item.channel)
    if (!group) {
      group = { channel: item.channel, channelName: item.channelName, rank: item.rank, items: [] }
      byChannel.set(item.channel, group)
      groups.push(group)
    }
    group.items.push(item)
  }
  return groups.sort((a, b) => a.rank - b.rank || a.channelName.localeCompare(b.channelName))
}

/**
 * Group accounts by channel so a channel appears once in navigation no matter
 * how many professional profiles sit on it. Every account keeps its own href,
 * authorization and history; grouping is presentation only.
 */
export function workspaceNavGroups(
  identities: readonly WorkspaceNavIdentity[],
  labels?: Record<string, string>,
): WorkspaceNavGroup[] {
  return groupWorkspaceNavItems(workspaceNavItems(identities, labels))
}

export function workspaceChannelName(
  identity: Pick<WorkspaceNavIdentity, 'channel' | 'channelId'>,
  labels?: Record<string, string>,
): string {
  const key = identity.channelId ?? identity.channel
  return labels?.[key] ?? channelLabel(identity.channel)
}

export function workspaceNavItems(
  identities: readonly WorkspaceNavIdentity[],
  labels?: Record<string, string>,
): WorkspaceNavItem[] {
  return identities
    .filter((identity) => !identity.status || identity.status === 'active')
    .map((identity) => {
      // The visual/ranking channel is the canonical enum; `channelId` names
      // a configured channel but is not itself a channel key.
      const channel = normalizeChannel(identity.channel)
      return {
        id: identity.id,
        label: identity.identityName,
        channel,
        channelName: workspaceChannelName(identity, labels),
        href: `/workspace/${identity.id}`,
        // The caller passes the WithAssignment view; a bare identity defaults
        // to assigned so it still renders a correct destination.
        access: identity.access ?? 'assigned',
        rank: CHANNEL_RANK[channel] ?? DEFAULT_RANK,
      }
    })
    .sort((a, b) => a.rank - b.rank || a.label.localeCompare(b.label))
}
