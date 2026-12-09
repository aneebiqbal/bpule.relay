import { NextRequest, NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { createServerSupabase } from '@/lib/supabase/server'
import { reviewFeedback } from '@/lib/relay/feedback'

export const dynamic = 'force-dynamic'

/**
 * POST /api/leads/[id]/feedback/review — manager approves a better alternative
 * (with optional coaching note) or dismisses the flag. Manager/admin/owner only.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params
  const auth = await getAuthContext()
  if (!auth) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  if (!(auth.isManager || auth.isAdmin || auth.isOwner)) {
    return NextResponse.json({ error: 'Manager review only.' }, { status: 403 })
  }

  const body = (await request.json().catch(() => null)) as {
    feedbackId?: string
    action?: string
    approvedText?: string
    coachingNote?: string
  } | null
  if (!body?.feedbackId || !['approve', 'dismiss'].includes(body.action ?? '')) {
    return NextResponse.json(
      { error: 'feedbackId and action (approve|dismiss) are required.' },
      { status: 400 },
    )
  }

  const client = await createServerSupabase()
  const result = await reviewFeedback(client, auth, {
    feedbackId: body.feedbackId,
    leadId: id,
    action: body.action as 'approve' | 'dismiss',
    approvedText: body.approvedText,
    coachingNote: body.coachingNote,
  })
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status })
  return NextResponse.json({ ok: true, feedback: result.feedback, coaching: result.coaching })
}
