import { NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { createServerSupabase } from '@/lib/supabase/server'
import { loadRepDayDetail } from '@/lib/rep-day/team'
import { getRepDailySummary, getAccountabilityLedger } from '@/lib/execution/accountability'
import { loadCanonicalProfileAssignments } from '@/lib/profiles/canonical'
import { loadTimeline } from '@/lib/operations/activity'
import { rangeWindow } from '@/lib/operations/filters'
import { safeErrorResponse } from '@/lib/errors'
import type { AvailabilityState } from '@/lib/coverage/engine'

export const dynamic = 'force-dynamic'

/**
 * One aggregate for the admin rep command drawer.
 *
 * Every section is an existing canonical authority: Rep Day for today's state
 * and targets, the accountability summary for credited work, the assignment
 * ledger for seats, the action/task/note timeline for evidence, and the audit
 * tables for history. Nothing is derived twice.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ repId: string }> },
) {
  const ctx = await getAuthContext()
  if (!ctx) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  if (!ctx.isAdmin && !ctx.isOwner) return NextResponse.json({ error: 'Admin only.' }, { status: 403 })

  const { repId } = await params
  const client = await createServerSupabase()

  try {
    let detail: Awaited<ReturnType<typeof loadRepDayDetail>>
    try {
      detail = await loadRepDayDetail(repId)
    } catch (error) {
      const message = error instanceof Error ? error.message : ''
      if (message === 'Forbidden') return NextResponse.json({ error: 'Not found.' }, { status: 404 })
      if (message === 'Not found') return NextResponse.json({ error: 'Not found.' }, { status: 404 })
      throw error
    }
    const window = rangeWindow('today')
    const [daily, ledger, canonical, capacityRows, timeline, auditRows, coverageRows, availabilityRows] = await Promise.all([
      getRepDailySummary(client, { orgId: ctx.orgId, repId, businessDate: detail.businessDate }),
      getAccountabilityLedger(client, { orgId: ctx.orgId, businessDate: detail.businessDate }).catch(() => null),
      loadCanonicalProfileAssignments(ctx.orgId, { client }).catch(() => null),
      client
        .from('rep_capacity_settings')
        .select('rep_id, available_minutes')
        .eq('organization_id', ctx.orgId)
        .eq('rep_id', repId)
        .maybeSingle(),
      loadTimeline(client, {
        orgId: ctx.orgId,
        repIds: [repId],
        start: window.start,
        end: window.end,
        limit: 100,
      }).catch(() => []),
      client
        .from('accountability_audit_log')
        .select('id, rep_id, actor_id, revenue_identity_id, event_type, detail, created_at')
        .eq('organization_id', ctx.orgId)
        .or(`rep_id.eq.${repId},actor_id.eq.${repId}`)
        .order('created_at', { ascending: false })
        .limit(100),
      client
        .from('coverage_events')
        .select('id, actor_rep_id, event_type, reason, created_at')
        .eq('organization_id', ctx.orgId)
        .or(`actor_rep_id.eq.${repId},primary_rep_id.eq.${repId}`)
        .order('created_at', { ascending: false })
        .limit(100),
      client
        .from('rep_availability')
        .select('state')
        .eq('organization_id', ctx.orgId)
        .eq('rep_id', repId)
        .eq('business_date', detail.businessDate)
        .maybeSingle(),
    ])

    const profilesForRep = (canonical?.profiles ?? []).filter(
      (profile) =>
        profile.primaryRepId === repId ||
        profile.operators.some((seat) => seat.repId === repId) ||
        profile.backups.some((seat) => seat.repId === repId),
    )
    const plans = (ledger?.rows ?? [])
      .filter((lane) => lane.seats.includes(repId))
      .map((lane) => ({
        planId: lane.planId,
        identityId: lane.identityId,
        identityName: lane.identityName,
        channel: lane.channel,
        activityType: lane.activityType,
        targetCount: lane.targetCount,
        completed: lane.completed,
        allocation: lane.allocations.find((row) => row.repId === repId)?.targetCount ?? null,
        seats: lane.seats.length,
        targetable: lane.targetable,
      }))

    const { data: repRows } = await client
      .from('reps')
      .select('id, name')
      .eq('organization_id', ctx.orgId)
      .in('id', [...new Set([repId, ...(auditRows.data ?? []).map((row) => row.actor_id).filter(Boolean)])])
      .limit(50)
    const nameById = new Map((repRows ?? []).map((row) => [row.id as string, row.name as string]))
    const actor = (value: string | null | undefined) => (value ? nameById.get(value) ?? 'Unknown' : 'System')

    const audit = [
      ...(auditRows.data ?? []).map((row) => ({
        id: row.id,
        at: row.created_at,
        kind: 'assignment' as const,
        actor: actor(row.rep_id),
        action: String(row.event_type ?? 'change'),
        entity: 'identity',
        target: row.revenue_identity_id ? String(row.revenue_identity_id) : null,
        before: null,
        after: row.detail ?? null,
        reason: null,
      })),
      ...(coverageRows.data ?? []).map((row) => ({
        id: row.id,
        at: row.created_at,
        kind: 'coverage' as const,
        actor: actor(row.actor_rep_id),
        action: String(row.event_type ?? 'coverage'),
        entity: 'profile',
        target: null,
        before: null,
        after: row.reason ? String(row.reason) : null,
        reason: row.reason ? String(row.reason) : null,
      })),
    ]
      .sort((a, b) => String(b.at ?? '').localeCompare(String(a.at ?? '')))
      .slice(0, 100)

    return NextResponse.json({
      detail,
      daily,
      profiles: profilesForRep,
      plans,
      capacity: capacityRows.data ?? null,
      availability: (availabilityRows.data?.state as AvailabilityState | null) ?? null,
      timeline,
      audit,
    })
  } catch (error) {
    return safeErrorResponse(error, 500, 'Could not load the rep command panel.', 'admin/team-command/[repId]')
  }
}
