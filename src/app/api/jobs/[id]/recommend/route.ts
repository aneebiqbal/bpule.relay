import { NextResponse } from 'next/server'
import { createScoutStore } from '@/lib/store'
import { getAuthContext } from '@/lib/auth/organization'
import { recommendProfilesForJob } from '@/lib/job-discovery/service'
import { analysisEligibility, listAnalysisEligibleProfiles } from '@/lib/profiles/analysis-eligibility'

export const dynamic = 'force-dynamic'

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const store = await createScoutStore().catch(() => null)
  if (!store) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  const auth = await getAuthContext().catch(() => null)
  if (!auth) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  const { id } = await params
  // The recommendation scope is the actor's canonical eligible profiles, not
  // the profiles they merely own. Passing an empty list made the endpoint
  // return nothing for any rep without an owned profile.
  const eligibility = await analysisEligibility(store.getSupabaseClient(), auth)
  const eligible = await listAnalysisEligibleProfiles(store, auth, eligibility)
  const recommendations = await recommendProfilesForJob(
    store.getSupabaseClient(),
    auth.orgId,
    id,
    5,
    eligible.map((entry) => entry.profile.id),
  )
  return NextResponse.json({ recommendations })
}
