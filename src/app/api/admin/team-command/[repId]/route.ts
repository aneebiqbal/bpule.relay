import { NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { createServerSupabase } from '@/lib/supabase/server'
import { loadRepDayDetail } from '@/lib/rep-day/team'
import { getRepDailySummary, getAccountabilityLedger } from '@/lib/execution/accountability'
import { loadRepCapacity } from '@/lib/execution/capacity-projection'
import { loadCanonicalProfileAssignments } from '@/lib/profiles/canonical'
import { loadTimeline } from '@/lib/operations/activity'
import { businessDateRange } from '@/lib/org-clock'
import { loadOperatingPolicy } from '@/lib/org-clock/load'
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
    const policy = await loadOperatingPolicy(ctx.orgId, client).catch(() => null)
    const window = businessDateRange(detail.businessDate, detail.timezone, policy?.dailyResetTime ?? '00:00')
    const [daily, ledger, canonical, capacityRows, timeline, auditRows, coverageRows, availabilityRows, capacityProjection, leadRows, taskRows] = await Promise.all([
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
      loadRepCapacity(client, { orgId: ctx.orgId, businessDate: detail.businessDate, repId }).catch(() => null),
      client
        .from('leads')
        .select('id, contact_name, company, status, sender_profile_id, revenue_identity_id, created_at, archived')
        .eq('organization_id', ctx.orgId)
        .eq('owner_rep_id', repId)
        .eq('archived', false)
        .order('created_at', { ascending: false })
        .limit(100),
      client
        .from('assigned_tasks')
        .select('id, title, kind, status, priority, due_at, profile_id, lead_id')
        .eq('organization_id', ctx.orgId)
        .eq('assignee_rep_id', repId)
        .in('status', ['OPEN', 'IN_PROGRESS'])
        .order('due_at', { ascending: true })
        .limit(100),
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
      capacityProjection,
      availability: (availabilityRows.data?.state as AvailabilityState | null) ?? null,
      leads: (leadRows.data ?? []).map((row) => ({
        id: row.id,
        contactName: row.contact_name,
        company: row.company,
        status: row.status,
        revenueIdentityId: row.revenue_identity_id,
        createdAt: row.created_at,
      })),
      tasks: (taskRows.data ?? []).map((row) => ({
        id: row.id,
        title: row.title,
        kind: row.kind,
        status: row.status,
        priority: row.priority,
        dueAt: row.due_at,
        profileId: row.profile_id,
        leadId: row.lead_id,
        followUp: row.kind === 'FOLLOW_UP',
      })),
      timeline,
      audit,
    })
  } catch (error) {
    return safeErrorResponse(error, 500, 'Could not load the rep command panel.', 'admin/team-command/[repId]')
  }
}
