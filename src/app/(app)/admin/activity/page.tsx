import { requireAdminOpsContext } from '@/lib/operations/page-context'
import { loadTeamHistory, type HistoryPeriod } from '@/lib/admin/team-history'
import { TeamHistoryView } from '@/components/admin/team-history-heatmap'

export const dynamic = 'force-dynamic'

const PERIODS: HistoryPeriod[] = ['yesterday', 'week', 'month']

/**
 * Admin → Execution history.
 *
 * The team day heatmap: credited actions per rep per business day with a
 * yesterday / 7-day / 30-day switch and a per-cell drill-down into the actual
 * ledger events.
 */
export default async function AdminActivityPage({
  searchParams,
}: {
  searchParams: Promise<{ period?: string }>
}) {
  const ctx = await requireAdminOpsContext()
  const { period: raw } = await searchParams
  const period: HistoryPeriod = PERIODS.includes(raw as HistoryPeriod) ? (raw as HistoryPeriod) : 'week'

  const history = await loadTeamHistory(ctx.client, { orgId: ctx.auth.orgId, period }).catch((error) => {
    console.error('[admin/activity] history load failed', error)
    return null
  })

  return <TeamHistoryView history={history} period={period} error={null} />
}
