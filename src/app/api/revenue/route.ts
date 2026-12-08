import { NextResponse } from 'next/server'
import { getAuthContext, type AuthContext } from '@/lib/auth/organization'
import { createServerSupabase } from '@/lib/supabase/server'
import {
  listOutcomes,
  listWonLeads,
  recordOutcome,
  revenueErrorStatus,
  revenueSummary,
} from '@/lib/revenue/service'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

const MAX_DAYS = 365

/** Manager/admin/owner, matching the executive brief guard. */
function canManage(auth: AuthContext | null): boolean {
  return Boolean(auth?.isOwner || auth?.isAdmin || auth?.isManager)
}

/** `?days=` is clamped so a bad param cannot request an unbounded read. */
function parseDays(raw: string | null): number {
  const n = Number.parseInt(raw ?? '', 10)
  if (!Number.isFinite(n) || n <= 0) return 90
  return Math.min(MAX_DAYS, n)
}

/**
 * Commercial outcomes: summary + recorded outcomes + won leads still missing a
 * recorded value. Deterministic; no model calls.
 */
export async function GET(request: Request) {
  const auth = await getAuthContext().catch(() => null)
  if (!auth) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  if (!canManage(auth)) return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })

  const days = parseDays(new URL(request.url).searchParams.get('days'))
  try {
    const client = await createServerSupabase()
    const outcomes = await listOutcomes(client, auth.orgId)
    const [summary, wonLeads] = await Promise.all([
      revenueSummary(client, auth.orgId, days),
      listWonLeads(client, auth.orgId, new Set(outcomes.map((outcome) => outcome.leadId).filter((id): id is string => Boolean(id)))),
    ])
    return NextResponse.json({ summary, outcomes, wonLeads })
  } catch (err) {
    console.error('[revenue] read failed', err)
    return NextResponse.json({ error: 'Commercial outcomes could not load.' }, { status: 500 })
  }
}

/** Record (or update) the agreed value of a won lead. */
export async function POST(request: Request) {
  const auth = await getAuthContext().catch(() => null)
  if (!auth) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  if (!canManage(auth)) return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })

  let body: Record<string, unknown>
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 })
  }
  if (!body || typeof body.leadId !== 'string' || body.leadId.trim() === '') {
    return NextResponse.json({ error: 'leadId is required.' }, { status: 400 })
  }

  try {
    const client = await createServerSupabase()
    const outcome = await recordOutcome(client, { orgId: auth.orgId, repId: auth.repId }, {
      leadId: body.leadId,
      contractValue: body.contractValue as number,
      currency: body.currency as string | null,
      role: body.role as string | null,
      note: body.note as string | null,
      ownerRepId: body.ownerRepId as string | null,
      source: body.source as string | null,
    })
    return NextResponse.json({ outcome })
  } catch (err) {
    const status = revenueErrorStatus(err)
    console.error('[revenue] record failed', err)
    return NextResponse.json({ error: 'Commercial outcome could not be recorded.' }, { status })
  }
}
