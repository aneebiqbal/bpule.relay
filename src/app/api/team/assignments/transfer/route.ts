import { NextRequest, NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { createServerSupabase } from '@/lib/supabase/server'
import { applyTransfer, previewTransfer } from '@/lib/tasks/transfer'

export const dynamic = 'force-dynamic'

/**
 * Authorized backup transfer.
 *
 * `preview: true` returns the affected outstanding tasks without writing;
 * omitting it applies the transfer. Manager/admin/owner only, tenant-scoped,
 * and the target must be an active rep inside the actor's authority.
 */
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext()
  if (!ctx) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  if (!ctx.isManager && !ctx.isAdmin && !ctx.isOwner) {
    return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
  }

  const body = (await req.json().catch(() => ({}))) as {
    fromRepId?: unknown
    toRepId?: unknown
    businessDate?: unknown
    preview?: unknown
    taskIds?: unknown
    conflictPolicy?: unknown
  }
  const fromRepId = typeof body.fromRepId === 'string' ? body.fromRepId : ''
  const toRepId = typeof body.toRepId === 'string' ? body.toRepId : ''
  const businessDate =
    typeof body.businessDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.businessDate)
      ? body.businessDate
      : undefined
  const taskIds = Array.isArray(body.taskIds)
    ? [...new Set(
        body.taskIds.filter((id): id is string => typeof id === 'string' && id.length > 0),
      )].slice(0, 500)
    : undefined
  const conflictPolicy: 'ABORT' | 'SKIP' =
    body.conflictPolicy === 'SKIP' ? 'SKIP' : 'ABORT'

  if (!fromRepId || !toRepId) {
    return NextResponse.json({ error: 'fromRepId and toRepId are required.' }, { status: 400 })
  }
  if (fromRepId === toRepId) {
    return NextResponse.json({ error: 'Choose a different rep to transfer to.' }, { status: 400 })
  }

  const supabase = await createServerSupabase()
  try {
    if (body.preview === true) {
      const preview = await previewTransfer({ client: supabase, auth: ctx, fromRepId, toRepId, businessDate, taskIds, conflictPolicy })
      return NextResponse.json({ preview, transferred: 0 })
    }
    const result = await applyTransfer({ client: supabase, auth: ctx, fromRepId, toRepId, businessDate, taskIds, conflictPolicy })
    if (result.status === 'conflict') {
      return NextResponse.json({ error: 'Transfer blocked by conflicting open review tasks.', conflicts: result.conflicts }, { status: 409 })
    }
    if (result.status === 'invalid_target' || result.status === 'invalid_request') {
      return NextResponse.json({ error: 'Transfer target is not an active rep in this organization.' }, { status: 403 })
    }
    return NextResponse.json(result)
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Transfer failed'
    const status = /not authorized|outside your team|inactive|not found|different/i.test(message) ? 403 : 500
    return NextResponse.json({ error: message }, { status })
  }
}
