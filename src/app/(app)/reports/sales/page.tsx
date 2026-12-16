import { PageHeader } from '@/components/ui/page-header'
import { measureLoader } from '@/lib/operations/instrumentation'
import { InlineError, Section } from '@/components/operations/ops-primitives'
import { OpsStatStrip } from '@/components/ops/kit'
import { CountTable, ProgressionFunnel, ReportFilters, countText } from '@/components/reports/report-views'
import { requireOpsContext, resolveReportContext } from '@/lib/operations/page-context'
import { opsHref, parseOpsFilters, rangeWindow } from '@/lib/operations/filters'
import { loadOperatingPolicy } from '@/lib/org-clock/load'
import { loadSalesReport, QUALIFIED_MIN_SCORE, type SalesReport } from '@/lib/operations/reports'

export const dynamic = 'force-dynamic'

/**
 * Sales report — how the window's new leads progressed, and what the team
 * executed in the window. Every number is a database count; conversion is
 * step-to-step; change is shown only when the previous window is known.
 */
export default async function SalesReportPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const ctx = await requireOpsContext()
  const filters = parseOpsFilters(await searchParams, { range: '30d' })
  const report = await resolveReportContext(ctx, filters)
  const window = rangeWindow(filters.range, new Date(), await loadOperatingPolicy(ctx.auth.orgId))
  const scopeParam = ctx.leadScope
  const keep = { rep: filters.rep, team: filters.team, profile: filters.profile, source: filters.source }

  let data: SalesReport | null = null
  try {
    data = await measureLoader('reports.sales', (c) => loadSalesReport(
      c!,
      { orgId: ctx.auth.orgId, repIds: report.repIds, profileId: filters.profile, source: filters.source },
      window,
      {
        // `scope` is always set, so the href already has a query string for `&…` suffixes.
        leads: opsHref('/leads', { scope: scopeParam, owner: filters.rep, profile: filters.profile, source: filters.source }),
        chats: (stage) => opsHref('/chats', { ...keep, cstage: stage }),
        activity: (event) =>
          ctx.scope.mode === 'own'
            ? opsHref('/reports/activity', { range: filters.range, event })
            : opsHref('/reports/activity', { range: filters.range, ...keep, event }),
      },
    ), ctx.client)
  } catch (err) {
    console.error('sales report failed:', err)
  }

  return (
    <div className="space-y-5">
      <PageHeader eyebrow="Reports" title="Sales" description={ctx.scope.mode === 'own' ? 'Your pipeline progress and execution.' : 'Pipeline progress and execution for your scope.'} />
      <ReportFilters basePath="/reports/sales" filters={filters} teams={report.teams} reps={report.reps} profiles={report.profiles} surface="reports.sales" />
      {!data ? (
        <InlineError>The sales report could not be loaded. Refresh to try again.</InlineError>
      ) : (
        <>
          <AtGlance cohort={data.cohort} activity={data.activity} days={window.days} />
          <Section
            title="Progression"
            description={`Leads created in this window, counted at their furthest known stage. Qualified = canonical score ≥ ${QUALIFIED_MIN_SCORE}.`}
          >
            <ProgressionFunnel rows={data.cohort} />
            <div className="mt-4 border-t border-line/60 pt-4">
              <CountTable caption="Lead progression with step conversion" rows={data.cohort} />
            </div>
          </Section>
          <Section title="Execution in this window" description="Executed events only — drafts and failed sends are excluded.">
            <CountTable caption="Executed activity in this window" rows={data.activity} showConversion={false} />
          </Section>
        </>
      )}
    </div>
  )
}

/**
 * Plain-language read of the two tables below. Every number here is the same
 * canonical count the tables show — nothing new is measured.
 */
function AtGlance({
  cohort,
  activity,
  days,
}: {
  cohort: SalesReport['cohort']
  activity: SalesReport['activity']
  days: number
}) {
  const count = (key: string) => cohort.find((row) => row.key === key)?.count ?? 0
  const executed = (key: string) => activity.find((row) => row.key === key)?.count ?? 0
  const created = cohort.reduce((sum, row) => sum + (row.count ?? 0), 0)
  const contacted = count('contacted')
  const replied = count('replied')
  const replyRate = contacted > 0 ? Math.round((replied / contacted) * 100) : null

  const items = cohort.map((row) => ({
    key: row.key,
    label: row.label,
    value: countText(row.count),
    href: row.href ?? undefined,
    definition: 'Leads created in this window, counted at their furthest known stage.',
  }))

  return (
    <Section title="At a glance" description={`The last ${days} days, in one line.`}>
      <OpsStatStrip items={items} columns={Math.min(items.length, 6)} label="Lead progression at a glance" />
      <p className="mt-3 text-[13px] leading-relaxed text-graphite">
        {replyRate !== null && (
          <>
            <span className="font-medium text-ink">{replyRate}%</span> of contacted leads replied ·{' '}
          </>
        )}
        You ran <span className="font-medium text-ink">{executed('connections')}</span> connections and{' '}
        <span className="font-medium text-ink">{executed('messages')}</span> messages, and received{' '}
        <span className="font-medium text-ink">{executed('replies')}</span> replies.
      </p>
      <p className="mt-1 text-[12px] text-stone">
        {created} leads created in this window.
      </p>
    </Section>
  )
}
