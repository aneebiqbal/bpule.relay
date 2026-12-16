'use client'

/**
 * AI Operations — the live operation record.
 *
 * Every figure comes from `loadAiOperations`: operational jobs (what Relay was
 * asked to do) and ai_traces (the model calls behind them). Cost is labelled
 * estimated; a missing trace is "no model call recorded", never zero.
 */
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useMemo, useState } from 'react'
import { ChevronRight, ShieldAlert } from 'lucide-react'
import { cn } from 'cn'
import {
  OpsAvatar,
  OpsActivityChart,
  OpsChip,
  OpsColumnChart,
  OpsEmpty,
  OpsPanel,
  OpsPanelHeader,
  OpsSegmented,
  OpsStatStrip,
} from '@/components/ops/kit'
import type { AiOperationJobRow, AiOperationTraceRow } from '@/lib/admin/ai-operations'
import { operationPurposeLabel } from '@/lib/admin/operation-purpose'

type Range = '24h' | '7d' | '30d'

const JOB_STATE_TONE: Record<string, 'success' | 'warning' | 'danger' | 'cobalt' | 'neutral'> = {
  done: 'success',
  running: 'cobalt',
  pending: 'neutral',
  failed: 'danger',
  cancelled: 'neutral',
}

function money(value: number): string {
  if (!value) return '$0'
  if (value < 0.01) return '<$0.01'
  return `$${value < 100 ? value.toFixed(2) : Math.round(value).toLocaleString()}`
}

function duration(from: string | null, to: string | null): string | null {
  if (!from) return null
  const start = Date.parse(from)
  const end = to ? Date.parse(to) : Date.now()
  if (!Number.isFinite(start)) return null
  const ms = Math.max(0, (Number.isFinite(end) ? end : Date.now()) - start)
  if (ms < 1000) return `${Math.round(ms)}ms`
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`
  return `${Math.round(ms / 60_000)}m`
}

function timeLabel(iso: string): string {
  const parsed = Date.parse(iso)
  if (!Number.isFinite(parsed)) return '—'
  return new Date(parsed).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
}

export function AiOperationsView({
  jobs,
  traces,
  tracesWithCost,
  repNameById,
  range,
}: {
  jobs: AiOperationJobRow[]
  traces: AiOperationTraceRow[]
  tracesWithCost: number
  repNameById: Record<string, string>
  range: Range
}) {
  const router = useRouter()
  const [purpose, setPurpose] = useState('all')
  const [state, setState] = useState('all')
  const [rep, setRep] = useState('all')
  const [selected, setSelected] = useState<string | null>(null)

  const windowStart = useMemo(() => {
    const ms = range === '24h' ? 86_400_000 : range === '7d' ? 7 * 86_400_000 : 30 * 86_400_000
    return Date.now() - ms
  }, [range])

  const inWindow = useMemo(() => {
    return {
      jobs: jobs.filter((job) => Date.parse(job.createdAt) >= windowStart),
      traces: traces.filter((trace) => Date.parse(trace.createdAt) >= windowStart),
    }
  }, [jobs, traces, windowStart])

  const purposes = useMemo(() => {
    const set = new Set<string>()
    for (const job of inWindow.jobs) set.add(operationPurposeLabel(job.jobKind))
    for (const trace of inWindow.traces) set.add(operationPurposeLabel(trace.taskClass))
    return [...set].sort()
  }, [inWindow])

  const reps = useMemo(() => {
    const map = new Map<string, string>()
    for (const job of inWindow.jobs) {
      if (job.repId) map.set(job.repId, job.repName ?? repNameById[job.repId] ?? 'Unknown rep')
    }
    for (const trace of inWindow.traces) {
      if (trace.repId) map.set(trace.repId, repNameById[trace.repId] ?? 'Unknown rep')
    }
    return [...map.entries()].sort((a, b) => a[1].localeCompare(b[1]))
  }, [inWindow, repNameById])

  const filteredJobs = inWindow.jobs.filter((job) => {
    if (purpose !== 'all' && operationPurposeLabel(job.jobKind) !== purpose) return false
    if (state !== 'all' && job.state !== state) return false
    if (rep !== 'all' && job.repId !== rep) return false
    return true
  })
  const filteredTraces = inWindow.traces.filter((trace) => {
    if (purpose !== 'all' && operationPurposeLabel(trace.taskClass) !== purpose) return false
    if (state !== 'all') {
      const traceState = trace.error ? 'failed' : 'done'
      if (traceState !== state) return false
    }
    if (rep !== 'all' && trace.repId !== rep) return false
    return true
  })

  const stats = useMemo(() => {
    const running = inWindow.jobs.filter((job) => job.lockedAt && job.state !== 'done' && job.state !== 'cancelled').length
    const queued = inWindow.jobs.filter((job) => job.state === 'pending').length
    const completed = inWindow.jobs.filter((job) => job.state === 'done').length
    const failed = inWindow.jobs.filter((job) => job.state === 'failed').length
    const cost = inWindow.traces.reduce((sum, trace) => sum + trace.estimatedCostUsd, 0)
    const tokens = inWindow.traces.reduce((sum, trace) => sum + trace.inputTokens + trace.outputTokens, 0)
    const errors = inWindow.traces.filter((trace) => trace.error).length
    return { running, queued, completed, failed, cost, tokens, errors, calls: inWindow.traces.length }
  }, [inWindow])

  const volume = useMemo(() => {
    const buckets = new Map<string, { label: string; calls: number; errors: number }>()
    for (const trace of filteredTraces) {
      const date = new Date(trace.createdAt)
      if (!Number.isFinite(date.getTime())) continue
      const label = range === '24h'
        ? date.toLocaleTimeString('en-US', { hour: 'numeric' })
        : date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
      const bucket = buckets.get(label) ?? { label, calls: 0, errors: 0 }
      bucket.calls += 1
      if (trace.error) bucket.errors += 1
      buckets.set(label, bucket)
    }
    return [...buckets.values()].slice(-24)
  }, [filteredTraces, range])

  const byPurpose = useMemo(() => {
    const map = new Map<string, number>()
    for (const trace of filteredTraces) {
      const label = operationPurposeLabel(trace.taskClass)
      map.set(label, (map.get(label) ?? 0) + 1)
    }
    return [...map.entries()]
      .map(([label, calls]) => ({ label, calls }))
      .sort((a, b) => b.calls - a.calls)
      .slice(0, 8)
  }, [filteredTraces])

  const timeline = useMemo(() => {
    const entries: Array<{
      id: string
      at: string
      kind: 'job' | 'trace'
      purpose: string
      repName: string | null
      provider: string | null
      model: string | null
      status: string
      duration: string | null
      tokens: number | null
      cost: number | null
      error: string | null
    }> = []
    for (const job of filteredJobs) {
      entries.push({
        id: `job:${job.id}`,
        at: job.createdAt,
        kind: 'job',
        purpose: operationPurposeLabel(job.jobKind),
        repName: job.repName ?? (job.repId ? repNameById[job.repId] : null),
        provider: null,
        model: null,
        status: job.state,
        duration: duration(job.createdAt, job.completedAt ?? job.lockedAt),
        tokens: null,
        cost: null,
        error: job.lastError,
      })
    }
    for (const trace of filteredTraces) {
      entries.push({
        id: `trace:${trace.id}`,
        at: trace.createdAt,
        kind: 'trace',
        purpose: operationPurposeLabel(trace.taskClass),
        repName: trace.repId ? repNameById[trace.repId] ?? null : null,
        provider: trace.provider,
        model: trace.model,
        status: trace.error ? 'failed' : 'done',
        duration: trace.latencyMs ? `${trace.latencyMs}ms` : null,
        tokens: trace.inputTokens + trace.outputTokens,
        cost: trace.estimatedCostUsd,
        error: trace.error,
      })
    }
    return entries.sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 60)
  }, [filteredJobs, filteredTraces, repNameById])

  const selectedEntry = timeline.find((entry) => entry.id === selected) ?? null

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <OpsSegmented
          label="Operations period"
          options={[
            { value: '24h', label: '24h' },
            { value: '7d', label: '7d' },
            { value: '30d', label: '30d' },
          ]}
          value={range}
          onChange={(next) => router.push(`/admin/ai-operations?range=${next}`)}
        />
        <div className="flex flex-wrap items-center gap-1.5">
          <select
            aria-label="Business function"
            value={purpose}
            onChange={(event) => setPurpose(event.target.value)}
            className="rounded-lg border border-ops-line bg-ops-surface px-2.5 py-1.5 text-[12px] text-ops-ink"
          >
            <option value="all">All functions</option>
            {purposes.map((item) => (
              <option key={item} value={item}>{item}</option>
            ))}
          </select>
          <select
            aria-label="State"
            value={state}
            onChange={(event) => setState(event.target.value)}
            className="rounded-lg border border-ops-line bg-ops-surface px-2.5 py-1.5 text-[12px] text-ops-ink"
          >
            <option value="all">Any state</option>
            <option value="pending">Queued</option>
            <option value="running">Running</option>
            <option value="done">Completed</option>
            <option value="failed">Failed</option>
          </select>
          {reps.length > 0 && (
            <select
              aria-label="Employee"
              value={rep}
              onChange={(event) => setRep(event.target.value)}
              className="rounded-lg border border-ops-line bg-ops-surface px-2.5 py-1.5 text-[12px] text-ops-ink"
            >
              <option value="all">All employees</option>
              {reps.map(([id, name]) => (
                <option key={id} value={id}>{name}</option>
              ))}
            </select>
          )}
        </div>
      </div>

      <OpsStatStrip
        columns={2}
        items={[
          { key: 'running', label: 'Running', value: stats.running, hint: `${stats.queued} queued`, tone: stats.running > 0 ? 'cobalt' : 'neutral', definition: 'Operations with a live worker lock, plus queued operations.' },
          { key: 'completed', label: 'Completed', value: stats.completed, hint: `${stats.calls} model calls`, tone: 'success', definition: 'Operational jobs that finished in this window.' },
          { key: 'failed', label: 'Failed', value: stats.failed + stats.errors, hint: `${stats.errors} model errors`, tone: stats.failed + stats.errors > 0 ? 'danger' : 'neutral', definition: 'Failed operations plus failed model calls.' },
          {
            key: 'cost',
            label: 'Estimated cost',
            value: money(stats.cost),
            hint: tracesWithCost === 0 ? 'no recorded cost' : `${stats.tokens.toLocaleString()} tokens`,
            definition: 'Sum of estimated_cost_usd from ai_traces. Estimated, never billed; unknown when no trace exists.',
          },
        ]}
      />

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,320px)]">
        <OpsPanel>
          <OpsPanelHeader
            eyebrow="Live timeline"
            title="Operation volume"
            hint={range === '24h' ? 'Model calls per hour' : 'Model calls per day'}
          />
          <div className="mt-3">
            <OpsActivityChart
              data={volume}
              series={[
                { key: 'calls', name: 'Model calls', color: 'var(--ops-cobalt)' },
                { key: 'errors', name: 'Failed', color: 'var(--ops-danger)' },
              ]}
              height={190}
              yLabel="calls"
              empty="No model calls recorded in this window."
            />
          </div>
        </OpsPanel>

        <OpsPanel>
          <OpsPanelHeader eyebrow="By function" title="Usage by business function" hint="Model calls" />
          <div className="mt-3">
            <OpsColumnChart
              data={byPurpose}
              dataKey="calls"
              color="var(--ops-accent)"
              height={190}
              label="Model calls by business function"
              empty="No model calls recorded in this window."
            />
          </div>
        </OpsPanel>
      </div>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
        <OpsPanel>
          <OpsPanelHeader
            eyebrow="History"
            title="Operations"
            hint={`${timeline.length} shown · newest first`}
            action={
              <Link href="/admin/ai-usage" className="inline-flex items-center gap-1 text-[12px] font-medium text-ops-graphite transition-colors hover:text-ops-ink">
                Spend detail <ChevronRight className="size-3.5" aria-hidden />
              </Link>
            }
          />
          {timeline.length === 0 ? (
            <div className="mt-3">
              <OpsEmpty title="No operations in this window" body="Operational jobs and model calls recorded for this organization will appear here." />
            </div>
          ) : (
            <ul className="mt-3 divide-y divide-ops-line/70 overflow-hidden rounded-xl ring-1 ring-ops-line">
              {timeline.map((entry) => {
                const tone = entry.status === 'failed' ? 'danger' : entry.status === 'done' ? 'success' : entry.status === 'running' ? 'cobalt' : 'neutral'
                const retryable = entry.kind === 'job' && entry.status === 'failed'
                return (
                  <li key={entry.id}>
                    <button
                      type="button"
                      onClick={() => setSelected(entry.id === selected ? null : entry.id)}
                      aria-expanded={entry.id === selected}
                      className="flex w-full items-start gap-3 px-4 py-3 text-left transition-colors hover:bg-ops-surface-2/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ops-accent/40"
                    >
                      <OpsAvatar name={entry.repName ?? entry.purpose} size="sm" />
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span className="text-[13px] font-medium text-ops-ink">{entry.purpose}</span>
                          <OpsChip tone={JOB_STATE_TONE[entry.status] ?? 'neutral'}>{entry.status}</OpsChip>
                          {retryable && <OpsChip tone="warning">retry eligible</OpsChip>}
                          {entry.kind === 'job' && <span className="text-[11px] text-ops-stone">operation</span>}
                        </span>
                        <span className="mt-0.5 block truncate text-[12px] text-ops-graphite">
                          {entry.repName ?? 'System'} · {entry.provider ? `${entry.provider} ${entry.model}` : 'no model call'}
                        </span>
                        <span className="mt-0.5 block text-[11px] text-ops-stone">
                          {timeLabel(entry.at)}
                          {entry.duration ? ` · ${entry.duration}` : ''}
                          {entry.tokens ? ` · ${entry.tokens.toLocaleString()} tokens` : ''}
                          {entry.cost != null ? ` · est. ${money(entry.cost)}` : ''}
                        </span>
                      </span>
                      <ChevronRight className={cn('mt-1 size-3.5 shrink-0 text-ops-stone transition-transform', entry.id === selected && 'rotate-90')} aria-hidden />
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </OpsPanel>

        <OpsPanel className="xl:sticky xl:top-4">
          <OpsPanelHeader eyebrow="Inspect" title="Operation detail" />
          <div className="mt-3">
            {!selectedEntry ? (
              <OpsEmpty title="No operation selected" body="Choose an operation from the timeline to inspect its context, stages, result and error." />
            ) : (
              <dl className="space-y-2.5">
                <Detail label="Business function" value={selectedEntry.purpose} />
                <Detail label="Initiator" value={selectedEntry.repName ?? 'System / process'} />
                <Detail label="Provider" value={selectedEntry.provider ? `${selectedEntry.provider} · ${selectedEntry.model}` : 'No model call recorded'} />
                <Detail label="Started" value={timeLabel(selectedEntry.at)} />
                <Detail label="Duration" value={selectedEntry.duration ?? '—'} />
                <Detail label="Tokens" value={selectedEntry.tokens != null ? selectedEntry.tokens.toLocaleString() : 'Not recorded'} />
                <Detail label="Cost" value={selectedEntry.cost != null ? `Estimated ${money(selectedEntry.cost)}` : 'Unknown — no trace'} />
                <Detail label="Result" value={selectedEntry.status} />
                {selectedEntry.error && (
                  <div className="rounded-lg border border-ops-danger/25 bg-ops-danger/5 px-3 py-2">
                    <p className="flex items-center gap-1.5 text-[11px] font-medium text-ops-danger">
                      <ShieldAlert className="size-3.5" aria-hidden /> Error
                    </p>
                    <p className="mt-1 break-words text-[11px] leading-relaxed text-ops-graphite">{selectedEntry.error}</p>
                  </div>
                )}
                <p className="border-t border-ops-line/70 pt-2 text-[11px] leading-relaxed text-ops-stone">
                  Cost is estimated from provider pricing, not a bill. Context and credentials are never shown here.
                </p>
              </dl>
            )}
          </div>
        </OpsPanel>
      </div>
    </div>
  )
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="shrink-0 text-[11px] uppercase tracking-[0.12em] text-ops-stone">{label}</dt>
      <dd className="min-w-0 text-right text-[12px] text-ops-ink">{value}</dd>
    </div>
  )
}
