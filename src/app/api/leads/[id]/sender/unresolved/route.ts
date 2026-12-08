import { NextResponse } from 'next/server'
import { createScoutStore } from '@/lib/store'
import { getAuthContext } from '@/lib/auth/organization'
import { safeErrorResponse } from '@/lib/errors'
import { markSenderUnresolved } from '@/lib/conversation/sender-review'

export const dynamic = 'force-dynamic'

/** Mark an identity conflict as unresolved (audited; thread returns to UNVERIFIED). */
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

  const body = (await request.json().catch(() => ({}))) as { messageId?: string; note?: string }
  const messageId = typeof body.messageId === 'string' ? body.messageId.trim() : ''
  if (!messageId) return NextResponse.json({ error: 'messageId is required.' }, { status: 400 })

  try {
    const result = await markSenderUnresolved(store, id, messageId, actor, body.note)
    if (!result.ok) {
      return NextResponse.json({ error: result.error ?? 'Could not mark the sender unresolved.' }, { status: result.status ?? 400 })
    }
    return NextResponse.json({ ok: true, messageId })
  } catch (error) {
    return safeErrorResponse(error, 500, 'Could not mark the sender unresolved.', 'leads/[id]/sender/unresolved')
  }
}
