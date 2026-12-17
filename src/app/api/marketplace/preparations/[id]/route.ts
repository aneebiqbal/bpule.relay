import { NextResponse } from 'next/server'
import { getAuthContext, can } from '@/lib/auth/organization'
import { createServerSupabase } from '@/lib/supabase/server'
import { safeErrorResponse } from '@/lib/errors'
import { recordPreparationOutcome, updatePreparation } from '@/lib/operations/marketplace-preparations'

export const dynamic = 'force-dynamic'

async function requireSignedIn() {
  const ctx = await getAuthContext()
  if (!ctx) return { error: NextResponse.json({ error: 'Not signed in.' }, { status: 401 }) }
  return { ctx, supabase: await createServerSupabase() }
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const auth = await requireSignedIn()
  if (auth.error) return auth.error
  const body = await request.json().catch(() => null)
  if (!body) return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 })
  try {
    const item = await updatePreparation(auth.supabase, auth.ctx, id, {
      title: body.title,
      payload: body.payload,
      portfolioEvidence: body.portfolioEvidence,
      status: body.status,
      reason: body.reason,
      repId: body.repId,
    })
    return NextResponse.json({ item })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to update the preparation'
    const status = /not allowed|only a manager|cannot move|needs a reason|read-only|not found/i.test(message) ? 403 : 400
    return NextResponse.json({ error: message }, { status })
  }
}

/** Record a buyer inquiry, reply or commercial outcome. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const auth = await requireSignedIn()
  if (auth.error) return auth.error
  // Ownership is enforced in the writer; authentication is enforced above.
  const body = await request.json().catch(() => null)
  if (!body) return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 })
  try {
    const item = await recordPreparationOutcome(auth.supabase, auth.ctx, id, {
      kind: body.kind,
      note: body.note,
      valueAmount: typeof body.valueAmount === 'number' ? body.valueAmount : null,
      valueCurrency: typeof body.valueCurrency === 'string' ? body.valueCurrency : null,
    })
    return NextResponse.json({ item })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to record the outcome'
    const status = /not allowed|describe|must/i.test(message) ? 400 : 500
    return NextResponse.json({ error: message }, { status })
  }
}
