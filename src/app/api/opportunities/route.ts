import { NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { createScoutStore } from '@/lib/store'
import { createManualDossier, listDossiers } from '@/lib/opportunities/service'
import type {
  DossierEvidence,
  DossierStatus,
  DossierUrgency,
  Polarity,
  ValueBasis,
} from '@/lib/opportunities/dossier'

export const dynamic = 'force-dynamic'

const STATUSES: readonly DossierStatus[] = ['OPEN', 'QUALIFIED', 'CONVERTED', 'ARCHIVED']
const URGENCIES: readonly DossierUrgency[] = ['URGENT', 'CURRENT', 'WEAK', 'NONE', 'UNKNOWN']
const BASES: readonly ValueBasis[] = ['UNKNOWN', 'ESTIMATE', 'VERIFIED']
const POLARITIES: readonly Polarity[] = ['positive', 'negative', 'neutral']

function parseEvidence(value: unknown): DossierEvidence[] {
  if (!Array.isArray(value)) return []
  return value
    .map((item) => {
      if (!item || typeof item !== 'object') return null
      const record = item as Record<string, unknown>
      const text = typeof record.text === 'string' ? record.text.trim() : ''
      if (!text) return null
      const polarity = POLARITIES.includes(record.polarity as Polarity) ? (record.polarity as Polarity) : undefined
      return {
        text,
        source: typeof record.source === 'string' && record.source.trim() ? record.source.trim() : 'manual',
        observedAt: typeof record.observedAt === 'string' ? record.observedAt : new Date().toISOString(),
        ...(typeof record.topic === 'string' && record.topic.trim() ? { topic: record.topic.trim() } : {}),
        ...(polarity ? { polarity } : {}),
      }
    })
    .filter((item): item is DossierEvidence => item !== null)
}

export async function GET(request: Request) {
  const auth = await getAuthContext()
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const url = new URL(request.url)
  const statusParam = url.searchParams.get('status')
  const urgencyParam = url.searchParams.get('urgency')
  const limitParam = Number(url.searchParams.get('limit'))

  try {
    const client = (await createScoutStore()).getSupabaseClient()
    const dossiers = await listDossiers(client, auth.orgId, {
      status: STATUSES.includes(statusParam as DossierStatus) ? (statusParam as DossierStatus) : undefined,
      urgency: URGENCIES.includes(urgencyParam as DossierUrgency) ? (urgencyParam as DossierUrgency) : undefined,
      limit: Number.isFinite(limitParam) && limitParam > 0 ? Math.min(limitParam, 200) : 200,
    })
    return NextResponse.json({ dossiers })
  } catch (error) {
    console.error('opportunity list failed:', error)
    return NextResponse.json({ error: 'Could not load opportunities.' }, { status: 500 })
  }
}

/**
 * Manual dossier create — any org member. Evidence is optional but every field
 * that is stored must be traceable to it.
 */
export async function POST(request: Request) {
  const auth = await getAuthContext()
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await request.json().catch(() => null)
  if (!body || typeof body.company !== 'string' || !body.company.trim()) {
    return NextResponse.json({ error: 'company is required' }, { status: 400 })
  }

  const basis = BASES.includes(body.value?.basis) ? (body.value.basis as ValueBasis) : 'UNKNOWN'
  const amount = Number(body.value?.amount)
  const evidence = parseEvidence(body.evidence)

  try {
    const client = (await createScoutStore()).getSupabaseClient()
    const dossier = await createManualDossier(client, auth.orgId, {
      company: body.company.trim(),
      title: typeof body.title === 'string' ? body.title : null,
      domain: typeof body.domain === 'string' ? body.domain : null,
      context: body.context && typeof body.context === 'object' ? body.context : {},
      evidence,
      serviceFit: {
        score: Number.isFinite(Number(body.serviceFit?.score)) ? Number(body.serviceFit.score) : null,
        level: typeof body.serviceFit?.level === 'string' ? body.serviceFit.level : null,
        reasons: Array.isArray(body.serviceFit?.reasons) ? body.serviceFit.reasons.filter((r: unknown) => typeof r === 'string') : [],
      },
      value: {
        amount: Number.isFinite(amount) ? amount : null,
        currency: typeof body.value?.currency === 'string' ? body.value.currency : null,
        basis,
        note: typeof body.value?.note === 'string' ? body.value.note : null,
      },
      signalKey: typeof body.signalKey === 'string' ? body.signalKey : null,
    })
    return NextResponse.json({ dossier }, { status: 201 })
  } catch (error) {
    console.error('opportunity create failed:', error)
    return NextResponse.json({ error: 'Could not create the opportunity.' }, { status: 500 })
  }
}
