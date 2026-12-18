import { NextResponse } from 'next/server'
import { getAuthContext, can } from '@/lib/auth/organization'
import { createServerSupabase } from '@/lib/supabase/server'
import { assignDivision } from '@/lib/divisions/service'
import { safeErrorResponse } from '@/lib/errors'

export const dynamic = 'force-dynamic'

/**
 * Assign or clear a rep's division. A division is a classification only: this
 * endpoint never changes channel access, permission roles or assignments.
 */
export async function POST(request: Request) {
  const ctx = await getAuthContext()
  if (!ctx) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  if (!can(ctx, 'MANAGE_ORG_SETTINGS') && !can(ctx, 'MANAGE_TEAM_MEMBERS')) {
    return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
  }
  const body = (await request.json().catch(() => null)) as { repId?: unknown; divisionId?: unknown } | null
  const repId = typeof body?.repId === 'string' ? body.repId : ''
  const divisionId = typeof body?.divisionId === 'string' && body.divisionId ? body.divisionId : null
  if (!repId) return NextResponse.json({ error: 'repId is required.' }, { status: 400 })

  const client = await createServerSupabase()
  const { data: rep, error: repError } = await client
    .from('reps')
    .select('id')
    .eq('id', repId)
    .eq('organization_id', ctx.orgId)
    .maybeSingle()
  if (repError) return safeErrorResponse(repError, 500, 'Failed to load rep.', 'admin/divisions/assign')
  if (!rep) return NextResponse.json({ error: 'That person is not in your organization.' }, { status: 404 })

  try {
    await assignDivision(client, ctx.orgId, repId, divisionId)
    return NextResponse.json({ ok: true })
  } catch (error) {
    return safeErrorResponse(error, 400, 'Failed to assign division.', 'admin/divisions/assign')
  }
}
