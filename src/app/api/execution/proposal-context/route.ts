import { NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { createScoutStore } from '@/lib/store'
import { executeProposalContext, WorkflowError, type DossierKind } from '@/lib/execution/service'

export const dynamic = 'force-dynamic'

const KINDS: ReadonlySet<string> = new Set(['lead', 'upwork_job', 'captured_prospect', 'opportunity_dossier'])

/**
 * POST /api/execution/proposal-context
 * Body: { dossierId, dossierKind?, profileId? }
 * Returns the canonical generation payload (target + approved evidence refs +
 * prompt blocks) for /api/upwork/jobs/[id]/generate or the lead draft.
 */
export async function POST(request: Request) {
  const auth = await getAuthContext()
  if (!auth) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })

  const body = await request.json().catch(() => ({}))
  const dossierId = typeof body.dossierId === 'string' ? body.dossierId : ''
  const dossierKind = (typeof body.dossierKind === 'string' ? body.dossierKind : 'lead') as DossierKind
  const profileId = typeof body.profileId === 'string' ? body.profileId : null
  if (!dossierId) return NextResponse.json({ error: 'dossierId is required.' }, { status: 400 })
  if (!KINDS.has(dossierKind)) {
    return NextResponse.json({ error: 'dossierKind must be lead, upwork_job, captured_prospect or opportunity_dossier.' }, { status: 400 })
  }

  try {
    const store = await createScoutStore()
    const result = await executeProposalContext(store, auth, { dossierId, dossierKind, profileId })
    return NextResponse.json(result)
  } catch (err) {
    if (err instanceof WorkflowError) {
      return NextResponse.json({ error: err.message }, { status: err.status })
    }
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Could not build context.' }, { status: 500 })
  }
}
