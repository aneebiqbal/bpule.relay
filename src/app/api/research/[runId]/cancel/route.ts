import { NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { serviceDbClient } from '@/lib/db/client'
import {
  canManageResearch,
  cancelDossierResearch,
  createDossierResearchStore,
  projectResearchProgress,
} from '@/lib/research/orchestrator'

export const dynamic = 'force-dynamic'

/** POST /api/research/[runId]/cancel — durable cancel flag for a running run. */
export async function POST(
  _request: Request,
  { params }: { params: Promise<{ runId: string }> },
) {
  const auth = await getAuthContext()
  if (!auth) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })
  if (!canManageResearch(auth)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  const { runId } = await params
  try {
    const store = createDossierResearchStore(serviceDbClient())
    const run = await cancelDossierResearch(store, auth, runId)
    return NextResponse.json({ run: projectResearchProgress(run) })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Cancel failed.'
    return NextResponse.json({ error: message }, { status: message === 'Research run not found' ? 404 : 500 })
  }
}
