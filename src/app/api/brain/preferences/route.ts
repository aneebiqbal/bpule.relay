import { NextRequest, NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { createServerSupabase } from '@/lib/supabase/server'
import {
  getPreferenceSnapshot,
  proposePreferenceUpdate,
  PREFERENCE_SOURCES,
  type PreferenceSource,
} from '@/lib/brain/service'

export const dynamic = 'force-dynamic'

/**
 * GET /api/brain/preferences?repId=… — latest un-reverted value per preference.
 * A rep may read their own snapshot; managers/admins may read any rep in-org.
 */
export async function GET(request: NextRequest) {
  const auth = await getAuthContext()
  if (!auth) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })

  const repId = request.nextUrl.searchParams.get('repId') ?? undefined
  const privileged = auth.isManager || auth.isAdmin || auth.isOwner
  if (!privileged && repId !== auth.repId) {
    return NextResponse.json({ error: 'Not authorized for this rep.' }, { status: 403 })
  }

  const client = await createServerSupabase()
  try {
    const snapshot = await getPreferenceSnapshot(client, auth.orgId, repId)
    return NextResponse.json({ ok: true, snapshot })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error'
    return NextResponse.json({ error: message }, { status: 400 })
  }
}

/**
 * POST /api/brain/preferences — propose a bounded, reversible preference update.
 * Admin/owner may propose for any rep; a rep may propose for themselves.
 * A proposal never rewrites communication policy on its own.
 */
export async function POST(request: NextRequest) {
  const auth = await getAuthContext()
  if (!auth) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })

  const body = (await request.json().catch(() => null)) as {
    orgId?: string
    repId?: string
    preferenceKey?: string
    value?: unknown
    reason?: string | null
    source?: string
  } | null

  if (!body) return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 })
  if (body.orgId && body.orgId !== auth.orgId) {
    return NextResponse.json({ error: 'Cross-tenant request.' }, { status: 403 })
  }

  const targetRepId = body.repId ?? auth.repId
  if (targetRepId !== auth.repId && !(auth.isAdmin || auth.isOwner)) {
    return NextResponse.json({ error: 'Only an admin may change another rep’s preferences.' }, { status: 403 })
  }
  if (!body.preferenceKey) {
    return NextResponse.json({ error: 'preferenceKey is required.' }, { status: 400 })
  }
  if (body.source && !(PREFERENCE_SOURCES as readonly string[]).includes(body.source)) {
    return NextResponse.json({ error: `source must be one of ${PREFERENCE_SOURCES.join(', ')}.` }, { status: 400 })
  }

  const client = await createServerSupabase()
  try {
    const update = await proposePreferenceUpdate(client, {
      orgId: auth.orgId,
      repId: targetRepId,
      preferenceKey: body.preferenceKey,
      newValue: body.value,
      reason: typeof body.reason === 'string' ? body.reason.slice(0, 2000) : null,
      source: (body.source as PreferenceSource | undefined) ?? 'manual',
      actorRepId: auth.repId,
    })
    return NextResponse.json({ ok: true, update })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error'
    return NextResponse.json({ error: message }, { status: 400 })
  }
}
