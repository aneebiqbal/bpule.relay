import { NextResponse } from 'next/server'
import { osContext, unauthorized, serverError, badRequest } from '@/lib/upwork-os/api-context'
import { recordSubmissionProfile, listSubmissionProfiles } from '@/lib/upwork-os/service'
import { canActOnUpworkJob } from '@/lib/upwork/scope'

export const dynamic = 'force-dynamic'

/**
 * POST /api/upwork-os/jobs/[id]/submission-profile
 * Body: { applicationId?, profileId?, profileVariantId?, connectsSpent? }
 *
 * Called after a confirmed submission so the application is tied to the exact
 * profile version that was actually used. Idempotent on applicationId.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await osContext()
  if (!ctx) return unauthorized()
  const { id } = await params

  let body: {
    applicationId?: string
    profileId?: string
    profileVariantId?: string
    proposalVersionId?: string
    proposalApproach?: string
    connectsSpent?: number
    applicantProfileId?: string
    preparerRepId?: string
    agencyName?: string
    agencyAuthorized?: boolean
    deliveryProfileId?: string
    attributionNote?: string
  }
  try {
    body = await request.json()
  } catch {
    return badRequest('Invalid JSON.')
  }

  try {
    const job = await ctx.store.getUpworkJob(id)
    if (!job || job.organizationId !== ctx.authCtx.orgId) {
      return NextResponse.json({ error: 'Job not found.' }, { status: 404 })
    }
    const repScope = await ctx.store.resolveUpworkRepScope()
    if (!canActOnUpworkJob(repScope, job.ownerRepId)) {
      return NextResponse.json({ error: 'You do not have access to this job.' }, { status: 403 })
    }
    const applicationId = typeof body.applicationId === 'string' && body.applicationId ? body.applicationId : null
    const profileId = typeof body.profileId === 'string' && body.profileId ? body.profileId : null
    const profileVariantId = typeof body.profileVariantId === 'string' && body.profileVariantId ? body.profileVariantId : null
    const proposalVersionId = typeof body.proposalVersionId === 'string' && body.proposalVersionId ? body.proposalVersionId : null
    const proposalApproach = typeof body.proposalApproach === 'string' && body.proposalApproach ? body.proposalApproach.slice(0, 80) : null
    const connectsSpent = typeof body.connectsSpent === 'number' && Number.isFinite(body.connectsSpent)
      ? Math.max(0, Math.round(body.connectsSpent))
      : null
    const saved = await recordSubmissionProfile(ctx.store, ctx.authCtx.orgId, {
      jobId: id,
      applicationId,
      profileId,
      profileVariantId,
      proposalVersionId,
      proposalApproach,
      connectsSpent,
      applicantProfileId: typeof body.applicantProfileId === 'string' && body.applicantProfileId ? body.applicantProfileId : null,
      preparerRepId: typeof body.preparerRepId === 'string' && body.preparerRepId ? body.preparerRepId : ctx.authCtx.repId,
      agencyName: typeof body.agencyName === 'string' ? body.agencyName.trim().slice(0, 200) : null,
      agencyAuthorized: body.agencyAuthorized === true,
      deliveryProfileId: typeof body.deliveryProfileId === 'string' && body.deliveryProfileId ? body.deliveryProfileId : null,
      attributionNote: typeof body.attributionNote === 'string' ? body.attributionNote.trim().slice(0, 500) : null,
    })
    return NextResponse.json({ ok: true, submissionProfile: saved })
  } catch (error) {
    return serverError(error)
  }
}

/** GET /api/upwork-os/jobs/[id]/submission-profile — the recorded association. */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await osContext()
  if (!ctx) return unauthorized()
  const { id } = await params
  try {
    const all = await listSubmissionProfiles(ctx.store, ctx.authCtx.orgId)
    return NextResponse.json({ submissionProfile: all.find((row) => row.jobId === id) ?? null })
  } catch (error) {
    return serverError(error)
  }
}
