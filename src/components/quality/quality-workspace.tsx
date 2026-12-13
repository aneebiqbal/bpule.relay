'use client'

/**
 * Team → Message Quality Review workspace.
 *
 * Composition: filters first, then the recorded-review intelligence strip, then
 * the message directory (the primary job), then the bounded learned
 * preferences. Every figure comes from `loadQualityWorkspace`; the review
 * actions reuse the canonical feedback/learning APIs.
 */
import { useCallback, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ArrowRight, SlidersHorizontal } from 'lucide-react'
import { cn } from 'cn'
import { V4Chip, V4Empty, V4Panel, V4PanelHeader, V4Reveal, V4StatStrip } from '@/components/v4/primitives'
import { CHANNEL_LABELS, deriveChannel, provenanceLabel } from '@/lib/quality/provenance'
import type { QualityFilters, QualityWorkspacePayload } from '@/lib/quality/directory'
import { MessageReviewDrawer } from './message-review-drawer'
import { QualityPreferences } from './quality-preferences'

const CONTROL =
  'h-8 w-full rounded-md border border-line bg-bone-raised px-2 text-[12px] text-ink outline-none transition-colors placeholder:text-stone/70 focus-visible:border-orange/40 focus-visible:ring-2 focus-visible:ring-orange/15'

const OUTCOME_LABEL: Record<string, string> = { won: 'Won', lost: 'Lost', replied: 'Replied', open: 'Open' }
const OUTCOME_DOT: Record<string, string> = {
  won: 'bg-status-success',
  lost: 'bg-status-danger',
  replied: 'bg-cobalt',
  open: 'bg-stone/50',
}
const OUTCOME_TEXT: Record<string, string> = {
  won: 'text-status-success',
  lost: 'text-status-danger',
  replied: 'text-cobalt-ink',
  open: 'text-stone',
}

function queryFor(filters: QualityFilters): string {
  const params = new URLSearchParams()
  if (filters.repId) params.set('rep', filters.repId)
  if (filters.profileId) params.set('profile', filters.profileId)
  if (filters.channel) params.set('channel', filters.channel)
  if (filters.recipient) params.set('recipient', filters.recipient)
  if (filters.from) params.set('from', filters.from)
  if (filters.to) params.set('to', filters.to)
  if (filters.state !== 'all') params.set('state', filters.state)
  if (filters.flagged !== 'all') params.set('flagged', filters.flagged)
  if (filters.reviewed !== 'all') params.set('reviewed', filters.reviewed)
  if (filters.response !== 'all') params.set('response', filters.response)
  if (filters.outcome !== 'all') params.set('outcome', filters.outcome)
  return params.toString()
}

function FilterSelect({
  label,
  value,
  onChange,
  options,
  allLabel,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  options: Array<{ value: string; label: string }>
  allLabel: string
}) {
  return (
    <label className="block min-w-0">
      <span className="mb-1 block text-[10px] font-medium uppercase tracking-[0.14em] text-stone">{label}</span>
      <select className={CONTROL} value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="all">{allLabel}</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  )
}

export function QualityWorkspace({ initial }: { initial: QualityWorkspacePayload }) {
  const router = useRouter()
  const [data, setData] = useState(initial)
  const [filters, setFilters] = useState(initial.filters)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async (next: QualityFilters) => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/team/quality?${queryFor(next)}`)
      if (!res.ok) throw new Error(`Could not load the directory (${res.status}).`)
      setData((await res.json()) as QualityWorkspacePayload)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load the directory.')
    } finally {
      setLoading(false)
    }
  }, [])

  const update = useCallback(
    (patch: Partial<QualityFilters>) => {
      setFilters((prev) => {
        const next = { ...prev, ...patch }
        const query = queryFor(next)
        router.replace(`${window.location.pathname}${query ? `?${query}` : ''}`, { scroll: false })
        void refresh(next)
        return next
      })
    },
    [refresh, router],
  )

  const selected = data.rows.find((row) => row.id === selectedId) ?? null
  const intelligence = data.intelligence
  const maxCategory = Math.max(1, ...intelligence.categories.map((c) => c.count))
  const maxWeek = Math.max(1, ...intelligence.weekly.map((w) => Math.max(w.flagged, w.reviewed)))
  const trendTotal = intelligence.weekly.reduce((sum, week) => sum + week.flagged + week.reviewed, 0)

  return (
    <div className="space-y-5">
      <V4Panel>
        <V4PanelHeader
          eyebrow="Filters"
          title="Message directory"
          hint="Actual outbound messages and drafts in your scope"
          action={
            <span className="inline-flex items-center gap-1.5 text-[12px] text-stone">
              <SlidersHorizontal className="size-3.5" aria-hidden />
              {data.total} message{data.total === 1 ? '' : 's'}
              {data.truncated ? ' · truncated' : ''}
            </span>
          }
        />
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <FilterSelect
            label="Employee"
            value={filters.repId ?? 'all'}
            onChange={(value) => update({ repId: value === 'all' ? null : value })}
            options={data.options.reps}
            allLabel="All employees"
          />
          <FilterSelect
            label="Professional profile"
            value={filters.profileId ?? 'all'}
            onChange={(value) => update({ profileId: value === 'all' ? null : value })}
            options={data.options.profiles}
            allLabel="All profiles"
          />
          <FilterSelect
            label="Channel"
            value={filters.channel ?? 'all'}
            onChange={(value) => update({ channel: value === 'all' ? null : value })}
            options={data.options.channels}
            allLabel="All channels"
          />
          <label className="block min-w-0">
            <span className="mb-1 block text-[10px] font-medium uppercase tracking-[0.14em] text-stone">Recipient</span>
            <input
              className={CONTROL}
              placeholder="Contact or company"
              defaultValue={filters.recipient ?? ''}
              onBlur={(event) => {
                const value = event.target.value.trim()
                if ((filters.recipient ?? '') !== value) update({ recipient: value || null })
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') event.currentTarget.blur()
              }}
            />
          </label>
          <label className="block min-w-0">
            <span className="mb-1 block text-[10px] font-medium uppercase tracking-[0.14em] text-stone">From</span>
            <input
              type="date"
              className={CONTROL}
              value={filters.from ?? ''}
              onChange={(event) => update({ from: event.target.value || null })}
            />
          </label>
          <label className="block min-w-0">
            <span className="mb-1 block text-[10px] font-medium uppercase tracking-[0.14em] text-stone">To</span>
            <input
              type="date"
              className={CONTROL}
              value={filters.to ?? ''}
              onChange={(event) => update({ to: event.target.value || null })}
            />
          </label>
          <FilterSelect
            label="State"
            value={filters.state}
            onChange={(value) => update({ state: value as QualityFilters['state'] })}
            options={[
              { value: 'draft', label: 'Draft only' },
              { value: 'sent', label: 'Logged sent only' },
            ]}
            allLabel="Drafts and sent"
          />
          <FilterSelect
            label="Flagged"
            value={filters.flagged}
            onChange={(value) => update({ flagged: value as QualityFilters['flagged'] })}
            options={[
              { value: 'flagged', label: 'Flagged' },
              { value: 'unflagged', label: 'Not flagged' },
            ]}
            allLabel="Flagged and not"
          />
          <FilterSelect
            label="Reviewed"
            value={filters.reviewed}
            onChange={(value) => update({ reviewed: value as QualityFilters['reviewed'] })}
            options={[
              { value: 'reviewed', label: 'Reviewed' },
              { value: 'unreviewed', label: 'Unreviewed' },
            ]}
            allLabel="Reviewed and not"
          />
          <FilterSelect
            label="Client response"
            value={filters.response}
            onChange={(value) => update({ response: value as QualityFilters['response'] })}
            options={[
              { value: 'responded', label: 'Responded' },
              { value: 'awaiting', label: 'Awaiting response' },
            ]}
            allLabel="Any response"
          />
          <FilterSelect
            label="Commercial outcome"
            value={filters.outcome}
            onChange={(value) => update({ outcome: value as QualityFilters['outcome'] })}
            options={[
              { value: 'won', label: 'Won' },
              { value: 'lost', label: 'Lost' },
              { value: 'replied', label: 'Replied' },
              { value: 'open', label: 'Open' },
            ]}
            allLabel="Any outcome"
          />
        </div>
        {error && (
          <p role="alert" className="mt-3 rounded-lg bg-status-danger/10 px-3 py-2 text-[13px] text-status-danger">
            {error}
          </p>
        )}
      </V4Panel>

      <V4Reveal>
        <V4Panel>
          <V4PanelHeader
            eyebrow="Quality intelligence"
            title="Recorded review, not inferred quality"
            hint="Counts come from human flags and manager reviews. Unreviewed messages are never scored."
          />
          <div className="mt-4 space-y-5">
            <V4StatStrip
              items={[
                { key: 'flags', label: 'Flags recorded', value: intelligence.flagsTotal, hint: 'Human preference signals' },
                { key: 'reviewed', label: 'Reviews completed', value: intelligence.reviewedCount, hint: 'Approved + dismissed' },
                { key: 'confirmed', label: 'Confirmed issues', value: intelligence.approvedCount, hint: 'Manager-approved flags', tone: intelligence.approvedCount > 0 ? 'danger' : undefined },
                { key: 'open', label: 'Unresolved reviews', value: intelligence.openCount, hint: 'Awaiting a manager', tone: intelligence.openCount > 0 ? 'warning' : undefined },
                {
                  key: 'rate',
                  label: 'Confirmation rate',
                  value: intelligence.confirmationRate == null ? null : `${intelligence.confirmationRate}%`,
                  hint: intelligence.confirmationRate == null ? 'Nothing reviewed yet' : 'Approved ÷ reviewed flags',
                },
              ]}
            />

            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              <div>
                <p className="text-[10px] font-medium uppercase tracking-[0.14em] text-stone">Common failure categories</p>
                {intelligence.categories.length === 0 ? (
                  <p className="mt-2 rounded-lg border border-dashed border-line px-3 py-4 text-[13px] text-graphite">
                    No categorized flags yet.
                  </p>
                ) : (
                  <ul className="mt-2 space-y-1.5">
                    {intelligence.categories.slice(0, 5).map((category) => (
                      <li key={category.category} className="flex items-center gap-2 text-[12px]">
                        <span className="min-w-0 flex-1 truncate text-graphite">{category.label}</span>
                        <span className="h-1.5 w-16 overflow-hidden rounded-full bg-line/60">
                          <span
                            className="block h-full rounded-full bg-orange"
                            style={{ width: `${Math.round((category.count / maxCategory) * 100)}%` }}
                          />
                        </span>
                        <span className="w-6 text-right tabular-nums text-ink">{category.count}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div>
                <p className="text-[10px] font-medium uppercase tracking-[0.14em] text-stone">Trend · last {intelligence.weekly.length} weeks</p>
                {trendTotal === 0 ? (
                  <div className="mt-2 flex h-24 items-center justify-center rounded-xl border border-dashed border-line px-4 text-center text-[12px] text-graphite">
                    No recorded flags in this window.
                  </div>
                ) : (
                  <>
                    <div className="mt-2 flex h-24 items-end gap-1.5" role="img" aria-label="Flagged versus reviewed flags per week">
                      {intelligence.weekly.map((week) => (
                        <div key={week.week} className="flex min-w-0 flex-1 flex-col items-center gap-1">
                          <div className="flex h-16 w-full items-end justify-center gap-0.5">
                            <span
                              className="w-1/3 max-w-2 rounded-sm bg-orange/80"
                              style={{ height: `${Math.round((week.flagged / maxWeek) * 100)}%` }}
                              title={`${week.week}: ${week.flagged} flagged`}
                            />
                            <span
                              className="w-1/3 max-w-2 rounded-sm bg-cobalt"
                              style={{ height: `${Math.round((week.reviewed / maxWeek) * 100)}%` }}
                              title={`${week.week}: ${week.reviewed} reviewed`}
                            />
                          </div>
                          <span className="text-[9px] tabular-nums text-stone">{week.week.slice(5)}</span>
                        </div>
                      ))}
                    </div>
                    <p className="mt-2 text-[11px] text-stone">
                      <span className="mr-3 inline-flex items-center gap-1"><span className="size-1.5 rounded-full bg-orange" /> Flagged</span>
                      <span className="inline-flex items-center gap-1"><span className="size-1.5 rounded-full bg-cobalt" /> Reviewed</span>
                    </p>
                  </>
                )}
              </div>
            </div>

            <div className="rounded-xl bg-bone-raised/60 px-4 py-3 ring-1 ring-line/70">
              <p className="text-[10px] font-medium uppercase tracking-[0.14em] text-stone">
                Automated provenance · recorded only
              </p>
              <p className="mt-1.5 text-[13px] text-graphite">
                AI-generated {intelligence.provenance.aiGenerated} · human-edited {intelligence.provenance.humanEdited} ·
                sent unchanged {intelligence.provenance.sentUnchanged} · rejected {intelligence.provenance.rejected} ·
                unrecorded {intelligence.provenance.unrecorded}
              </p>
              <p className="mt-1 text-[11px] text-stone">
                Provenance is never inferred. “Unrecorded” means the message does not state how it was produced — it is not
                evidence of human authorship.
              </p>
            </div>

            <div>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="text-[10px] font-medium uppercase tracking-[0.14em] text-stone">
                  Bounded review sample · {intelligence.sample.length}
                </p>
                <p className="text-[11px] text-stone">
                  {intelligence.sampleTruncated ? 'Newest unflagged, capped. ' : ''}Not auto-scored.
                </p>
              </div>
              {intelligence.sample.length === 0 ? (
                <p className="mt-2 rounded-lg border border-dashed border-line px-3 py-4 text-[13px] text-graphite">
                  No unflagged messages in this scope.
                </p>
              ) : (
                <ul className="mt-2 divide-y divide-line/60 rounded-xl bg-bone-raised/50 ring-1 ring-line">
                  {intelligence.sample.map((item) => {
                    const label = provenanceLabel(item.provenance)
                    const inDirectory = data.rows.some((row) => row.id === item.id)
                    return (
                      <li key={item.id} className="flex items-center gap-3 px-3 py-2.5">
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[12px] text-graphite">
                            <span className="text-ink">{CHANNEL_LABELS[deriveChannel(item.type)]}</span>
                            {' · '}
                            {new Date(item.createdAt).toLocaleDateString()}
                          </p>
                          <p className="truncate text-[11px] text-stone">{label ?? 'Provenance not recorded'}</p>
                        </div>
                        {inDirectory ? (
                          <button
                            type="button"
                            onClick={() => setSelectedId(item.id)}
                            className="inline-flex shrink-0 items-center gap-1 rounded-md border border-line bg-bone px-2 py-1 text-[11px] font-medium text-ink transition-colors hover:bg-bone-raised"
                          >
                            Review
                            <ArrowRight className="size-3" aria-hidden />
                          </button>
                        ) : (
                          <Link
                            href={`/leads/${item.leadId}`}
                            className="inline-flex shrink-0 items-center gap-1 rounded-md border border-line bg-bone px-2 py-1 text-[11px] font-medium text-ink transition-colors hover:bg-bone-raised"
                          >
                            Open lead
                            <ArrowRight className="size-3" aria-hidden />
                          </Link>
                        )}
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>
          </div>
        </V4Panel>
      </V4Reveal>

      <V4Panel>
        <V4PanelHeader
          eyebrow="Directory"
          title="Messages"
          hint="Select a message to inspect it, flag it, or review an existing flag"
          action={loading ? <span className="text-[12px] text-stone">Updating…</span> : undefined}
        />
        <div className="mt-4">
          {data.unavailable ? (
            <V4Empty
              title="The message directory could not be loaded"
              body="Refresh to try again. Review history and preferences remain available through the lead workspace."
            />
          ) : data.rows.length === 0 ? (
            <V4Empty
              title="No messages match these filters"
              body="Widen the date range or clear a filter. Outbound drafts and logged sent messages appear here."
            />
          ) : (
            <ul className="space-y-2">
              {data.rows.map((row) => (
                <li key={row.id}>
                  <button
                    type="button"
                    onClick={() => setSelectedId(row.id)}
                    className="block w-full rounded-xl bg-bone-raised px-4 py-3 text-left ring-1 ring-line/70 transition-colors hover:bg-bone focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange/30"
                  >
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="text-[11px] tabular-nums text-stone">
                        {new Date(row.sentAt ?? row.createdAt).toLocaleString()}
                      </span>
                      <span className="inline-flex items-center gap-1 text-[11px] text-stone">
                        <span className={cn('size-1.5 rounded-full', row.state === 'sent' ? 'bg-cobalt' : 'bg-stone/50')} aria-hidden />
                        {row.state === 'sent' ? 'Logged sent' : 'Draft'}
                      </span>
                      <span className="text-[11px] text-stone">{CHANNEL_LABELS[row.channel]}</span>
                      <span className="ml-auto flex items-center gap-2">
                        {row.flagged && (
                          <V4Chip tone={row.feedbackStatus === 'OPEN' ? 'warning' : row.feedbackStatus === 'APPROVED' ? 'success' : 'neutral'}>
                            {row.feedbackStatus === 'OPEN' ? 'Flag open' : row.feedbackStatus === 'APPROVED' ? 'Confirmed' : 'Reviewed'}
                          </V4Chip>
                        )}
                        <span className={cn('inline-flex items-center gap-1 text-[11px]', OUTCOME_TEXT[row.outcome])}>
                          <span className={cn('size-1.5 rounded-full', OUTCOME_DOT[row.outcome])} aria-hidden />
                          {OUTCOME_LABEL[row.outcome]}
                        </span>
                      </span>
                    </div>
                    <p className="mt-2 line-clamp-2 whitespace-pre-wrap text-[13px] text-ink">{row.body || '—'}</p>
                    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-stone">
                      <span>
                        <span className="text-graphite">Actor:</span> {row.repName ?? 'Unknown rep'}
                      </span>
                      <span>
                        <span className="text-graphite">Profile:</span> {row.profileName ?? 'Not recorded'}
                      </span>
                      <span>
                        <span className="text-graphite">Client:</span> {row.hasResponse ? 'responded' : 'awaiting'}
                      </span>
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </V4Panel>

      <QualityPreferences preferences={data.preferences} onChanged={() => void refresh(filters)} />

      <MessageReviewDrawer row={selected} onClose={() => setSelectedId(null)} onChanged={() => void refresh(filters)} />
    </div>
  )
}
