import { createServerSupabase } from '@/lib/supabase/server'
import { NextRequest, NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { COMMERCIAL_CURRENCIES } from '@/lib/revenue/service'

export const dynamic = 'force-dynamic'

export interface RevenueGoal {
  amount: number | null
  currency: string | null
}

/** Read the configured company revenue goal. Any member may read it. */
export async function GET() {
  const ctx = await getAuthContext()
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const goal = await readGoal(ctx.orgId)
  return NextResponse.json({ goal })
}

/**
 * Configure the company revenue goal used by Reports → Business performance.
 * Stored on the existing `organizations.settings` JSONB; no new table, no new
 * authority. Admin/owner only.
 */
export async function PATCH(req: NextRequest) {
  const ctx = await getAuthContext()
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!ctx.isAdmin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  const body = await req.json().catch(() => null)
  if (!body || typeof body !== 'object') {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 })
  }

  const rawAmount = (body as Record<string, unknown>).amount
  const rawCurrency = (body as Record<string, unknown>).currency
  let amount: number | null = null
  if (rawAmount !== null && rawAmount !== undefined && rawAmount !== '') {
    const parsed = Number(rawAmount)
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1_000_000_000) {
      return NextResponse.json({ error: 'Goal must be a number between 0 and 1,000,000,000.' }, { status: 400 })
    }
    amount = Math.round(parsed * 100) / 100
  }
  const currency =
    typeof rawCurrency === 'string' && (COMMERCIAL_CURRENCIES as readonly string[]).includes(rawCurrency.toUpperCase())
      ? rawCurrency.toUpperCase()
      : null
  if (amount !== null && !currency) {
    return NextResponse.json({ error: 'Choose a currency for the goal.' }, { status: 400 })
  }

  const supabase = await createServerSupabase()
  const { data: orgRow } = await supabase.from('organizations').select('settings').eq('id', ctx.orgId).maybeSingle()
  const settings = ((orgRow?.settings as Record<string, unknown>) ?? {}) as Record<string, unknown>
  const next = { ...settings, revenueGoalAmount: amount, revenueGoalCurrency: currency }
  const { error } = await supabase.from('organizations').update({ settings: next }).eq('id', ctx.orgId)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  return NextResponse.json({ ok: true, goal: { amount, currency } })
}

async function readGoal(orgId: string): Promise<RevenueGoal> {
  const supabase = await createServerSupabase()
  const { data } = await supabase.from('organizations').select('settings').eq('id', orgId).maybeSingle()
  const settings = ((data?.settings as Record<string, unknown>) ?? {}) as Record<string, unknown>
  const raw = settings.revenueGoalAmount
  const amount = raw === null || raw === undefined || raw === '' ? null : Number(raw)
  return {
    amount: Number.isFinite(amount) && (amount as number) >= 0 ? Math.round((amount as number) * 100) / 100 : null,
    currency: typeof settings.revenueGoalCurrency === 'string' ? settings.revenueGoalCurrency : null,
  }
}
