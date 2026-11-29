import { redirect } from 'next/navigation'
import { getAuthContext } from '@/lib/auth/organization'
import { createServerSupabase } from '@/lib/supabase/server'
import { loadTeamDay } from '@/lib/rep-day/team'
import { loadTeamProfileDirectory, type TeamProfileDirectoryRow } from '@/lib/team/profiles'
import { PersonProfilesWorkspace } from '@/components/team/person-profiles-workspace'

export const dynamic = 'force-dynamic'

/**
 * Team → Profiles: the admin profile control surface.
 *
 * One card per person; each distinct account/channel is a child with its own
 * identity, operators, targets and actions. `loadTeamDay` scopes the caller and
 * `loadTeamProfileDirectory` supplies every profile, assigned or not.
 */
export default async function TeamProfilesPage({
  searchParams,
}: {
  searchParams: Promise<{ archived?: string }>
}) {
  const { archived } = await searchParams
  const ctx = await getAuthContext()
  if (!ctx) redirect('/login')
  if (!ctx.isAdmin && !ctx.isManager) redirect('/dashboard')

  let profiles: TeamProfileDirectoryRow[] = []
  let businessDate = ''
  let reps: Array<{ id: string; name: string; profiles: string[] }> = []
  let loadError = false
  try {
    const supabase = await createServerSupabase()
    const [directory, team, repRows] = await Promise.all([
      loadTeamProfileDirectory(ctx.orgId, { includeArchived: archived === '1' }),
      loadTeamDay(),
      supabase.from('reps').select('id, name').eq('organization_id', ctx.orgId).limit(2000),
    ])
    businessDate = directory.businessDate
    const allowed = new Set(team.reps.map((rep) => rep.repId))
    profiles = ctx.isAdmin || ctx.isOwner
      ? directory.rows
      : directory.rows.filter(
          (row) => row.assignmentCount === 0 || row.assignedRepIds.some((id) => allowed.has(id)),
        )
    reps = (repRows.data ?? []).map((rep) => ({
      id: rep.id,
      name: rep.name,
      profiles: profiles
        .filter((row) => row.assignedRepIds.includes(rep.id))
        .map((row) =>
          row.channels.length > 0 ? `${row.profileName} · ${row.channels.join(' · ')}` : row.profileName,
        ),
    }))
  } catch {
    // A profile-load failure must not take the page down.
    loadError = true
  }

  return (
    <PersonProfilesWorkspace
      profiles={profiles}
      businessDate={businessDate}
      error={loadError}
      reps={reps}
      canManageIdentities={ctx.isAdmin || ctx.isOwner || ctx.capabilities.has('MANAGE_REVENUE_IDENTITIES')}
    />
  )
}
