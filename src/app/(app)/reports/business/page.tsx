import Link from 'next/link'
import { PageHeader } from '@/components/ui/page-header'
import { InlineError, Section } from '@/components/operations/ops-primitives'
import { OpsBarRow, OpsMeter, OpsPanel, OpsPanelHeader, OpsStatStrip } from '@/components/ops/kit'
import { CountTable, ProgressionFunnel, ReportFilters, countText } from '@/components/reports/report-views'
import { requireOpsContext, resolveReportContext } from '@/lib/operations/page-context'
import { opsHref, parseOpsFilters, rangeWindow, sourceLabel } from '@/lib/operations/filters'
import { changePct } from '@/lib/operations/reports'
import { measureLoader } from '@/lib/operations/instrumentation'
import { loadOperatingPolicy } from '@/lib/org-clock/load'
import { loadBusinessPerformance } from '@/lib/operations/business-performance'

export const dynamic = 'force-dynamic'

/**
 * Reports → Business performance. A composition of the canonical commercial
 * authorities (contracts, applications, Connects ledger, AI traces, action
 * events), so the owner can see where business comes from and which activities
 * produce results. Nothing here derives a second version of an existing metric.
 */
export default async function BusinessPerformancePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const ctx = await requireOpsContext()
  const filters = parseOpsFilters(await searchParams, { range: '30d' })
  const report = await resolveReportContext(ctx, filters)
  const window = rangeWindow(filters.range, new Date(), await loadOperatingPolicy(ctx.auth.orgId))
  const managerUp = ctx.scope.mode !== 'own'
  const keep = { rep: filters.rep, team: filters.team, profile: filters.profile, source: filters.source }

  const data = await measureLoader(
    'reports.business',
    (c) =>
      loadBusinessPerformance(c!, {
        orgId: ctx.auth.orgId,
        repIds: report.repIds,
        profileId: filters.profile,
        source: filters.source,
      }, window),
    ctx.client,
  ).catch((err) => {
    console.error('business performance failed:', err)
    return null
  })

  const activityHref = (event: string) =>
    opsHref('/reports/activity', managerUp ? { range: filters.range, ...keep, event } : { range: filters.range, event })
  const wonLeadsHref = opsHref('/leads', {
    scope: ctx.leadScope,
    owner: filters.rep,
    profile: filters.profile,
    source: filters.source,
    view: 'won',
  })
  const currency = data?.revenue?.currencies.length === 1 ? data.revenue.currencies[0] : null
  const money = (value: number | null): string =>
    value === null ? '—' : `$${value.toLocaleString('en-US', { maximumFractionDigits: 2 })}`

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Reports / Commercial intelligence"
        title="Business performance"
        description="Acquisition, conversion and revenue from the recorded commercial authorities. Missing and estimated values are labelled, never shown as zero."
      />
      <ReportFilters
        basePath="/reports/business"
        filters={filters}
        teams={report.teams}
        reps={report.reps}
        profiles={report.profiles}
        surface="reports.business"
      />
      {!data ? (
        <InlineError>The business performance report could not be loaded. Refresh to try again.</InlineError>
      ) : (
        <>
          {/* Revenue vs goal */}
          <Section
            title="Revenue"
            description="Agreed, invoiced and collected are separate recorded facts from client contracts; they are never inferred from one another."
          >
            <OpsStatStrip
              columns={4}
              items={[
                {
                  key: 'collected',
                  label: 'Collected',
                  value: money(data.revenue?.collectedValue ?? null),
                  hint: `${data.revenue?.conversionCount ?? 0} collected contracts`,
                  tone: 'success',
                  href: ctx.auth.isAdmin ? '/admin/revenue-intelligence' : undefined,
                  definition: 'Cash received, from client_contracts.collected_amount.',
                },
                {
                  key: 'invoiced',
                  label: 'Invoiced',
                  value: money(data.revenue?.invoicedValue ?? null),
                  hint: `${data.revenue?.invoicedCount ?? 0} invoiced contracts`,
                  definition: 'Billed value, from client_contracts.invoiced_amount.',
                },
                {
                  key: 'agreed',
                  label: 'Agreed',
                  value: money(data.revenue?.contractValue ?? null),
                  hint: `${data.revenue?.wonCount ?? 0} won contracts`,
                  definition: 'Contract value agreed, from client_contracts.budget_earned.',
                },
                {
                  key: 'contracts',
                  label: 'Contracts won',
                  value: countText(data.revenue?.wonCount ?? null),
                  href: wonLeadsHref,
                  definition: 'client_contracts rows linked to a won lead in this window.',
                },
              ]}
            />
            <div className="mt-4 border-t border-line/60 pt-4">
              {data.goal.amount !== null && data.goal.amount > 0 ? (
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="text-[13px] text-graphite">
                    Collected against the configured company goal
                    {currency ? <span className="text-stone"> · {currency}</span> : null}
                  </p>
                  <p className="text-[13px] tabular-nums text-ink">
                    {money(data.revenue?.collectedValue ?? 0)} / {money(data.goal.amount)}
                    <span className="ml-2 text-stone">
                      {Math.round(((data.revenue?.collectedValue ?? 0) / data.goal.amount) * 100)}%
                    </span>
                  </p>
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[13px] text-graphite">No company revenue goal is configured.</p>
                  <Link href="/settings#revenue-goal" className="text-[13px] font-medium text-orange-ink underline-offset-2 hover:underline">
                    Configure the goal →
                  </Link>
                </div>
              )}
              {data.goal.amount !== null && data.goal.amount > 0 && (
                <OpsMeter
                  className="mt-2"
                  value={data.revenue?.collectedValue ?? 0}
                  max={data.goal.amount}
                  label="Collected revenue toward company goal"
                />
              )}
              {data.previousRevenue && (
                <p className="mt-2 text-[12px] text-stone">
                  Previous window: {money(data.previousRevenue.contractValue)} agreed · {money(data.previousRevenue.collectedValue)} collected
                  {changePct(data.revenue?.collectedValue ?? null, data.previousRevenue.collectedValue) !== null &&
                    ` · collected ${changePct(data.revenue?.collectedValue ?? null, data.previousRevenue.collectedValue)! > 0 ? '+' : ''}${changePct(data.revenue?.collectedValue ?? null, data.previousRevenue.collectedValue)}%.`}
                </p>
              )}
            </div>
          </Section>

          <div className="grid gap-5 lg:grid-cols-2">
            {/* Acquisition by channel */}
            <OpsPanel>
              <OpsPanelHeader
                eyebrow="Acquisition"
                title="Business by channel"
                hint="Share of recorded contract value and wins by acquisition source"
              />
              <div className="mt-4 space-y-3">
                {(data.revenue?.bySource ?? []).length === 0 && (
                  <p className="text-[13px] text-graphite">No recorded contracts in this window. Channel share appears once outcomes are recorded.</p>
                )}
                {(data.revenue?.bySource ?? []).map((row) => {
                  const total = data.revenue?.contractValue ?? 0
                  const share = total > 0 ? Math.round((row.contractValue / total) * 100) : null
                  return (
                    <OpsBarRow
                      key={row.source}
                      label={sourceLabel(row.source)}
                      value={row.contractValue}
                      max={Math.max(1, ...(data.revenue?.bySource ?? []).map((r) => r.contractValue))}
                      valueLabel={money(row.contractValue)}
                      hint={`${row.wonCount} won${share !== null ? ` · ${share}%` : ''}`}
                    />
                  )
                })}
                <p className="text-[11px] text-stone">Source is the recorded acquisition source on each contract; “Source not recorded” is never guessed.</p>
              </div>
            </OpsPanel>

            {/* Efficiency */}
            <OpsPanel>
              <OpsPanelHeader
                eyebrow="Efficiency"
                title="Acquisition efficiency"
                hint="Recorded AI spend and confirmed Connects against won contracts"
              />
              <div className="mt-4">
                <OpsStatStrip
                  columns={3}
                  items={[
                    {
                      key: 'ai',
                      label: 'AI expenditure',
                      value: data.ai.cost === null ? '—' : `$${data.ai.cost.toLocaleString('en-US', { maximumFractionDigits: 2 })}`,
                      hint: data.ai.basis === 'MISSING' ? 'No cost telemetry' : data.ai.basis === 'PARTIAL_ESTIMATE' ? `${Math.round((data.ai.coverage ?? 0) * 100)}% cost coverage` : 'Provider estimate',
                      href: ctx.auth.isAdmin ? '/admin/ai-operations' : undefined,
                      definition: 'Sum of ai_traces.estimated_cost_usd in this window; provider-estimated, not invoiced.',
                    },
                    {
                      key: 'connects',
                      label: 'Connects spent',
                      value: data.applications?.connectsConfirmed === null ? '—' : (data.applications?.connectsConfirmed ?? 0).toLocaleString(),
                      hint: 'confirmed ledger',
                      definition: 'upwork_os_connects_ledger rows marked confirmed in this window.',
                    },
                    {
                      key: 'won',
                      label: 'Contracts won',
                      value: countText(data.revenue?.wonCount ?? null),
                      hint: 'recorded',
                      definition: 'client_contracts rows in this window.',
                    },
                  ]}
                />
                <div className="mt-3 border-t border-line/60 pt-3">
                  <CountTable
                    caption="Acquisition efficiency details"
                    showConversion={false}
                    rows={[
                      {
                        key: 'ai-calls',
                        label: 'AI calls',
                        count: data.ai.calls,
                        conversionPct: null,
                        href: ctx.auth.isAdmin ? '/admin/ai-operations' : null,
                      },
                      {
                        key: 'app-connects',
                        label: 'Connects on applications',
                        count: data.applications?.connectsOnApplications ?? null,
                        conversionPct: null,
                        href: '/upwork/applications',
                      },
                      {
                        key: 'invoiced-contracts',
                        label: 'Invoiced contracts',
                        count: data.revenue?.invoicedCount ?? null,
                        conversionPct: null,
                        href: ctx.auth.isAdmin ? '/admin/revenue-intelligence' : null,
                      },
                      {
                        key: 'collected-contracts',
                        label: 'Collected contracts',
                        count: data.revenue?.conversionCount ?? null,
                        conversionPct: null,
                        href: ctx.auth.isAdmin ? '/admin/revenue-intelligence' : null,
                      },
                    ]}
                  />
                  <p className="mt-2 text-[11px] text-stone">
                    Application-level Connects can be backfilled estimates; the confirmed ledger is the authoritative spend.
                  </p>
                </div>
              </div>
            </OpsPanel>
          </div>

          <div className="grid gap-5 lg:grid-cols-2">
            {/* Upwork application funnel */}
            <OpsPanel>
              <OpsPanelHeader
                eyebrow="Applications"
                title="Upwork progression"
                hint="Submitted → replies → interviews → won, counted when each event occurs"
              />
              <div className="mt-4">
                {data.applications ? (
                  <ProgressionFunnel
                    rows={[
                      { key: 'submitted', label: 'Applications submitted', count: data.applications.submitted.count, conversionPct: null, href: '/upwork/applications' },
                      { key: 'replies', label: 'Client replies', count: data.applications.replies.count, conversionPct: ratio(data.applications.replies.count, data.applications.submitted.count), href: '/upwork/conversations' },
                      { key: 'interviews', label: 'Interviews', count: data.applications.interviews.count, conversionPct: ratio(data.applications.interviews.count, data.applications.submitted.count), href: '/upwork/conversations' },
                      { key: 'won', label: 'Won', count: data.applications.won.count, conversionPct: ratio(data.applications.won.count, data.applications.submitted.count), href: '/upwork/applications' },
                    ]}
                  />
                ) : (
                  <p className="text-[13px] text-graphite">Application data could not be read.</p>
                )}
              </div>
            </OpsPanel>

            {/* Cross-channel commercial progression */}
            <OpsPanel>
              <OpsPanelHeader
                eyebrow="Progression"
                title="Commercial progression"
                hint="Distinct leads per recorded event type, all channels"
              />
              <div className="mt-4">
                <ProgressionFunnel
                  rows={[
                    { key: 'qualified', label: 'Qualified opportunities', count: data.events.qualifiedOpportunities.count, conversionPct: null, href: '/opportunities' },
                    { key: 'meetings', label: 'Meetings booked', count: data.events.meetingsBooked.count, conversionPct: ratio(data.events.meetingsBooked.count, data.events.qualifiedOpportunities.count), href: activityHref('MEETING_BOOKED') },
                    { key: 'proposals', label: 'Proposals sent', count: data.events.proposalsSent.count, conversionPct: ratio(data.events.proposalsSent.count, data.events.qualifiedOpportunities.count), href: activityHref('PROPOSAL_SENT') },
                    { key: 'negotiations', label: 'Negotiations started', count: data.events.negotiations.count, conversionPct: ratio(data.events.negotiations.count, data.events.qualifiedOpportunities.count), href: activityHref('NEGOTIATION_STARTED') },
                    { key: 'won', label: 'Client-won events', count: data.events.contractsWon.count, conversionPct: ratio(data.events.contractsWon.count, data.events.qualifiedOpportunities.count), href: wonLeadsHref },
                  ]}
                />
                <div className="mt-4 border-t border-line/60 pt-4">
                  <CountTable
                    caption="Commercial progression with previous-window comparison"
                    rows={[
                      row('Qualified opportunities', data.events.qualifiedOpportunities, '/opportunities'),
                      row('Meetings booked', data.events.meetingsBooked, activityHref('MEETING_BOOKED')),
                      row('Meetings completed', data.events.meetingsCompleted, activityHref('MEETING_COMPLETED')),
                      row('Proposals sent', data.events.proposalsSent, activityHref('PROPOSAL_SENT')),
                      row('Negotiations started', data.events.negotiations, activityHref('NEGOTIATION_STARTED')),
                      row('Client-won events', data.events.contractsWon, wonLeadsHref),
                    ]}
                  />
                </div>
              </div>
            </OpsPanel>
          </div>

          <div className="grid gap-5 lg:grid-cols-2">
            {/* Employee contribution */}
            <OpsPanel>
              <OpsPanelHeader
                eyebrow="People"
                title="Employee commercial contribution"
                hint="Agreed, invoiced and collected value by owner of the contract"
              />
              <div className="mt-4">
                {data.byRep.length === 0 ? (
                  <p className="text-[13px] text-graphite">No attributed contracts in this window.</p>
                ) : (
                  <CountTable
                    caption="Commercial contribution by employee"
                    showConversion={false}
                    rows={data.byRep.map((rep) => ({
                      key: rep.repId,
                      label: rep.repName ?? (rep.repId === 'unassigned' ? 'Unassigned' : 'Former teammate'),
                      count: rep.wonCount,
                      conversionPct: null,
                      href: rep.repId === 'unassigned' ? null : `/team/${rep.repId}`,
                    }))}
                  />
                )}
                <div className="mt-4 overflow-x-auto rounded-lg border border-line">
                  <table className="w-full text-left text-[12px]">
                    <caption className="sr-only">Employee commercial value detail</caption>
                    <thead className="bg-bone-raised text-[10px] uppercase tracking-[0.06em] text-stone">
                      <tr>
                        <th scope="col" className="px-3 py-2 font-medium">Employee</th>
                        <th scope="col" className="px-3 py-2 text-right font-medium">Agreed</th>
                        <th scope="col" className="px-3 py-2 text-right font-medium">Invoiced</th>
                        <th scope="col" className="px-3 py-2 text-right font-medium">Collected</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.byRep.map((rep) => (
                        <tr key={`value-${rep.repId}`} className="border-t border-line/70">
                          <th scope="row" className="px-3 py-2 font-medium text-ink">{rep.repName ?? (rep.repId === 'unassigned' ? 'Unassigned' : 'Former teammate')}</th>
                          <td className="px-3 py-2 text-right tabular-nums text-graphite">{money(rep.contractValue)}</td>
                          <td className="px-3 py-2 text-right tabular-nums text-graphite">{money(rep.invoicedValue)}</td>
                          <td className="px-3 py-2 text-right tabular-nums text-ink">{money(rep.collectedValue)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </OpsPanel>

            {/* Profile / dossier conversion */}
            <OpsPanel>
              <OpsPanelHeader
                eyebrow="Profiles"
                title="Profile conversion"
                hint="Dossiers created, qualified and converted to real leads in this window"
              />
              <div className="mt-4">
                {data.dossiers ? (
                  <>
                    <OpsStatStrip
                      columns={3}
                      items={[
                        { key: 'dossiers', label: 'Dossiers created', value: countText(data.dossiers.total), definition: 'opportunity_dossiers rows created in this window.' },
                        { key: 'qualified', label: 'Qualified', value: countText(data.dossiers.qualified), definition: 'Dossiers whose recorded status is QUALIFIED.' },
                        { key: 'converted', label: 'Converted', value: countText(data.dossiers.converted), definition: 'Dossiers linked to a created lead.' },
                      ]}
                    />
                    <p className="mt-3 text-[13px] text-graphite">
                      Conversion rate: {data.dossiers.conversionRate === null ? '—' : `${Math.round(data.dossiers.conversionRate * 100)}%`}
                      <span className="text-stone"> of dossiers created in this window.</span>
                    </p>
                  </>
                ) : (
                  <p className="text-[13px] text-graphite">Dossier data could not be read.</p>
                )}
                <p className="mt-3 text-[11px] text-stone">
                  A dossier converting to a lead is the earliest tracked step; proposal and meeting progression for those leads appears in Commercial progression.
                </p>
              </div>
            </OpsPanel>
          </div>

          <p className="text-[12px] leading-relaxed text-stone">
            Basis: revenue and contracts are recorded facts (<code>client_contracts</code>); AI expenditure is a provider estimate and shows its cost coverage; confirmed Connects come from the ledger while application-level Connects may be backfilled estimates. Contract recording lives in the revenue workspace; no figure here is derived twice.
          </p>
        </>
      )}
    </div>
  )
}

function ratio(current: number | null, prior: number | null): number | null {
  if (current === null || prior === null || prior <= 0) return null
  const pct = Math.round((current / prior) * 100)
  return pct > 100 ? null : pct
}

function row(label: string, metric: { count: number | null; previous: number | null }, href: string) {
  return {
    key: label,
    label,
    count: metric.count,
    conversionPct: null,
    previous: metric.previous,
    href,
  }
}
