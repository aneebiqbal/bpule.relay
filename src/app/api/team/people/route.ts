import { NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { createServerSupabase } from '@/lib/supabase/server'
import { nameFromEmail, repRoleFor } from '@/lib/auth/invitations'
import { invitePerson } from '@/lib/auth/invite-person'
import type { OrganizationRole } from '@/lib/auth/organization'
import { canPerformTeamAction, parsePersonDraft, type TeamActorAction } from '@/lib/team/command-center'

export const dynamic = 'force-dynamic'

/**
 * Team → People writes: invite, role change, activate/deactivate.
 *
 * Invite is the canonical invite-only account path (pending invitation + auth
 * account); the rep row and org role are created exactly once on callback.
 * Role and active writes go to the canonical `organization_roles` / `reps`
 * rows — there is no second people store.
 */

async function requireActor() {
  const ctx = await getAuthContext()
  if (!ctx) return { error: NextResponse.json({ error: 'Not signed in.' }, { status: 401 }) }
  return { ctx }
}

function allowed(ctx: NonNullable<Awaited<ReturnType<typeof getAuthContext>>>, action: TeamActorAction, targetRole?: string | null) {
  return canPerformTeamAction(
    {
      isOwner: ctx.isOwner,
      isAdmin: ctx.isAdmin,
      isManager: ctx.isManager,
      capabilities: ctx.capabilities,
    },
    action,
    targetRole,
  )
}

export async function POST(request: Request) {
  const auth = await requireActor()
  if (auth.error) return auth.error
  const ctx = auth.ctx

  const body = (await request.json().catch(() => ({}))) as {
    action?: unknown
    repId?: unknown
    role?: unknown
    active?: unknown
  }
  const action = typeof body.action === 'string' ? body.action : ''

  if (action === 'invite') {
    if (!allowed(ctx, 'person.invite')) {
      return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
    }
    const draft = parsePersonDraft(body)
    if (!draft.ok) return NextResponse.json({ error: draft.errors.join(' ') }, { status: 400 })
    const { name, email, role } = draft.value
    if (role === 'OWNER' && !ctx.isOwner) {
      return NextResponse.json({ error: 'Only an owner can invite another owner.' }, { status: 403 })
    }

    const result = await invitePerson({ email, role, name, organizationId: ctx.orgId, invitedBy: ctx.repId })
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status })
    return NextResponse.json({ ok: true, invited: true, email: result.email, role: result.role, name: name || nameFromEmail(email) })
  }

  const repId = typeof body.repId === 'string' ? body.repId : ''
  if (!repId) return NextResponse.json({ error: 'repId is required.' }, { status: 400 })

  const supabase = await createServerSupabase()
  const { data: rep, error: repError } = await supabase
    .from('reps')
    .select('id, organization_id, role, active')
    .eq('id', repId)
    .eq('organization_id', ctx.orgId)
    .maybeSingle()
  if (repError) return NextResponse.json({ error: repError.message }, { status: 500 })
  if (!rep) return NextResponse.json({ error: 'That person is not in your organization.' }, { status: 404 })

  if (action === 'role') {
    if (!allowed(ctx, 'person.role', typeof body.role === 'string' ? body.role : null)) {
      return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
    }
    const role = typeof body.role === 'string' ? (body.role.toUpperCase() as OrganizationRole) : ''
    if (!['OWNER', 'ADMIN', 'MANAGER', 'MEMBER'].includes(role)) {
      return NextResponse.json({ error: 'Choose a valid role.' }, { status: 400 })
    }
    const { error } = await supabase.from('organization_roles').upsert(
      {
        organization_id: ctx.orgId,
        person_id: repId,
        role,
        granted_by: ctx.repId,
      },
      { onConflict: 'organization_id,person_id' },
    )
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    // Keep the legacy fallback column consistent with the canonical org role.
    await supabase.from('reps').update({ role: repRoleFor(role as OrganizationRole) }).eq('id', repId).eq('organization_id', ctx.orgId)
    return NextResponse.json({ ok: true, repId, role })
  }

  if (action === 'activate' || action === 'deactivate') {
    if (!allowed(ctx, 'person.activate')) {
      return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
    }
    if (repId === ctx.repId) {
      return NextResponse.json({ error: 'You cannot change your own active state here.' }, { status: 400 })
    }
    const active = action === 'activate'
    if (!active) {
      // Never remove the last active owner/admin. The canonical role source is
      // `organization_roles`; `reps.role` is only a bootstrap fallback, so
      // checking it would let a demoted-then-deactivated last admin slip through.
      const { data: activeReps } = await supabase
        .from('reps')
        .select('id')
        .eq('organization_id', ctx.orgId)
        .eq('active', true)
        .limit(500)
      const { data: privileged } = await supabase
        .from('organization_roles')
        .select('person_id')
        .eq('organization_id', ctx.orgId)
        .in('role', ['OWNER', 'ADMIN'])
        .limit(500)
      const activeIds = new Set((activeReps ?? []).map((row) => row.id as string))
      const keepers = new Set(
        (privileged ?? [])
          .map((row) => row.person_id as string)
          .filter((id) => activeIds.has(id) && id !== repId),
      )
      if (keepers.size === 0) {
        return NextResponse.json({ error: 'An organization needs at least one active owner or admin.' }, { status: 400 })
      }
    }
    const { error } = await supabase
      .from('reps')
      .update({ active })
      .eq('id', repId)
      .eq('organization_id', ctx.orgId)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    return NextResponse.json({ ok: true, repId, active })
  }

  return NextResponse.json({ error: 'Unknown action.' }, { status: 400 })
}
