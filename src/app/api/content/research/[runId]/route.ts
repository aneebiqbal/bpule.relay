import { NextRequest, NextResponse } from 'next/server'
import { getCurrentUser } from '@/lib/auth/current'
import { cancelResearchRun } from '@/lib/content/research/run'
import { SupabaseResearchStore } from '@/lib/content/research/supabase-store'
import { serviceDbClient } from '@/lib/db/client'

export const dynamic = 'force-dynamic'

/**
 * GET /api/content/research/[runId] — durable run status, or `?cancel=1` to
 * request cancellation. Scoped to the signed-in organization.
 */
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ runId: string }> },
) {
  const user = await getCurrentUser()
  if (!user) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })

  const { runId } = await params
  const store = new SupabaseResearchStore(serviceDbClient())
  const run = (await store.list(user.organization.id)).find((entry) => entry.id === runId)
  if (!run) return NextResponse.json({ error: 'Research run not found' }, { status: 404 })

  if (req.nextUrl.searchParams.get('cancel')) {
    // In-process signal for a same-process worker, durable flag for a cron worker.
    cancelResearchRun(runId)
    run.cancelRequested = true
    await store.append(user.organization.id, run)
  }

  return NextResponse.json({ run })
}
