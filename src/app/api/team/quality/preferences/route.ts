import { NextRequest, NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { createServerSupabase } from '@/lib/supabase/server'
import { recordCommunicationPreference, revokeCommunicationPreference } from '@/lib/relay/learning'
import { isFeedbackCategory } from '@/lib/relay/feedback-categories'
import { deriveChannel } from '@/lib/quality/provenance'

export const dynamic = 'force-dynamic'

/**
 * POST /api/team/quality/preferences — bounded communication-preference
 * actions. Both reuse the canonical learning writers; nothing is invented here.
 *
 *   { action: 'record', feedbackId } — record (idempotently) the bounded
 *     preference from an APPROVED flag's approved alternative.
 *   { action: 'revoke', id } — revoke an active preference (never delete).
 */
export async function POST(request: NextRequest) {
  const auth = await getAuthContext()
  if (!auth) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  if (!(auth.isManager || auth.isAdmin || auth.isOwner)) {
    return NextResponse.json({ error: 'Manager review only.' }, { status: 403 })
  }

  const body = (await request.json().catch(() => null)) as { action?: string; feedbackId?: string; id?: string } | null
  const client = await createServerSupabase()

  if (body?.action === 'revoke') {
    if (!body.id) return NextResponse.json({ error: 'id is required.' }, { status: 400 })
    const result = await revokeCommunicationPreference(client, auth, body.id)
    if (!result.ok) return NextResponse.json({ error: 'Could not revoke the preference.' }, { status: 404 })
    return NextResponse.json({ ok: true })
  }

  if (body?.action === 'record') {
    if (!body.feedbackId) return NextResponse.json({ error: 'feedbackId is required.' }, { status: 400 })
    const feedbackRes = await client
      .from('message_feedback')
      .select('id, message_id, lead_id, category, status, approved_text')
      .eq('id', body.feedbackId)
      .eq('organization_id', auth.orgId)
      .maybeSingle()
    if (feedbackRes.error || !feedbackRes.data) {
      return NextResponse.json({ error: 'Feedback not found.' }, { status: 404 })
    }
    const feedback = feedbackRes.data as Record<string, unknown>
    const approvedText = typeof feedback.approved_text === 'string' ? feedback.approved_text.trim() : ''
    if (feedback.status !== 'APPROVED' || !approvedText) {
      return NextResponse.json({ error: 'Only an approved alternative can become a preference.' }, { status: 400 })
    }
    if (!isFeedbackCategory(feedback.category)) {
      return NextResponse.json({ error: 'This flag has no preference category.' }, { status: 400 })
    }

    const messageRes = await client
      .from('messages')
      .select('id, sender_profile_id, type, lead_id')
      .eq('id', feedback.message_id)
      .eq('organization_id', auth.orgId)
      .maybeSingle()
    const message = (messageRes.data ?? null) as Record<string, unknown> | null
    const leadRes = await client
      .from('leads')
      .select('id, sender_profile_id, commercial_state')
      .eq('id', feedback.lead_id)
      .eq('organization_id', auth.orgId)
      .maybeSingle()
    const lead = (leadRes.data ?? null) as Record<string, unknown> | null

    const profileId =
      (typeof message?.sender_profile_id === 'string' ? message.sender_profile_id : null) ??
      (typeof lead?.sender_profile_id === 'string' ? lead.sender_profile_id : null)
    const state = (lead?.commercial_state ?? null) as { objective?: unknown } | null
    const objective = state && typeof state.objective === 'string' ? state.objective : null

    const result = await recordCommunicationPreference(client, auth, {
      profileId,
      channel: deriveChannel(typeof message?.type === 'string' ? message.type : null),
      objective,
      category: feedback.category,
      preference: approvedText,
      sourceFeedbackId: body.feedbackId,
    })
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 })
    return NextResponse.json({ ok: true, id: result.id, created: result.created })
  }

  return NextResponse.json({ error: "action must be 'record' or 'revoke'." }, { status: 400 })
}
