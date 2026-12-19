import { Suspense } from 'react'
import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth/current'
import { getAuthContext, type AuthContext } from '@/lib/auth/organization'
import { createScoutStore } from '@/lib/store'
import { loadRelayTodayActions } from '@/lib/relay/today-actions'
import { loadUnifiedTasks, listAssignableReps, canActorAssignTasks } from '@/lib/tasks/load-unified-tasks'
import { listTaskTemplates } from '@/lib/tasks/assignment'
import { TaskWorkspaceView } from '@/components/tasks/task-workspace-view'
import { getPeopleDirectory } from '@/lib/operations/page-context'
import { loadOperatingPolicy } from '@/lib/org-clock/load'

export const dynamic = 'force-dynamic'

export default async function TasksPage() {
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  const auth = await getAuthContext()
  if (!auth) redirect('/login')

  const showAssignee = auth.isManager || auth.isAdmin || auth.isOwner
  const canAssign = await canActorAssignTasks(auth)
  const [derivedActions, reps, directory, composerOptions, transferTargets, templates] = await Promise.all([
    loadRelayTodayActions(),
    listAssignableReps(auth),
    showAssignee ? getPeopleDirectory().catch(() => null) : Promise.resolve(null),
    canAssign ? loadComposerOptions(auth.orgId).catch(() => null) : Promise.resolve(null),
    // Handoff requests need the org list even when the viewer cannot assign.
    loadTransferTargets(auth.orgId),
    canAssign ? loadTemplates(auth).catch(() => []) : Promise.resolve([]),
  ])

  const tasks = await loadUnifiedTasks({
    auth,
    derivedActions,
    // Managers/admins see team/org assigned; derived is personal queue only.
    forRepId: auth.isAdmin || auth.isOwner || auth.isManager ? undefined : auth.repId,
    includeCompleted: true,
  })
  const policy = await loadOperatingPolicy(user.organization.id)

  return (
    <Suspense fallback={<div className="py-10 text-[13px] text-graphite">Loading tasks…</div>}>
      <TaskWorkspaceView
        tasks={tasks}
        canAssign={canAssign}
        showAssignee={showAssignee}
        reps={reps}
        currentRepId={auth.repId}
        now={Date.now()}
        timeZone={policy.timezone}
        teams={(directory?.teams ?? []).map((t) => ({ id: t.id, name: t.name, memberIds: t.memberIds }))}
        leads={composerOptions?.leads ?? []}
        profiles={composerOptions?.profiles ?? []}
        transferTargets={transferTargets}
        templates={templates}
      />
    </Suspense>
  )
}

/**
 * Composer options: searchable leads + canonical profiles. Bounded reads, only
 * for users who can actually assign.
 */
async function loadComposerOptions(orgId: string): Promise<{
  leads: Array<{ id: string; company: string | null }>
  profiles: Array<{ id: string; name: string }>
}> {
  const store = await createScoutStore()
  const client = store.getSupabaseClient()
  const [leadsRes, profilesRes] = await Promise.all([
    client.from('leads').select('id, company').eq('organization_id', orgId).limit(500),
    client
      .from('profiles')
      .select('id, display_name, full_name, label')
      .eq('organization_id', orgId)
      .limit(500),
  ])
  return {
    leads: ((leadsRes.data ?? []) as Array<{ id: string; company: string | null }>)
      .sort((a, b) => (a.company ?? '').localeCompare(b.company ?? '')),
    profiles: ((profilesRes.data ?? []) as Array<{
      id: string
      display_name: string | null
      full_name: string | null
      label: string | null
    }>)
      .map((profile) => ({
        id: profile.id,
        name: profile.display_name ?? profile.full_name ?? profile.label ?? 'Unnamed',
      }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  }
}

/** Reusable daily templates. Optional: the workspace works without them. */
async function loadTemplates(auth: AuthContext) {
  const store = await createScoutStore()
  return listTaskTemplates(store.getSupabaseClient(), auth)
}

/** Org reps a handoff may be requested to. Bounded, names only. */
async function loadTransferTargets(orgId: string): Promise<Array<{ id: string; name: string }>> {
  const store = await createScoutStore()
  const { data } = await store
    .getSupabaseClient()
    .from('reps')
    .select('id, name')
    .eq('organization_id', orgId)
    .order('name')
    .limit(200)
  return ((data ?? []) as Array<{ id: string; name: string }>).map((rep) => ({ id: rep.id, name: rep.name }))
}





