'use client'

/**
 * Read-only sending-identity picker.
 *
 * Profile Intelligence is enrichment-only; people and sending-identity
 * management live in Team. This list lets enrichment show which personas a
 * profile sends as and keeps the historical `?tab=identities` / `?fromProfile=`
 * deep links working. It never creates, edits or archives an identity.
 */
import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { Search, Send } from 'lucide-react'
import { ChannelBadge } from '@/components/ui/channel-badge'

interface IdentityLite {
  id: string
  identityName: string
  channel: string
  status: string
  profileId: string | null
}

export function IdentityPicker() {
  const searchParams = useSearchParams()
  const fromProfile = searchParams.get('fromProfile')
  const [identities, setIdentities] = useState<IdentityLite[]>([])
  const [loading, setLoading] = useState(true)
  const [query, setQuery] = useState('')

  useEffect(() => {
    let cancelled = false
    fetch('/api/admin/revenue-identities')
      .then((r) => (r.ok ? r.json() : { identities: [] }))
      .then((data) => { if (!cancelled) setIdentities(data.identities ?? []) })
      .catch(() => {})
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [])

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    return identities
      .filter((row) => (fromProfile ? row.profileId === fromProfile : true))
      .filter((row) => (q ? `${row.identityName} ${row.channel}`.toLowerCase().includes(q) : true))
  }, [identities, query, fromProfile])

  return (
    <section className="rounded-xl border border-line bg-bone-raised" aria-label="Sending identities">
      <header className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3 sm:px-5">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-stone" aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search sending identities"
            aria-label="Search sending identities"
            className="h-8 w-full rounded-md border border-line bg-bone pl-8 pr-3 text-[12px] text-ink placeholder:text-stone focus:border-orange/50 focus:outline-none"
          />
        </div>
        {fromProfile && <p className="text-[11px] text-stone">Showing one profile&apos;s identities.</p>}
      </header>

      {loading ? (
        <p className="px-5 py-4 text-[12px] text-stone">Loading sending identities…</p>
      ) : visible.length === 0 ? (
        <p className="flex items-center gap-2 px-5 py-4 text-[12px] text-graphite">
          <Send className="size-3.5 text-stone" aria-hidden="true" />
          {fromProfile ? 'This profile has no sending identity yet.' : 'No sending identities yet.'}
        </p>
      ) : (
        <ul className="divide-y divide-line/70">
          {visible.map((row) => (
            <li key={row.id} className="flex items-center gap-3 px-4 py-2.5 sm:px-5">
              <ChannelBadge channel={row.channel} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13px] font-medium text-ink">{row.identityName}</p>
                <p className="text-[11px] text-stone">{row.status === 'archived' ? 'Archived' : 'Active'}</p>
              </div>
              {row.profileId && (
                <Link
                  href={`/team/profiles/${row.profileId}`}
                  className="text-[11px] font-medium text-cobalt-ink hover:underline"
                >
                  Open profile
                </Link>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
