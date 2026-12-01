import { NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { createServerSupabase } from '@/lib/supabase/server'
import { referLead } from '@/lib/lead-referral'
import { safeErrorResponse } from '@/lib/errors'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

/**
 * Bulk "assign profile" — moves each selected lead to a sending profile.
 *
 * This is the action behind the org attention signal "N leads have no profile
 * assignment": the signal links here so the count can actually go down. One
 * business event per lead (`LEAD_REFERRED`), applied item by item, with per-item
 * failures reported instead of a silent partial success.
 */
async function requireLeadManager() {
  const ctx = await getAuthContext()
  if (!ctx) return { error: NextResponse.json({ error: 'Not signed in.' }, { status: 401 }) }
  if (!ctx.isManager && !ctx.isAdmin && !ctx.isOwner) {
    return { error: NextResponse.json({ error: 'Manager access required.' }, { status: 403 }) }
  }
  return { ctx, client: await createServerSupabase() }
}

/** Reps who can send as a profile: owner, assignees, and assignees of its identities. */
async function profileHolders(
  db: Awaited<ReturnType<typeof createServerSupabase>>,
  orgId: string,
  profileId: string,
): Promise<string[] | null> {
  const { data: profile } = await db
    .from('profiles')
    .select('id')
    .eq('id', profileId)
    .eq('organization_id', orgId)
    .maybeSingle()
  if (!profile) return null
  const { data } = await db.rpc<{ rep_id: string }[]>('get_profile_holder_reps', {
    p_org: orgId,
    p_profile_id: profileId,
  })
  return (data ?? []).map((row) => row.rep_id)
}

export async function POST(request: Request) {
  const auth = await requireLeadManager()
  if (auth.error) return auth.error

  const body = (await request.json().catch(() => ({}))) as {
    leadIds?: unknown
    toProfileId?: unknown
    reason?: unknown
  }
  const leadIds = Array.isArray(body.leadIds)
    ? body.leadIds.filter((row): row is string => typeof row === 'string' && row.length > 0)
    : []
  const toProfileId = typeof body.toProfileId === 'string' && body.toProfileId ? body.toProfileId : null
  const reason = typeof body.reason === 'string' ? body.reason.slice(0, 500) : null
  if (leadIds.length === 0) return NextResponse.json({ error: 'leadIds is required.' }, { status: 400 })
  if (leadIds.length > 100) return NextResponse.json({ error: 'A bulk request may contain at most 100 leads.' }, { status: 400 })
  if (!toProfileId) return NextResponse.json({ error: 'Choose a profile to assign.' }, { status: 400 })

  try {
    const holders = await profileHolders(auth.client, auth.ctx.orgId, toProfileId)
    if (!holders || holders.length === 0) {
      return NextResponse.json(
        { error: 'Nobody can send as this profile yet. Assign it to a rep first.' },
        { status: 409 },
      )
    }

    const results: Array<{ leadId: string; ok: boolean; error: string | null }> = []
    for (const leadId of leadIds) {
      const { data: lead } = await auth.client
        .from('leads')
        .select('id, owner_rep_id')
        .eq('id', leadId)
        .eq('organization_id', auth.ctx.orgId)
        .maybeSingle()
      if (!lead) {
        results.push({ leadId, ok: false, error: 'Lead not found.' })
        continue
      }
      // Keep the current owner when they can already send as the profile;
      // otherwise hand it to the first holder.
      const owner = (lead.owner_rep_id as string | null) ?? null
      const toRepId = owner && holders.includes(owner) ? owner : holders[0]
      const result = await referLead({
        client: auth.client,
        orgId: auth.ctx.orgId,
        leadId,
        fromRepId: auth.ctx.repId,
        toRepId,
        toProfileId,
        reason: reason ?? undefined,
        previousOwnerRepId: owner,
      })
      results.push({ leadId, ok: result.success, error: result.success ? null : result.error ?? 'Referral failed.' })
    }

    return NextResponse.json({ results })
  } catch (error) {
    return safeErrorResponse(error, 500, 'Could not assign profiles.', 'leads/bulk-refer')
  }
}
