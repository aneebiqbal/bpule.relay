import { NextResponse } from 'next/server'
import { createServerSupabase } from '@/lib/supabase/server'
import { getAuthContext, can } from '@/lib/auth/organization'
import { safeErrorResponse } from '@/lib/errors'
import {
  previewAssignmentRemoval,
  listAssignmentRemovalsForRep,
  removeAssignment,
  type RemovalMode,
} from '@/lib/operations/assignment-admin'

export const dynamic = 'force-dynamic'

/**
 * Safe assignment removal — the owner's delete/end action.
 *
 * GET  → dependency preview (affected lanes, completed records, open tasks,
 *        conversations, commercial commitments) and the allowed modes.
 * POST → apply `end` (preserve history) or `delete` (unstarted only).
 *
 * Both are admin-only and org-scoped; the write is transactional.
 */

async function requireAssignmentManager() {
  const ctx = await getAuthContext()
  if (!ctx) return { error: NextResponse.json({ error: 'Not signed in.' }, { status: 401 }) }
  if (!can(ctx, 'MANAGE_REVENUE_IDENTITIES') && !can(ctx, 'MANAGE_TEAM_TARGETS')) {
    return { error: NextResponse.json({ error: 'Not authorized.' }, { status: 403 }) }
  }
  return { ctx, supabase: await createServerSupabase() }
}

function readTarget(searchParams: URLSearchParams) {
  const identityId = searchParams.get('identityId')?.trim() ?? ''
  const repId = searchParams.get('repId')?.trim() ?? ''
  const effectiveDate = searchParams.get('effectiveDate')?.trim() || undefined
  if (!repId) return null
  return { identityId, repId, effectiveDate }
}

export async function GET(request: Request) {
  const auth = await requireAssignmentManager()
  if (auth.error) return auth.error
  const target = readTarget(new URL(request.url).searchParams)
  if (!target) {
    return NextResponse.json({ error: 'repId is required.' }, { status: 400 })
  }
  try {
    if (target.identityId) {
      const preview = await previewAssignmentRemoval(auth.supabase, {
        orgId: auth.ctx.orgId,
        identityId: target.identityId,
        repId: target.repId,
        effectiveDate: target.effectiveDate,
      })
      if (!preview) {
        return NextResponse.json({ error: 'That channel identity was not found in your organization.' }, { status: 404 })
      }
      return NextResponse.json({ preview })
    }
    const previews = await listAssignmentRemovalsForRep(auth.supabase, {
      orgId: auth.ctx.orgId,
      repId: target.repId,
    })
    return NextResponse.json({ previews })
  } catch (error) {
    return safeErrorResponse(error, 500, 'Failed to preview assignment removal.', 'admin/assignments/removal')
  }
}

export async function POST(request: Request) {
  const auth = await requireAssignmentManager()
  if (auth.error) return auth.error

  let body: Record<string, unknown>
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 })
  }

  const identityId = typeof body.identityId === 'string' ? body.identityId.trim() : ''
  const repId = typeof body.repId === 'string' ? body.repId.trim() : ''
  const mode: RemovalMode = body.mode === 'delete' ? 'delete' : 'end'
  const effectiveDate = typeof body.effectiveDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.effectiveDate)
    ? body.effectiveDate
    : undefined
  if (!identityId || !repId) {
    return NextResponse.json({ error: 'identityId and repId are required.' }, { status: 400 })
  }

  try {
    const result = await removeAssignment(auth.supabase, {
      orgId: auth.ctx.orgId,
      identityId,
      repId,
      actorRepId: auth.ctx.repId,
      mode,
      effectiveDate,
    })
    if (!result.ok) {
      // A refused hard delete is a 409: the client shows the preview's blockers.
      const status = result.error?.includes('cannot be hard-deleted') ? 409 : 400
      return NextResponse.json({ error: result.error }, { status })
    }
    return NextResponse.json(result)
  } catch (error) {
    return safeErrorResponse(error, 500, 'Failed to remove the assignment.', 'admin/assignments/removal')
  }
}
