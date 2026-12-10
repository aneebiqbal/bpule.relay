import { NextResponse } from 'next/server'
import { getAuthContext, can } from '@/lib/auth/organization'
import { createServiceSupabase } from '@/lib/supabase/service'
import { safeErrorResponse } from '@/lib/errors'
import {
  cancelOperationalJobs,
  replayOperationalJobs,
  type OperationalJobFilter,
} from '@/lib/scheduler/run'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

/**
 * POST /api/admin/jobs
 *
 * Manager/admin control over the existing operational outbox:
 *   { action: 'cancel', jobId | dedupeKey, reason? }
 *   { action: 'replay', jobId | dedupeKey }
 *
 * The route only authorizes and validates; cancellation and replay live in the
 * scheduler runtime so every worker follows the same rules. Cancellation stops
 * queued work (a RUNNING job owns its executor); replay re-arms terminal jobs
 * with a fresh attempt budget and relies on each executor's idempotency.
 */
async function requireManager() {
  const ctx = await getAuthContext()
  if (!ctx) return { error: NextResponse.json({ error: 'Not signed in.' }, { status: 401 }) }
  if (!can(ctx, 'VIEW_TEAM_ANALYTICS')) {
    return { error: NextResponse.json({ error: 'Admin access required.' }, { status: 403 }) }
  }
  return { ctx }
}

export async function POST(request: Request) {
  const auth = await requireManager()
  if (auth.error) return auth.error

  let body: { action?: unknown; jobId?: unknown; dedupeKey?: unknown; reason?: unknown }
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 })
  }

  const jobId = typeof body.jobId === 'string' && body.jobId.trim() ? body.jobId : undefined
  const dedupeKey =
    typeof body.dedupeKey === 'string' && body.dedupeKey.trim() ? body.dedupeKey : undefined
  if (!jobId && !dedupeKey) {
    return NextResponse.json({ error: 'Provide jobId or dedupeKey.' }, { status: 400 })
  }

  const filter: OperationalJobFilter = { organizationId: auth.ctx.orgId, jobId, dedupeKey }
  const client = createServiceSupabase()

  try {
    if (body.action === 'replay') {
      const result = await replayOperationalJobs(client, filter)
      return NextResponse.json({ ok: true, ...result })
    }
    if (body.action === 'cancel') {
      const reason =
        typeof body.reason === 'string' && body.reason.trim() ? body.reason.trim() : 'Cancelled by admin'
      const result = await cancelOperationalJobs(client, filter, reason)
      return NextResponse.json({ ok: true, ...result })
    }
    return NextResponse.json({ error: "action must be 'cancel' or 'replay'." }, { status: 400 })
  } catch (error) {
    return safeErrorResponse(error, 500, 'Could not update the job.', 'admin/jobs')
  }
}
