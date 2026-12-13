import { NextResponse } from 'next/server'
import { createServiceSupabase, requireCronSecret } from '@/lib/supabase/service'
import { recoverConversationState, rollbackConversationState } from '@/lib/conversations/state-recovery'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

const DEFAULT_LIMIT = 500

/**
 * Conversation-state recovery cron.
 *
 * Dry-run by default: it reports the leads whose conversation state is missing
 * or stale and the exact change it would make, and writes nothing. Writing
 * requires the cron secret AND an explicit `apply=1`, so an owner approval is a
 * deliberate act. Bounded per run and idempotent, so it is safe to schedule.
 *
 *   GET /api/cron/conversation-state-recovery                 # dry-run
 *   GET /api/cron/conversation-state-recovery?apply=1          # bounded write
 *   GET /api/cron/conversation-state-recovery?apply=1&leadIds=a,b,c
 */
export async function GET(request: Request) {
  const auth = requireCronSecret(request)
  if (!auth.ok) {
    return NextResponse.json({ error: 'Unauthorized.' }, { status: auth.status })
  }

  const supabase = createServiceSupabase()
  const url = new URL(request.url)
  const apply = url.searchParams.get('apply') === '1'
  const rollback = url.searchParams.get('rollback') === '1'
  const limitRaw = Number(url.searchParams.get('limit') ?? '')
  const limit = Number.isInteger(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, 2000) : DEFAULT_LIMIT
  const leadIdsParam = url.searchParams.get('leadIds') ?? ''
  const leadIds = leadIdsParam.split(',').map((value) => value.trim()).filter(Boolean).slice(0, 2000)

  try {
    const { data: orgs, error: orgsError } = await supabase.from('organizations').select('id').limit(50)
    if (orgsError) return NextResponse.json({ ok: false, error: orgsError.message }, { status: 500 })

    const results = []
    for (const org of (orgs ?? []) as Array<{ id: string }>) {
      if (rollback) {
        const rolledBack = await rollbackConversationState(supabase as never, org.id)
        results.push({ organizationId: org.id, rolledBack: rolledBack.restored })
        continue
      }
      const result = await recoverConversationState(supabase as never, org.id, {
        apply,
        limit,
        ...(leadIds.length > 0 ? { leadIds } : {}),
      })
      results.push({
        organizationId: org.id,
        scanned: {
          leads: result.scanned.scannedLeads,
          messages: result.scanned.scannedMessages,
          states: result.scanned.scannedStates,
          counts: result.scanned.counts,
        },
        affected: result.scanned.findings.length,
        written: result.written.length,
        skippedTerminal: result.skippedTerminal.length,
        sample: result.scanned.findings.slice(0, 25).map((finding) => ({
          leadId: finding.leadId,
          ownerRepId: finding.ownerRepId,
          status: finding.status,
          issues: finding.issues,
          outbound: finding.outboundCount,
          inbound: finding.inboundCount,
          lastOutboundAt: finding.lastOutboundAt,
          lastInboundAt: finding.lastInboundAt,
          proposedStage: finding.proposed.stage,
        })),
        findings: apply ? undefined : result.scanned.findings,
      })
    }
    return NextResponse.json({ ok: true, apply, organizations: results })
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : 'recovery failed' }, { status: 500 })
  }
}
