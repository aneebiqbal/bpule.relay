import { DashHeader, EmptyNote } from '@/components/dashboard/kit'
import { requireProductAdmin } from '@/lib/auth/admin-page'
import { loadAiOperations } from '@/lib/admin/ai-operations'
import { AiOperationsView } from '@/components/admin/ai-operations-view'

export const dynamic = 'force-dynamic'

type Range = '24h' | '7d' | '30d'

/**
 * Admin · AI Operations — what Relay's intelligence is doing right now and what
 * it did, from the operational job queue and the persisted model-call traces.
 */
export default async function AdminAiOperationsPage({
  searchParams,
}: {
  searchParams: Promise<{ range?: string }>
}) {
  const { user, authCtx } = await requireProductAdmin()
  const sp = await searchParams
  const range: Range = sp.range === '24h' || sp.range === '30d' ? sp.range : '7d'
  const orgId = authCtx?.orgId ?? user.organization.id

  let data: Awaited<ReturnType<typeof loadAiOperations>> | null = null
  let loadError = false
  try {
    data = await loadAiOperations(orgId)
  } catch (error) {
    console.error('ai operations load failed:', error instanceof Error ? error.message : 'unknown error')
    loadError = true
  }

  return (
    <div className="space-y-5">
      <DashHeader
        eyebrow="Admin · AI operations"
        title="AI Operations"
        subtitle="What Relay was asked to do, who or what asked, which model answered, how long it took, and what it cost. Estimated cost only — never a bill."
      />
      {loadError ? (
        <p role="alert" className="rounded-lg border border-status-warning/30 bg-status-warning/5 px-4 py-3 text-[12px] text-graphite">
          AI operations could not load. Refresh to try again.
        </p>
      ) : !data ? (
        <EmptyNote>AI operations are unavailable on this deployment.</EmptyNote>
      ) : (
        <AiOperationsView
          jobs={data.jobs}
          traces={data.traces}
          tracesWithCost={data.tracesWithCost}
          repNameById={data.repNameById}
          range={range}
        />
      )}
    </div>
  )
}
