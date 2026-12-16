import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import { createServiceSupabase } from '@/lib/supabase/service'
import { requireProductAdmin } from '@/lib/auth/admin-page'
import { V4Panel, V4PanelHeader } from '@/components/v4/primitives'

export const dynamic = 'force-dynamic'

/**
 * Admin → System / Quality: one secondary entry for the engineering and
 * quality tools, so they never sit beside the daily operating surfaces.
 */
export default async function AdminSystemPage() {
  const { user, authCtx } = await requireProductAdmin()
  const orgId = authCtx?.orgId ?? user.organization.id

  // Real scheduled-job evidence: the last recorded run per business function,
  // plus the current queue state. Empty is an honest "no runs recorded".
  const scheduled = orgId ? await loadScheduledJobs(orgId) : []
  const failing = scheduled.filter((row) => row.failed > 0).length

  const tools = [
    {
      href: '/admin/health',
      name: 'Release Health',
      body: 'Live operating signals: model traffic, Inbox sends, task throughput, coverage activations and daily active reps.',
    },
    {
      href: '/admin/qa',
      name: 'QA & Trust',
      body: 'Routing agreement, score staleness, thread trust, model comparison, funnel, message and thesis review.',
    },
    {
      href: '/admin/scoring-qa',
      name: 'Scoring QA',
      body: 'Inspect and repair lead scores against the canonical qualification contract.',
    },
    {
      href: '/team/eval',
      name: 'Eval Harness',
      body: 'Score prompt versions against the golden set of real outcomes before rolling them out.',
    },
    {
      href: '/facts',
      name: 'Fact Guardrails',
      body: 'The approved claims draft output may use. Everything else is stripped before a human sees it.',
    },
    {
      href: '/admin/dataset',
      name: 'Dataset',
      body: 'Intelligence samples captured across the funnel for review and training.',
    },
    {
      href: '/admin/training-data',
      name: 'Training Data',
      body: 'Labels, pairwise comparisons and learning health for the scoring models.',
    },
    {
      href: '/admin/ai-usage',
      name: 'AI Usage',
      body: 'Spend, failures and latency from persisted model traces.',
    },
    {
      href: '/admin/ai-operations',
      name: 'AI Operations',
      body: 'Running, queued, completed and failed operations with initiator, provider, model, duration and estimated cost.',
    },
    {
      href: '/admin/deployments',
      name: 'Deployment',
      body: 'The running build identity, the intelligence versions it carries, and the last recorded deploy.',
    },
    {
      href: '/admin/providers',
      name: 'Provider Discovery',
      body: 'Prospeo / Snov status, daily credit budgets and the saved searches that feed Fresh Prospects.',
    },
  ]

  return (
    <div className="space-y-6">
      <div>
        <p className="text-mono-medium text-[10px] uppercase tracking-[0.18em] text-stone">Admin / System</p>
        <h1 className="mt-1 text-[24px] font-light tracking-[-0.02em] text-ink">System &amp; quality</h1>
        <p className="mt-1 text-[13px] text-graphite">
          Engineering and quality tooling. These are not daily operating surfaces.
        </p>
      </div>

      <V4Panel>
        <V4PanelHeader
          eyebrow="Scheduled operations"
          title="Last recorded run by function"
          hint={scheduled.length === 0 ? 'No runs recorded yet' : failing > 0 ? `${failing} function${failing === 1 ? '' : 's'} with failures` : 'No failures recorded'}
        />
        {scheduled.length === 0 ? (
          <p className="px-4 py-4 text-[13px] text-graphite sm:px-5">
            No scheduled-job runs are recorded for this organization yet. This is not a health signal.
          </p>
        ) : (
          <ul className="divide-y divide-line/70">
            {scheduled.map((row) => (
              <li key={row.jobKind} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 sm:px-5">
                <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-ink">{row.label}</span>
                <span className="text-[11px] text-stone">
                  {row.lastCompletedAt
                    ? `last ${new Date(row.lastCompletedAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`
                    : 'never run'}
                </span>
                <span className="flex items-center gap-2 text-[11px] tabular-nums">
                  <span className="text-status-success">{row.done} done</span>
                  {row.failed > 0 && <span className="text-status-danger">{row.failed} failed</span>}
                  {row.pending > 0 && <span className="text-graphite">{row.pending} queued</span>}
                </span>
              </li>
            ))}
          </ul>
        )}
      </V4Panel>

      <V4Panel>
        <V4PanelHeader
          eyebrow="Data protection"
          title="Backup & restore"
          hint="No backup telemetry is recorded by this deployment"
        />
        <div className="px-4 py-4 text-[13px] leading-relaxed text-graphite sm:px-5">
          <p>
            <span className="font-medium text-ink">Not verified.</span> Relay records no backup telemetry, so a
            green light here would be false. What is recorded: production PostgreSQL 16.16,{' '}
            <span className="font-medium text-ink">archive_mode=off</span>, and a host-local daily logical dump at{' '}
            <span className="font-medium text-ink">03:17</span> with 14-day retention under{' '}
            <code className="text-[11px]">/home/deploy/pgbackups/</code>.
          </p>
          <ul className="mt-3 list-disc space-y-1 pl-5 text-[12px]">
            <li>The restore path was rehearsed on a real PG 16.16 scratch cluster (batch A recovered, batch B excluded); no production drill is recorded yet.</li>
            <li>Pending owner actions: enable WAL archiving (one gated restart), add the encrypted offsite copy, and run the first production restore drill.</li>
            <li>Exact commands and evidence requirements: <code className="text-[11px]">docs/RELAY_BACKUP_AUTHORIZATION_REQUEST.md</code>.</li>
          </ul>
          <Link
            href="/admin/command"
            className="mt-3 inline-flex items-center gap-1 font-medium text-orange-ink underline-offset-2 hover:underline"
          >
            Open the Organization overview for live integrity →
          </Link>
        </div>
      </V4Panel>

      <V4Panel padded={false}>
        <ul className="divide-y divide-line/70">
          {tools.map((tool) => (
            <li key={tool.href}>
              <Link
                href={tool.href}
                className="flex items-start gap-4 px-4 py-3 transition-colors hover:bg-bone-raised sm:px-5"
              >
                <div className="min-w-0 flex-1">
                  <p className="text-[14px] font-medium text-ink">{tool.name}</p>
                  <p className="mt-0.5 text-[12px] leading-relaxed text-graphite">{tool.body}</p>
                </div>
                <ChevronRight className="mt-1 size-4 shrink-0 text-stone" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      </V4Panel>
    </div>
  )
}

interface ScheduledJobRow {
  jobKind: string
  label: string
  done: number
  failed: number
  pending: number
  lastCompletedAt: string | null
}

/** Aggregate the recorded job queue by business function. Never invents a run. */
async function loadScheduledJobs(orgId: string): Promise<ScheduledJobRow[]> {
  const client = createServiceSupabase()
  const { data, error } = await client
    .from('operational_jobs')
    .select('job_kind, state, completed_at')
    .eq('organization_id', orgId)
    .limit(2000)
  if (error || !Array.isArray(data)) return []
  const byKind = new Map<string, ScheduledJobRow>()
  for (const row of data as Array<{ job_kind: string; state: string; completed_at: string | null }>) {
    const jobKind = String(row.job_kind)
    const entry =
      byKind.get(jobKind) ??
      { jobKind, label: jobKind.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()), done: 0, failed: 0, pending: 0, lastCompletedAt: null }
    if (row.state === 'done') entry.done += 1
    else if (row.state === 'failed') entry.failed += 1
    else if (row.state === 'pending') entry.pending += 1
    if (row.completed_at && (!entry.lastCompletedAt || row.completed_at > entry.lastCompletedAt)) {
      entry.lastCompletedAt = row.completed_at
    }
    byKind.set(jobKind, entry)
  }
  return [...byKind.values()].sort((a, b) => a.label.localeCompare(b.label))
}
