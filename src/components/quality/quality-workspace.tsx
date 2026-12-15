'use client'

/**
 * Team → Message Quality Review workspace.
 *
 * Master-detail: a compact filter toolbar, the message queue, and an inline
 * review surface on desktop. The recorded-review intelligence is secondary —
 * below the queue, never above the work. Every figure comes from
 * `loadQualityWorkspace`; actions reuse the canonical feedback/learning APIs.
 */
import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ArrowRight, SlidersHorizontal } from 'lucide-react'
import { cn } from 'cn'
import {
  OpsActivityChart,
  OpsBarRow,
  OpsChip,
  OpsEmpty,
  OpsPageHeader,
  OpsPanel,
  OpsPanelHeader,
  OpsStatStrip,
} from '@/components/ops/kit'
import { CHANNEL_LABELS, deriveChannel, provenanceLabel } from '@/lib/quality/provenance'
import type { QualityFilters, QualityWorkspacePayload } from '@/lib/quality/directory'
import { MessageReviewDrawer, MessageReviewPanel } from './message-review-drawer'
import { QualityPreferences } from './quality-preferences'

const CONTROL =
  'h-8 w-full rounded-lg bg-ops-surface px-2 text-[12px] text-ops-ink ring-1 ring-ops-line outline-none transition-colors placeholder:text-ops-stone focus-visible:ring-2 focus-visible:ring-ops-accent/40'

const OUTCOME_LABEL: Record<string, string> = { won: 'Won', lost: 'Lost', replied: 'Replied', open: 'Open' }
const OUTCOME_TONE: Record<string, 'success' | 'danger' | 'cobalt' | 'neutral'> = {
  won: 'success',
  lost: 'danger',
  replied: 'cobalt',
  open: 'neutral',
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
      <span className="mb-1 block text-[10px] font-medium uppercase tracking-[0.14em] text-ops-stone">{label}</span>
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
  const [showFilters, setShowFilters] = useState(false)
  const [isDesktop, setIsDesktop] = useState(false)

  useEffect(() => {
    const query = window.matchMedia('(min-width: 1024px)')
    const sync = () => setIsDesktop(query.matches)
    sync()
    query.addEventListener('change', sync)
    return () => query.removeEventListener('change', sync)
  }, [])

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
  const activeFilters = [
    filters.repId,
    filters.profileId,
    filters.channel,
    filters.recipient,
    filters.from,
    filters.to,
    filters.state !== 'all' ? filters.state : null,
    filters.flagged !== 'all' ? filters.flagged : null,
    filters.reviewed !== 'all' ? filters.reviewed : null,
    filters.response !== 'all' ? filters.response : null,
    filters.outcome !== 'all' ? filters.outcome : null,
  ].filter(Boolean).length

  const trend = intelligence.weekly.map((week) => ({
    label: week.week.slice(5),
    flagged: week.flagged,
    reviewed: week.reviewed,
  }))

  return (
    <div className="space-y-4">
      <OpsPageHeader
        eyebrow="Team / Message quality"
        title="Message review"
        description="The actual outbound messages and drafts in your scope. A flag is a human preference; the won/lost outcome is shown separately. No quality score is computed for unreviewed messages."
        meta={
          <>
            <OpsChip>{data.total} message{data.total === 1 ? '' : 's'}{data.truncated ? ' · truncated' : ''}</OpsChip>
            <OpsChip tone={intelligence.openCount > 0 ? 'warning' : 'success'}>
              {intelligence.openCount} awaiting review
            </OpsChip>
          </>
        }
      />

      <OpsPanel padded={false}>
        <div className="flex flex-wrap items-center gap-2 px-4 py-3">
          <button
            type="button"
            aria-expanded={showFilters}
            onClick={() => setShowFilters((value) => !value)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-ops-surface px-2.5 py-1.5 text-[12px] font-medium text-ops-ink ring-1 ring-ops-line transition-colors hover:bg-ops-surface-2"
          >
            <SlidersHorizontal className="size-3.5" aria-hidden />
            Filters{activeFilters > 0 ? ` · ${activeFilters}` : ''}
          </button>
          <span className="text-[12px] text-ops-stone">
            {loading ? 'Updating…' : 'Select a message to review it'}
          </span>
          {activeFilters > 0 ? (
            <button
              type="button"
              onClick={() => update({ repId: null, profileId: null, channel: null, recipient: null, from: null, to: null, state: 'all', flagged: 'all', reviewed: 'all', response: 'all', outcome: 'all' })}
              className="text-[12px] font-medium text-ops-graphite transition-colors hover:text-ops-ink"
            >
              Clear
            </button>
          ) : null}
        </div>
        {showFilters ? (
          <div className="grid grid-cols-1 gap-3 border-t border-ops-line px-4 py-3 sm:grid-cols-2 lg:grid-cols-4">
            <FilterSelect label="Employee" value={filters.repId ?? 'all'} onChange={(value) => update({ repId: value === 'all' ? null : value })} options={data.options.reps} allLabel="All employees" />
            <FilterSelect label="Professional profile" value={filters.profileId ?? 'all'} onChange={(value) => update({ profileId: value === 'all' ? null : value })} options={data.options.profiles} allLabel="All profiles" />
            <FilterSelect label="Channel" value={filters.channel ?? 'all'} onChange={(value) => update({ channel: value === 'all' ? null : value })} options={data.options.channels} allLabel="All channels" />
            <label className="block min-w-0">
              <span className="mb-1 block text-[10px] font-medium uppercase tracking-[0.14em] text-ops-stone">Recipient</span>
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
              <span className="mb-1 block text-[10px] font-medium uppercase tracking-[0.14em] text-ops-stone">From</span>
              <input type="date" className={CONTROL} value={filters.from ?? ''} onChange={(event) => update({ from: event.target.value || null })} />
            </label>
            <label className="block min-w-0">
              <span className="mb-1 block text-[10px] font-medium uppercase tracking-[0.14em] text-ops-stone">To</span>
              <input type="date" className={CONTROL} value={filters.to ?? ''} onChange={(event) => update({ to: event.target.value || null })} />
            </label>
            <FilterSelect label="State" value={filters.state} onChange={(value) => update({ state: value as QualityFilters['state'] })} options={[{ value: 'draft', label: 'Draft only' }, { value: 'sent', label: 'Logged sent only' }]} allLabel="Drafts and sent" />
            <FilterSelect label="Flagged" value={filters.flagged} onChange={(value) => update({ flagged: value as QualityFilters['flagged'] })} options={[{ value: 'flagged', label: 'Flagged' }, { value: 'unflagged', label: 'Not flagged' }]} allLabel="Flagged and not" />
            <FilterSelect label="Reviewed" value={filters.reviewed} onChange={(value) => update({ reviewed: value as QualityFilters['reviewed'] })} options={[{ value: 'reviewed', label: 'Reviewed' }, { value: 'unreviewed', label: 'Unreviewed' }]} allLabel="Reviewed and not" />
            <FilterSelect label="Client response" value={filters.response} onChange={(value) => update({ response: value as QualityFilters['response'] })} options={[{ value: 'responded', label: 'Responded' }, { value: 'awaiting', label: 'Awaiting response' }]} allLabel="Any response" />
            <FilterSelect label="Commercial outcome" value={filters.outcome} onChange={(value) => update({ outcome: value as QualityFilters['outcome'] })} options={[{ value: 'won', label: 'Won' }, { value: 'lost', label: 'Lost' }, { value: 'replied', label: 'Replied' }, { value: 'open', label: 'Open' }]} allLabel="Any outcome" />
          </div>
        ) : null}
        {error ? (
          <p role="alert" className="border-t border-ops-line px-4 py-2 text-[13px] text-ops-danger">
            {error}
          </p>
        ) : null}
      </OpsPanel>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_400px]">
        <OpsPanel>
          <OpsPanelHeader
            eyebrow="Queue"
            title="Messages"
            hint="Select a message to inspect it, flag it, or review an existing flag"
            action={loading ? <span className="text-[12px] text-ops-stone">Updating…</span> : undefined}
          />
          <div className="mt-3">
            {data.unavailable ? (
              <OpsEmpty title="The message directory could not be loaded" body="Refresh to try again. Review history and preferences remain available through the lead workspace." />
            ) : data.rows.length === 0 ? (
              <OpsEmpty title="No messages match these filters" body="Widen the date range or clear a filter. Outbound drafts and logged sent messages appear here." />
            ) : (
              <ul className="max-h-[68vh] space-y-2 overflow-y-auto pr-1">
                {data.rows.map((row) => (
                  <li key={row.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedId(row.id)}
                      aria-pressed={selectedId === row.id}
                      className={cn(
                        'block w-full rounded-xl bg-ops-surface px-3 py-2.5 text-left ring-1 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ops-accent/40',
                        selectedId === row.id ? 'ring-ops-accent/50' : 'ring-ops-line hover:bg-ops-surface-2',
                      )}
                    >
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="text-[11px] tabular-nums text-ops-stone">
                          {new Date(row.sentAt ?? row.createdAt).toLocaleString()}
                        </span>
                        <span className="inline-flex items-center gap-1 text-[11px] text-ops-stone">
                          <span className={cn('size-1.5 rounded-full', row.state === 'sent' ? 'bg-ops-cobalt' : 'bg-ops-stone/50')} aria-hidden />
                          {row.state === 'sent' ? 'Logged sent' : 'Draft'}
                        </span>
                        <span className="text-[11px] text-ops-stone">{CHANNEL_LABELS[row.channel]}</span>
                        <span className="ml-auto flex items-center gap-2">
                          {row.flagged && (
                            <OpsChip tone={row.feedbackStatus === 'OPEN' ? 'warning' : row.feedbackStatus === 'APPROVED' ? 'success' : 'neutral'}>
                              {row.feedbackStatus === 'OPEN' ? 'Flag open' : row.feedbackStatus === 'APPROVED' ? 'Confirmed' : 'Reviewed'}
                            </OpsChip>
                          )}
                          <OpsChip tone={OUTCOME_TONE[row.outcome]}>{OUTCOME_LABEL[row.outcome]}</OpsChip>
                        </span>
                      </div>
                      <p className="mt-1.5 line-clamp-2 whitespace-pre-wrap text-[13px] text-ops-ink">{row.body || '—'}</p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-ops-stone">
                        <span>
                          <span className="text-ops-graphite">Actor:</span> {row.repName ?? 'Unknown rep'}
                        </span>
                        <span>
                          <span className="text-ops-graphite">Profile:</span> {row.profileName ?? 'Not recorded'}
                        </span>
                        <span>
                          <span className="text-ops-graphite">Client:</span> {row.hasResponse ? 'responded' : 'awaiting'}
                        </span>
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </OpsPanel>

        {isDesktop ? (
          <OpsPanel className="sticky top-4">
            <div className="mb-3 flex items-center justify-between gap-2">
              <span className="text-[10px] font-medium uppercase tracking-[0.18em] text-ops-stone">Review</span>
              {selected ? (
                <Link href={selected.href} className="inline-flex items-center gap-1 text-[11px] font-medium text-ops-graphite transition-colors hover:text-ops-ink">
                  Full conversation <ArrowRight className="size-3" aria-hidden />
                </Link>
              ) : null}
            </div>
            {selected ? (
              <MessageReviewPanel row={selected} onChanged={() => void refresh(filters)} bare />
            ) : (
              <OpsEmpty title="No message selected" body="Choose a message from the queue to review it here." />
            )}
          </OpsPanel>
        ) : null}
      </div>

      <OpsPanel>
        <OpsPanelHeader
          eyebrow="Quality intelligence"
          title="Recorded review, not inferred quality"
          hint="Counts come from human flags and manager reviews. Unreviewed messages are never scored."
        />
        <div className="mt-3">
          <OpsStatStrip
            items={[
              { key: 'flags', label: 'Flags recorded', value: intelligence.flagsTotal, hint: 'Human preference signals' },
              { key: 'reviewed', label: 'Reviews completed', value: intelligence.reviewedCount, hint: 'Approved + dismissed' },
              { key: 'confirmed', label: 'Confirmed issues', value: intelligence.approvedCount, hint: 'Manager-approved flags', tone: intelligence.approvedCount > 0 ? 'danger' : undefined },
              { key: 'open', label: 'Unresolved reviews', value: intelligence.openCount, hint: 'Awaiting a manager', tone: intelligence.openCount > 0 ? 'warning' : undefined },
              { key: 'rate', label: 'Confirmation rate', value: intelligence.confirmationRate == null ? '—' : `${intelligence.confirmationRate}%`, hint: intelligence.confirmationRate == null ? 'Nothing reviewed yet' : 'Approved ÷ reviewed flags' },
            ]}
          />
        </div>

        <div className="mt-4 grid grid-cols-1 gap-5 lg:grid-cols-2">
          <div>
            <p className="text-[10px] font-medium uppercase tracking-[0.14em] text-ops-stone">Common failure categories</p>
            {intelligence.categories.length === 0 ? (
              <p className="mt-2 rounded-lg border border-dashed border-ops-line px-3 py-4 text-[13px] text-ops-graphite">
                No categorized flags yet.
              </p>
            ) : (
              <ul className="mt-2 space-y-0.5">
                {intelligence.categories.slice(0, 5).map((category) => (
                  <OpsBarRow
                    key={category.category}
                    label={category.label}
                    value={category.count}
                    max={maxCategory}
                    tone="warning"
                    valueLabel={category.count}
                  />
                ))}
              </ul>
            )}
          </div>
          <div>
            <p className="text-[10px] font-medium uppercase tracking-[0.14em] text-ops-stone">Trend · last {intelligence.weekly.length} weeks</p>
            <div className="mt-2">
              <OpsActivityChart
                data={trend}
                series={[
                  { key: 'flagged', name: 'Flagged', color: 'var(--ops-warning)' },
                  { key: 'reviewed', name: 'Reviewed', color: 'var(--ops-cobalt)' },
                ]}
                height={140}
                yLabel="Messages"
                empty="No recorded flags in this window."
              />
            </div>
          </div>
        </div>

        <div className="mt-4 rounded-xl bg-ops-surface px-4 py-3 ring-1 ring-ops-line">
          <p className="text-[10px] font-medium uppercase tracking-[0.14em] text-ops-stone">
            Automated provenance · recorded only
          </p>
          <p className="mt-1.5 text-[13px] text-ops-graphite">
            AI-generated {intelligence.provenance.aiGenerated} · human-edited {intelligence.provenance.humanEdited} ·
            sent unchanged {intelligence.provenance.sentUnchanged} · rejected {intelligence.provenance.rejected} ·
            unrecorded {intelligence.provenance.unrecorded}
          </p>
          <p className="mt-1 text-[11px] text-ops-stone">
            Provenance is never inferred. “Unrecorded” means the message does not state how it was produced — it is not
            evidence of human authorship.
          </p>
        </div>

        <div className="mt-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <p className="text-[10px] font-medium uppercase tracking-[0.14em] text-ops-stone">
              Bounded review sample · {intelligence.sample.length}
            </p>
            <p className="text-[11px] text-ops-stone">
              {intelligence.sampleTruncated ? 'Newest unflagged, capped. ' : ''}Not auto-scored.
            </p>
          </div>
          {intelligence.sample.length === 0 ? (
            <p className="mt-2 rounded-lg border border-dashed border-ops-line px-3 py-4 text-[13px] text-ops-graphite">
              No unflagged messages in this scope.
            </p>
          ) : (
            <ul className="mt-2 divide-y divide-ops-line/60 rounded-xl bg-ops-surface ring-1 ring-ops-line">
              {intelligence.sample.map((item) => {
                const label = provenanceLabel(item.provenance)
                const inDirectory = data.rows.some((row) => row.id === item.id)
                return (
                  <li key={item.id} className="flex items-center gap-3 px-3 py-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[12px] text-ops-graphite">
                        <span className="text-ops-ink">{CHANNEL_LABELS[deriveChannel(item.type)]}</span>
                        {' · '}
                        {new Date(item.createdAt).toLocaleDateString()}
                      </p>
                      <p className="truncate text-[11px] text-ops-stone">{label ?? 'Provenance not recorded'}</p>
                    </div>
                    {inDirectory ? (
                      <button
                        type="button"
                        onClick={() => setSelectedId(item.id)}
                        className="inline-flex shrink-0 items-center gap-1 rounded-md bg-ops-surface px-2 py-1 text-[11px] font-medium text-ops-ink ring-1 ring-ops-line transition-colors hover:bg-ops-surface-2"
                      >
                        Review
                        <ArrowRight className="size-3" aria-hidden />
                      </button>
                    ) : (
                      <Link
                        href={`/leads/${item.leadId}`}
                        className="inline-flex shrink-0 items-center gap-1 rounded-md bg-ops-surface px-2 py-1 text-[11px] font-medium text-ops-ink ring-1 ring-ops-line transition-colors hover:bg-ops-surface-2"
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
      </OpsPanel>

      <QualityPreferences preferences={data.preferences} onChanged={() => void refresh(filters)} />

      {!isDesktop ? (
        <MessageReviewDrawer row={selected} onClose={() => setSelectedId(null)} onChanged={() => void refresh(filters)} />
      ) : null}
    </div>
  )
}