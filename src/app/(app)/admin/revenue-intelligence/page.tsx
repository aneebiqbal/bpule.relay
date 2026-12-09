import { requireProductAdmin } from '@/lib/auth/admin-page'
import { RevenueIntelligenceDashboard } from '@/components/admin/revenue-intelligence-dashboard'
import { ExecutiveMetricsPanel } from '@/components/revenue/executive-metrics-panel'
import { OutcomeRecorder } from '@/components/revenue/outcome-recorder'

export const maxDuration = 30
export const dynamic = 'force-dynamic'

export default async function RevenueIntelligencePage() {
  await requireProductAdmin()
  return (
    <div className="space-y-6">
      <RevenueIntelligenceDashboard />
      <ExecutiveMetricsPanel />
      <OutcomeRecorder />
    </div>
  )
}
