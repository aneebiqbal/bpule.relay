import { NextResponse } from 'next/server'
import { getCurrentUser } from '@/lib/auth/current'
import { getAuthContext } from '@/lib/auth/organization'
import { createScoutStore } from '@/lib/store'
import { isDemoMode } from '@/lib/ai/config'
import {
  filterAssignedProfilesByChannel,
  listAssignedProfiles,
  listAssignedProfilesForRep,
} from '@/lib/profiles/assigned-profiles'
import { loadSenderProfiles } from '@/lib/relay/routing-context'
import { canActOnUpworkJob } from '@/lib/upwork/scope'
import { matchUpworkJob, upworkJobFacts } from '@/lib/upwork/match'
import { selectApprovedPortfolio } from '@/lib/upwork/portfolio'
import { buildInterviewPrep } from '@/lib/upwork/interview-prep'

export const dynamic = 'force-dynamic'
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

/**
 * GET /api/upwork/jobs/[id]/prepare?profileId=
 *
 * Deterministic interview preparation for an applied/replied job: the client's
 * screening questions, one question per uncovered required skill, standing
 * logistics questions, and the approved portfolio that answers each. Read-only;
 * nothing is written and nothing is sent to Upwork.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params
  if (!UUID_PATTERN.test(id) && !isDemoMode()) {
    return NextResponse.json({ error: 'Job id must be a UUID.' }, { status: 400 })
  }

  const user = await getCurrentUser()
  if (!user) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })
  const authCtx = await getAuthContext()
  if (!authCtx) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })

  const store = await createScoutStore()
  const job = await store.getUpworkJob(id)
  if (!job) return NextResponse.json({ error: 'Job not found' }, { status: 404 })
  if (job.organizationId !== authCtx.orgId) {
    return NextResponse.json({ error: 'Job not found' }, { status: 404 })
  }
  const repScope = await store.resolveUpworkRepScope()
  if (!canActOnUpworkJob(repScope, job.ownerRepId)) {
    return NextResponse.json({ error: 'You do not have access to this job.' }, { status: 403 })
  }

  const requestedProfileId = new URL(request.url).searchParams.get('profileId')
  const assigned = await listAssignedProfilesForRep(authCtx.orgId, job.ownerRepId ?? authCtx.repId)
  const upworkProfiles = filterAssignedProfilesByChannel(assigned, 'upwork')
  const eligibleProfileIds = new Set(upworkProfiles.map((row) => row.profile.id).filter(Boolean))

  let profileId: string | null = job.senderProfileId ?? null
  if (requestedProfileId) {
    if (!eligibleProfileIds.has(requestedProfileId)) {
      return NextResponse.json({ error: 'That profile is not assigned for Upwork.' }, { status: 403 })
    }
    profileId = requestedProfileId
  }
  if (!profileId && eligibleProfileIds.size > 0) {
    try {
      const senders = await loadSenderProfiles(store.getSupabaseClient(), authCtx.orgId, job.ownerRepId ?? authCtx.repId, eligibleProfileIds)
      const match = matchUpworkJob(job, senders, eligibleProfileIds, job.revenueIdentityId ?? null)
      profileId = match.matches[0]?.profileId ?? null
    } catch {
      // Prep still works without a profile; it just has no citable proof.
    }
  }

  const facts = upworkJobFacts(job)
  let approved: ReturnType<typeof selectApprovedPortfolio> = { items: [], dropped: [], coveredSkills: [], missingSkills: [] }
  if (profileId) {
    try {
      approved = selectApprovedPortfolio(job.requiredSkills ?? [], await store.getProfileEvidence(profileId))
    } catch {
      approved = { items: [], dropped: [], coveredSkills: [], missingSkills: [] }
    }
  }

  const prep = buildInterviewPrep(job, facts, approved.items)
  return NextResponse.json({
    prep,
    approvedProofCount: approved.items.length,
    droppedProofCount: approved.dropped.length,
    profileId,
    missingSkills: prep.gaps,
  })
}
