import { requireTeamContext } from '@/lib/operations/page-context'
import { loadTeamWorkspace } from '@/lib/team/load-command-center'
import { TeamCommandCenter } from '@/components/team/team-command-center'

export const dynamic = 'force-dynamic'

/**
 * Team → one consolidated workspace.
 *
 * People, Profiles and Work live here with a shared overview strip, so a manager
 * never has to walk through separate settings pages. Every figure comes from the
 * canonical loaders (`loadTeamWorkspace`); this page only renders.
 */
export default async function TeamPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; rep?: string; profile?: string }>
}) {
  const { tab, rep, profile } = await searchParams
  const ctx = await requireTeamContext()
  const data = await loadTeamWorkspace(ctx)
  const initialTab = tab === 'profiles' || tab === 'work' ? tab : 'people'

  return (
    <TeamCommandCenter
      data={data.center}
      profiles={data.profiles}
      tasks={data.tasks}
      options={data.options}
      overview={data.overview}
      quality={data.quality}
      permissions={data.permissions}
      currentRepId={data.currentRepId}
      templates={data.templates}
      canManageTargets={ctx.auth.isAdmin || ctx.auth.isOwner || ctx.auth.capabilities.has('MANAGE_TEAM_TARGETS')}
      initialTab={initialTab}
      initialRepId={rep ?? null}
      initialProfileId={profile ?? null}
    />
  )
}
