'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { Search } from 'lucide-react'
import { cn } from 'cn'
import { ChannelLogo } from '@/components/ui/channel-logo'
import { PageHeader } from '@/components/ui/page-header'

export interface SalesAccount {
  id: string
  name: string
  title: string | null
  /** Canonical person key for the profile-update pipeline, when linked. */
  profileId?: string | null
  channel: string
  channelName: string
  access: 'assigned' | 'coverage'
  status: string
  href: string
}

interface SalesWorkspaceProps {
  accounts: SalesAccount[]
  channels: Array<{ key: string; label: string }>
  selectedChannel: string | null
  organizationName: string
  scopeNote: string
}

/**
 * Sales workspace: one entry per channel, searchable professional-profile
 * selection inside. Channels are derived from the authorized accounts, so a
 * custom channel appears once no matter how many profiles use it.
 */
export function SalesWorkspace({
  accounts,
  channels,
  selectedChannel,
  organizationName,
  scopeNote,
}: SalesWorkspaceProps) {
  const [query, setQuery] = useState('')
  const visibleChannels = selectedChannel
    ? channels.filter((channel) => channel.key === selectedChannel)
    : channels

  const grouped = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return visibleChannels
      .map((channel) => ({
        ...channel,
        accounts: accounts.filter((account) => {
          if (account.channel !== channel.key) return false
          if (!needle) return true
          return (
            account.name.toLowerCase().includes(needle) ||
            account.title?.toLowerCase().includes(needle) ||
            account.channelName.toLowerCase().includes(needle)
          )
        }),
      }))
      .filter((channel) => channel.accounts.length > 0)
  }, [accounts, visibleChannels, query])

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Sales"
        title="Sales workspace"
        description={`${organizationName} · ${scopeNote} · ${accounts.length} professional profile${accounts.length === 1 ? '' : 's'}`}
        action={
          <label className="inline-flex items-center gap-1.5 text-[12px] text-graphite">
            <span className="sr-only">Search professional profiles</span>
            <div className="relative">
              <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-stone" aria-hidden />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search profiles"
                className="h-9 w-56 max-w-[60vw] rounded-lg border border-line bg-bone-raised pl-7 pr-2 text-[12px] text-ink placeholder:text-stone focus:outline-none focus:ring-2 focus:ring-orange/40"
              />
            </div>
          </label>
        }
      />

      {selectedChannel ? (
        <div className="flex items-center justify-between gap-2 text-[12px] text-graphite">
          <span>
            Channel: <span className="font-medium text-ink">{channels.find((c) => c.key === selectedChannel)?.label}</span>
          </span>
          <Link href="/sales" className="text-ink underline-offset-2 hover:underline">
            Clear channel
          </Link>
        </div>
      ) : null}

      {grouped.length === 0 ? (
        <div className="rounded-xl border border-line bg-bone-raised px-4 py-8 text-center">
          <p className="text-[14px] font-medium text-ink">No profiles match this search</p>
          <p className="mt-1 text-[12px] text-graphite">
            Search by profile name, headline or channel. Profiles assigned to you appear here automatically.
          </p>
          <Link
            href="/team/profiles"
            className="mt-3 inline-flex items-center rounded-lg bg-ink px-3 py-1.5 text-[12px] font-medium text-bone transition-transform active:scale-[0.98]"
          >
            Open profile directory
          </Link>
        </div>
      ) : (
        <div className="space-y-5">
          {grouped.map((channel) => (
            <section key={channel.key} aria-label={channel.label}>
              <div className="mb-2 flex items-center gap-2">
                <ChannelLogo channel={channel.key} className="size-4" />
                <h2 className="text-[13px] font-medium text-ink">{channel.label}</h2>
                <span className="text-[11px] tabular-nums text-stone">
                  {channel.accounts.length} profile{channel.accounts.length === 1 ? '' : 's'}
                </span>
              </div>
              <ul className="overflow-hidden rounded-xl border border-line bg-bone-raised">
                {channel.accounts.map((account, index) => (
                  <li key={account.id} className={cn(index > 0 && 'border-t border-line/70')}>
                    <div className="flex items-center gap-3 px-3 py-2.5 transition-colors hover:bg-bone">
                      <Link href={account.href} className="group min-w-0 flex-1">
                        <p className="truncate text-[13px] font-medium text-ink">{account.name}</p>
                        <p className="truncate text-[11px] text-stone">{account.title ?? 'Professional profile'}</p>
                      </Link>
                      <span className="shrink-0 text-[10px] uppercase tracking-[0.14em] text-stone">
                        {account.access === 'coverage' ? 'Coverage' : 'Assigned'}
                      </span>
                      {account.profileId ? (
                        <Link
                          href={`/team/profiles/${account.profileId}?intelligence=1`}
                          className="shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-graphite transition-colors hover:bg-bone hover:text-ink"
                        >
                          Update
                        </Link>
                      ) : null}
                      <Link
                        href={account.href}
                        className="shrink-0 text-[12px] font-medium text-graphite transition-colors hover:text-ink"
                      >
                        Open
                      </Link>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  )
}
