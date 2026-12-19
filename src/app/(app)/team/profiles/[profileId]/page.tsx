import { notFound, redirect } from 'next/navigation'
import { can, getAuthContext } from '@/lib/auth/organization'
import { createServerSupabase } from '@/lib/supabase/server'
import { loadProfileOperatingModel } from '@/lib/profiles/operating-model'
import { loadCoveragePlan } from '@/lib/coverage/load'
import { listSchedulesForProfile } from '@/lib/schedules/load'
import { loadChatQueue, type ChatRow } from '@/lib/operations/chat-queue'
import { listManagerFeedback, type ManagerFeedbackItem } from '@/lib/relay/feedback'
import { retrieveCommunicationPreferences, type CommunicationPreference } from '@/lib/relay/learning'
import { loadOutcomeEventCounts } from '@/lib/operations/outcome-events'
import { businessDateRange } from '@/lib/org-clock'
import { loadOperatingPolicy } from '@/lib/org-clock/load'
import { ProfileOperatingCenter } from '@/components/profiles/profile-operating-center'

export const dynamic = 'force-dynamic'

/**
 * Profile detail — ONE operating center per person.
 *
 * The route accepts either a canonical person key or one of its channel
 * profiles; the operating model resolves the person and unions every channel.
 * Conversations, weak-message flags, outcome events and communication
 * preferences are read from their canonical authorities and composed here, so
 * a manager never visits People, Channels, Work Setup and Admin separately.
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
  const initialAnchor: 'overview' | 'channels' | 'schedule' | 'knowledge' | 'execution' | 'history' | undefined =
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

  const identityIds = model.channels.map((channel) => channel.identityId)

  // Conversations: the canonical chat queue, one bounded read per channel.
  const conversationsByIdentity: Record<string, ChatRow[]> = {}
  if (identityIds.length > 0) {
    const queues = await Promise.all(
      identityIds.map(async (identityId) => {
        try {
          const queue = await loadChatQueue(
            supabase,
            { orgId: ctx.orgId, repIds: null, profileId: identityId, view: 'all', managerViews: false, limit: 12 },
          )
          return [identityId, queue.rows] as [string, ChatRow[]]
        } catch {
          return [identityId, []] as [string, ChatRow[]]
        }
      }),
    )
    for (const [identityId, rows] of queues) conversationsByIdentity[identityId] = rows
  }

  // Weak-message flags: the canonical manager queue, filtered to this person's
  // conversations by lead identity.
  let feedback: ManagerFeedbackItem[] = []
  try {
    const items = await listManagerFeedback(supabase, ctx)
    if (items.length > 0 && identityIds.length > 0) {
      const { data: leadRows } = await supabase
        .from('leads')
        .select('id, revenue_identity_id')
        .eq('organization_id', ctx.orgId)
        .in('revenue_identity_id', identityIds)
        .limit(500)
      const leadIds = new Set((leadRows ?? []).map((row) => row.id as string))
      feedback = items.filter((item) => leadIds.has(item.leadId)).slice(0, 20)
    }
  } catch {
    feedback = []
  }

  // Commercial outcome events for the reps who operate this person today.
  let outcomes: { meetings: number; wins: number } | undefined
  try {
    const operatorIds = [
      ...new Set(
        model.channels.flatMap((channel) =>
          [channel.primaryRepId, ...channel.operators.map((seat) => seat.repId)].filter((id): id is string => Boolean(id)),
        ),
      ),
    ]
    const policy = await loadOperatingPolicy(ctx.orgId, supabase)
    const range = businessDateRange(model.businessDate, policy.timezone, policy.dailyResetTime)
    const counts = await loadOutcomeEventCounts(supabase, { orgId: ctx.orgId, repIds: operatorIds, start: range.start, end: range.end })
    outcomes = { meetings: counts.meetings, wins: counts.wins }
  } catch {
    outcomes = undefined
  }

  // Advisory writing preferences scoped to this person.
  let preferences: CommunicationPreference[] = []
  try {
    preferences = await retrieveCommunicationPreferences(supabase, ctx, { profileId: model.personId, limit: 10 })
  } catch {
    preferences = []
  }

  return (
    <ProfileOperatingCenter
      model={model}
      canManage={canManage}
      canManageTargets={canManageTargets}
      reps={(repRows ?? []).filter((rep) => rep.active !== false).map((rep) => ({ id: rep.id, name: rep.name }))}
      coveragePending={coveragePending}
      activeCoverage={activeCoverage}
      schedules={schedules}
      operatorStatus={operatorStatus}
      initialAnchor={initialAnchor}
      autoIntelligence={sp.intelligence === '1'}
      conversationsByIdentity={conversationsByIdentity}
      feedback={feedback}
      outcomes={outcomes}
      preferences={preferences}
    />
  )
}
