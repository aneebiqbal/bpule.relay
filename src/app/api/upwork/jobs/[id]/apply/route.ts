import { NextResponse } from 'next/server'
import { createScoutStore } from '@/lib/store'
import { getAuthContext } from '@/lib/auth/organization'
import { loadOrgPolicy, activeOverride } from '@/lib/upwork-os/service'
import { freshnessOf, isPastRapidCutoff, submittedBeforeCutoff, DEFAULT_FRESHNESS_POLICY } from '@/lib/upwork-os/freshness'
import {
  filterAssignedProfilesByChannel,
  listAssignedProfiles,
  listAssignedProfilesForRep,
} from '@/lib/profiles/assigned-profiles'
import { hasUnfilledValues, UNFILLED_VALUES_MESSAGE } from '@/lib/relay/unfilled-values'
import { FOLLOWUP_POLICY } from '@/lib/upwork/lifecycle'
import { canActOnUpworkJob } from '@/lib/upwork/scope'
import { createAssignedTask } from '@/lib/tasks/assigned-tasks'
import type { UpworkScreeningAnswer } from '@/lib/domain/types'
import { loadSenderProfiles } from '@/lib/relay/routing-context'
import { matchUpworkJob, type UpworkJobMatchItem } from '@/lib/upwork/match'
import { buildApplicationFitEvidence } from '@/lib/upwork/application-fit'

// A job scoring below this is not recommended for a Connect spend — see
// verdictFor() in upwork-rubric.ts. The client disables the button, but this
// route is the real enforcement point.
const MIN_SCORE_TO_APPLY = 6

/**
 * POST /api/upwork/jobs/[id]/apply
 * Body: { proposalText, screeningAnswers?, connectsSpent?, boostConnects?,
 *         modelTier?, promptVersion?, proofRefs?, proposalVersionId?, repId? }
 *
 * One explicit confirmation creates exactly one application. The proposal
 * version, application row and job status commit together in the database.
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
  if (hasUnfilledValues(proposalText)) {
    return NextResponse.json({ error: UNFILLED_VALUES_MESSAGE }, { status: 400 })
  }

  const screeningAnswers: UpworkScreeningAnswer[] = Array.isArray(body.screeningAnswers)
    ? (body.screeningAnswers as unknown[]).filter(
        (a): a is UpworkScreeningAnswer =>
          typeof a === 'object' && a !== null && typeof (a as { question?: unknown }).question === 'string',
      )
    : []
  const connectsSpent = typeof body.connectsSpent === 'number' && Number.isFinite(body.connectsSpent)
    ? Math.round(body.connectsSpent)
    : null
  const boostConnects = typeof body.boostConnects === 'number' && Number.isFinite(body.boostConnects)
    ? Math.round(body.boostConnects)
    : 0
  // A Connect count is a small non-negative integer; anything else is a client bug.
  if (connectsSpent !== null && (connectsSpent < 0 || connectsSpent > 10_000)) {
    return NextResponse.json({ error: 'Connects used must be between 0 and 10,000.' }, { status: 400 })
  }
  if (boostConnects < 0 || boostConnects > 10_000) {
    return NextResponse.json({ error: 'Boost connects must be between 0 and 10,000.' }, { status: 400 })
  }
  const modelTier = typeof body.modelTier === 'string' ? body.modelTier : null
  const promptVersion = typeof body.promptVersion === 'string' ? body.promptVersion : null
  const proofRefs = Array.isArray(body.proofRefs) ? (body.proofRefs as unknown[]) : []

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
      return NextResponse.json({ error: 'Not authorized to apply for another rep.' }, { status: 403 })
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
  // Execution restriction: submitting an application spends Connects under the
  // acting rep's Upwork identity, so it requires the acting rep to be the job
  // owner (or an explicit admin/owner on-behalf). A manager cannot silently
  // apply as a teammate; they must pass that teammate's repId explicitly.
  if (job.ownerRepId !== actingRepId && !isAdmin) {
    return NextResponse.json({ error: 'You do not own this job.' }, { status: 403 })
  }
  if (job.score === null || job.score < MIN_SCORE_TO_APPLY) {
    return NextResponse.json(
      { error: `Score below ${MIN_SCORE_TO_APPLY} — Relay does not recommend spending a Connect here.` },
      { status: 400 },
    )
  }
  // A closed job cannot take a new application.
  if (job.status === 'ARCHIVED' || job.status === 'WON' || job.status === 'LOST') {
    return NextResponse.json({ error: 'This job is closed and cannot be applied to.' }, { status: 400 })
  }
  // Rapid cutoff: a job past the organization's rapid window is historical for
  // NEW applications. A rep who actually submitted before the cutoff may still
  // record it by attesting the real submission time — logging late is not the
  // same as applying late.
  // A policy-read failure must never silently disable the rapid gate, so it
  // falls back to the strict default rather than skipping the check.
  const policy = await loadOrgPolicy(store, authCtx.orgId).catch(() => DEFAULT_FRESHNESS_POLICY)
  const freshness = freshnessOf(job.postedAt, job.createdAt, new Date(), policy)
  const override = await activeOverride(store, job.id).catch(() => null)
  if (isPastRapidCutoff(freshness, Boolean(override))) {
    const attestedBeforeCutoff = submittedBeforeCutoff(
      typeof body.submittedAt === 'string' ? body.submittedAt : null,
      job.postedAt,
      new Date(),
      policy,
    )
    if (!attestedBeforeCutoff) {
      return NextResponse.json(
        {
          error: `This job was posted ${freshness.ageMinutes ?? 'an unknown number of'} minutes ago, past the ${policy.priorityMinutes}-minute rapid window. Record it only with the actual submission time if it was submitted before the cutoff.`,
        },
        { status: 400 },
      )
    }
  }

  // The applied proposal must carry the sender the rep selected. A client-
  // supplied id is reauthorized against the acting rep's eligible profiles.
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
    return NextResponse.json(
      { error: 'Select an eligible Upwork profile before marking this job applied.' },
      { status: 400 },
    )
  }

  const revenueIdentityId = sender.assignedIdentityIds[0] ?? null

  // Qualification evidence is deterministic: the job's stored canonical score
  // and breakdown plus the chosen sender's canonical profile match. A ranking
  // failure must never block the application, so it degrades to no match.
  let senderMatch: UpworkJobMatchItem | null = null
  try {
    const eligibleProfileIds = new Set(upworkProfiles.map((a) => a.profile.id))
    const senders = await loadSenderProfiles(store.getSupabaseClient(), authCtx.orgId, actingRepId, eligibleProfileIds)
    senderMatch = matchUpworkJob(job, senders, eligibleProfileIds, job.revenueIdentityId ?? null)
      .matches.find((m) => m.profileId === sender.profile.id) ?? null
  } catch (matchErr) {
    console.warn('[upwork/apply] profile match unavailable:', matchErr instanceof Error ? matchErr.message : matchErr)
  }
  const fitEvidence = buildApplicationFitEvidence(job, senderMatch)

  try {
    const { application, created } = await store.submitUpworkApplication({
      jobId,
      repId: actingRepId,
      revenueIdentityId,
      profileId: sender.profile.id,
      proposalText,
      modelTier,
      promptVersion,
      proofRefs,
      screeningAnswers,
      connectsSpent,
      boostConnects,
      fitScore: fitEvidence.fitScore,
      fitReason: fitEvidence.fitReason,
      risks: fitEvidence.risks,
      profileMatch: fitEvidence.profileMatch,
    })

    // Applying is itself an explicit decision; record why so the queue can
    // explain every Connect spent. Never blocks the submission.
    try {
      await store.updateUpworkJob(jobId, {
        decision: 'apply',
        decisionReason: fitEvidence.fitReason ?? `Fit score ${fitEvidence.fitScore ?? 'n/a'}`,
        decidedBy: actingRepId,
      }, repScope)
    } catch {
      /* decision recording must never fail an application */
    }

    // The first follow-up enters the canonical task engine — no second
    // scheduler. A retry of an already-submitted application must not create a
    // second reminder.
    if (created) {
      try {
        const dueAt = new Date(Date.now() + FOLLOWUP_POLICY.firstFollowUpDays * 86_400_000).toISOString()
        await createAssignedTask(store.getSupabaseClient(), authCtx, {
          assigneeRepId: actingRepId,
          kind: 'FOLLOW_UP',
          title: `Follow up on ${job.title}`,
          description: `Application submitted. First follow-up due ${FOLLOWUP_POLICY.firstFollowUpDays} days after submission.`,
          dueAt,
          jobId,
          profileId: sender.profile.id,
          revenueIdentityId,
        })
      } catch {
        // A missing reminder must never fail a submitted application.
      }
    }

    return NextResponse.json({ ok: true, application, profileId: sender.profile.id, alreadyApplied: !created })
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to submit the application.' },
      { status: 500 },
    )
  }
}
