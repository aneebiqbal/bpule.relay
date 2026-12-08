import { NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { serviceDbClient } from '@/lib/db/client'
import { createDossierResearchStore, projectResearchProgress } from '@/lib/research/orchestrator'

export const dynamic = 'force-dynamic'

/** GET /api/research/[runId] — one run's progress, scoped to the signed-in org. */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ runId: string }> },
) {
  const auth = await getAuthContext()
  if (!auth) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })

  const { runId } = await params
  try {
    const store = createDossierResearchStore(serviceDbClient())
    const run = await store.get(auth.orgId, runId)
    if (!run) return NextResponse.json({ error: 'Research run not found' }, { status: 404 })
    return NextResponse.json({ run: projectResearchProgress(run) })
  } catch (error) {
    console.error('research run load failed:', error)
    return NextResponse.json({ error: 'Could not load the research run.' }, { status: 500 })
  }
}
