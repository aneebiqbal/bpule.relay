'use client'

/**
 * Admin overview — the whole company in one view.
 *
 * Four sections over canonical reads: Organization, AI operations, Commercial
 * intelligence, System operations. Issues & Data is a secondary diagnostic view,
 * reached from here. Every unavailable source says so; nothing is shown as zero.
 */
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ChevronRight, Clock3, ShieldAlert } from 'lucide-react'
import { cn } from 'cn'
import {
  V4Chip,
  V4Empty,
  V4Panel,
  V4PanelHeader,
  V4Reveal,
  V4StatStrip,
  type V4Tone,
} from '@/components/v4/primitives'
import { PageHeader } from '@/components/ui/page-header'
import type { AdminOverviewPayload, AdminOverviewIssue } from '@/lib/admin/load-admin-overview'

function money(n: number): string {
  if (!Number.isFinite(n)) return '—'
  if (n === 0) return '$0'
  if (n < 0.01) return '<$0.01'
  return `$${n < 100 ? n.toFixed(2) : Math.round(n).toLocaleString()}`
}

function ms(n: number): string {
  if (!n) return '—'
  return n < 1000 ? `${n}ms` : `${(n / 1000).toFixed(1)}s`
}

function number(n: number | null | undefined): string {
  if (n == null) return '—'
  return n.toLocaleString()
}

function relativeTime(iso: string | null | undefined, now: number): string {
  if (!iso) return '—'
  const then = Date.parse(iso)
  if (Number.isNaN(then)) return '—'
  const minutes = Math.max(0, Math.round((now - then) / 60_000))
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  return `${Math.round(hours / 24)}d ago`
}

function shortId(id: string | null): string {
  return id ? id.slice(0, 8) : '—'
}

const SEVERITY_TONE: Record<AdminOverviewIssue['severity'], V4Tone> = {
  critical: 'danger',
  warning: 'warning',
  info: 'info',
}

const SEVERITY_DOT: Record<AdminOverviewIssue['severity'], string> = {
  critical: 'bg-status-danger',
  warning: 'bg-status-warning',
  info: 'bg-cobalt',
}

function IssuesPanel({ issues }: { issues: AdminOverviewIssue[] }) {
  if (issues.length === 0) return null
  return (
    <section aria-label="Needs attention">
      <V4Panel>
        <V4PanelHeader
          eyebrow="Attention"
          title="What needs your decision"
          hint={`${issues.length} ${issues.length === 1 ? 'item' : 'items'} · business language first, technical detail behind a disclosure`}
          action={<V4Chip tone="warning">{issues.length}</V4Chip>}
        />
        <ul className="mt-4 space-y-2">
          {issues.map((issue) => (
            <li key={issue.id} className="rounded-xl bg-bone-raised px-4 py-3 ring-1 ring-line">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={cn('size-1.5 shrink-0 rounded-full', SEVERITY_DOT[issue.severity])} aria-hidden />
                    <p className="text-[13px] font-medium text-ink">{issue.title}</p>
                    <V4Chip tone={SEVERITY_TONE[issue.severity]}>{issue.severity}</V4Chip>
                    {issue.count && issue.count > 1 && <V4Chip tone="neutral">{issue.count} records</V4Chip>}
                    {issue.approvalRequired && <V4Chip tone="neutral">Approval required</V4Chip>}
                  </div>
                  <dl className="mt-2 grid grid-cols-1 gap-2 text-[12px] sm:grid-cols-3">
                    <div>
                      <dt className="text-[10px] uppercase tracking-[0.14em] text-stone">Affects</dt>
                      <dd className="mt-0.5 text-graphite">{issue.affect}</dd>
                    </div>
                    <div>
                      <dt className="text-[10px] uppercase tracking-[0.14em] text-stone">Why it matters</dt>
                      <dd className="mt-0.5 text-graphite">{issue.why}</dd>
                    </div>
                    <div>
                      <dt className="text-[10px] uppercase tracking-[0.14em] text-stone">Action</dt>
                      <dd className="mt-0.5 text-graphite">{issue.action}</dd>
                    </div>
                  </dl>
                  {issue.technical && (
                    <details className="mt-2 text-[11px] text-stone">
                      <summary className="cursor-pointer select-none text-graphite hover:text-ink">Technical detail</summary>
                      <p className="mt-1 break-words font-mono text-[11px] text-stone">{issue.technical}</p>
                    </details>
                  )}
                </div>
                {issue.href && (
                  <Link
                    href={issue.href}
                    className="inline-flex shrink-0 items-center gap-1 rounded-md border border-line bg-bone px-2.5 py-1.5 text-[12px] font-medium text-graphite transition-colors hover:bg-bone-raised hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange/40"
                  >
                    Open
                    <ChevronRight className="size-3.5" aria-hidden />
                  </Link>
                )}
              </div>
            </li>
          ))}
        </ul>
      </V4Panel>
    </section>
  )
}

function OrganizationSection({ data }: { data: AdminOverviewPayload['organization'] }) {
  return (
    <section aria-label="Organization" className="min-w-0">
      <V4Panel className="h-full">
        <V4PanelHeader
          eyebrow="Organization"
          title="People, profiles and configuration"
          hint={data.available ? 'Live people counts and the operating calendar' : 'Organization data unavailable'}
          action={
            <Link
              href="/admin/control-center?tab=issues"
              className="inline-flex items-center gap-1 text-[12px] font-medium text-graphite transition-colors hover:text-ink"
            >
              Issues &amp; Data <ChevronRight className="size-3.5" aria-hidden />
            </Link>
          }
        />
        <div className="mt-4 space-y-5">
          {!data.available && (
            <V4Empty compact title="Live team data could not be loaded" body="People and coverage are omitted rather than shown as zero." />
          )}
          <V4StatStrip
            columns={4}
            items={[
              {
                key: 'people',
                label: 'People',
                value: data.people == null ? null : number(data.people),
                hint: data.available ? 'managed team' : 'unavailable',
                href: '/team',
                definition: 'People on a managed team with a working day on the selected business date.',
              },
              {
                key: 'active',
                label: 'Working now',
                value: data.activePeople == null ? null : number(data.activePeople),
                hint: data.available ? 'checked in' : 'unavailable',
                href: '/team',
                definition: 'People whose rep-day state is active or ready to close.',
              },
              { key: 'profiles', label: 'Profiles', value: number(data.profiles), hint: `${number(data.archivedProfiles)} archived`, href: '/team/profiles', definition: 'Profiles in the organization, including archived.' },
              {
                key: 'config',
                label: 'Configuration issues',
                value: number(data.configurationIssues),
                hint: data.configurationIssues > 0 ? 'review required' : 'none open',
                href: '/admin/control-center?tab=issues',
                tone: data.configurationIssues > 0 ? 'warning' : 'success',
                definition: 'Assignment reconciliation findings from the canonical scan.',
              },
            ]}
          />

          <div className="border-t border-line/70 pt-4">
              <p className="mb-2 text-[10px] font-medium uppercase tracking-[0.18em] text-stone">Roles &amp; permissions</p>
              <div className="flex flex-wrap gap-1.5">
                <V4Chip tone="neutral">{data.permissions.owners} owner{data.permissions.owners === 1 ? '' : 's'}</V4Chip>
                <V4Chip tone="neutral">{data.permissions.admins} admin{data.permissions.admins === 1 ? '' : 's'}</V4Chip>
                <V4Chip tone="neutral">{data.permissions.managers} manager{data.permissions.managers === 1 ? '' : 's'}</V4Chip>
                <V4Chip tone="neutral">{data.permissions.reps} rep{data.permissions.reps === 1 ? '' : 's'}</V4Chip>
              </div>
              {data.roles.length > 0 && (
                <p className="mt-2 text-[11px] text-stone">
                  {data.roles.map((row) => `${row.role} ${row.count}`).join(' · ')}
                </p>
              )}
            </div>

            <div className="border-t border-line/70 pt-4">
              <p className="mb-2 text-[10px] font-medium uppercase tracking-[0.18em] text-stone">Operating calendar</p>
              {data.calendar.available ? (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-graphite">
                  <span className="inline-flex items-center gap-1.5">
                    <Clock3 className="size-3.5 text-stone" aria-hidden />
                    {data.calendar.workdayStart}–{data.calendar.workdayEnd} {data.calendar.timezone}
                  </span>
                  <span>{data.calendar.workingDays.length} working days</span>
                  <span>{data.calendar.holidays} holidays</span>
                  <span>resets {data.calendar.dailyResetTime}</span>
                </div>
              ) : (
                <p className="text-[12px] text-stone">Operating calendar unavailable.</p>
              )}
            </div>

          {data.available && data.coverage && (
            <div className="border-t border-line/70 pt-4">
              <p className="mb-2 text-[10px] font-medium uppercase tracking-[0.18em] text-stone">Profile coverage</p>
              <V4StatStrip
                columns={4}
                items={[
                  { key: 'total', label: 'Profiles', value: number(data.coverage.total) },
                  { key: 'covered', label: 'Covered', value: number(data.coverage.covered), tone: 'success' },
                  { key: 'atRisk', label: 'At risk', value: number(data.coverage.atRisk), tone: data.coverage.atRisk > 0 ? 'warning' : 'neutral' },
                  { key: 'uncovered', label: 'Uncovered', value: number(data.coverage.uncovered), tone: data.coverage.uncovered > 0 ? 'danger' : 'neutral' },
                ]}
              />
            </div>
          )}
        </div>
      </V4Panel>
    </section>
  )
}

function AiSection({ data }: { data: AdminOverviewPayload['ai'] }) {
  return (
    <section aria-label="AI operations" className="min-w-0">
      <V4Panel className="h-full">
        <V4PanelHeader
          eyebrow="AI operations"
          title="What the models are doing"
          hint="Recent operations, known usage and the budget"
          action={
            <Link
              href="/admin/ai-usage"
              className="inline-flex items-center gap-1 text-[12px] font-medium text-graphite transition-colors hover:text-ink"
            >
              AI usage <ChevronRight className="size-3.5" aria-hidden />
            </Link>
          }
        />
        {!data.available ? (
          <div className="mt-4">
            <V4Empty compact title="AI usage could not be loaded" body="The usage table may not exist yet." />
          </div>
        ) : (
          <div className="mt-4 space-y-5">
            <div>
              <p className="mb-2 text-[10px] font-medium uppercase tracking-[0.18em] text-stone">Budget</p>
              <V4StatStrip
                columns={4}
                items={[
                  { key: 'spent', label: 'Spent', value: money(data.budget.spentUsd), hint: `of ${money(data.budget.dailyLimitUsd)}/day`, tone: data.budget.dailyExceeded ? 'danger' : 'neutral', definition: `Daily AI spend from the ${data.budget.source === 'ledger' ? 'durable budget ledger' : 'current process'}.` },
                  { key: 'available', label: 'Available', value: money(data.budget.availableUsd), hint: 'right now', definition: 'Headroom left after holds.' },
                  { key: 'held', label: 'Held', value: money(data.budget.heldUsd), hint: 'in flight', definition: 'Funds reserved for calls still running.' },
                  { key: 'month', label: 'Monthly', value: money(data.budget.monthlyLimitUsd - (data.budget.spentUsd ?? 0)), hint: 'remaining', definition: 'Monthly limit minus spent.' },
                ]}
              />
              <p className="mt-1.5 text-[11px] text-stone">
                Source: {data.budget.source === 'ledger' ? 'durable budget ledger' : 'this process (ledger unavailable)'} ·{' '}
                {data.budget.dailyExceeded || data.budget.monthlyExceeded ? 'a limit has been reached' : 'inside both limits'}
              </p>
            </div>

            <div className="border-t border-line/70 pt-4">
              <p className="mb-2 text-[10px] font-medium uppercase tracking-[0.18em] text-stone">Usage · last 7 days</p>
              <V4StatStrip
                columns={4}
                items={[
                  { key: 'requests', label: 'Requests', value: number(data.usage.totalRequests), definition: 'Persisted model calls in the last 7 days.' },
                  { key: 'successes', label: 'Succeeded', value: number(data.usage.totalSuccesses), tone: 'success' },
                  { key: 'errors', label: 'Failed', value: number(data.usage.totalErrors), tone: data.usage.totalErrors > 0 ? 'danger' : 'neutral' },
                  { key: 'p50', label: 'Response time', value: ms(data.usage.p50LatencyMs), hint: `p95 ${ms(data.usage.p95LatencyMs)}`, definition: 'Median and 95th-percentile latency of successful calls.' },
                ]}
              />
              <p className="mt-1.5 text-[11px] text-stone">
                {money(data.usage.totalEstimatedCostUsd)} estimated · {data.usage.fallbackRate}% fallbacks · {data.usage.cacheHitRate}% cache hits
              </p>
            </div>

            <div className="border-t border-line/70 pt-4">
              <p className="mb-2 text-[10px] font-medium uppercase tracking-[0.18em] text-stone">Providers</p>
              {data.health.length === 0 ? (
                <p className="text-[12px] text-stone">No provider has been used in this process yet.</p>
              ) : (
                <ul className="space-y-1.5">
                  {data.health.map((row) => (
                    <li key={`${row.provider}:${row.model}`} className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                      <span className="min-w-0 truncate text-graphite">
                        <span className="font-medium text-ink">{row.provider}</span> {row.model}
                      </span>
                      <span className="flex items-center gap-2">
                        <span className="text-[11px] tabular-nums text-stone">{row.requests} calls</span>
                        <V4Chip tone={row.status === 'HEALTHY' ? 'success' : row.status === 'DEGRADED' || row.status === 'RATE_LIMITED' ? 'warning' : 'danger'}>
                          {row.status.toLowerCase().replace(/_/g, ' ')}
                          {row.cooldownRemainingMs > 0 ? ` · ${Math.ceil(row.cooldownRemainingMs / 1000)}s` : ''}
                        </V4Chip>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="border-t border-line/70 pt-4">
              <p className="mb-2 text-[10px] font-medium uppercase tracking-[0.18em] text-stone">
                Recent operations · newest on record
              </p>
              {data.recent.length === 0 ? (
                <V4Empty compact title="No AI operations recorded" body="Nothing has called a model in this window." />
              ) : (
                <div className="overflow-x-auto rounded-xl ring-1 ring-line" tabIndex={0} role="region" aria-label="Recent AI operations, horizontally scrollable">
                  <table className="w-full min-w-[720px] border-collapse text-left">
                    <thead>
                      <tr className="border-b border-line text-[10px] uppercase tracking-[0.14em] text-stone">
                        <th scope="col" className="px-3 py-2 font-medium">Operation</th>
                        <th scope="col" className="px-3 py-2 font-medium">Provider · model</th>
                        <th scope="col" className="px-3 py-2 font-medium">Type</th>
                        <th scope="col" className="px-3 py-2 font-medium">Initiator</th>
                        <th scope="col" className="px-3 py-2 font-medium">Status</th>
                        <th scope="col" className="px-3 py-2 text-right font-medium">Duration</th>
                        <th scope="col" className="px-3 py-2 text-right font-medium">Usage</th>
                        <th scope="col" className="px-3 py-2 text-right font-medium">Cost</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.recent.slice(0, 8).map((row) => (
                        <tr key={row.id} className="border-b border-line/60 last:border-0 hover:bg-bone-raised/50">
                          <td className="max-w-[220px] px-3 py-2.5">
                            <span className="block truncate text-[12px] font-medium text-ink">{row.feature}</span>
                            <span className="block truncate text-[10px] text-stone">{row.callSite}</span>
                            {row.error && <span className="block truncate text-[10px] text-status-danger">{row.error}</span>}
                          </td>
                          <td className="max-w-[140px] px-3 py-2.5">
                            <span className="block truncate text-[12px] text-graphite">{row.provider}</span>
                            <span className="block truncate font-mono text-[10px] text-stone">{row.model}</span>
                          </td>
                          <td className="px-3 py-2.5 text-[11px] text-graphite">{row.taskClass}</td>
                          <td className="px-3 py-2.5 font-mono text-[11px] text-graphite">{shortId(row.repId)}</td>
                          <td className="px-3 py-2.5">
                            <V4Chip tone={row.status === 'failed' ? 'danger' : row.status === 'cache' ? 'info' : 'success'}>{row.status}</V4Chip>
                          </td>
                          <td className="px-3 py-2.5 text-right text-[12px] tabular-nums text-graphite">{ms(row.latencyMs)}</td>
                          <td className="px-3 py-2.5 text-right text-[11px] tabular-nums text-graphite">
                            {row.tokens > 0 ? number(row.tokens) : <span className="text-stone">estimated</span>}
                          </td>
                          <td className="px-3 py-2.5 text-right text-[12px] tabular-nums text-ink">{money(row.costUsd)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {data.extraction && (
              <div className="border-t border-line/70 pt-4">
                <p className="mb-2 text-[10px] font-medium uppercase tracking-[0.18em] text-stone">
                  Extraction telemetry · last {data.extraction.windowDays} days
                </p>
                <V4StatStrip
                  columns={4}
                  items={[
                    { key: 'runs', label: 'Runs', value: number(data.extraction.totalRuns) },
                    { key: 'traced', label: 'Traced', value: number(data.extraction.tracedRuns), tone: data.extraction.untracedRuns > 0 ? 'warning' : 'success', definition: 'Runs with exactly one durable ai_traces row.' },
                    { key: 'untraced', label: 'Untraced', value: number(data.extraction.untracedRuns), tone: data.extraction.untracedRuns > 0 ? 'warning' : 'neutral' },
                    { key: 'cost', label: 'Extraction cost', value: money(data.extraction.totalCostUsd), hint: `${data.extraction.providerReportedUsage} provider-reported`, definition: 'Known extraction cost. Usage without provider tokens is labelled estimated.' },
                  ]}
                />
                <p className="mt-1.5 text-[11px] text-stone">
                  {data.extraction.cacheHits} cache hits · {data.extraction.failures} failures · {data.extraction.fallbackRuns} fallbacks ·{' '}
                  {data.extraction.estimatedUsage} estimated usage
                </p>
              </div>
            )}
          </div>
        )}
      </V4Panel>
    </section>
  )
}

function CommercialSection({ data }: { data: AdminOverviewPayload['commercial'] }) {
  return (
    <section aria-label="Commercial intelligence" className="min-w-0">
      <V4Panel className="h-full">
        <V4PanelHeader
          eyebrow="Commercial"
          title="Qualification, conversations and outcomes"
          hint="Where the pipeline stands and what it is producing"
          action={
            <Link
              href="/opportunities"
              className="inline-flex items-center gap-1 text-[12px] font-medium text-graphite transition-colors hover:text-ink"
            >
              Opportunities <ChevronRight className="size-3.5" aria-hidden />
            </Link>
          }
        />
        <div className="mt-4 space-y-5">
          <div>
            <p className="mb-2 text-[10px] font-medium uppercase tracking-[0.18em] text-stone">Qualification</p>
            <V4StatStrip
              columns={4}
              items={[
                { key: 'qualified', label: 'Qualified open', value: number(data.qualification.qualifiedOpen), hint: 'opportunities', href: '/opportunities', definition: 'Open leads qualified STRONG or worth pursuing.' },
                { key: 'leads', label: 'Leads', value: number(data.qualification.leads), hint: 'total', href: '/leads', definition: 'Every lead in the organization.' },
                { key: 'scored', label: 'Scored', value: number(data.qualification.scored), hint: 'with a canonical score', definition: 'Leads carrying a canonical score.' },
                { key: 'status', label: 'Open stages', value: data.qualification.byStatus.length, hint: 'distinct', definition: 'Number of distinct lead statuses currently in use.' },
              ]}
            />
            {data.qualification.byStatus.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {data.qualification.byStatus.map((row) => (
                  <V4Chip key={row.status} tone="neutral">
                    {row.status} {row.count}
                  </V4Chip>
                ))}
              </div>
            )}
          </div>

          <div className="border-t border-line/70 pt-4">
            <p className="mb-2 text-[10px] font-medium uppercase tracking-[0.18em] text-stone">Conversation coverage</p>
            {data.conversationCoverage.available ? (
              <V4StatStrip
                columns={4}
                items={[
                  { key: 'total', label: 'Active', value: number(data.conversationCoverage.total), href: '/chats', definition: 'Conversations with a recorded message.' },
                  { key: 'waitingRep', label: 'Waiting on rep', value: number(data.conversationCoverage.waitingOnRep), tone: data.conversationCoverage.waitingOnRep > 0 ? 'warning' : 'neutral', href: '/chats?view=waiting_me', definition: 'A client replied and no reply has been sent since.' },
                  { key: 'followup', label: 'Follow-up due', value: number(data.conversationCoverage.followUpDue), tone: data.conversationCoverage.followUpDue > 0 ? 'warning' : 'neutral', href: '/chats?view=followups', definition: 'A scheduled follow-up is due or overdue.' },
                  { key: 'meeting', label: 'Meetings', value: number(data.conversationCoverage.meeting), href: '/chats?view=meetings', definition: 'Conversations at a meeting stage.' },
                ]}
              />
            ) : (
              <p className="text-[12px] text-stone">Conversation coverage unavailable.</p>
            )}
          </div>

          <div className="border-t border-line/70 pt-4">
            <p className="mb-2 text-[10px] font-medium uppercase tracking-[0.18em] text-stone">Opportunity processing</p>
            <V4StatStrip
              columns={4}
              items={[
                { key: 'open', label: 'Open leads', value: number(data.opportunityProcessing.openLeads) },
                { key: 'qualified', label: 'Qualified', value: number(data.opportunityProcessing.qualified) },
                { key: 'extracted', label: 'Extracted', value: number(data.opportunityProcessing.extractedLast7d), hint: '7 days', definition: 'Extraction runs recorded in the last 7 days.' },
                { key: 'failures', label: 'Extraction failures', value: number(data.opportunityProcessing.extractionFailures), tone: data.opportunityProcessing.extractionFailures > 0 ? 'danger' : 'neutral' },
              ]}
            />
          </div>

          <div className="border-t border-line/70 pt-4">
            <p className="mb-2 text-[10px] font-medium uppercase tracking-[0.18em] text-stone">Outcome recording</p>
            {data.outcomeRecording.available ? (
              <>
                <V4StatStrip
                  columns={4}
                  items={[
                    { key: 'meetings', label: 'Meetings', value: number(data.outcomeRecording.meetings), hint: '24 hours', href: '/reports/sales', definition: 'Meeting-booked outcome events in the last 24 hours.' },
                    { key: 'wins', label: 'Wins', value: number(data.outcomeRecording.wins), hint: '24 hours', href: '/reports/revenue', definition: 'Client-won outcome events in the last 24 hours.' },
                    { key: 'proposals', label: 'Proposals', value: number(data.outcomeRecording.proposals), hint: `${data.outcomeRecording.windowDays}d`, definition: 'Proposal and application events in the window.' },
                    { key: 'collected', label: 'Collected', value: money(data.outcomeRecording.collected), hint: data.outcomeRecording.currency ?? 'revenue', href: '/reports/revenue', definition: 'Collected revenue from the canonical revenue authority.' },
                  ]}
                />
                <p className="mt-1.5 text-[11px] text-stone">
                  Agreed {money(data.outcomeRecording.agreed)} · Invoiced {money(data.outcomeRecording.invoiced)} · Collected{' '}
                  {money(data.outcomeRecording.collected)}
                </p>
              </>
            ) : (
              <p className="text-[12px] text-stone">Revenue outcomes unavailable.</p>
            )}
          </div>
        </div>
      </V4Panel>
    </section>
  )
}

function SystemSection({ data, now }: { data: AdminOverviewPayload['system']; now: number }) {
  return (
    <section aria-label="System operations" className="min-w-0">
      <V4Panel className="h-full">
        <V4PanelHeader
          eyebrow="System"
          title="Deployment, database and jobs"
          hint="Is Relay operating"
          action={
            <Link
              href="/admin/health"
              className="inline-flex items-center gap-1 text-[12px] font-medium text-graphite transition-colors hover:text-ink"
            >
              System health <ChevronRight className="size-3.5" aria-hidden />
            </Link>
          }
        />
        <div className="mt-4 space-y-5">
          <div>
            <p className="mb-2 text-[10px] font-medium uppercase tracking-[0.18em] text-stone">Deployment</p>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-graphite">
              <V4Chip tone={data.deployment.state === 'idle' ? 'neutral' : data.deployment.state === 'ok' ? 'success' : 'warning'}>
                {data.deployment.state}
              </V4Chip>
              <span className="font-mono text-[11px] text-stone">{data.deployment.shortSha ?? 'no sha'}</span>
              <span>app {data.deployment.appVersion}</span>
              <span>db {data.deployment.databaseProvider}</span>
            </div>
            {data.deployment.error && <p className="mt-1 text-[11px] text-status-danger">{data.deployment.error}</p>}
          </div>

          <div className="border-t border-line/70 pt-4">
            <p className="mb-2 text-[10px] font-medium uppercase tracking-[0.18em] text-stone">Database</p>
            <div className="flex flex-wrap items-center gap-3 text-[12px] text-graphite">
              <V4Chip tone={data.database.ok ? 'success' : 'danger'}>{data.database.ok ? 'Connected' : 'Unreachable'}</V4Chip>
              <span>{data.database.latencyMs}ms</span>
              <span className="text-stone">{data.database.provider}</span>
            </div>
          </div>

          <div className="border-t border-line/70 pt-4">
            <p className="mb-2 text-[10px] font-medium uppercase tracking-[0.18em] text-stone">Background jobs</p>
            {data.jobs ? (
              <>
                <V4StatStrip
                  columns={4}
                  items={[
                    { key: 'pending', label: 'Pending', value: number(data.jobs.pendingJobs) },
                    { key: 'running', label: 'Running', value: number(data.jobs.runningJobs) },
                    { key: 'stale', label: 'Stale leases', value: number(data.jobs.staleRunningJobs), tone: data.jobs.staleRunningJobs > 0 ? 'warning' : 'neutral' },
                    { key: 'dead', label: 'Dead letters', value: number(data.jobs.deadJobs), tone: data.jobs.deadJobs > 0 ? 'danger' : 'success' },
                  ]}
                />
                <p className="mt-1.5 text-[11px] text-stone">
                  Last success:{' '}
                  {data.jobs.lastSuccess ? `${data.jobs.lastSuccess.jobKind} · ${relativeTime(data.jobs.lastSuccess.completedAt, now)}` : 'never recorded'}
                </p>
              </>
            ) : (
              <p className="text-[12px] text-stone">Job diagnostics unavailable.</p>
            )}
          </div>

          <div className="border-t border-line/70 pt-4">
            <p className="mb-2 text-[10px] font-medium uppercase tracking-[0.18em] text-stone">Failures</p>
            {data.failures.length === 0 ? (
              <p className="text-[12px] text-stone">No dead jobs or failed AI operations in the recent window.</p>
            ) : (
              <ul className="space-y-1.5">
                {data.failures.map((row) => (
                  <li key={row.id} className="flex items-start justify-between gap-3 text-[12px]">
                    <div className="min-w-0">
                      <p className="font-medium text-ink">{row.kind}</p>
                      <p className="break-words text-[11px] text-stone">{row.detail}</p>
                    </div>
                    <span className="shrink-0 text-[11px] text-stone">{relativeTime(row.at, now)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="border-t border-line/70 pt-4">
            <p className="mb-2 text-[10px] font-medium uppercase tracking-[0.18em] text-stone">Backup</p>
            <div className="flex items-start gap-2 rounded-xl bg-status-warning/5 px-3 py-2.5 ring-1 ring-status-warning/20">
              <ShieldAlert className="mt-0.5 size-4 shrink-0 text-status-warning" aria-hidden />
              <p className="text-[12px] text-graphite">{data.backup.note}</p>
            </div>
          </div>

          <div className="border-t border-line/70 pt-4">
            <p className="mb-2 text-[10px] font-medium uppercase tracking-[0.18em] text-stone">Data integrity</p>
            {data.integrity.available ? (
              <>
                <V4StatStrip
                  columns={4}
                  items={[
                    { key: 'dupes', label: 'Duplicate events', value: number(data.integrity.duplicateLedgerEvents), tone: data.integrity.duplicateLedgerEvents > 0 ? 'warning' : 'neutral' },
                    { key: 'missing', label: 'Missing events', value: number(data.integrity.missingLedgerEvents), tone: data.integrity.missingLedgerEvents > 0 ? 'warning' : 'neutral' },
                    { key: 'orphans', label: 'Orphans', value: number(data.integrity.orphanedMessages + data.integrity.orphanedConversationStates), tone: data.integrity.orphanedMessages + data.integrity.orphanedConversationStates > 0 ? 'warning' : 'neutral' },
                    { key: 'stale', label: 'Stale leads', value: number(data.integrity.lifecycle?.staleCount ?? 0), tone: data.integrity.lifecycle?.staleCount ? 'warning' : 'neutral' },
                  ]}
                />
                <p className="mt-1.5 text-[11px] text-stone">
                  {data.integrity.lifecycle
                    ? `${data.integrity.lifecycle.totalActive} active leads · ${data.integrity.lifecycle.coldCount} cold · ${data.integrity.lifecycle.frozenCount} frozen`
                    : 'Lifecycle unavailable'}
                </p>
              </>
            ) : (
              <p className="text-[12px] text-stone">Integrity scan unavailable.</p>
            )}
          </div>
        </div>
      </V4Panel>
    </section>
  )
}

export function AdminOverview({ data }: { data: AdminOverviewPayload }) {
  const router = useRouter()
  const at = Date.parse(data.generatedAt)
  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow="Admin · Command"
        title="Organization overview"
        description="People, AI operations, commercial progress and system health in one view. Issues & Data is a secondary diagnostic view."
        meta={
          <span className="inline-flex items-center gap-1.5 text-[12px] text-graphite">
            <span className="text-stone">Business date</span>
            <span className="font-medium text-ink">{data.businessDate || '—'}</span>
            <span className="text-stone">·</span>
            <span className="text-stone">{data.timezone}</span>
            <span className="text-stone">·</span>
            <span>{data.isWorkingDay ? 'Working day' : 'Non-working day'}</span>
          </span>
        }
        secondaryAction={
          <Link
            href="/admin/control-center?tab=issues"
            className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-bone-raised px-3 py-2 text-[13px] font-medium text-ink transition-colors hover:bg-bone"
          >
            Issues &amp; Data
            <ChevronRight className="size-3.5" aria-hidden />
          </Link>
        }
        action={
          <button
            type="button"
            onClick={() => router.refresh()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-bone-raised px-3 py-2 text-[13px] font-medium text-ink transition-colors hover:bg-bone"
          >
            Refresh
          </button>
        }
      />

      <IssuesPanel issues={data.issues} />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
        <div className="min-w-0 lg:col-span-5">
          <V4Reveal className="h-full">
            <OrganizationSection data={data.organization} />
          </V4Reveal>
        </div>
        <div className="min-w-0 lg:col-span-7">
          <V4Reveal className="h-full" delay={80}>
            <AiSection data={data.ai} />
          </V4Reveal>
        </div>
        <div className="min-w-0 lg:col-span-5">
          <V4Reveal className="h-full" delay={120}>
            <CommercialSection data={data.commercial} />
          </V4Reveal>
        </div>
        <div className="min-w-0 lg:col-span-7">
          <V4Reveal className="h-full" delay={160}>
            <SystemSection data={data.system} now={at} />
          </V4Reveal>
        </div>
      </div>

      <p className="text-center text-[11px] text-stone">
        Generated {new Date(data.generatedAt).toLocaleString()} · {data.orgName}
      </p>
    </div>
  )
}
