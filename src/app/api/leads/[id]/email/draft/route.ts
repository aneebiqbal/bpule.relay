import { createServerSupabase } from '@/lib/supabase/server'
import { NextResponse } from 'next/server'
import { createScoutStore } from '@/lib/store'
import { listAssignedIdentityIds, savePreparedEmailDraft } from '@/lib/email/service'
import { safeErrorResponse } from '@/lib/errors'

export const dynamic = 'force-dynamic'

interface Row {
  id: string
  lead_id: string
  revenue_identity_id: string
  draft_status: string
}

/**
 * Save edits to a prepared draft. This never sends: a saved draft stays in the
 * queue until sendPreparedEmail is called with its id.
 */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params

  let body: { draftId?: string; subject?: string | null; body?: string | null; cc?: unknown; bcc?: unknown }
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 })
  }

  const draftId = body.draftId?.trim() ?? ''
  if (!draftId) return NextResponse.json({ error: 'draftId is required.' }, { status: 400 })

  try {
    const store = await createScoutStore()
    const client = await createServerSupabase()

    const { data: draftRow, error: draftError } = await client
      .from('prepared_email_drafts')
      .select('id, lead_id, revenue_identity_id, draft_status')
      .eq('organization_id', store.organizationId)
      .eq('id', draftId)
      .maybeSingle()
    if (draftError) throw draftError
    if (!draftRow) return NextResponse.json({ error: 'Prepared draft not found.' }, { status: 404 })

    const draft = draftRow as Row
    if (draft.lead_id !== id) return NextResponse.json({ error: 'Prepared draft not found.' }, { status: 404 })

    const assigned = await listAssignedIdentityIds(client, store.organizationId, store.getCurrentRepId())
    if (!assigned.includes(draft.revenue_identity_id)) {
      return NextResponse.json({ error: 'Revenue Identity is not assigned to you.' }, { status: 403 })
    }

    const saved = await savePreparedEmailDraft({
      client,
      orgId: store.organizationId,
      draftId,
      subject: body.subject,
      body: body.body,
      cc: body.cc,
      bcc: body.bcc,
    })
    return NextResponse.json({ draft: saved })
  } catch (error) {
    if (error instanceof Error) {
      if (/Invalid Cc\/Bcc/i.test(error.message)) {
        return NextResponse.json({ error: error.message }, { status: 400 })
      }
      if (/subject and body are required/i.test(error.message)) {
        return NextResponse.json({ error: error.message }, { status: 400 })
      }
      if (/already been sent/i.test(error.message)) {
        return NextResponse.json({ error: error.message }, { status: 409 })
      }
    }
    return safeErrorResponse(error, 500, 'Failed to save email draft.', 'leads/[id]/email/draft')
  }
}
