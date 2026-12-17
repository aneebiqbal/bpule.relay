import { NextResponse } from 'next/server'
import { getAuthContext, can } from '@/lib/auth/organization'
import { createServerSupabase } from '@/lib/supabase/server'
import { safeErrorResponse } from '@/lib/errors'
import { createPreparation, listPreparations } from '@/lib/operations/marketplace-preparations'

export const dynamic = 'force-dynamic'

async function requireSignedIn() {
  const ctx = await getAuthContext()
  if (!ctx) return { error: NextResponse.json({ error: 'Not signed in.' }, { status: 401 }) }
  return { ctx, supabase: await createServerSupabase() }
}

/** List Fiverr / Contra preparations. A rep sees their own; a manager sees all. */
export async function GET(request: Request) {
  const auth = await requireSignedIn()
  if (auth.error) return auth.error
  const kind = new URL(request.url).searchParams.get('kind')
  try {
    const items = await listPreparations(auth.supabase, auth.ctx, {
      kind: kind === 'fiverr_gig' || kind === 'contra_opportunity' ? kind : undefined,
      repId: can(auth.ctx, 'MANAGE_TEAM_TARGETS') || can(auth.ctx, 'MANAGE_REVENUE_IDENTITIES') ? undefined : auth.ctx.repId,
    })
    return NextResponse.json({ items })
  } catch (error) {
    return safeErrorResponse(error, 500, 'Failed to load preparations.', 'marketplace/preparations')
  }
}

export async function POST(request: Request) {
  const auth = await requireSignedIn()
  if (auth.error) return auth.error
  if (!can(auth.ctx, 'MANAGE_TEAM_TARGETS') && !can(auth.ctx, 'MANAGE_REVENUE_IDENTITIES')) {
    return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
  }
  const body = await request.json().catch(() => null)
  if (!body) return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 })
  try {
    const item = await createPreparation(auth.supabase, auth.ctx, {
      kind: body.kind,
      title: body.title,
      profileId: body.profileId,
      channelId: body.channelId,
      repId: body.repId,
      payload: body.payload,
      portfolioEvidence: body.portfolioEvidence,
    })
    return NextResponse.json({ item }, { status: 201 })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to create the preparation'
    const status = /only managers|not found|required|choose|unknown/i.test(message) ? 400 : 500
    return NextResponse.json({ error: message }, { status })
  }
}
