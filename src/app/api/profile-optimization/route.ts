import { NextResponse } from 'next/server'
import { getAuthContext, can } from '@/lib/auth/organization'
import { createServerSupabase } from '@/lib/supabase/server'
import { safeErrorResponse } from '@/lib/errors'
import {
  createOptimizationItem,
  listOptimizationItems,
  type OptimizationStatus,
} from '@/lib/operations/profile-optimization'

export const dynamic = 'force-dynamic'

const STATUSES: OptimizationStatus[] = ['ASSIGNED', 'IN_PROGRESS', 'PREPARED', 'REVIEW', 'APPROVED', 'APPLIED', 'REJECTED']

async function requireSignedIn() {
  const ctx = await getAuthContext()
  if (!ctx) return { error: NextResponse.json({ error: 'Not signed in.' }, { status: 401 }) }
  return { ctx, supabase: await createServerSupabase() }
}

/** List optimization items. A rep sees their own; a manager/admin sees the org. */
export async function GET(request: Request) {
  const auth = await requireSignedIn()
  if (auth.error) return auth.error
  const params = new URL(request.url).searchParams
  const status = params.get('status')
  const profileId = params.get('profileId')
  const repId = params.get('repId')
  try {
    const scopeRep = can(auth.ctx, 'MANAGE_TEAM_TARGETS') || can(auth.ctx, 'MANAGE_REVENUE_IDENTITIES')
      ? repId || undefined
      : auth.ctx.repId
    const items = await listOptimizationItems(auth.supabase, auth.ctx, {
      profileId: profileId ?? undefined,
      status: status && STATUSES.includes(status as OptimizationStatus) ? (status as OptimizationStatus) : undefined,
      repId: scopeRep,
    })
    return NextResponse.json({ items })
  } catch (error) {
    return safeErrorResponse(error, 500, 'Failed to load optimization items.', 'profile-optimization')
  }
}

/** Assign a profile-field improvement to a representative. */
export async function POST(request: Request) {
  const auth = await requireSignedIn()
  if (auth.error) return auth.error
  if (!can(auth.ctx, 'MANAGE_TEAM_TARGETS') && !can(auth.ctx, 'MANAGE_REVENUE_IDENTITIES')) {
    return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
  }
  const body = await request.json().catch(() => null)
  if (!body) return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 })
  try {
    const item = await createOptimizationItem(auth.supabase, auth.ctx, {
      profileId: body.profileId,
      channelId: body.channelId,
      revenueIdentityId: body.revenueIdentityId,
      fieldKey: body.fieldKey,
      currentValue: body.currentValue,
      proposedValue: body.proposedValue,
      evidence: body.evidence,
      repId: body.repId,
      source: body.source === 'ai_suggestion' ? 'ai_suggestion' : 'manual',
    })
    return NextResponse.json({ item }, { status: 201 })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to create the optimization item'
    const status = /only managers|not found|required|choose|valid|belongs/i.test(message) ? 400 : 500
    return NextResponse.json({ error: message }, { status })
  }
}
