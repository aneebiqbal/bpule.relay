import { createServerSupabase } from '@/lib/supabase/server'
import { requireAdminOpsContext, assignableReps } from '@/lib/operations/page-context'
import { can } from '@/lib/auth/organization'
import { loadAdminTeamCommand } from '@/lib/admin/load-team-command'
import { AdminTeamCommand } from '@/components/admin/team-command-center'

export const dynamic = 'force-dynamic'

/**
 * Admin → Team Command Center.
 *
 * One high-density table for every rep: ownership, credited progress, capacity,
 * blockers and drill-downs. Clicking a rep opens the command drawer; selecting
 * rows enables bulk assignment. All numbers come from the canonical contracts
 * the rest of the product uses.
 */
export default async function AdminCommandCenterPage() {
  const ctx = await requireAdminOpsContext()
  const [data, reps, profileRows, identityRows] = await Promise.all([
    loadAdminTeamCommand(ctx),
    assignableReps(ctx),
    createServerSupabase().then((client) =>
      client
        .from('profiles')
        .select('id, display_name, full_name, label')
        .eq('organization_id', ctx.auth.orgId)
        .limit(500),
    ),
    createServerSupabase().then((client) =>
      client
        .from('revenue_identities')
        .select('id, identity_name, channel, profile_id')
        .eq('organization_id', ctx.auth.orgId)
        .eq('status', 'active')
        .limit(500),
    ),
  ])

  const profiles = (profileRows.data ?? [])
    .map((row) => ({
      id: row.id as string,
      name: (row.display_name ?? row.full_name ?? row.label ?? 'Unnamed profile') as string,
    }))
    .sort((a, b) => a.name.localeCompare(b.name))

  const identities = (identityRows.data ?? []).map((row) => ({
    id: row.id as string,
    profileId: (row.profile_id as string | null) ?? '',
    channel: row.channel as string,
    name: row.identity_name as string,
  }))

  return (
    <AdminTeamCommand
      data={data}
      reps={reps}
      profiles={profiles}
      identities={identities}
      canManage={ctx.auth.isAdmin || ctx.auth.isOwner || can(ctx.auth, 'MANAGE_REVENUE_IDENTITIES')}
      canManageTargets={can(ctx.auth, 'MANAGE_TEAM_TARGETS')}
    />
  )
}
