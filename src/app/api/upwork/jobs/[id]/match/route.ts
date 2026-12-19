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
import { matchUpworkJob } from '@/lib/upwork/match'
import { decideUpworkApplication } from '@/lib/upwork/decision'

export const dynamic = 'force-dynamic'
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

/**
 * GET /api/upwork/jobs/[id]/match
 *
 * The opportunity workspace's "who should send?" read: the canonical job score
 * plus the canonical sender routing for the acting rep's assigned Upwork
 * profiles. Read-only; the proposal route remains the only write.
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
  if (!user) return NextResponse.json({ error: 'Not authenticated.' }, { status: 401 })
  const authCtx = await getAuthContext()
  if (!authCtx) return NextResponse.json({ error: 'Not authenticated.' }, { status: 401 })

  const store = await createScoutStore()
  const job = await store.getUpworkJob(id)
  if (!job) return NextResponse.json({ error: 'Job not found.' }, { status: 404 })
  if (job.organizationId !== authCtx.orgId) {
    return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
  }

  // Admin/owner on-behalf: the target rep must belong to the caller's org.
  const requestedRepId = new URL(request.url).searchParams.get('repId')
  const isAdmin = Boolean(authCtx.isAdmin || authCtx.isOwner)
  let actingRepId = user.rep.id
  if (requestedRepId && requestedRepId !== user.rep.id) {
    if (!isAdmin) return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
    const { data: repRow } = await store
      .getSupabaseClient()
      .from('reps')
      .select('id')
      .eq('id', requestedRepId)
      .eq('organization_id', authCtx.orgId)
      .maybeSingle()
    if (!repRow) return NextResponse.json({ error: 'Rep not found.' }, { status: 404 })
    actingRepId = repRow.id as string
  }

  const assigned = actingRepId === user.rep.id
    ? await listAssignedProfiles()
    : await listAssignedProfilesForRep(authCtx.orgId, actingRepId)
  const upworkProfiles = filterAssignedProfilesByChannel(assigned, 'upwork')
  const eligibleProfileIds = new Set(upworkProfiles.map((row) => row.profile.id).filter(Boolean))

  const senders = await loadSenderProfiles(
    store.getSupabaseClient(),
    authCtx.orgId,
    actingRepId,
    eligibleProfileIds,
  )

  const match = matchUpworkJob(job, senders, eligibleProfileIds, job.revenueIdentityId ?? null)
  // The apply/skip recommendation is derived from the same canonical score and
  // match, so the workspace can show why before the rep spends a Connect.
  const postedHours = (job.jobFacts as { posted?: { hoursAgo?: number | null } } | null)?.posted?.hoursAgo ?? null
  const postedAgeDays = postedHours !== null
    ? Math.floor(postedHours / 24)
    : job.postedAt
      ? Math.floor((Date.now() - Date.parse(job.postedAt)) / 86_400_000)
      : null
  const decision = decideUpworkApplication({
    verdict: match.score.verdict,
    score: job.score ?? (match.score.score != null ? Math.round(match.score.score / 10) : null),
    reasons: match.score.reasons,
    watchOut: match.score.watchOut,
    suspicious: match.score.suspicious,
    profileMatchScore: match.matches[0]?.suitability ?? null,
    jobAgeDays: postedAgeDays,
    jobStatus: job.status,
  })
  return NextResponse.json({ ...match, decision })
}
