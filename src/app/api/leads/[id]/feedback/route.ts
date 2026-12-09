import { NextRequest, NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { createServerSupabase } from '@/lib/supabase/server'
import { flagWeakMessage, isFeedbackCategory, listLeadFeedback } from '@/lib/relay/feedback'

export const dynamic = 'force-dynamic'

/** GET /api/leads/[id]/feedback — flags for one lead (Lead 360 scope). */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params
  const auth = await getAuthContext()
  if (!auth) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  const client = await createServerSupabase()
  const items = await listLeadFeedback(client, auth, id)
  return NextResponse.json({ items })
}

/**
 * POST /api/leads/[id]/feedback — a rep flags one generated/sent message as
 * weak with a short reason. Idempotent per message: a repeat returns 200.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params
  const auth = await getAuthContext()
  if (!auth) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })

  const body = (await request.json().catch(() => null)) as {
    messageId?: string
    reason?: string
    category?: string
  } | null
  if (!body?.messageId || !body.reason?.trim()) {
    return NextResponse.json({ error: 'messageId and reason are required.' }, { status: 400 })
  }
  if (body.category != null && !isFeedbackCategory(body.category)) {
    return NextResponse.json({ error: 'Unknown category.' }, { status: 400 })
  }

  const client = await createServerSupabase()
  const result = await flagWeakMessage(client, auth, {
    leadId: id,
    messageId: body.messageId,
    reason: body.reason,
    category: body.category,
  })
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status })
  return NextResponse.json(
    { ok: true, created: result.created, feedback: result.feedback },
    { status: result.created ? 201 : 200 },
  )
}
