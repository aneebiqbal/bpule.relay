import { NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { createServerSupabase } from '@/lib/supabase/server'
import {
  dailyPlan,
  listOverdueWork,
  listUnassignedWork,
  workloadSummary,
} from '@/lib/training/workload'

export const dynamic = 'force-dynamic'

/**
 * GET /api/team/training/workload — manager workload, overdue work, ownership
 * gaps and the per-rep daily plan. One deterministic read model for the team
 * training surface.
 */
export async function GET() {
  const auth = await getAuthContext()
  if (!auth) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  if (!(auth.isManager || auth.isAdmin || auth.isOwner)) {
    return NextResponse.json({ error: 'Forbidden.' }, { status: 403 })
  }
  const client = await createServerSupabase()
  const [workload, overdue, unassigned, plans] = await Promise.all([
    workloadSummary(client, auth.orgId),
    listOverdueWork(client, auth.orgId),
    listUnassignedWork(client, auth.orgId),
    dailyPlan(client, auth.orgId),
  ])
  return NextResponse.json({ workload, overdue, unassigned, plans })
}
