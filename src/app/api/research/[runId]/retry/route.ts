import { NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { serviceDbClient } from '@/lib/db/client'
import { getDossier } from '@/lib/opportunities/service'
import {
  canManageResearch,
  createDossierResearchStore,
  createRuntimeInfer,
  projectResearchProgress,
  retryResearchRun,
  type DossierResearchContext,
} from '@/lib/research/orchestrator'

export const dynamic = 'force-dynamic'

async function loadDossierContext(orgId: string, subjectId: string | null): Promise<DossierResearchContext | null> {
  if (!subjectId) return null
  const row = await getDossier(serviceDbClient(), orgId, subjectId).catch(() => null)
  if (!row) return null
  return {
    id: row.id,
    companyName: row.company_name,
    domain: row.domain,
    title: row.title,
    evidence: (row.evidence ?? []).map((item) => ({
      text: item.text,
      source: item.source,
      observedAt: item.observedAt,
      ...(item.topic ? { topic: item.topic } : {}),
      ...(item.polarity ? { polarity: item.polarity } : {}),
    })),
    signals: (row.signals ?? []).map((item) => ({
      topic: item.topic,
      ...(item.strength ? { strength: item.strength } : {}),
      ...(item.evidence ? { evidence: item.evidence } : {}),
    })),
  }
}

/** POST /api/research/[runId]/retry — idempotent retry from a failed/cancelled run. */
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
    const existing = await store.get(auth.orgId, runId)
    if (!existing) return NextResponse.json({ error: 'Research run not found' }, { status: 404 })

    const dossier = await loadDossierContext(auth.orgId, existing.subjectId)
    const result = await retryResearchRun(store, auth, runId, {
      dossier,
      infer: createRuntimeInfer(auth),
    })
    return NextResponse.json({ ...result, run: projectResearchProgress(result.run) })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Retry failed.'
    return NextResponse.json({ error: message }, { status: message === 'Research run not found' ? 404 : 500 })
  }
}
