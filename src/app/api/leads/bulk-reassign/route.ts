import { NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { createServerSupabase } from '@/lib/supabase/server'
import { reassignLeadOwners } from '@/lib/leads/ownership'
import { safeErrorResponse } from '@/lib/errors'

export const dynamic = 'force-dynamic'

/**
 * Bulk lead ownership reassignment with a preview.
 *
 * `dryRun: true` validates every lead and target owner (including channel
 * eligibility and the follow-up tasks that would move) without writing. A real
 * run applies item by item and reports per-item failures; a concurrent owner
 * change is a 409 for that item, never a silent success.
 */
async function requireLeadManager() {
  const ctx = await getAuthContext()
  if (!ctx) return { error: NextResponse.json({ error: 'Not signed in.' }, { status: 401 }) }
  if (!ctx.isManager && !ctx.isAdmin && !ctx.isOwner) {
    return { error: NextResponse.json({ error: 'Manager access required.' }, { status: 403 }) }
  }
  return { ctx, client: await createServerSupabase() }
}

export async function POST(request: Request) {
  const auth = await requireLeadManager()
  if (auth.error) return auth.error

  const body = (await request.json().catch(() => ({}))) as {
    items?: unknown
    reason?: unknown
    dryRun?: unknown
    moveFollowUps?: unknown
  }
  const items = Array.isArray(body.items)
    ? body.items
        .map((row) => (row !== null && typeof row === 'object' ? row as { leadId?: unknown; toRepId?: unknown } : null))
        .filter((row): row is { leadId?: unknown; toRepId?: unknown } => row !== null)
        .map((row) => ({
          leadId: typeof row.leadId === 'string' ? row.leadId : '',
          toRepId: typeof row.toRepId === 'string' ? row.toRepId : null,
        }))
        .filter((row) => row.leadId)
    : []
  if (items.length === 0) return NextResponse.json({ error: 'items is required.' }, { status: 400 })
  if (items.length > 100) return NextResponse.json({ error: 'A bulk request may contain at most 100 leads.' }, { status: 400 })

  try {
    const result = await reassignLeadOwners(auth.client, auth.ctx, {
      orgId: auth.ctx.orgId,
      actorRepId: auth.ctx.repId,
      items,
      reason: typeof body.reason === 'string' ? body.reason.slice(0, 500) : null,
      dryRun: body.dryRun === true,
      moveFollowUps: body.moveFollowUps !== false,
    })
    return NextResponse.json(result)
  } catch (error) {
    return safeErrorResponse(error, 500, 'Could not reassign leads.', 'leads/bulk-reassign')
  }
}
