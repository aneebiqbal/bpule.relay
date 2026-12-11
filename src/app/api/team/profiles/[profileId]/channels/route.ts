import { NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { createServerSupabase } from '@/lib/supabase/server'
import { assignPrimaryResponsibility } from '@/lib/profiles/assignment'
import { canPerformTeamAction } from '@/lib/team/command-center'

export const dynamic = 'force-dynamic'

const CHANNELS = ['linkedin', 'direct_apply', 'easy_apply', 'upwork', 'email', 'other'] as const

function slugify(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'identity'
}

/**
 * Team → Profiles → Add channel: create one canonical channel identity on a
 * profile and staff it with the chosen operator. Reuses the same identity and
 * assignment writers as onboarding — no second channel store.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ profileId: string }> },
) {
  const ctx = await getAuthContext()
  if (!ctx) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  if (
    !canPerformTeamAction(
      { isOwner: ctx.isOwner, isAdmin: ctx.isAdmin, isManager: ctx.isManager, capabilities: ctx.capabilities },
      'profile.channel',
    )
  ) {
    return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
  }

  const { profileId } = await params
  const body = (await request.json().catch(() => ({}))) as {
    channel?: unknown
    identityName?: unknown
    repId?: unknown
  }
  const channel = typeof body.channel === 'string' ? body.channel : ''
  const identityName = typeof body.identityName === 'string' ? body.identityName.trim() : ''
  const repId = typeof body.repId === 'string' && body.repId ? body.repId : ''
  if (!(CHANNELS as readonly string[]).includes(channel)) {
    return NextResponse.json({ error: 'Choose a valid channel.' }, { status: 400 })
  }
  if (!identityName) return NextResponse.json({ error: 'Channel name is required.' }, { status: 400 })

  const supabase = await createServerSupabase()
  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .select('id, archived_at')
    .eq('id', profileId)
    .eq('organization_id', ctx.orgId)
    .maybeSingle()
  if (profileError) return NextResponse.json({ error: profileError.message }, { status: 500 })
  if (!profile) return NextResponse.json({ error: 'Profile not found in this organization.' }, { status: 404 })
  if (profile.archived_at) return NextResponse.json({ error: 'An archived profile cannot take a new channel.' }, { status: 400 })

  const base = slugify(identityName)
  let slug = `${base}-${channel}`
  const { data: existing } = await supabase
    .from('revenue_identities')
    .select('id')
    .eq('organization_id', ctx.orgId)
    .eq('slug', slug)
    .maybeSingle()
  if (existing) slug = `${base}-${channel}-${Date.now().toString(36)}`

  const { data: identity, error } = await supabase
    .from('revenue_identities')
    .insert({
      organization_id: ctx.orgId,
      slug,
      identity_name: identityName,
      channel,
      profile_id: profileId,
      status: 'active',
      source_kind: 'manual',
    })
    .select('id, channel, identity_name')
    .single()
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  if (repId) {
    try {
      await assignPrimaryResponsibility(supabase, {
        orgId: ctx.orgId,
        identityId: identity.id,
        repId,
        actorRepId: ctx.repId,
        ensureTargets: true,
      })
    } catch (assignError) {
      return NextResponse.json(
        { error: assignError instanceof Error ? assignError.message : 'Could not assign the channel.' },
        { status: 500 },
      )
    }
  }

  return NextResponse.json({ ok: true, identity }, { status: 201 })
}
