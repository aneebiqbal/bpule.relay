import { NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { createServerSupabase } from '@/lib/supabase/server'
import {
  authorizeJourneyWrite,
  loadOnboardingJourneys,
  parseJourneyWrite,
  writeOnboardingStep,
} from '@/lib/onboarding/journey'

export const dynamic = 'force-dynamic'

/** Both journeys for the signed-in rep, merged from canonical state + stored marks. */
export async function GET() {
  const ctx = await getAuthContext()
  if (!ctx) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })

  try {
    const client = await createServerSupabase()
    const payload = await loadOnboardingJourneys(client, {
      orgId: ctx.orgId,
      repId: ctx.repId,
      isAdmin: ctx.isAdmin,
    })
    return NextResponse.json(payload)
  } catch (error) {
    console.error('[onboarding-journey] load failed:', error)
    return NextResponse.json({ error: 'Could not load the setup journey.' }, { status: 500 })
  }
}

/** Mark one step for one rep. A rep may only write their own steps. */
export async function POST(request: Request) {
  const ctx = await getAuthContext()
  if (!ctx) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })

  const parsed = parseJourneyWrite(await request.json().catch(() => null))
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: parsed.status })

  const authorized = authorizeJourneyWrite({
    actorRepId: ctx.repId,
    actorIsAdmin: ctx.isAdmin,
    requestedRepId: parsed.repId,
  })
  if (!authorized.ok) return NextResponse.json({ error: authorized.error }, { status: authorized.status })

  try {
    const client = await createServerSupabase()
    const { data: repRow, error: repError } = await client
      .from('reps')
      .select('id')
      .eq('organization_id', ctx.orgId)
      .eq('id', authorized.repId)
      .maybeSingle()
    if (repError) return NextResponse.json({ error: repError.message }, { status: 500 })
    if (!repRow) return NextResponse.json({ error: 'Rep not found in this organization.' }, { status: 404 })

    const result = await writeOnboardingStep(client, {
      orgId: ctx.orgId,
      repId: authorized.repId,
      journey: parsed.journey,
      stepKey: parsed.stepKey,
      status: parsed.status,
    })
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: 500 })

    return NextResponse.json({ ok: true, steps: result.steps })
  } catch (error) {
    console.error('[onboarding-journey] write failed:', error)
    return NextResponse.json({ error: 'Could not save the onboarding step.' }, { status: 500 })
  }
}
