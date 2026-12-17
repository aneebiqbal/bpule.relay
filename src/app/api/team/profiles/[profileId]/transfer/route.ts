import { NextRequest, NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { createServerSupabase } from '@/lib/supabase/server'
import { applyProfileTransfer, previewProfileTransfer } from '@/lib/tasks/transfer'

export const dynamic = 'force-dynamic'

/**
 * Profile-scoped open-work transfer.
 *
 * `preview: true` returns the exact tasks that would move; omitting it applies
 * the move. Manager/admin/owner only, tenant-scoped, target must be active and
 * inside the actor's authority. Historical attribution is preserved.
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ profileId: string }> },
) {
  const ctx = await getAuthContext()
  if (!ctx) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  if (!ctx.isManager && !ctx.isAdmin && !ctx.isOwner) {
    return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
  }

  const { profileId } = await params
  const body = (await req.json().catch(() => ({}))) as {
    toRepId?: unknown
    preview?: unknown
    conflictPolicy?: unknown
  }
  const toRepId = typeof body.toRepId === 'string' ? body.toRepId : ''
  if (!toRepId) return NextResponse.json({ error: 'toRepId is required.' }, { status: 400 })
  const conflictPolicy: 'ABORT' | 'SKIP' =
    body.conflictPolicy === 'SKIP' ? 'SKIP' : 'ABORT'

  const supabase = await createServerSupabase()
  try {
    if (body.preview === true) {
      const preview = await previewProfileTransfer({ client: supabase, auth: ctx, profileId, toRepId, conflictPolicy })
      return NextResponse.json({ preview, transferred: 0 })
    }
    const result = await applyProfileTransfer({ client: supabase, auth: ctx, profileId, toRepId, conflictPolicy })
    if (result.status === 'conflict') {
      return NextResponse.json({ error: 'Transfer blocked by conflicting open review tasks.', conflicts: result.conflicts }, { status: 409 })
    }
    if (result.status === 'invalid_target' || result.status === 'invalid_request') {
      return NextResponse.json({ error: 'Transfer target is not an active rep in this organization.' }, { status: 403 })
    }
    return NextResponse.json(result)
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Transfer failed'
    const status = /not authorized|outside your team|inactive|not found/i.test(message) ? 403 : 500
    return NextResponse.json({ error: message }, { status })
  }
}
