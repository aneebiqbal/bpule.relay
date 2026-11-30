import { NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { createServerSupabase } from '@/lib/supabase/server'
import { reassignLeadOwners } from '@/lib/leads/ownership'
import { safeErrorResponse } from '@/lib/errors'

export const dynamic = 'force-dynamic'

/**
 * Transfer or clear ONE lead's owner.
 *
 * Ownership transfer, not referral: status, sender profile, conversation
 * history and referral attribution are preserved. The write is a
 * compare-and-set on the current owner and emits a LEAD_REASSIGNED event.
 */
async function requireLeadManager() {
  const ctx = await getAuthContext()
  if (!ctx) return { error: NextResponse.json({ error: 'Not signed in.' }, { status: 401 }) }
  if (!ctx.isManager && !ctx.isAdmin && !ctx.isOwner) {
    return { error: NextResponse.json({ error: 'Manager access required.' }, { status: 403 }) }
  }
  return { ctx, client: await createServerSupabase() }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireLeadManager()
  if (auth.error) return auth.error

  const { id } = await params
  const body = (await request.json().catch(() => ({}))) as {
    toRepId?: string | null
    reason?: string
    moveFollowUps?: boolean
  }

  try {
    const { results } = await reassignLeadOwners(auth.client, auth.ctx, {
      orgId: auth.ctx.orgId,
      actorRepId: auth.ctx.repId,
      items: [{ leadId: id, toRepId: body.toRepId ?? null }],
      reason: typeof body.reason === 'string' ? body.reason.slice(0, 500) : null,
      moveFollowUps: body.moveFollowUps,
    })
    const result = results[0]
    if (!result?.ok) {
      const status = result?.error === 'Lead owner changed concurrently' ? 409 : 400
      return NextResponse.json({ error: result?.error ?? 'Reassignment failed' }, { status })
    }
    return NextResponse.json({
      ok: true,
      leadId: id,
      fromRepId: result.fromRepId,
      toRepId: result.toRepId,
      followUpsMoved: result.followUpsMoved,
    })
  } catch (error) {
    return safeErrorResponse(error, 500, 'Could not reassign the lead.', 'leads/[id]/owner')
  }
}
