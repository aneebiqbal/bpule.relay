import { NextResponse } from 'next/server'
import { createScoutStore } from '@/lib/store'
import { getAuthContext } from '@/lib/auth/organization'
import { isRevenueIdentityAssignedToRep } from '@/lib/auth/workspace'
import { businessDateForOrg } from '@/lib/org-clock/load'
import { getJobDetail, transitionApplication, upsertApplication } from '@/lib/job-discovery/service'

export const dynamic = 'force-dynamic'

const STATUSES = ['draft', 'saved', 'reviewed', 'prepared', 'applied', 'replied', 'interview', 'offer', 'hired', 'rejected', 'withdrawn']
const METHODS = ['manual', 'external', 'upwork', 'linkedin', 'email']

/**
 * Credit a confirmed Direct Apply submission to the canonical daily ledger.
 *
 * Preparation never credits a submission: only the `applied` status does. The
 * source id is stable per (job, profile), so a duplicate confirmation cannot
 * double-count. The rep must hold the identity's execution seat.
 */
async function creditDirectApplySubmission(input: {
  orgId: string
  repId: string
  identityId: string | null
  jobId: string
  profileId: string
}): Promise<void> {
  if (!input.identityId) return
  const authorized = await isRevenueIdentityAssignedToRep(input.identityId).catch(() => false)
  if (!authorized) return
  const store = await createScoutStore().catch(() => null)
  if (!store) return
  await store.getSupabaseClient().rpc('record_activity_event', {
    p_rep_id: input.repId,
    p_identity_id: input.identityId,
    p_activity_type: 'application_submitted',
    p_org_id: input.orgId,
    p_source_event_id: `job_application:${input.jobId}:${input.profileId}`,
    p_date: await businessDateForOrg(input.orgId),
  })
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const store = await createScoutStore().catch(() => null)
  if (!store) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  const auth = await getAuthContext().catch(() => null)
  if (!auth) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  const { id } = await params
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
  const profileId = typeof body.profileId === 'string' ? body.profileId : ''
  const status = typeof body.status === 'string' && STATUSES.includes(body.status) ? body.status : 'draft'
  const method = typeof body.method === 'string' && METHODS.includes(body.method) ? body.method : 'manual'
  if (!profileId) return NextResponse.json({ error: 'profileId is required.' }, { status: 400 })

  const detail = await getJobDetail(store.getSupabaseClient(), id)
  if (!detail) return NextResponse.json({ error: 'Job not found.' }, { status: 404 })

  const applicationId = await upsertApplication(store.getSupabaseClient(), auth.orgId, {
    jobId: id,
    profileId,
    repId: auth.repId,
    accountId: typeof body.accountId === 'string' ? body.accountId : null,
    status,
    method,
    destinationUrl: typeof body.destinationUrl === 'string' ? body.destinationUrl : ((detail.apply_url as string | null) ?? null),
    notes: typeof body.notes === 'string' ? body.notes : '',
    reminderAt: typeof body.reminderAt === 'string' ? body.reminderAt : null,
  })
  if (status === 'applied') {
    await creditDirectApplySubmission({
      orgId: auth.orgId,
      repId: auth.repId,
      identityId: typeof body.accountId === 'string' ? body.accountId : null,
      jobId: id,
      profileId,
    }).catch(() => {})
  }
  return NextResponse.json({ ok: true, applicationId, status })
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const store = await createScoutStore().catch(() => null)
  if (!store) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  const auth = await getAuthContext().catch(() => null)
  if (!auth) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  await params
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
  const applicationId = typeof body.applicationId === 'string' ? body.applicationId : ''
  const status = typeof body.status === 'string' ? body.status : ''
  if (!applicationId || !STATUSES.includes(status)) {
    return NextResponse.json({ error: 'applicationId and a valid status are required.' }, { status: 400 })
  }
  const client = store.getSupabaseClient()
  const current = await client
    .from('applications')
    .select('status, account_id, profile_id, job_id')
    .eq('id', applicationId)
    .eq('organization_id', auth.orgId)
    .maybeSingle()
  const row = current.data as { status?: string; account_id?: string | null; profile_id?: string; job_id?: string } | null
  await transitionApplication(client, auth.orgId, applicationId, status, auth.repId, typeof body.note === 'string' ? body.note : '')
  if (status === 'applied' && row?.status !== 'applied') {
    await creditDirectApplySubmission({
      orgId: auth.orgId,
      repId: auth.repId,
      identityId: row?.account_id ?? null,
      jobId: row?.job_id ?? '',
      profileId: row?.profile_id ?? '',
    }).catch(() => {})
  }
  return NextResponse.json({ ok: true, status })
}
