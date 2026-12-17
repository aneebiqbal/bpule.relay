import { NextResponse } from 'next/server'
import { getAuthContext, can } from '@/lib/auth/organization'
import { createServerSupabase } from '@/lib/supabase/server'
import { safeErrorResponse } from '@/lib/errors'
import {
  listOptimizationVersions,
  reassignOptimizationItem,
  transitionOptimizationItem,
} from '@/lib/operations/profile-optimization'

export const dynamic = 'force-dynamic'

async function requireSignedIn() {
  const ctx = await getAuthContext()
  if (!ctx) return { error: NextResponse.json({ error: 'Not signed in.' }, { status: 401 }) }
  return { ctx, supabase: await createServerSupabase() }
}

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const auth = await requireSignedIn()
  if (auth.error) return auth.error
  try {
    const versions = await listOptimizationVersions(auth.supabase, auth.ctx, id)
    return NextResponse.json({ versions })
  } catch (error) {
    return safeErrorResponse(error, 500, 'Failed to load the version history.', 'profile-optimization')
  }
}

/** Drive the workflow: start / prepare / submit / approve / reject / revise / apply. */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const auth = await requireSignedIn()
  if (auth.error) return auth.error
  const body = await request.json().catch(() => null)
  if (!body) return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 })
  try {
    const item = await transitionOptimizationItem(auth.supabase, auth.ctx, id, {
      action: body.action,
      reason: body.reason,
      proposedValue: body.proposedValue,
      evidence: body.evidence,
      currentValue: body.currentValue,
    })
    return NextResponse.json({ item })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to update the optimization item'
    const status = /not allowed|cannot|needs a reason|unknown/i.test(message) ? 403 : 400
    return NextResponse.json({ error: message }, { status })
  }
}

/** Reassign the responsible representative. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const auth = await requireSignedIn()
  if (auth.error) return auth.error
  if (!can(auth.ctx, 'MANAGE_TEAM_TARGETS') && !can(auth.ctx, 'MANAGE_REVENUE_IDENTITIES')) {
    return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
  }
  const body = await request.json().catch(() => null)
  if (!body?.repId) return NextResponse.json({ error: 'repId is required.' }, { status: 400 })
  try {
    const item = await reassignOptimizationItem(auth.supabase, auth.ctx, id, body.repId)
    return NextResponse.json({ item })
  } catch (error) {
    return safeErrorResponse(error, 500, 'Failed to reassign the optimization item.', 'profile-optimization')
  }
}
