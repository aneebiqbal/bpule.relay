import Link from 'next/link'
import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth/current'
import { createScoutStore } from '@/lib/store'
import { V3PageHeader } from '@/components/v3/primitives'
import { V4Empty } from '@/components/v4/primitives'
import { InlineEmpty, LinkTabs } from '@/components/operations/ops-primitives'
import { OpsFilters } from '@/components/operations/ops-filters'
import { opsHref } from '@/lib/operations/filters'
import type { ContentDraftStatus } from '@/lib/domain/types'

export const dynamic = 'force-dynamic'

const VIEWS = [
  { value: 'all', label: 'All' },
  { value: 'recent', label: 'Recent' },
] as const

const STATUSES = ['all', 'draft', 'ready', 'posted'] as const

/**
 * Content → Drafts. The saved-draft library: every Studio draft for the
 * selected persona with its real saved state, so a rep can reopen, finish and
 * recover work. One route, URL-driven filters.
 */
export default async function ContentDraftsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const user = await getCurrentUser()
  if (!user) redirect('/login')

  const sp = await searchParams
  const raw = (key: string): string | null => {
    const value = sp[key]
    const first = Array.isArray(value) ? value[0] : value
    return first?.trim() || null
  }

  const view = VIEWS.some((v) => v.value === raw('view')) ? (raw('view') as 'all' | 'recent') : 'all'
  const status: ContentDraftStatus | 'all' = (STATUSES as readonly string[]).includes(raw('status') ?? '')
    ? (raw('status') as ContentDraftStatus | 'all')
    : 'all'

  const store = await createScoutStore()
  const personas = await store.listContentPersonas(user.rep.id)

  if (personas.length === 0) {
    return (
      <div className="space-y-6">
        <V3PageHeader title="Drafts" subtitle="Your saved Studio drafts." />
        <V4Empty title="No content persona yet" body="Create a persona, then your drafts will appear here.">
          <Link href="/content/new" className="relay-cta text-[12px]">Create persona</Link>
        </V4Empty>
      </div>
    )
  }

  const selectedPersona = personas.find((p) => p.id === raw('persona')) ?? personas[0]
  const personaIds = selectedPersona ? [selectedPersona.id] : personas.map((p) => p.id)

  const drafts = (await Promise.all(personaIds.map((id) => store.listContentDrafts(id)))).flat()
  const filtered = drafts
    .filter((d) => (status === 'all' ? true : d.status === status))
    .filter((d) => {
      if (view !== 'recent') return true
      const ageMs = Date.now() - Date.parse(d.updatedAt ?? d.createdAt)
      return Number.isFinite(ageMs) && ageMs <= 7 * 86_400_000
    })
    .sort((a, b) => (b.updatedAt ?? b.createdAt).localeCompare(a.updatedAt ?? a.createdAt))

  const counts = {
    all: drafts.length,
    draft: drafts.filter((d) => d.status === 'draft').length,
    ready: drafts.filter((d) => d.status === 'ready').length,
    posted: drafts.filter((d) => d.status === 'posted').length,
  }

  const current = { view: raw('view'), persona: raw('persona'), status: raw('status') }

  return (
    <div className="space-y-5">
      <V3PageHeader
        title="Drafts"
        subtitle="Reopen a saved draft, or recover an earlier version from its history."
        actions={
          <Link
            href={`/studio/drafts/new?personaId=${selectedPersona.id}`}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-ink px-2.5 text-[13px] font-medium text-bone transition-transform active:scale-[0.98] hover:opacity-90"
          >
            New draft
          </Link>
        }
      />

      <LinkTabs
        label="Draft views"
        active={view}
        tabs={VIEWS.map((v) => ({ value: v.value, label: v.label, href: opsHref('/content/drafts', current, { view: v.value }) }))}
      />

      <OpsFilters
        basePath="/content/drafts"
        current={current}
        filters={[
          ...(personas.length > 1
            ? [{ key: 'persona', label: 'Persona', allLabel: 'All personas', options: personas.map((p) => ({ value: p.id, label: p.displayName })) }]
            : []),
          {
            key: 'status',
            label: 'Status',
            allLabel: 'Any status',
            options: [
              { value: 'all', label: `All (${counts.all})` },
              { value: 'draft', label: `Draft (${counts.draft})` },
              { value: 'ready', label: `Ready (${counts.ready})` },
              { value: 'posted', label: `Posted (${counts.posted})` },
            ],
          },
        ]}
      />

      {filtered.length === 0 ? (
        <InlineEmpty>
          {drafts.length === 0
            ? 'No drafts yet. Generate a brief in Studio and start a post.'
            : 'No drafts match this filter.'}
        </InlineEmpty>
      ) : (
        <>
          <div className="hidden overflow-x-auto rounded-lg border border-line md:block">
            <table className="w-full text-left text-[13px]">
              <caption className="sr-only">Saved drafts</caption>
              <thead className="bg-bone-raised text-[11px] uppercase tracking-[0.06em] text-stone">
                <tr>
                  <th scope="col" className="px-3 py-2 font-medium">Draft</th>
                  <th scope="col" className="px-3 py-2 font-medium">Persona</th>
                  <th scope="col" className="px-3 py-2 font-medium">Status</th>
                  <th scope="col" className="px-3 py-2 font-medium">Saved</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">Open</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((draft) => {
                  const persona = personas.find((p) => p.id === draft.personaId)
                  const savedAt = draft.updatedAt ?? draft.createdAt
                  return (
                    <tr key={draft.id} className="border-t border-line/70 align-top">
                      <td className="max-w-[460px] px-3 py-2.5">
                        <p className="line-clamp-2 font-medium text-ink">{draft.caption.trim() || '(empty draft)'}</p>
                        {draft.sourceMaterial && (
                          <p className="mt-0.5 line-clamp-1 text-[12px] text-graphite">{draft.sourceMaterial}</p>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-graphite">{persona?.displayName ?? '—'}</td>
                      <td className="px-3 py-2.5">
                        <span
                          className={
                            draft.status === 'posted'
                              ? 'text-status-success'
                              : draft.status === 'ready'
                                ? 'text-cobalt-ink'
                                : 'text-graphite'
                          }
                        >
                          {draft.status.charAt(0).toUpperCase() + draft.status.slice(1)}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-graphite">
                        {Number.isFinite(Date.parse(savedAt))
                          ? new Date(savedAt).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
                          : '—'}
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <Link href={`/studio/drafts/${draft.id}`} className="text-[12px] font-medium text-cobalt-ink hover:underline">
                          Open
                        </Link>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          <ul className="space-y-2 md:hidden">
            {filtered.map((draft) => {
              const savedAt = draft.updatedAt ?? draft.createdAt
              return (
                <li key={draft.id} className="rounded-lg border border-line bg-bone-raised px-3 py-3">
                  <p className="line-clamp-3 text-[13px] font-medium text-ink">{draft.caption.trim() || '(empty draft)'}</p>
                  <div className="mt-2 flex items-center justify-between">
                    <span className="text-[11px] text-stone">
                      {draft.status} · {Number.isFinite(Date.parse(savedAt)) ? new Date(savedAt).toLocaleDateString() : '—'}
                    </span>
                    <Link href={`/studio/drafts/${draft.id}`} className="text-[12px] font-medium text-cobalt-ink">
                      Open
                    </Link>
                  </div>
                </li>
              )
            })}
          </ul>
        </>
      )}
    </div>
  )
}
