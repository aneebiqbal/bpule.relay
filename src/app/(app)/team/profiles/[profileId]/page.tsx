import { notFound, redirect } from 'next/navigation'
import { can, getAuthContext } from '@/lib/auth/organization'
import { createServerSupabase } from '@/lib/supabase/server'
import { loadProfileOperatingModel } from '@/lib/profiles/operating-model'
import { loadCoveragePlan } from '@/lib/coverage/load'
import { listSchedulesForProfile } from '@/lib/schedules/load'
import { TeamProfileDetailView } from '@/components/team/team-profile-detail'

export const dynamic = 'force-dynamic'

/**
 * Profile detail — ONE page per person.
 *
 * The route accepts either a canonical person key or one of its channel
 * profiles; the operating model resolves the person and unions every channel.
 */
export default async function TeamProfileDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ profileId: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const ctx = await getAuthContext()
  if (!ctx) redirect('/login')
  if (!ctx.isAdmin && !ctx.isManager) redirect('/dashboard')

  const { profileId } = await params
  const sp = await searchParams
  const rawTab = Array.isArray(sp.tab) ? sp.tab[0] : sp.tab
  const initialTab: 'overview' | 'channels' | 'schedule' | 'knowledge' | 'execution' | 'history' | undefined =
    rawTab === 'channels' || rawTab === 'schedule' || rawTab === 'knowledge' || rawTab === 'execution' || rawTab === 'history'
      ? rawTab
      : undefined

  const supabase = await createServerSupabase()
  const { data: profileRow } = await supabase
    .from('profiles')
    .select('id, person_id')
    .eq('id', profileId)
    .eq('organization_id', ctx.orgId)
    .maybeSingle()

  // Directory keys for identities with no linked profile resolve to the profile
  // when one exists.
  let personKey = profileRow ? (profileRow.person_id ?? profileRow.id) : null
  if (!personKey && profileId.startsWith('identity:')) {
    const { data: identity } = await supabase
      .from('revenue_identities')
      .select('profile_id')
      .eq('id', profileId.slice('identity:'.length))
      .eq('organization_id', ctx.orgId)
      .maybeSingle()
    if (identity?.profile_id) {
      const { data: linked } = await supabase
        .from('profiles')
        .select('id, person_id')
        .eq('id', identity.profile_id)
        .eq('organization_id', ctx.orgId)
        .maybeSingle()
      personKey = linked ? (linked.person_id ?? linked.id) : identity.profile_id
    }
  }
  if (!personKey) notFound()

  const model = await loadProfileOperatingModel(ctx.orgId, personKey)
  if (!model) notFound()

  const { data: repRows } = await supabase
    .from('reps')
    .select('id, name, active')
    .eq('organization_id', ctx.orgId)
    .limit(2000)

  // People, coverage and knowledge writers accept the same capability as the
  // bulk assignment writer (MANAGE_REVENUE_IDENTITIES); only the target editor
  // is gated on MANAGE_TEAM_TARGETS.
  const canManage = ctx.isAdmin || ctx.isOwner || can(ctx, 'MANAGE_REVENUE_IDENTITIES')
  const canManageTargets = can(ctx, 'MANAGE_TEAM_TARGETS')
  const coverage = canManage ? await loadCoveragePlan(ctx.orgId) : null
  const coveragePending: Record<
    string,
    { kind: 'COVER' | 'RESTORE_PRIMARY'; fromRepName: string; toRepName: string; reason: string }
  > = {}
  for (const item of coverage?.requiresApproval ?? []) {
    coveragePending[item.profileId] = {
      kind: item.kind,
      fromRepName: item.fromRepName,
      toRepName: item.toRepName,
      reason: item.reason,
    }
  }
  const activeCoverage = (coverage?.profiles ?? [])
    .filter((profile) => profile.activeCoveringRepId)
    .map((profile) => profile.profileId)

  // Operator schedules are per channel profile. The person may span several.
  const profileIds = [...new Set(model.channels.map((channel) => channel.profileId).filter(Boolean))]
  const scheduleRows = profileIds.length > 0
    ? await Promise.all(profileIds.map((id) => listSchedulesForProfile(supabase, ctx.orgId, id)))
    : []
  const schedules = scheduleRows.flat()
  // A person's channel profiles may not be the same rows the coverage plan
  // grouped by person, so the operator status is keyed by profile id.
  const operatorStatus: Record<
    string,
    {
      current: Array<{ repId: string; repName: string | null; startMinutes: number; endMinutes: number; crossesMidnight: boolean }>
      next: { repId: string; repName: string | null; startMinutes: number; endMinutes: number } | null
      gaps: Array<{ start: string; end: string; minutes: number }>
    }
  > = {}
  for (const profile of coverage?.profiles ?? []) {
    if (!profileIds.includes(profile.profileId)) continue
    operatorStatus[profile.profileId] = {
      current: profile.currentOperators.map((row) => ({
        repId: row.repId,
        repName: row.repName ?? null,
        startMinutes: row.startMinutes,
        endMinutes: row.endMinutes,
        crossesMidnight: row.crossesMidnight,
      })),
      next: profile.nextOperator
        ? {
            repId: profile.nextOperator.repId,
            repName: profile.nextOperator.repName ?? null,
            startMinutes: profile.nextOperator.startMinutes,
            endMinutes: profile.nextOperator.endMinutes,
          }
        : null,
      gaps: profile.coverageGaps.map((gap) => ({
        start: gap.start,
        end: gap.end,
        minutes: gap.minutes,
      })),
    }
  }

  return (
    <TeamProfileDetailView
      model={model}
      canManage={canManage}
      canManageTargets={canManageTargets}
      reps={(repRows ?? []).filter((rep) => rep.active !== false).map((rep) => ({ id: rep.id, name: rep.name }))}
      coveragePending={coveragePending}
      activeCoverage={activeCoverage}
      schedules={schedules}
      operatorStatus={operatorStatus}
      initialTab={initialTab}
    />
  )
}
