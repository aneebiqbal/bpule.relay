import { NextResponse } from 'next/server'
import { osContext, unauthorized, serverError } from '@/lib/upwork-os/api-context'
import { loadDemand, storeDemand } from '@/lib/upwork-os/service'
import { aggregateDemand } from '@/lib/upwork-os/market'
import { readUpworkJobFacts } from '@/lib/upwork/facts'

export const dynamic = 'force-dynamic'

/**
 * GET /api/upwork-os/market?refresh=1&days=30
 *
 * Observed demand from captured jobs only. A refresh recomputes from the
 * canonical job rows and stores the aggregate; it never claims Upwork search
 * volume.
 */
export async function GET(request: Request) {
  const ctx = await osContext()
  if (!ctx) return unauthorized()
  const url = new URL(request.url)
  const days = Math.min(180, Math.max(1, Number(url.searchParams.get('days')) || 30))
  const refresh = url.searchParams.get('refresh') === '1'

  try {
    if (refresh) {
      const isAdmin = Boolean(ctx.authCtx.isAdmin || ctx.authCtx.isOwner)
      const jobs = await ctx.store.listUpworkJobs({ includeArchived: true, repIds: isAdmin ? null : undefined })
      const factsByJob: Record<string, ReturnType<typeof readUpworkJobFacts>> = {}
      for (const job of jobs) {
        factsByJob[job.id] = readUpworkJobFacts(job.rawInput ?? [job.title, job.description].filter(Boolean).join('\n'))
      }
      const summary = aggregateDemand(jobs, factsByJob, new Date(), days)
      await storeDemand(ctx.store, ctx.authCtx.orgId, summary)
    }
    const demand = await loadDemand(ctx.store, ctx.authCtx.orgId, days)
    return NextResponse.json({
      windowDays: days,
      jobsConsidered: demand.jobsConsidered,
      top: demand.top,
      disclaimer: 'Counts are captured job requirements in this workspace, not Upwork search volume.',
    })
  } catch (error) {
    return serverError(error)
  }
}
