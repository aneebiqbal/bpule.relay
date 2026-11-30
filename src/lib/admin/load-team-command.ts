import type { OpsPageContext } from '@/lib/operations/page-context'
import { loadTeamCommandCenter } from '@/lib/team/load-command-center'
import { loadActivityCatalog, CanonicalActivityResolver } from '@/lib/execution/activity-catalog'
import { buildAdminTeamCommand } from './team-command'

/**
 * Load the Admin Team Command Center.
 *
 * Reuses the Team Command Center's batched canonical reads (team day, people
 * directory, coverage, plan progress, accountability) and adds only capacity
 * settings and the activity catalog — the two inputs no other surface merges.
 */
export async function loadAdminTeamCommand(ctx: OpsPageContext) {
  const data = await loadTeamCommandCenter(ctx)

  const [capacityResult, catalog] = await Promise.all([
    ctx.client
      .from('rep_capacity_settings')
      .select('rep_id, available_minutes')
      .eq('organization_id', ctx.auth.orgId)
      .limit(500),
    loadActivityCatalog(ctx.client).catch(() => ({ channels: [], definitions: [], aliases: [] })),
  ])
  if (capacityResult.error) throw capacityResult.error

  const capacityByRep: Record<string, number | null> = {}
  for (const row of (capacityResult.data ?? []) as Array<{ rep_id: string; available_minutes: number | null }>) {
    capacityByRep[row.rep_id] = row.available_minutes
  }
  const resolver = new CanonicalActivityResolver(catalog)
  const effortFor = (lane: { activityType: string; channelId?: string | null }) =>
    resolver.resolveActivityEffort(lane.activityType, lane.channelId ?? undefined)

  return buildAdminTeamCommand({ data, capacityByRep, effortFor })
}