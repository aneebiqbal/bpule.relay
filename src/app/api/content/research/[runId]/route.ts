import { NextRequest, NextResponse } from 'next/server'
import { getCurrentUser } from '@/lib/auth/current'
import { dbClientFor } from '@/lib/db/client'
import { createDbResearchStore } from '@/lib/content/research/db-store'
import { cancelResearchRun } from '@/lib/content/research/run'

export const dynamic = 'force-dynamic'

/** GET /api/content/research/[runId] — status, or `?cancel=1` to cancel. Scoped to the signed-in org. */
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ runId: string }> },
) {
  const user = await getCurrentUser()
  if (!user) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })

  const { runId } = await params
  const store = createDbResearchStore(dbClientFor(user.authUserId))
  const run = (await store.list(user.organization.id)).find((entry) => entry.id === runId)
  if (!run) return NextResponse.json({ error: 'Research run not found' }, { status: 404 })

  if (req.nextUrl.searchParams.get('cancel')) {
    cancelResearchRun(runId)
    run.cancelRequested = true
    await store.append(user.organization.id, run)
  }

  return NextResponse.json({ run })
}
