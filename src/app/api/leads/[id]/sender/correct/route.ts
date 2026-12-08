import { NextResponse } from 'next/server'
import { createScoutStore } from '@/lib/store'
import { getAuthContext } from '@/lib/auth/organization'
import { safeErrorResponse } from '@/lib/errors'
import { correctSenderAttribution } from '@/lib/conversation/sender-review'

export const dynamic = 'force-dynamic'

/**
 * Correct a recorded sender attribution. The audit stores before/after values;
 * the message is marked manually corrected, never provider-verified.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  let store
  try {
    store = await createScoutStore()
  } catch {
    return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  }
  const actor = await getAuthContext().catch(() => null)
  if (!actor) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })

  const body = (await request.json().catch(() => ({}))) as {
    messageId?: string
    senderProfileId?: string | null
    revenueIdentityId?: string | null
    note?: string
  }
  const messageId = typeof body.messageId === 'string' ? body.messageId.trim() : ''
  if (!messageId) return NextResponse.json({ error: 'messageId is required.' }, { status: 400 })

  const senderProfileId = typeof body.senderProfileId === 'string' && body.senderProfileId.trim()
    ? body.senderProfileId.trim()
    : body.senderProfileId === null
      ? null
      : undefined
  const revenueIdentityId = typeof body.revenueIdentityId === 'string' && body.revenueIdentityId.trim()
    ? body.revenueIdentityId.trim()
    : body.revenueIdentityId === null
      ? null
      : undefined

  try {
    const result = await correctSenderAttribution(store, id, messageId, actor, {
      senderProfileId,
      revenueIdentityId,
      note: body.note,
    })
    if (!result.ok) {
      return NextResponse.json({ error: result.error ?? 'Could not correct the attribution.' }, { status: result.status ?? 400 })
    }
    return NextResponse.json({ ok: true, messageId })
  } catch (error) {
    return safeErrorResponse(error, 500, 'Could not correct the attribution.', 'leads/[id]/sender/correct')
  }
}
