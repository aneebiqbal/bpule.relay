'use client'

/**
 * Enrichment workspace — pick a person, then add sources (review and apply the
 * extracted diff) or merge a duplicate into them.
 *
 * Selection is read-only: people, channels and assignments are managed in Team.
 * This is the enrichment home the Profile Intelligence page exposes.
 */
import { useEffect, useMemo, useState } from 'react'
import { Search } from 'lucide-react'
import { EnrichPanel } from './enrich-panel'
import { MergeTool } from './merge-tool'

interface Candidate {
  id: string
  fullName: string | null
  displayName: string | null
  currentRole: string | null
}

export function ProfileEnrichment({ canManage, canMerge }: { canManage: boolean; canMerge: boolean }) {
  const [profiles, setProfiles] = useState<Candidate[]>([])
  const [loading, setLoading] = useState(true)
  const [query, setQuery] = useState('')
  const [selectedId, setSelectedId] = useState('')

  useEffect(() => {
    let cancelled = false
    fetch('/api/profile-intelligence/profiles?limit=200')
      .then((r) => r.json())
      .then((data) => { if (!cancelled) setProfiles(data.profiles ?? []) })
      .catch(() => {})
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [])

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    return profiles.filter((row) =>
      q
        ? `${row.fullName ?? ''} ${row.displayName ?? ''} ${row.currentRole ?? ''}`
            .toLowerCase()
            .includes(q)
        : true,
    )
  }, [profiles, query])

  const selected = profiles.find((row) => row.id === selectedId) ?? null

  if (!canManage) {
    return (
      <section className="rounded-xl border border-line bg-bone-raised" aria-label="Enrich a profile">
        <p className="px-5 py-4 text-[12px] text-graphite">
          View only · your admins enrich profiles from this page.
        </p>
      </section>
    )
  }

  return (
    <section className="rounded-xl border border-line bg-bone-raised" aria-label="Enrich a profile">
      <header className="border-b border-line px-4 py-3 sm:px-5">
        <p className="text-[13px] font-medium text-ink">Enrich a profile</p>
        <p className="mt-0.5 text-[12px] text-stone">
          Pick a person to add sources and review the extracted facts, or merge a duplicate.
          People, channels and assignments stay in Team.
        </p>
        <label className="mt-2 flex items-center gap-2 rounded-md border border-line bg-bone px-2">
          <Search className="size-3.5 text-stone" aria-hidden="true" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search profiles"
            aria-label="Search profiles"
            className="h-8 w-full bg-transparent text-[12px] text-ink outline-none placeholder:text-stone"
          />
        </label>
      </header>

      {loading ? (
        <p className="px-5 py-4 text-[12px] text-stone">Loading profiles…</p>
      ) : visible.length === 0 ? (
        <p className="px-5 py-4 text-[12px] text-graphite">No profiles match.</p>
      ) : (
        <ul className="max-h-64 divide-y divide-line/70 overflow-y-auto">
          {visible.map((row) => {
            const active = selectedId === row.id
            return (
              <li key={row.id}>
                <button
                  type="button"
                  onClick={() => setSelectedId(active ? '' : row.id)}
                  aria-pressed={active}
                  className={`flex w-full items-center justify-between gap-2 px-4 py-2 text-left text-[13px] transition-colors sm:px-5 ${
                    active ? 'bg-bone font-medium text-ink' : 'text-graphite hover:bg-bone hover:text-ink'
                  }`}
                >
                  <span className="truncate">{row.fullName ?? row.displayName ?? 'Unnamed profile'}</span>
                  {row.currentRole && <span className="shrink-0 text-[11px] text-stone">{row.currentRole}</span>}
                </button>
              </li>
            )
          })}
        </ul>
      )}

      {selected && (
        <div className="space-y-4 border-t border-line px-5 py-4">
          <EnrichPanel profileId={selected.id} onApplied={() => {}} onClose={() => setSelectedId('')} />
          {canMerge && (
            <MergeTool
              targetProfileId={selected.id}
              targetName={selected.fullName ?? selected.displayName ?? 'this profile'}
              onMerged={() => {}}
            />
          )}
        </div>
      )}
    </section>
  )
}
