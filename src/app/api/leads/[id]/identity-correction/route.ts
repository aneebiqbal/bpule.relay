import { NextResponse } from 'next/server'
import { createScoutStore } from '@/lib/store'
import { safeErrorResponse } from '@/lib/errors'
import { resolveConversationAuthz } from '@/lib/operations/conversation-authz'
import { classifyContactName } from '@/lib/identity/audit'
import { invalidateIdentityCaches } from '@/lib/identity/correction'
import { clearConversationMemoryCache, loadConversation } from '@/lib/conversation/service'

export const maxDuration = 30

const FIELDS = ['company', 'contactName', 'contactTitle'] as const
type Field = (typeof FIELDS)[number]

/**
 * POST /api/leads/[id]/identity-correction
 *
 * Apply a human-approved identity correction. The proposal is evidence; this
 * route is the human's action. Ambiguous or non-Latin replacements are refused
 * (422) — only the classifier's `person` verdict authorises writing a contact
 * name. Applying invalidates the derived research, score, communication memory
 * and cached draft.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  let body: { field?: string; action?: string; proposed?: string | null }
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 })
  }

  const field = body.field as Field
  const action = typeof body.action === 'string' ? body.action : ''
  const proposed = typeof body.proposed === 'string' ? body.proposed.trim() : null
  if (!FIELDS.includes(field) || !['replace', 'clear'].includes(action)) {
    return NextResponse.json({ error: 'Invalid correction.' }, { status: 400 })
  }
  if (action === 'clear') {
    // company is NOT NULL; a denial must be replaced, never blanked.
    if (field === 'company' || proposed) {
      return NextResponse.json(
        { error: "A company correction needs the client's actual company." },
        { status: 422 },
      )
    }
  } else if (!proposed) {
    return NextResponse.json({ error: 'A replacement value is required.' }, { status: 400 })
  } else {
    const audit = classifyContactName(proposed)
    const safe =
      field === 'contactName'
        ? audit.kind === 'person'
        : field === 'company'
          ? audit.kind === 'company' || audit.kind === 'person'
          : !['email', 'handle', 'headline'].includes(audit.kind)
    if (!safe) {
      return NextResponse.json(
        { error: `Refusing to write an ambiguous ${field}: ${audit.kind}.` },
        { status: 422 },
      )
    }
  }

  let store
  try {
    store = await createScoutStore()
  } catch {
    return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  }
  try {
    const authz = await resolveConversationAuthz(store.getSupabaseClient())
    if (!authz) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
    const lead = await store.getLead(id, authz)
    if (!lead) return NextResponse.json({ error: 'Lead not found.' }, { status: 404 })

    const patch: { contactName?: string | null; company?: string | null; contactTitle?: string | null } = {}
    if (field === 'company') patch.company = proposed
    else if (field === 'contactName') patch.contactName = proposed
    else patch.contactTitle = proposed
    await store.updateLeadIdentity(id, patch)
    clearConversationMemoryCache(id)
    await invalidateIdentityCaches(store, id)

    const loaded = await loadConversation(store, id, authz)
    return NextResponse.json({
      ok: true,
      invalidated: ['research', 'score', 'brief', 'draft'],
      view: loaded?.view ?? null,
    })
  } catch (error) {
    return safeErrorResponse(error, 500, 'Could not apply the identity correction.', 'leads/identity-correction')
  }
}
