import { NextResponse } from 'next/server'
import { SupabaseStore } from '@/lib/store/supabase-store'
import { createServiceSupabase, requireCronSecret } from '@/lib/supabase/service'
import { runEvalHarness } from '@/app/api/eval/run/route'
import type { Organization, Rep } from '@/lib/domain/types'
import { safeErrorResponse } from '@/lib/errors'

/**
 * The eval harness is organization-scoped (golden set, rulebook, voice profile)
 * and its model calls must charge a durable organization budget. The previous
 * implementation attributed every run to a synthetic `00000000-…` system org
 * that does not exist, so the golden set was always empty and the run failed
 * closed. It now runs only for a real, configured organization.
 *
 * Disabled by default: with `RELAY_EVAL_ORGANIZATION_ID` unset the route returns
 * `200 {skipped:true}` instead of failing closed. Set it to the org that owns
 * the golden set to enable the off-peak run.
 */
export function configuredEvalOrganizationId(env: NodeJS.ProcessEnv = process.env): string | null {
  const raw = env.RELAY_EVAL_ORGANIZATION_ID?.trim()
  return raw ? raw : null
}

/** Admin-equivalent system rep for the one unattended action. */
function systemRep(organizationId: string): Rep {
  return {
    id: '00000000-0000-0000-0000-000000000001',
    name: 'Scheduled job',
    role: 'admin',
    organizationId,
    createdAt: new Date(0).toISOString(),
    timezone: 'UTC',
  }
}

function systemOrganization(row: {
  id: string
  name: string
  plan: string
  billing_customer_id: string | null
  timezone: string | null
  working_days: number[] | null
  holidays: Array<{ date: string; label?: string }> | null
  created_at: string
  settings?: Record<string, unknown> | null
}): Organization {
  return {
    id: row.id,
    name: row.name,
    plan: row.plan as Organization['plan'],
    billingCustomerId: row.billing_customer_id,
    timezone: row.timezone ?? 'UTC',
    workingDays: Array.isArray(row.working_days) ? row.working_days : [1, 2, 3, 4, 5],
    holidays: Array.isArray(row.holidays) ? row.holidays : [],
    createdAt: row.created_at,
    settings: row.settings ?? {},
  }
}

/**
 * Off-peak scheduled trigger for the eval harness (external cron).
 * Cron always sends GET with `Authorization: Bearer $CRON_SECRET`; there is
 * no rep session on a scheduled invocation, so this runs on the service-role
 * client (bypasses RLS) with a synthetic system rep, admin-equivalent for
 * this one unattended action, rather than the per-rep RLS client
 * /api/eval/run's POST handler uses for a human-triggered run.
 */
export const maxDuration = 120

export async function GET(request: Request) {
  const auth = requireCronSecret(request)
  if (!auth.ok) {
    return NextResponse.json({ error: 'Unauthorized.' }, { status: auth.status })
  }

  const organizationId = configuredEvalOrganizationId()
  if (!organizationId) {
    // Explicit disable: no org attribution, so no run and no spend.
    return NextResponse.json({
      skipped: true,
      reason: 'eval cron disabled: set RELAY_EVAL_ORGANIZATION_ID to the organization that owns the golden set',
    })
  }

  try {
    const client = createServiceSupabase()
    const { data, error } = await client
      .from('organizations')
      .select('id, name, plan, billing_customer_id, timezone, working_days, holidays, created_at, settings')
      .eq('id', organizationId)
      .maybeSingle()
    if (error) throw error
    if (!data) {
      return NextResponse.json(
        { error: `RELAY_EVAL_ORGANIZATION_ID ${organizationId} does not exist` },
        { status: 503 },
      )
    }

    const store = new SupabaseStore(systemRep(organizationId), client, systemOrganization(data))
    // The org id and service client make the runtime's durable budget ledger
    // reachable; without them the harness fails closed on every model call.
    const { run, result } = await runEvalHarness(store, 'scheduled', {
      organizationId,
      budgetClient: client,
    })
    return NextResponse.json({ run, result })
  } catch (err) {
    return safeErrorResponse(err, 500, 'Eval run failed.', 'eval/cron-run')
  }
}
