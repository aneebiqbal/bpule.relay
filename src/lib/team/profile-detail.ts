import { createServerSupabase } from '@/lib/supabase/server'
import { currentInstant, orgDate } from '@/lib/org-clock'
import { loadOperatingPolicy } from '@/lib/org-clock/load'
import { collapseProfileChain, loadIdentityChains } from '@/lib/profiles/chain'

export interface TeamProfileDetail {
  profileId: string
  profileName: string
  channels: string[]
  identityIds: string[]
  assignedReps: string[]
  assignedRepIds: string[]
  targetCount: number
  completedCount: number
  remaining: number
  status: string | null
  targets: Array<{ activityType: string; targetCount: number; completedCount: number; status: string | null }>
  businessDate: string
  coverage: { primaryRepId: string | null; backups: Array<{ repId: string; priority: number }> }
  /** Access confirmation for the coverage chain — the gate AUTO_COVER will require. */
  readiness: Array<{ repId: string; name: string; ready: boolean }>
}

/** One operational detail surface for a sending profile. */
export async function loadTeamProfileDetail(
  orgId: string,
  profileId: string,
): Promise<TeamProfileDetail | null> {
  const supabase = await createServerSupabase()
  const policy = await loadOperatingPolicy(orgId)
  const businessDate = orgDate(currentInstant(), policy.timezone, policy.dailyResetTime)

  const { data: profile } = await supabase
    .from('profiles')
    .select('id, display_name, full_name, label, person_id')
    .eq('id', profileId)
    .eq('organization_id', orgId)
    .maybeSingle()
  if (!profile) return null

  // One person, many channels: the canonical profile plus every profile that
  // points at it. All of their channel identities render on this one page.
  const { data: personProfiles } = await supabase
    .from('profiles')
    .select('id')
    .eq('organization_id', orgId)
    .or(`id.eq.${profileId},person_id.eq.${profileId}`)
    .limit(50)
  const personProfileIds = (personProfiles ?? []).map((row) => row.id as string)

  const { data: identities } = await supabase
    .from('revenue_identities')
    .select('id, channel')
    .eq('organization_id', orgId)
    .in('profile_id', personProfileIds.length > 0 ? personProfileIds : [profileId])
    .limit(50)
  const identityIds = (identities ?? []).map((identity) => identity.id)

  const [assignmentRes, targetRes, accountabilityRes, readinessRes] = await Promise.all([
    identityIds.length > 0
      ? supabase.from('identity_assignments').select('rep_id').eq('organization_id', orgId).in('revenue_identity_id', identityIds).limit(200)
      : Promise.resolve({ data: [] as Array<{ rep_id: string }> }),
    identityIds.length > 0
      ? supabase.from('daily_target_plans').select('revenue_identity_id, activity_type, target_count, targetable').eq('organization_id', orgId).in('revenue_identity_id', identityIds).eq('active', true).limit(200)
      : Promise.resolve({ data: [] as Array<{ revenue_identity_id: string; activity_type: string; target_count: number }> }),
    identityIds.length > 0
      ? supabase.from('daily_accountability').select('revenue_identity_id, activity_type, completed_count, status').eq('organization_id', orgId).in('revenue_identity_id', identityIds).eq('target_date', businessDate).limit(200)
      : Promise.resolve({ data: [] as Array<{ revenue_identity_id: string; activity_type: string; completed_count: number; status: string | null }> }),
    supabase
      .from('profile_readiness')
      .select('rep_id, profile_id')
      .eq('organization_id', orgId)
      .in('profile_id', personProfileIds.length > 0 ? personProfileIds : [profileId])
      .limit(200),
  ])

  const chains = await loadIdentityChains(supabase, orgId, identityIds)
  const collapsed = collapseProfileChain(
    profileId,
    Array.from(chains.values()),
  )

  const repIds = [...new Set((assignmentRes.data ?? []).map((assignment) => assignment.rep_id))]
  const chainRepIds = [
    ...(collapsed.primaryRepId ? [collapsed.primaryRepId] : []),
    ...collapsed.backups.map((seat) => seat.repId),
  ]
  const nameLookupIds = [...new Set([...repIds, ...chainRepIds])]
  const { data: repRows } = nameLookupIds.length > 0
    ? await supabase.from('reps').select('id, name').eq('organization_id', orgId).in('id', nameLookupIds).limit(200)
    : { data: [] as Array<{ id: string; name: string }> }
  const repNameById = new Map((repRows ?? []).map((rep) => [rep.id, rep.name]))

  const completedByLane = new Map<string, number>()
  const statusByLane = new Map<string, string | null>()
  for (const row of accountabilityRes.data ?? []) {
    const key = `${row.revenue_identity_id}:${row.activity_type}`
    completedByLane.set(key, (completedByLane.get(key) ?? 0) + (row.completed_count ?? 0))
    if (!statusByLane.has(key)) statusByLane.set(key, row.status ?? null)
  }

  const targets = (targetRes.data ?? []).map((target) => {
    const key = `${target.revenue_identity_id}:${target.activity_type}`
    return {
      activityType: target.activity_type,
      targetCount: target.target_count,
      completedCount: completedByLane.get(key) ?? 0,
      status: statusByLane.get(key) ?? null,
    }
  })

  const statusRank: Record<string, number> = { missed: 3, at_risk: 2, completed: 1, on_track: 0 }
  let status: string | null = null
  let rank = -1
  for (const target of targets) {
    const targetRank = statusRank[target.status ?? ''] ?? -1
    if (targetRank > rank) {
      rank = targetRank
      status = target.status
    }
  }

  const targetCount = targets.reduce((sum, target) => sum + target.targetCount, 0)
  const completedCount = targets.reduce((sum, target) => sum + target.completedCount, 0)

  return {
    profileId,
    profileName: profile.display_name ?? profile.full_name ?? profile.label ?? 'Unnamed',
    channels: [...new Set((identities ?? []).map((identity) => identity.channel))].sort(),
    identityIds,
    assignedReps: repIds.map((id) => repNameById.get(id) ?? 'Unknown'),
    assignedRepIds: repIds,
    coverage: {
      // Person-level summary: the collapsed chain across every channel.
      primaryRepId: collapsed.primaryRepId,
      backups: collapsed.backups.map((seat) => ({ repId: seat.repId, priority: seat.priority })),
    },
    targetCount,
    completedCount,
    remaining: Math.max(0, targetCount - completedCount),
    status,
    targets,
    businessDate,
    readiness: chainRepIds.map((repId) => ({
      repId,
      name: repNameById.get(repId) ?? 'Unknown',
      ready: (readinessRes.data ?? []).some((row) => row.rep_id === repId),
    })),
  }
}
