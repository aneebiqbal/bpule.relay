import { NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { createServerSupabase } from '@/lib/supabase/server'
import {
  getKnowledgeVersionBlock,
  importMissingKnowledge,
  isKnowledgeCategory,
  listKnowledge,
  listRevisions,
  upsertEntry,
} from '@/lib/knowledge/service'

export const dynamic = 'force-dynamic'

/** Any signed-in org member can read the knowledge workspace. */
export async function GET(request: Request) {
  const auth = await getAuthContext()
  if (!auth) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })

  // Approved-knowledge export: one self-contained JSON snapshot that the same
  // workspace's import can restore without losing revisions or draft state.
  if (new URL(request.url).searchParams.get('format') === 'export') {
    try {
      const client = await createServerSupabase()
      const [entries, revisions] = await Promise.all([
        listKnowledge(client, auth.orgId),
        listRevisions(client, auth.orgId),
      ])
      return new NextResponse(
        JSON.stringify({ exportedAt: new Date().toISOString(), organizationId: auth.orgId, entries, revisions }, null, 2),
        {
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Content-Disposition': 'attachment; filename="relay-knowledge.json"',
          },
        },
      )
    } catch (error) {
      console.error('knowledge export failed:', error)
      return NextResponse.json({ error: 'Failed to export company knowledge.' }, { status: 500 })
    }
  }

  try {
    const client = await createServerSupabase()
    const [entries, revisions, knowledge] = await Promise.all([
      listKnowledge(client, auth.orgId),
      listRevisions(client, auth.orgId),
      getKnowledgeVersionBlock(client, auth.orgId),
    ])
    return NextResponse.json({ entries, revisions, knowledge })
  } catch (error) {
    console.error('knowledge list failed:', error)
    return NextResponse.json({ error: 'Failed to load company knowledge.' }, { status: 500 })
  }
}

function parseExpiry(value: unknown): string | null | undefined {
  if (value === undefined) return undefined
  if (value === null) return null
  if (typeof value !== 'string' || !value.trim()) return null
  const parsed = Date.parse(value)
  if (!Number.isFinite(parsed)) throw new Error('INVALID_EXPIRES_AT')
  return new Date(parsed).toISOString()
}

function parseCreate(body: Record<string, unknown>) {
  const category = body.category
  const title = typeof body.title === 'string' ? body.title.trim() : ''
  const text = typeof body.body === 'string' ? body.body.trim() : ''
  if (!isKnowledgeCategory(category)) throw new Error('INVALID_CATEGORY')
  if (!title) throw new Error('INVALID_TITLE')
  if (!text) throw new Error('INVALID_BODY')
  return {
    category,
    title,
    body: text,
    key: typeof body.key === 'string' && body.key.trim() ? body.key.trim() : undefined,
    source: typeof body.source === 'string' && body.source.trim() ? body.source.trim() : null,
    expiresAt: parseExpiry(body.expiresAt),
  }
}

/** POST /api/knowledge — create a draft entry, or import missing keys. */
export async function POST(request: Request) {
  const auth = await getAuthContext()
  if (!auth) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  if (!(auth.isOwner || auth.isAdmin)) {
    return NextResponse.json({ error: 'Admin only.' }, { status: 403 })
  }

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
  if (!body) return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 })

  const client = await createServerSupabase()
  try {
    if (body.action === 'import') {
      const result = await importMissingKnowledge(client, auth.orgId, auth.repId)
      return NextResponse.json({ result })
    }

    const input = parseCreate(body)
    const entry = await upsertEntry(client, { orgId: auth.orgId, actorRepId: auth.repId, ...input })
    return NextResponse.json({ entry }, { status: 201 })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error'
    const status = message.startsWith('INVALID_') ? 400 : 500
    if (status === 500) console.error('knowledge create failed:', error)
    return NextResponse.json({ error: status === 400 ? message : 'Failed to save company knowledge.' }, { status })
  }
}
