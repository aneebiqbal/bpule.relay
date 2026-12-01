import { NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { createServerSupabase } from '@/lib/supabase/server'
import { ACTIVITY_EVENT_TYPES, EXECUTION_EVENT_TYPES } from '@/lib/analytics/aggregates'
import { businessDateRange } from '@/lib/org-clock'
import { loadOperatingPolicy } from '@/lib/org-clock/load'
import { safeErrorResponse } from '@/lib/errors'
import type { HistoryMode } from '@/lib/admin/team-history'

export const dynamic = 'force-dynamic'

/**
 * Drill-down for one heatmap cell: the canonical activity events a rep
 * executed on one business day. Used by the admin team-history heatmap.
 */
export async function GET(request: Request) {
  const ctx = await getAuthContext()
  if (!ctx) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  if (!ctx.isAdmin && !ctx.isOwner && !ctx.isManager) {
    return NextResponse.json({ error: 'Admin access required.' }, { status: 403 })
  }

  const url = new URL(request.url)
  const repId = url.searchParams.get('repId') ?? ''
  const date = url.searchParams.get('date') ?? ''
  const mode: HistoryMode = url.searchParams.get('mode') === 'activity' ? 'activity' : 'execution'
  if (!repId || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return NextResponse.json({ error: 'repId and date (YYYY-MM-DD) are required.' }, { status: 400 })
  }

  const client = await createServerSupabase()
  const policy = await loadOperatingPolicy(ctx.orgId, client).catch(() => null)
  const range = businessDateRange(date, policy?.timezone ?? 'UTC', policy?.dailyResetTime ?? '00:00')

  try {
    const { data: events, error } = await client
      .from('action_events')
      .select('id, action_type, execution_status, channel, lead_id, job_id, occurred_at')
      .eq('organization_id', ctx.orgId)
      .eq('actor_id', repId)
      .gte('occurred_at', range.start)
      .lt('occurred_at', range.end)
      .neq('execution_status', 'failed')
      .in('action_type', mode === 'execution' ? EXECUTION_EVENT_TYPES : ACTIVITY_EVENT_TYPES)
      .order('occurred_at', { ascending: false })
      .limit(100)
    if (error) return safeErrorResponse(error, 500, 'Could not load events.', 'admin/team-history/events')

    const leadIds = [...new Set((events ?? []).map((row) => row.lead_id).filter(Boolean))] as string[]
    const { data: leads } = leadIds.length
      ? await client.from('leads').select('id, company, contact_name').in('id', leadIds).limit(100)
      : { data: [] as Array<{ id: string; company: string | null; contact_name: string | null }> }
    const leadById = new Map((leads ?? []).map((row) => [row.id as string, row]))

    return NextResponse.json({
      date,
      repId,
      events: (events ?? []).map((row) => ({
        id: row.id,
        actionType: row.action_type,
        executionStatus: row.execution_status,
        channel: row.channel,
        occurredAt: row.occurred_at,
        lead: row.lead_id ? (leadById.get(row.lead_id as string) ?? null) : null,
      })),
    })
  } catch (error) {
    return safeErrorResponse(error, 500, 'Could not load events.', 'admin/team-history/events')
  }
}
