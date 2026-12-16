import { NextResponse } from 'next/server'
import { createScoutStore } from '@/lib/store'
import { getAuthContext } from '@/lib/auth/organization'
import {
  filterAssignedProfilesByChannel,
  listAssignedProfiles,
  listAssignedProfilesForRep,
} from '@/lib/profiles/assigned-profiles'
import type { UpworkScreeningAnswer } from '@/lib/domain/types'
import { canActOnUpworkJob } from '@/lib/upwork/scope'
import { draftIdempotencyHash } from '@/lib/upwork/draft-key'

/**
 * POST /api/upwork/jobs/[id]/draft
 * Body: { proposalText, screeningAnswers?, modelTier?, promptVersion?,
 *         proofRefs?, profileId?, repId? }
 *
 * Saves a proposal version. Screening answers persist with it, so a generated
 * draft survives a reload. A draft is never an application.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: jobId } = await params

  let body: Record<string, unknown>
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 })
  }

  const proposalText = typeof body.proposalText === 'string' ? body.proposalText.trim() : ''
  if (!proposalText) {
    return NextResponse.json({ error: 'proposalText is required.' }, { status: 400 })
  }

  const screeningAnswers: UpworkScreeningAnswer[] = Array.isArray(body.screeningAnswers)
    ? (body.screeningAnswers as unknown[]).filter(
        (a): a is UpworkScreeningAnswer =>
          typeof a === 'object' && a !== null && typeof (a as { question?: unknown }).question === 'string',
      )
    : []

  const store = await createScoutStore()
  const authCtx = await getAuthContext()
  if (!authCtx) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })

  // On-behalf: an admin/owner may act for any org rep; a manager only for a
  // rep inside their managed scope. A client-supplied repId is never trusted
  // on its own.
  const requestedRepId = typeof body.repId === 'string' ? body.repId : null
  const isAdmin = Boolean(authCtx.isAdmin || authCtx.isOwner)
  const repScope = await store.resolveUpworkRepScope()
  let actingRepId = authCtx.repId
  if (requestedRepId && requestedRepId !== authCtx.repId) {
    const managerInScope = Boolean(authCtx.isManager) && canActOnUpworkJob(repScope, requestedRepId)
    if (!isAdmin && !managerInScope) {
      return NextResponse.json({ error: 'Not authorized to save for another rep.' }, { status: 403 })
    }
    if (isAdmin) {
      const { data: repRow } = await store
        .getSupabaseClient()
        .from('reps')
        .select('id')
        .eq('id', requestedRepId)
        .eq('organization_id', authCtx.orgId)
        .maybeSingle()
      if (!repRow) {
        return NextResponse.json({ error: 'That rep is not in your organization.' }, { status: 403 })
      }
    }
    actingRepId = requestedRepId
  }

  const job = await store.getUpworkJob(jobId)
  if (!job) return NextResponse.json({ error: 'Job not found.' }, { status: 404 })
  if (job.organizationId !== authCtx.orgId) {
    return NextResponse.json({ error: 'Job not found.' }, { status: 404 })
  }
  if (!canActOnUpworkJob(repScope, job.ownerRepId)) {
    return NextResponse.json({ error: 'You do not have access to this job.' }, { status: 403 })
  }

  const assigned = actingRepId === authCtx.repId
    ? await listAssignedProfiles()
    : await listAssignedProfilesForRep(authCtx.orgId, actingRepId)
  const upworkProfiles = filterAssignedProfilesByChannel(assigned, 'upwork')
  const requestedProfileId = typeof body.profileId === 'string' ? body.profileId : null
  const sender = requestedProfileId
    ? upworkProfiles.find((a) => a.profile.id === requestedProfileId) ?? null
    : upworkProfiles[0] ?? null

  if (requestedProfileId && !sender) {
    return NextResponse.json(
      { error: 'That profile is not assigned to you for Upwork. Select an eligible profile.' },
      { status: 403 },
    )
  }
  if (!sender) {
    return NextResponse.json({ error: 'No Upwork profile is assigned to you.' }, { status: 400 })
  }

  const version = await store.createUpworkProposalVersion({
    jobId,
    repId: actingRepId,
    profileId: sender.profile.id,
    revenueIdentityId: sender.assignedIdentityIds[0] ?? null,
    proposalText,
    modelTier: typeof body.modelTier === 'string' ? body.modelTier : null,
    promptVersion: typeof body.promptVersion === 'string' ? body.promptVersion : null,
    proofRefs: Array.isArray(body.proofRefs) ? (body.proofRefs as unknown[]) : [],
    screeningAnswers,
  })

  // Generated ≠ applied: the proposal event is observability, never an application.
  try {
    const { emitAction } = await import('@/lib/action-ledger')
    await emitAction({
      orgId: authCtx.orgId,
      actionType: 'UPWORK_PROPOSAL_PREPARED',
      actorType: 'rep',
      actorId: actingRepId,
      jobId,
      senderProfileId: sender.profile.id,
      executionStatus: 'generated',
      channel: 'upwork',
      // Keyed on the LOGICAL save, not the row id: `version.id` is new on every
      // request, so a client retry (timeout, dropped response, second tab) used
      // to insert a second event and double-count the action (BUG-50). An edited
      // draft hashes differently and is correctly a new action.
      idempotencyKey: `upwork_proposal:${draftIdempotencyHash({
        organizationId: authCtx.orgId,
        repId: actingRepId,
        jobId,
        profileId: sender.profile.id,
        proposalText,
        screeningAnswers,
      })}`,
      // Request-scoped client: the ledger's module-level cache is bound to the
      // first caller's identity and silently drops events for other orgs.
      client: store.getSupabaseClient(),
    })
  } catch {
    // Ledger must never break domain operations.
  }

  return NextResponse.json({ version, profileId: sender.profile.id })
}

/**
 * GET /api/upwork/jobs/[id]/draft — every saved proposal version for this job,
 * newest first. A saved version is never an application.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: jobId } = await params
  const store = await createScoutStore()
  const authCtx = await getAuthContext()
  if (!authCtx) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })

  const job = await store.getUpworkJob(jobId)
  if (!job) return NextResponse.json({ error: 'Job not found.' }, { status: 404 })
  if (job.organizationId !== authCtx.orgId) {
    return NextResponse.json({ error: 'Job not found.' }, { status: 404 })
  }
  const repScope = await store.resolveUpworkRepScope()
  if (!canActOnUpworkJob(repScope, job.ownerRepId)) {
    return NextResponse.json({ error: 'You do not have access to this job.' }, { status: 403 })
  }

  const versions = await store.listUpworkProposalVersions(jobId)
  return NextResponse.json({
    versions: versions.map((version) => ({
      id: version.id,
      proposalText: version.proposalText,
      screeningAnswers: version.screeningAnswers ?? [],
      profileId: version.profileId ?? null,
      createdAt: version.createdAt,
    })),
  })
}
