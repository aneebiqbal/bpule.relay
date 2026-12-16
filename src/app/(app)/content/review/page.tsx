import Link from 'next/link'
import { redirect } from 'next/navigation'
import { getAuthContext } from '@/lib/auth/organization'
import { createServerSupabase } from '@/lib/supabase/server'
import {
  OpsChip,
  OpsPanel,
  OpsPanelHeader,
  OpsStatStrip,
  OpsTabs,
  type OpsTone,
} from '@/components/ops/kit'

export const dynamic = 'force-dynamic'

type ReviewStatus = 'none' | 'in_review' | 'changes_requested' | 'approved'
type ReviewFilter = 'open' | 'approved' | 'none'

const STATUS_META: Record<ReviewStatus, { label: string; tone: OpsTone }> = {
  none: { label: 'Not submitted', tone: 'neutral' },
  in_review: { label: 'In review', tone: 'cobalt' },
  changes_requested: { label: 'Changes requested', tone: 'warning' },
  approved: { label: 'Approved', tone: 'success' },
}

const FILTERS: Array<{ value: ReviewFilter; label: string }> = [
  { value: 'open', label: 'Needs review' },
  { value: 'approved', label: 'Approved' },
  { value: 'none', label: 'Not submitted' },
]

const FILTER_STATUSES: Record<ReviewFilter, ReviewStatus[]> = {
  open: ['in_review', 'changes_requested'],
  approved: ['approved'],
  none: ['none'],
}

function matchesFilter(row: ReviewRow, filter: ReviewFilter): boolean {
  return FILTER_STATUSES[filter].includes(row.review_status as ReviewStatus)
}

interface ReviewRow {
  id: string
  caption: string
  source_material: string
  platform: string
  persona_id: string
  reviewer_id: string | null
  review_status: string
  review_note: string | null
  updated_at: string | null
  created_at: string
}

/**
 * Content → Review. The org-wide sign-off queue: every Studio draft that is
 * waiting on (or has been through) colleague review. `review_status` is the
 * collaboration axis, deliberately separate from the publishing `status`.
 */
export default async function ContentReviewPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const auth = await getAuthContext()
  if (!auth) redirect('/login')

  const sp = await searchParams
  const rawValue = (key: string): string | null => {
    const value = sp[key]
    const first = Array.isArray(value) ? value[0] : value
    return first?.trim() || null
  }
  const filter: ReviewFilter = FILTERS.some((f) => f.value === rawValue('filter'))
    ? (rawValue('filter') as ReviewFilter)
    : 'open'

  const client = await createServerSupabase()

  let rows: ReviewRow[] = []
  let loadError = false
  try {
    const { data, error } = await client
      .from('content_drafts')
      .select(
        'id, caption, source_material, platform, persona_id, reviewer_id, review_status, review_note, updated_at, created_at',
      )
      .eq('organization_id', auth.orgId)
      .limit(300)
    if (error) throw error
    rows = (data ?? []) as ReviewRow[]
  } catch (err) {
    console.error('[content/review] failed:', err instanceof Error ? err.message : String(err))
    loadError = true
  }

  rows.sort((a, b) => (b.updated_at ?? b.created_at).localeCompare(a.updated_at ?? a.created_at))

  // Counts describe the whole queue; only the visible list is filtered, so the
  // tabs never disagree with the records behind them.
  const counts: Record<ReviewStatus, number> = { none: 0, in_review: 0, changes_requested: 0, approved: 0 }
  for (const row of rows) {
    const status = row.review_status as ReviewStatus
    if (status in counts) counts[status] += 1
  }
  const tabCounts: Record<ReviewFilter, number> = {
    open: counts.in_review + counts.changes_requested,
    approved: counts.approved,
    none: counts.none,
  }
  const visibleRows = rows.filter((row) => matchesFilter(row, filter))

  // Persona names and reviewer names are lookups, not duplications of draft data.
  const [personaNames, reviewerNames] = await Promise.all([
    listPersonaNames(client, visibleRows.map((row) => row.persona_id)),
    listReviewerNames(
      client,
      visibleRows.map((row) => row.reviewer_id).filter((id): id is string => Boolean(id)),
    ),
  ])

  return (
    <div className="space-y-5">
      <OpsPanelHeader
        eyebrow="Studio"
        title="Review"
        hint="Drafts waiting for colleague sign-off, newest first."
      />

      <OpsStatStrip
        label="Review queue"
        items={[
          { key: 'open', label: 'Needs review', value: tabCounts.open, tone: 'cobalt' },
          { key: 'changes', label: 'Changes requested', value: counts.changes_requested, tone: 'warning' },
          { key: 'approved', label: 'Approved', value: counts.approved, tone: 'success' },
          { key: 'none', label: 'Not submitted', value: counts.none },
        ]}
      />

      <OpsTabs
        label="Review filters"
        active={filter}
        tabs={FILTERS.map((f) => ({
          value: f.value,
          label: `${f.label} (${tabCounts[f.value]})`,
          href: `/content/review?filter=${f.value}`,
        }))}
      />

      <OpsPanel>
        {loadError ? (
          <p role="alert" className="rounded-xl bg-ops-danger/10 px-4 py-3 text-[13px] text-ops-danger ring-1 ring-ops-danger/20">
            Review drafts could not be loaded. Refresh to try again.
          </p>
        ) : visibleRows.length === 0 ? (
          <p className="py-6 text-center text-[13px] text-ops-graphite">
            {rows.length === 0
              ? 'No Studio drafts in this organization yet. Drafts appear here once a rep creates one.'
              : 'No drafts match this view. Drafts appear here once they are submitted for review.'}
          </p>
        ) : (
          <>
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-left text-[13px]">
                <caption className="sr-only">Draft review queue</caption>
                <thead className="text-[11px] uppercase tracking-[0.06em] text-ops-stone">
                  <tr>
                    <th scope="col" className="px-3 py-2 font-medium">Draft</th>
                    <th scope="col" className="px-3 py-2 font-medium">Persona</th>
                    <th scope="col" className="px-3 py-2 font-medium">Review</th>
                    <th scope="col" className="px-3 py-2 font-medium">Reviewer</th>
                    <th scope="col" className="px-3 py-2 font-medium">Note</th>
                    <th scope="col" className="px-3 py-2 font-medium">Updated</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">Open</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleRows.map((row) => {
                    const status = (STATUS_META[row.review_status as ReviewStatus] ?? STATUS_META.none)
                    return (
                      <tr key={row.id} className="border-t border-ops-line/70 align-top">
                        <td className="max-w-[420px] px-3 py-2.5">
                          <p className="line-clamp-2 font-medium text-ops-ink">{draftTitle(row)}</p>
                          <p className="mt-0.5 text-[11px] text-ops-stone">
                            {row.platform} · {row.review_status === 'none' ? 'Drafting' : 'Submitted'}
                          </p>
                        </td>
                        <td className="px-3 py-2.5 text-ops-graphite">
                          {personaNames.get(row.persona_id) ?? '—'}
                        </td>
                        <td className="px-3 py-2.5">
                          <OpsChip tone={status.tone}>{status.label}</OpsChip>
                        </td>
                        <td className="px-3 py-2.5 text-ops-graphite">
                          {row.reviewer_id
                            ? reviewerNames.get(row.reviewer_id) ?? shortId(row.reviewer_id)
                            : 'Unassigned'}
                        </td>
                        <td className="max-w-[280px] px-3 py-2.5">
                          {row.review_note ? (
                            <span className="line-clamp-2 text-ops-graphite" title={row.review_note}>
                              {row.review_note}
                            </span>
                          ) : (
                            <span className="text-ops-stone">—</span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 tabular-nums text-ops-graphite">
                          {formatWhen(row.updated_at ?? row.created_at)}
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          <Link
                            href={`/studio/drafts/${row.id}`}
                            className="text-[12px] font-medium text-ops-cobalt underline-offset-2 hover:underline"
                          >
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
              {visibleRows.map((row) => {
                const status = (STATUS_META[row.review_status as ReviewStatus] ?? STATUS_META.none)
                return (
                  <li key={row.id} className="rounded-xl bg-ops-surface-2 px-3 py-3 ring-1 ring-ops-line/70">
                    <div className="flex items-start justify-between gap-3">
                      <p className="min-w-0 line-clamp-2 text-[13px] font-medium text-ops-ink">{draftTitle(row)}</p>
                      <OpsChip tone={status.tone}>{status.label}</OpsChip>
                    </div>
                    <p className="mt-1 text-[11px] text-ops-stone">
                      {personaNames.get(row.persona_id) ?? '—'} ·{' '}
                      {row.reviewer_id
                        ? reviewerNames.get(row.reviewer_id) ?? shortId(row.reviewer_id)
                        : 'Unassigned'}
                    </p>
                    {row.review_note && (
                      <p className="mt-1 line-clamp-2 text-[12px] text-ops-graphite">{row.review_note}</p>
                    )}
                    <div className="mt-2 flex items-center justify-between">
                      <span className="text-[11px] tabular-nums text-ops-stone">
                        {formatWhen(row.updated_at ?? row.created_at)}
                      </span>
                      <Link href={`/studio/drafts/${row.id}`} className="text-[12px] font-medium text-ops-cobalt">
                        Open
                      </Link>
                    </div>
                  </li>
                )
              })}
            </ul>
          </>
        )}
      </OpsPanel>
    </div>
  )
}

async function listPersonaNames(
  client: Awaited<ReturnType<typeof createServerSupabase>>,
  personaIds: string[],
): Promise<Map<string, string>> {
  const unique = [...new Set(personaIds)].filter(Boolean)
  if (unique.length === 0) return new Map()
  const { data, error } = await client.from('content_personas').select('id, display_name').in('id', unique)
  if (error) {
    console.warn('[content/review] persona lookup failed:', error.message)
    return new Map()
  }
  return new Map((data ?? []).map((row) => [row.id as string, row.display_name as string]))
}

async function listReviewerNames(
  client: Awaited<ReturnType<typeof createServerSupabase>>,
  reviewerIds: string[],
): Promise<Map<string, string>> {
  const unique = [...new Set(reviewerIds)].filter(Boolean)
  if (unique.length === 0) return new Map()
  const { data, error } = await client.from('reps').select('id, name').in('id', unique)
  if (error) {
    console.warn('[content/review] reviewer lookup failed:', error.message)
    return new Map()
  }
  return new Map((data ?? []).map((row) => [row.id as string, row.name as string]))
}

function draftTitle(row: ReviewRow): string {
  const firstLine = (row.caption ?? '').split('\n')[0]?.trim()
  if (firstLine) return firstLine
  const source = (row.source_material ?? '').trim()
  if (source) return source.length > 120 ? `${source.slice(0, 119)}…` : source
  return '(empty draft)'
}

function formatWhen(iso: string | null): string {
  if (!iso) return '—'
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return '—'
  return new Date(ms).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}

function shortId(id: string): string {
  return id.length > 8 ? `${id.slice(0, 8)}…` : id
}
