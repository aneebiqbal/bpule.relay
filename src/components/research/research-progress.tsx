'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { cn } from 'cn'
import { Button } from '@/components/ui/button'

interface StageView {
  stage: string
  status: 'pending' | 'running' | 'done' | 'failed'
  progress: number
}

interface FindingView {
  id: string
  title: string
  summary: string
  sourceUrls: string[]
  score: number
  evidenceQuality: string
}

interface RunView {
  runId: string
  status: 'running' | 'succeeded' | 'failed' | 'cancelled'
  query: string
  stages: StageView[]
  findings: FindingView[]
  error: string | null
  cancelRequested: boolean
  aiCalls: number
  budgetCents: number | null
  overallProgress: number
}

interface ProgressResponse {
  runs: RunView[]
  progress: RunView | null
}

const POLL_MS = 2_500

const STAGE_LABELS: Record<string, string> = {
  PLAN: 'Plan',
  SEARCH: 'Search',
  RETRIEVE: 'Retrieve',
  VERIFY: 'Verify',
  CLUSTER: 'Cluster',
  RANK: 'Rank',
}

const STATUS_LABELS: Record<RunView['status'], string> = {
  running: 'Running',
  succeeded: 'Complete',
  failed: 'Failed',
  cancelled: 'Cancelled',
}

function statusChip(status: RunView['status']): string {
  switch (status) {
    case 'running':
      return 'bg-status-info/10 text-status-info'
    case 'succeeded':
      return 'bg-status-success/10 text-status-success'
    case 'failed':
      return 'bg-status-danger/10 text-status-danger'
    default:
      return 'bg-bone-raised text-stone'
  }
}

export interface ResearchProgressProps {
  /** Which subject table the research belongs to. */
  subjectType: 'opportunity' | 'dossier'
  subjectId: string
  /** Required to start a run; ignored while one is already running. */
  query?: string
  /** Start automatically when no run exists yet. */
  autoStart?: boolean
  className?: string
}

/**
 * Live research panel for a dossier/opportunity. Polls GET /api/research while a
 * run is in flight and renders stages and verified findings incrementally.
 */
export function ResearchProgress({
  subjectType,
  subjectId,
  query,
  autoStart = false,
  className,
}: ResearchProgressProps) {
  const [payload, setPayload] = useState<ProgressResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const alive = useRef(true)
  const started = useRef(false)

  const load = useCallback(async () => {
    const response = await fetch(
      `/api/research?subjectType=${encodeURIComponent(subjectType)}&subjectId=${encodeURIComponent(subjectId)}`,
      { cache: 'no-store' },
    )
    const data = (await response.json().catch(() => null)) as ProgressResponse | { error?: string } | null
    if (!response.ok) {
      throw new Error((data as { error?: string } | null)?.error ?? 'Could not load research.')
    }
    if (alive.current) setPayload(data as ProgressResponse)
  }, [subjectId, subjectType])

  useEffect(() => {
    alive.current = true
    load().catch((cause) => {
      if (alive.current) setError(cause instanceof Error ? cause.message : 'Could not load research.')
    })
    return () => {
      alive.current = false
    }
  }, [load])

  const status = payload?.progress?.status ?? null

  useEffect(() => {
    if (status !== 'running') return
    const timer = setInterval(() => {
      load().catch(() => undefined)
    }, POLL_MS)
    return () => clearInterval(timer)
  }, [load, status])

  async function start() {
    if (pending || !query?.trim()) return
    setPending(true)
    setError(null)
    try {
      const response = await fetch('/api/research', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ subjectType, subjectId, query }),
      })
      const data = (await response.json().catch(() => null)) as { run?: RunView; error?: string } | null
      if (!response.ok) throw new Error(data?.error ?? 'Could not start research.')
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not start research.')
    } finally {
      setPending(false)
    }
  }

  useEffect(() => {
    if (!autoStart || started.current || !query?.trim()) return
    if (payload === null || (!payload.progress && !payload.runs.length)) {
      started.current = true
      void start()
    }
  }, [autoStart, payload, query])

  async function runAction(runId: string, action: 'cancel' | 'retry') {
    if (pending) return
    setPending(true)
    setError(null)
    try {
      const response = await fetch(`/api/research/${runId}/${action}`, { method: 'POST' })
      const data = (await response.json().catch(() => null)) as { error?: string } | null
      if (!response.ok) throw new Error(data?.error ?? 'Action failed.')
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Action failed.')
    } finally {
      setPending(false)
    }
  }

  const run = payload?.progress ?? null

  return (
    <section
      aria-label="Dossier research"
      className={cn('rounded-[2rem] bg-bone-raised p-1.5 ring-1 ring-line', className)}
    >
      <div className="rounded-[calc(2rem-0.375rem)] bg-bone px-5 py-6 sm:px-7 sm:py-8">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <span className="inline-flex items-center rounded-full bg-bone-raised px-3 py-1 text-[10px] font-medium uppercase tracking-[0.2em] text-graphite ring-1 ring-line">
              Research
            </span>
            <h2 className="mt-3 text-xl font-medium tracking-tight text-ink">Dossier research</h2>
            {run ? (
              <p className="mt-1 max-w-prose truncate text-sm text-graphite" title={run.query}>
                {run.query}
              </p>
            ) : (
              <p className="mt-1 text-sm text-graphite">Verified sources and findings for this opportunity.</p>
            )}
          </div>
          {run ? (
            <div className="flex items-center gap-2">
              <span className={cn('rounded-full px-3 py-1 text-xs font-medium', statusChip(run.status))}>
                {STATUS_LABELS[run.status]}
              </span>
              <span className="text-xs tabular-nums text-stone">
                {Math.round(run.overallProgress * 100)}%
              </span>
            </div>
          ) : null}
        </div>

        {error ? (
          <p role="alert" className="mt-4 rounded-xl bg-status-danger/10 px-3 py-2 text-sm text-status-danger">
            {error}
          </p>
        ) : null}

        {run ? (
          <ol className="mt-6 space-y-2">
            {run.stages.map((stage) => (
              <li
                key={stage.stage}
                className="flex items-center gap-3 rounded-xl px-3 py-2 transition-colors duration-300 hover:bg-bone-raised"
              >
                <span
                  aria-hidden
                  className={cn(
                    'size-2 shrink-0 rounded-full transition-colors duration-300',
                    stage.status === 'done' && 'bg-status-success',
                    stage.status === 'running' && 'bg-status-info',
                    stage.status === 'failed' && 'bg-status-danger',
                    stage.status === 'pending' && 'bg-line',
                  )}
                />
                <span className="w-20 shrink-0 text-sm font-medium text-ink">
                  {STAGE_LABELS[stage.stage] ?? stage.stage}
                </span>
                <span className="h-1 flex-1 overflow-hidden rounded-full bg-line-soft">
                  <span
                    className={cn(
                      'block h-1 origin-left rounded-full transition-transform duration-500 [transition-timing-function:cubic-bezier(0.22,1,0.36,1)]',
                      stage.status === 'failed' ? 'bg-status-danger' : 'bg-orange',
                    )}
                    style={{ transform: `scaleX(${stage.progress})` }}
                  />
                </span>
                <span className="w-12 shrink-0 text-right text-xs capitalize text-stone">{stage.status}</span>
              </li>
            ))}
          </ol>
        ) : null}

        {run && run.findings.length > 0 ? (
          <div className="mt-6 space-y-3">
            <p className="text-[10px] font-medium uppercase tracking-[0.2em] text-stone">
              Verified findings · {run.findings.length}
            </p>
            {run.findings.map((finding) => (
              <article
                key={finding.id}
                className="rounded-2xl bg-bone-raised p-4 ring-1 ring-line transition-transform duration-300 [transition-timing-function:cubic-bezier(0.22,1,0.36,1)] hover:-translate-y-0.5"
              >
                <div className="flex items-start justify-between gap-3">
                  <h3 className="text-sm font-medium leading-snug text-ink">{finding.title}</h3>
                  <span className="shrink-0 rounded-full bg-bone px-2 py-0.5 text-[11px] tabular-nums text-graphite">
                    {finding.score.toFixed(2)}
                  </span>
                </div>
                {finding.summary ? (
                  <p className="mt-1.5 text-sm leading-relaxed text-graphite">{finding.summary}</p>
                ) : null}
                {finding.sourceUrls[0] ? (
                  <a
                    href={finding.sourceUrls[0]}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-2 inline-block max-w-full truncate text-xs text-cobalt underline-offset-4 hover:underline"
                  >
                    {finding.sourceUrls[0]}
                  </a>
                ) : null}
              </article>
            ))}
          </div>
        ) : null}

        {run && run.error ? (
          <p className="mt-4 text-sm text-status-danger">{run.error}</p>
        ) : null}

        <div className="mt-6 flex flex-wrap items-center gap-3">
          {!run && query?.trim() ? (
            <Button variant="orange" size="sm" loading={pending} onClick={() => void start()}>
              Start research
            </Button>
          ) : null}
          {run?.status === 'running' ? (
            <Button
              variant="outline"
              size="sm"
              loading={pending}
              onClick={() => void runAction(run.runId, 'cancel')}
            >
              Cancel
            </Button>
          ) : null}
          {run && (run.status === 'failed' || run.status === 'cancelled') ? (
            <Button
              variant="outline"
              size="sm"
              loading={pending}
              onClick={() => void runAction(run.runId, 'retry')}
            >
              Retry research
            </Button>
          ) : null}
          {run ? (
            <span className="text-xs text-stone">
              {run.aiCalls} model {run.aiCalls === 1 ? 'call' : 'calls'}
            </span>
          ) : null}
        </div>
      </div>
    </section>
  )
}
