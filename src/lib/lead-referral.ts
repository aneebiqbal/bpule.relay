/**
 * Lead Referral API — refer a lead to another rep/profile without duplication.
 */


interface ReferralParams {
  orgId: string
  leadId: string
  fromRepId: string
  toRepId: string
  toProfileId?: string
  reason?: string
  /** Owner before the change; told informationally when someone else moved the lead. */
  previousOwnerRepId?: string | null
  /** Request-scoped RLS client; service access must be passed explicitly. */
  client?: import('@/lib/db/types').DbClient
}

interface ReferralResult {
  success: boolean
  error?: string
  actionEventId?: string
}

/**
 * Refer a lead to another rep/profile.
 * Preserves the same lead ID. Records in Action Ledger. Updates lead assignment.
 */
export async function referLead(params: ReferralParams): Promise<ReferralResult> {
  const { createServerSupabase } = await import('@/lib/supabase/server')
  const supabase = params.client ?? (await createServerSupabase())

  // 1. Update lead assignment
  const { data: updated, error: updateError } = await supabase
    .from('leads')
    .update({
      owner_rep_id: params.toRepId,
      sender_profile_id: params.toProfileId || null,
      referred_by_rep_id: params.fromRepId,
      referred_to_rep_id: params.toRepId,
      referred_by_profile_id: params.toProfileId || null,
      referral_reason: params.reason || null,
      referral_at: new Date().toISOString(),
      status: 'new',  // reset status for receiving rep
    })
    .eq('id', params.leadId)
    .eq('organization_id', params.orgId)
    .select('contact_name')
    .maybeSingle()

  if (updateError) {
    return { success: false, error: updateError.message }
  }

  // 2. Emit action event
  const { emitAction } = await import('@/lib/action-ledger')
  const actionEventId = await emitAction({
    orgId: params.orgId,
    actionType: 'LEAD_REFERRED',
    actorType: 'rep',
    actorId: params.fromRepId,
    senderProfileId: params.toProfileId || null,
    leadId: params.leadId,
    referredToRepId: params.toRepId,
    referredToProfileId: params.toProfileId || null,
    referralReason: params.reason || null,
    metadata: {
      fromRepId: params.fromRepId,
      toRepId: params.toRepId,
    },
    idempotencyKey: `lead_referred:${params.leadId}:${params.toRepId ?? params.toProfileId ?? 'none'}`,
  })

  // 3. Notify the new owner (and the previous one, informationally). Keyed
  // by lead + new owner like the ledger's idempotency key, so a replayed
  // referral is silent.
  const { notifyForEvent } = await import('@/lib/notifications/deliver')
  await notifyForEvent(supabase, params.orgId, {
    kind: 'LEAD_REASSIGNED',
    leadId: params.leadId,
    newOwnerRepId: params.toRepId,
    previousOwnerRepId: params.previousOwnerRepId ?? null,
    actorRepId: params.fromRepId,
    actorName: null,
    person: (updated as { contact_name?: string | null } | null)?.contact_name || 'A lead',
  }).catch(() => 'failed')

  return { success: true, actionEventId: actionEventId || undefined }
}

/**
 * Get recommended profiles for a lead (for referral picker).
 */
export async function getReferralRecommendations(
  orgId: string,
  leadId: string,
  currentProfileId?: string,
  client?: import('@/lib/db/types').DbClient,
): Promise<Array<{ profileId: string; identityName: string; matchScore: number; reason: string }>> {
  const { createServerSupabase } = await import('@/lib/supabase/server')
  const supabase = client ?? (await createServerSupabase())

  const { data: lead } = await supabase
    .from('leads')
    .select('canonical_intelligence, sender_profile_id, title_raw, company, contact_title')
    .eq('id', leadId)
    .eq('organization_id', orgId)
    .single()

  if (!lead) return []

  // `profiles` carries the structured knowledge; `identity_name` lives on
  // `revenue_identities`. The previous select asked `profiles` for columns it
  // does not have (identity_name, skills, expertise, allowed_first_person_claims)
  // and filtered on a `status` column that does not exist, so the referral
  // picker threw and the route returned 500.
  const { data: profileRows } = await supabase
    .from('profiles')
    .select('id, display_name, full_name, label, primary_skills, secondary_skills, technologies, specialties, industries, archived_at')
    .eq('organization_id', orgId)
    .is('archived_at', null)

  if (!profileRows || profileRows.length === 0) return []

  const { data: identityRows } = await supabase
    .from('revenue_identities')
    .select('profile_id, identity_name')
    .eq('organization_id', orgId)
    .eq('status', 'active')
    .in(
      'profile_id',
      (profileRows as Array<{ id: string }>).map((row) => row.id),
    )
    .limit(500)
  const identityNameByProfile = new Map(
    ((identityRows ?? []) as Array<{ profile_id: string | null; identity_name: string }>)
      .filter((row) => row.profile_id)
      .map((row) => [row.profile_id as string, row.identity_name as string]),
  )

  const profiles = (profileRows as Array<Record<string, unknown>>).map((row) => {
    const id = row.id as string
    return {
      profileId: id,
      identityName:
        identityNameByProfile.get(id)
        ?? (row.display_name as string)
        ?? (row.full_name as string)
        ?? (row.label as string)
        ?? 'Profile',
      skills: [...(row.primary_skills as string[] | null) ?? [], ...(row.secondary_skills as string[] | null) ?? []],
      technologies: (row.technologies as string[] | null) ?? [],
      expertise: (row.specialties as string[] | null) ?? [],
      industries: (row.industries as string[] | null) ?? [],
      allowedClaims: [],
    }
  })

  const v3Packet = (lead.canonical_intelligence as Record<string, unknown>)?.v3DecisionPacket as Record<string, unknown> | undefined
  const capabilities = extractCapabilitiesFromV3(v3Packet)

  if (capabilities.length === 0) return []

  // Rank profiles
  const { rankProfilesForOpportunity } = await import('@/lib/profile-match')
  const ranked = rankProfilesForOpportunity(
    {
      opportunityCapabilities: capabilities,
      opportunityIndustries: [],
      opportunityType: 'lead',
      leadId,
      roleHint: (lead.title_raw as string | null) ?? (lead.contact_title as string | null),
      sourceText: `${(lead.title_raw as string | null) ?? ''}\n${(lead.company as string | null) ?? ''}\n${capabilities.join('\n')}`,
    },
    profiles,
  )

  return ranked
    .filter(r => r.profileId !== currentProfileId && r.matchScore > 10)
    .slice(0, 5)
    .map(r => ({
      profileId: r.profileId,
      identityName: r.identityName,
      matchScore: r.matchScore,
      reason: r.reason,
    }))
}

function extractCapabilitiesFromV3(v3Packet: Record<string, unknown> | undefined): string[] {
  if (!v3Packet) return []
  const episodes = (v3Packet.episodes as Array<Record<string, unknown>>) || []
  const caps: Set<string> = new Set()
  for (const ep of episodes) {
    const reqCaps = ep.requestedCapabilities as string[] || []
    reqCaps.forEach(c => caps.add(c))
  }
  return [...caps]
}
