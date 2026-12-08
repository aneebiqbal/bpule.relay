import { NextRequest, NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { serviceDbClient } from '@/lib/db/client'
import { getDossier } from '@/lib/opportunities/service'
import {
  RESEARCH_SUBJECT_TYPES,
  canManageResearch,
  createDossierResearchStore,
  createRuntimeInfer,
  getResearchProgress,
  projectResearchProgress,
  startDossierResearch,
  type DossierResearchContext,
  type ResearchSubjectType,
} from '@/lib/research/orchestrator'

export const dynamic = 'force-dynamic'

const SUBJECT_TYPES: readonly ResearchSubjectType[] = RESEARCH_SUBJECT_TYPES

function subjectTypeOf(value: string | null): ResearchSubjectType | null {
  return value && (SUBJECT_TYPES as readonly string[]).includes(value) ? (value as ResearchSubjectType) : null
}

/** Read-only dossier projection; the orchestrator stays independent of the opportunities module. */
async function loadDossierContext(orgId: string, subjectId: string): Promise<DossierResearchContext | null> {
  const row = await getDossier(serviceDbClient(), orgId, subjectId)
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

/** GET /api/research?subjectType=opportunity&subjectId=… — runs + newest progress. */
export async function GET(request: NextRequest) {
  const auth = await getAuthContext()
  if (!auth) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })

  const subjectType = subjectTypeOf(request.nextUrl.searchParams.get('subjectType'))
  const subjectId = request.nextUrl.searchParams.get('subjectId')?.trim()
  if (!subjectType) return NextResponse.json({ error: 'subjectType must be opportunity or dossier' }, { status: 400 })
  if (!subjectId) return NextResponse.json({ error: 'subjectId is required' }, { status: 400 })

  try {
    const store = createDossierResearchStore(serviceDbClient())
    const payload = await getResearchProgress(store, auth, { subjectType, subjectId })
    return NextResponse.json(payload)
  } catch (error) {
    console.error('research progress failed:', error)
    return NextResponse.json({ error: 'Could not load research progress.' }, { status: 500 })
  }
}

interface StartResearchBody {
  subjectType?: string
  subjectId?: string
  query?: string
}

/** POST /api/research — manager/admin/owner starts durable research for a subject. */
export async function POST(req: NextRequest) {
  const auth = await getAuthContext()
  if (!auth) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })
  if (!canManageResearch(auth)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const body = (await req.json().catch(() => null)) as StartResearchBody | null
  const subjectType = subjectTypeOf(body?.subjectType ?? 'opportunity')
  const subjectId = body?.subjectId?.trim()
  const query = body?.query?.trim()
  if (!subjectType) return NextResponse.json({ error: 'subjectType must be opportunity or dossier' }, { status: 400 })
  if (!subjectId) return NextResponse.json({ error: 'subjectId is required' }, { status: 400 })
  if (!query) return NextResponse.json({ error: 'query is required' }, { status: 400 })

  try {
    const store = createDossierResearchStore(serviceDbClient())
    const dossier = await loadDossierContext(auth.orgId, subjectId)
    if (!dossier) return NextResponse.json({ error: 'Opportunity not found' }, { status: 404 })

    const started = await startDossierResearch(store, auth, {
      dossierId: subjectId,
      subjectType,
      query,
      dossier,
      infer: createRuntimeInfer(auth),
    })
    return NextResponse.json({
      run: projectResearchProgress(started.run),
      fromCache: started.fromCache,
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Research failed.'
    const status = message === 'query is required' || message === 'dossierId is required' ? 400 : 502
    return NextResponse.json({ error: message }, { status })
  }
}
