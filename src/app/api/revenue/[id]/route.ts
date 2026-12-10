import { NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { createServerSupabase } from '@/lib/supabase/server'
import { revenueErrorStatus, updateCollected, updateInvoiced, writeOff } from '@/lib/revenue/service'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

/**
 * Move an outcome's commercial state: `collected` records money received,
 * `written_off` closes an agreed deal that will not be collected. Audited by
 * the service (`recorded_by` / `recorded_at`).
 */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params
  const auth = await getAuthContext().catch(() => null)
  if (!auth) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  if (!(auth.isOwner || auth.isAdmin || auth.isManager)) {
    return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
  }

  let body: Record<string, unknown>
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 })
  }
  const action = body?.action
  if (action !== 'collected' && action !== 'invoiced' && action !== 'written_off') {
    return NextResponse.json({ error: 'action must be "collected", "invoiced" or "written_off".' }, { status: 400 })
  }

  try {
    const client = await createServerSupabase()
    const outcome = action === 'collected'
      ? await updateCollected(client, { orgId: auth.orgId, repId: auth.repId }, {
          id,
          amount: body.amount as number,
          currency: body.currency as string | null,
          at: body.at as string | null,
          note: body.note as string | null,
        })
      : action === 'invoiced'
        ? await updateInvoiced(client, { orgId: auth.orgId, repId: auth.repId }, {
            id,
            amount: body.amount as number,
            currency: body.currency as string | null,
            at: body.at as string | null,
            note: body.note as string | null,
          })
        : await writeOff(client, { orgId: auth.orgId, repId: auth.repId }, {
            id,
            note: body.note as string | null,
          })
    return NextResponse.json({ outcome })
  } catch (err) {
    const status = revenueErrorStatus(err)
    console.error('[revenue] update failed', err)
    return NextResponse.json({ error: 'Commercial outcome could not be updated.' }, { status })
  }
}
