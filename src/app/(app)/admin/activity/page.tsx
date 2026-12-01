import { requireAdminOpsContext } from '@/lib/operations/page-context'
import { loadTeamHistory, type HistoryMode, type HistoryPeriod } from '@/lib/admin/team-history'
import { TeamHistoryView } from '@/components/admin/team-history-heatmap'

export const dynamic = 'force-dynamic'

const PERIODS: HistoryPeriod[] = ['yesterday', 'week', 'month']
const MODES: HistoryMode[] = ['execution', 'activity']

/**
 * Admin → Execution history.
 *
 * The team day heatmap: credited actions per rep per business day with a
 * yesterday / 7-day / 30-day switch, an execution-vs-all-activity switch, and a
 * per-cell drill-down into the actual ledger events.
 */
export default async function AdminActivityPage({
  searchParams,
}: {
  searchParams: Promise<{ period?: string; mode?: string }>
}) {
  const ctx = await requireAdminOpsContext()
  const { period: rawPeriod, mode: rawMode } = await searchParams
  const period: HistoryPeriod = PERIODS.includes(rawPeriod as HistoryPeriod) ? (rawPeriod as HistoryPeriod) : 'week'
  const mode: HistoryMode = MODES.includes(rawMode as HistoryMode) ? (rawMode as HistoryMode) : 'execution'

  const history = await loadTeamHistory(ctx.client, { orgId: ctx.auth.orgId, period, mode }).catch((error) => {
    console.error('[admin/activity] history load failed', error)
    return null
  })

  return <TeamHistoryView history={history} period={period} mode={mode} error={null} />
}
