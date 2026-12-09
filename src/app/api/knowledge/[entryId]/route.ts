import { NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { createServerSupabase } from '@/lib/supabase/server'
import {
  KnowledgeEntryArchived,
  KnowledgeEntryNotFound,
  archiveEntry,
  deleteEntry,
  isKnowledgeCategory,
  publishEntry,
  reviseEntry,
  type KnowledgeRevisePatch,
} from '@/lib/knowledge/service'

export const dynamic = 'force-dynamic'

type RouteParams = { params: Promise<{ entryId: string }> }

function parsePatch(body: Record<string, unknown>) {
  const patch: KnowledgeRevisePatch = {}

  if (body.category !== undefined) {
    if (!isKnowledgeCategory(body.category)) throw new Error('INVALID_CATEGORY')
    patch.category = body.category
  }
  if (body.title !== undefined) {
    if (typeof body.title !== 'string' || !body.title.trim()) throw new Error('INVALID_TITLE')
    patch.title = body.title.trim()
  }
  if (body.body !== undefined) {
    if (typeof body.body !== 'string' || !body.body.trim()) throw new Error('INVALID_BODY')
    patch.body = body.body.trim()
  }
  if (body.source !== undefined) {
    patch.source = typeof body.source === 'string' && body.source.trim() ? body.source.trim() : null
  }
  if (body.expiresAt !== undefined) {
    if (body.expiresAt === null) {
      patch.expiresAt = null
    } else if (typeof body.expiresAt === 'string' && body.expiresAt.trim()) {
      const parsed = Date.parse(body.expiresAt)
      if (!Number.isFinite(parsed)) throw new Error('INVALID_EXPIRES_AT')
      patch.expiresAt = new Date(parsed).toISOString()
    } else {
      patch.expiresAt = null
    }
  }
  return patch
}

/** PATCH /api/knowledge/[entryId] — update as a new draft, publish or archive. */
export async function PATCH(request: Request, { params }: RouteParams) {
  const { entryId } = await params
  const auth = await getAuthContext()
  if (!auth) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  if (!(auth.isOwner || auth.isAdmin)) {
    return NextResponse.json({ error: 'Admin only.' }, { status: 403 })
  }

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
  if (!body) return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 })

  const action = body.action
  if (action !== 'update' && action !== 'publish' && action !== 'archive') {
    return NextResponse.json({ error: 'action must be update, publish or archive.' }, { status: 400 })
  }

  const client = await createServerSupabase()
  try {
    if (action === 'publish') {
      const entry = await publishEntry(client, auth.orgId, entryId, auth.repId)
      return NextResponse.json({ entry })
    }
    if (action === 'archive') {
      const entry = await archiveEntry(client, auth.orgId, entryId)
      return NextResponse.json({ entry })
    }
    const note = typeof body.note === 'string' && body.note.trim() ? body.note.trim() : null
    const entry = await reviseEntry(
      client,
      auth.orgId,
      entryId,
      parsePatch(body),
      auth.repId,
      note,
    )
    return NextResponse.json({ entry })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error'
    const status = error instanceof KnowledgeEntryNotFound
      ? 404
      : error instanceof KnowledgeEntryArchived
        ? 409
        : message.startsWith('INVALID_') ? 400 : 500
    if (status === 500) console.error('knowledge patch failed:', error)
    return NextResponse.json(
      { error: status === 500 ? 'Failed to update company knowledge.' : message },
      { status },
    )
  }
}

/** DELETE /api/knowledge/[entryId] — remove every version of the key. */
export async function DELETE(_request: Request, { params }: RouteParams) {
  const { entryId } = await params
  const auth = await getAuthContext()
  if (!auth) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  if (!(auth.isOwner || auth.isAdmin)) {
    return NextResponse.json({ error: 'Admin only.' }, { status: 403 })
  }

  const client = await createServerSupabase()
  try {
    await deleteEntry(client, auth.orgId, entryId)
    return NextResponse.json({ ok: true })
  } catch (error) {
    if (error instanceof KnowledgeEntryNotFound) {
      return NextResponse.json({ error: 'Not found.' }, { status: 404 })
    }
    console.error('knowledge delete failed:', error)
    return NextResponse.json({ error: 'Failed to delete company knowledge.' }, { status: 500 })
  }
}
