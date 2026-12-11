import { NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { createServerSupabase } from '@/lib/supabase/server'
import { assignBackupResponsibility, assignPrimaryResponsibility } from '@/lib/profiles/assignment'
import { canPerformTeamAction } from '@/lib/team/command-center'

export const dynamic = 'force-dynamic'

/**
 * Team → Profiles: one compact create form.
 *
 * Creates the canonical `profiles` row, its channel identities and the first
 * responsibility chain. It never writes a second profile store; the same
 * `profiles` / `revenue_identities` / `identity_assignments` rows every other
 * surface reads.
 */

const CHANNELS = ['linkedin', 'direct_apply', 'easy_apply', 'upwork', 'email', 'other'] as const

function slugify(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'identity'
}

interface ChannelInput {
  channel: string
  identityName: string
}

export async function POST(request: Request) {
  const ctx = await getAuthContext()
  if (!ctx) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  if (
    !canPerformTeamAction(
      { isOwner: ctx.isOwner, isAdmin: ctx.isAdmin, isManager: ctx.isManager, capabilities: ctx.capabilities },
      'profile.create',
    )
  ) {
    return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
  }

  const body = (await request.json().catch(() => ({}))) as {
    name?: unknown
    role?: unknown
    company?: unknown
    url?: unknown
    primaryRepId?: unknown
    backupRepIds?: unknown
    channels?: unknown
  }
  const name = typeof body.name === 'string' ? body.name.trim() : ''
  if (!name) return NextResponse.json({ error: 'Name is required.' }, { status: 400 })
  if (name.length > 160) return NextResponse.json({ error: 'Name is too long.' }, { status: 400 })

  const channels: ChannelInput[] = Array.isArray(body.channels)
    ? body.channels
        .filter((row): row is Record<string, unknown> => Boolean(row && typeof row === 'object'))
        .map((row) => ({
          channel: typeof row.channel === 'string' ? row.channel : '',
          identityName: typeof row.identityName === 'string' ? row.identityName.trim() : '',
        }))
        .filter((row) => (CHANNELS as readonly string[]).includes(row.channel) && row.identityName.length > 0)
    : []

  const primaryRepId = typeof body.primaryRepId === 'string' && body.primaryRepId ? body.primaryRepId : ''
  const backupRepIds = [
    ...new Set(
      Array.isArray(body.backupRepIds)
        ? body.backupRepIds.filter((value): value is string => typeof value === 'string' && value.length > 0)
        : [],
    ),
  ]

  const supabase = await createServerSupabase()

  const platform = channels.some((channel) => channel.channel === 'upwork')
    ? 'upwork'
    : channels.length > 0
      ? 'linkedin'
      : 'linkedin'

  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .insert({
      organization_id: ctx.orgId,
      rep_id: primaryRepId || ctx.repId,
      platform,
      label: name,
      full_name: name,
      current_role: typeof body.role === 'string' && body.role.trim() ? body.role.trim() : null,
      company: typeof body.company === 'string' && body.company.trim() ? body.company.trim() : null,
      profile_url: typeof body.url === 'string' && body.url.trim() ? body.url.trim() : null,
      headline: typeof body.role === 'string' && body.role.trim() ? body.role.trim() : null,
    })
    .select('id')
    .single()
  if (profileError) return NextResponse.json({ error: profileError.message }, { status: 500 })

  const identityIds: string[] = []
  for (const channel of channels) {
    const base = slugify(channel.identityName)
    let slug = `${base}-${channel.channel}`
    const { data: existing } = await supabase
      .from('revenue_identities')
      .select('id')
      .eq('organization_id', ctx.orgId)
      .eq('slug', slug)
      .maybeSingle()
    if (existing) slug = `${base}-${channel.channel}-${Date.now().toString(36)}`
    const { data: identity, error } = await supabase
      .from('revenue_identities')
      .insert({
        organization_id: ctx.orgId,
        slug,
        identity_name: channel.identityName,
        channel: channel.channel,
        profile_id: profile.id,
        status: 'active',
        source_kind: 'manual',
      })
      .select('id')
      .single()
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    identityIds.push(identity.id)
  }

  // Staff every new channel with the same chain: primary first, then backups.
  for (const identityId of identityIds) {
    try {
      if (primaryRepId) {
        await assignPrimaryResponsibility(supabase, {
          orgId: ctx.orgId,
          identityId,
          repId: primaryRepId,
          actorRepId: ctx.repId,
          ensureTargets: true,
        })
      }
      for (const backupRepId of backupRepIds) {
        if (backupRepId === primaryRepId) continue
        await assignBackupResponsibility(supabase, {
          orgId: ctx.orgId,
          identityId,
          repId: backupRepId,
          actorRepId: ctx.repId,
        })
      }
    } catch (error) {
      return NextResponse.json(
        { error: error instanceof Error ? error.message : 'Could not assign the profile.' },
        { status: 500 },
      )
    }
  }

  return NextResponse.json({ ok: true, profileId: profile.id, identityIds }, { status: 201 })
}
