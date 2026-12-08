import { NextRequest, NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { createServerSupabase } from '@/lib/supabase/server'
import { recordFeedback } from '@/lib/brain/service'
import { isFeedbackState } from '@/lib/brain/feedback'

export const dynamic = 'force-dynamic'

const MAX_KEY = 200
const MAX_NOTE = 2000

/** POST /api/brain/feedback — record a rep's disposition toward a recommendation. */
export async function POST(request: NextRequest) {
  const auth = await getAuthContext()
  if (!auth) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })

  const body = (await request.json().catch(() => null)) as {
    orgId?: string
    recommendationKey?: string
    subjectType?: string | null
    subjectId?: string | null
    state?: string
    before?: unknown
    after?: unknown
    note?: string | null
  } | null

  if (!body) return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 })
  if (body.orgId && body.orgId !== auth.orgId) {
    return NextResponse.json({ error: 'Cross-tenant request.' }, { status: 403 })
  }
  if (!body.recommendationKey || body.recommendationKey.length > MAX_KEY) {
    return NextResponse.json({ error: 'recommendationKey is required.' }, { status: 400 })
  }
  if (!isFeedbackState(body.state)) {
    return NextResponse.json({ error: 'state must be accepted, edited, dismissed or rejected.' }, { status: 400 })
  }

  const client = await createServerSupabase()
  try {
    const feedback = await recordFeedback(client, {
      orgId: auth.orgId,
      actorRepId: auth.repId,
      recommendationKey: body.recommendationKey,
      subjectType: body.subjectType ?? null,
      subjectId: body.subjectId ?? null,
      state: body.state,
      before: body.before ?? null,
      after: body.after ?? null,
      note: typeof body.note === 'string' ? body.note.slice(0, MAX_NOTE) : null,
    })
    return NextResponse.json({ ok: true, feedback })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error'
    const status = message === 'INVALID_FEEDBACK_TRANSITION' ? 409 : 400
    return NextResponse.json({ error: message }, { status })
  }
}
