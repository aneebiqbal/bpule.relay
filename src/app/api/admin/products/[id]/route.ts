import { NextResponse } from 'next/server'
import { getAuthContext, can } from '@/lib/auth/organization'
import { createServerSupabase } from '@/lib/supabase/server'
import {
  KnowledgeEntryArchived,
  KnowledgeEntryNotFound,
  archiveEntry,
  editProduct,
  publishEntry,
} from '@/lib/knowledge/service'

export const dynamic = 'force-dynamic'

type RouteParams = { params: Promise<{ id: string }> }

/**
 *   PATCH /api/admin/products/[id]  → update (new draft version) | publish | archive
 *
 * Publish and archive mutate the entry's own status only. Content edits always
 * create a new draft version, so an approved version is never rewritten.
 */
async function requireAdmin() {
  const authCtx = await getAuthContext()
  if (!authCtx) return { error: NextResponse.json({ error: 'Not signed in.' }, { status: 401 }) }
  if (!can(authCtx, 'MANAGE_ORG_SETTINGS')) {
    return { error: NextResponse.json({ error: 'Not authorized.' }, { status: 403 }) }
  }
  return { authCtx, client: await createServerSupabase() }
}

function parseExpiry(value: unknown): string | null | undefined {
  if (value === undefined) return undefined
  if (value === null) return null
  if (typeof value !== 'string' || !value.trim()) return null
  const parsed = Date.parse(value)
  if (!Number.isFinite(parsed)) throw new Error('INVALID_EXPIRES_AT')
  return new Date(parsed).toISOString()
}

export async function PATCH(request: Request, { params }: RouteParams) {
  const { id } = await params
  const auth = await requireAdmin()
  if (auth.error) return auth.error

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
  if (!body) return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 })

  const action = body.action
  if (action !== 'update' && action !== 'publish' && action !== 'archive') {
    return NextResponse.json({ error: 'action must be update, publish or archive.' }, { status: 400 })
  }

  try {
    if (action === 'publish') {
      const entry = await publishEntry(auth.client, auth.authCtx.orgId, id, auth.authCtx.repId)
      return NextResponse.json({ entry })
    }
    if (action === 'archive') {
      const entry = await archiveEntry(auth.client, auth.authCtx.orgId, id)
      return NextResponse.json({ entry })
    }

    const hasProfile = body.profile !== undefined
    const expiresAt = parseExpiry(body.expiresAt)
    if (!hasProfile && expiresAt === undefined) {
      return NextResponse.json({ error: 'Nothing to update.' }, { status: 400 })
    }

    const note = typeof body.note === 'string' && body.note.trim() ? body.note.trim() : null
    const entry = await editProduct(
      auth.client,
      auth.authCtx.orgId,
      id,
      { profile: hasProfile ? body.profile : undefined, expiresAt, note },
      auth.authCtx.repId,
    )
    return NextResponse.json({ entry })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error'
    const status = error instanceof KnowledgeEntryNotFound
      ? 404
      : error instanceof KnowledgeEntryArchived
        ? 409
        : message.startsWith('INVALID_') ? 400 : 500
    if (status === 500) console.error('product patch failed:', error)
    return NextResponse.json(
      { error: status === 500 ? 'Failed to update product.' : message },
      { status },
    )
  }
}
