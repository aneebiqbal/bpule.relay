import { NextRequest, NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { createServerSupabase } from '@/lib/supabase/server'
import { TRAINING_CURRICULUM_KEY } from '@/lib/training/curriculum'
import { createCurriculumVersion, listCurricula } from '@/lib/training/curriculum-service'

export const dynamic = 'force-dynamic'

function errorStatus(message: string): number {
  if (message === 'TRAINING_CURRICULUM_NOT_FOUND') return 404
  if (/^INVALID_/.test(message) || message === 'TRAINING_CURRICULUM_NOT_DRAFT') return 400
  return 500
}

/** GET /api/team/training/curriculum?key= — every version of the program. */
export async function GET(request: NextRequest) {
  const auth = await getAuthContext()
  if (!auth) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  if (!(auth.isManager || auth.isAdmin || auth.isOwner)) {
    return NextResponse.json({ error: 'Forbidden.' }, { status: 403 })
  }

  const requested = new URL(request.url).searchParams.get('key')?.trim() || TRAINING_CURRICULUM_KEY
  if (requested.length > 80) {
    return NextResponse.json({ error: 'INVALID_KEY' }, { status: 400 })
  }
  const client = await createServerSupabase()
  try {
    const versions = await listCurricula(client, auth.orgId, requested)
    const published = versions.find((entry) => entry.status === 'published') ?? null
    return NextResponse.json({ key: requested, versions, published })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error'
    return NextResponse.json({ error: message }, { status: errorStatus(message) })
  }
}

/**
 * POST /api/team/training/curriculum — copy the published version into a new
 * draft. Nothing downstream changes until the draft is published.
 */
export async function POST(request: NextRequest) {
  const auth = await getAuthContext()
  if (!auth) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  if (!(auth.isManager || auth.isAdmin || auth.isOwner)) {
    return NextResponse.json({ error: 'Forbidden.' }, { status: 403 })
  }

  const body = (await request.json().catch(() => ({}))) as {
    key?: unknown
    title?: unknown
    summary?: unknown
  }
  const client = await createServerSupabase()
  try {
    const curriculum = await createCurriculumVersion(client, auth.orgId, auth.repId, {
      key: typeof body.key === 'string' && body.key.trim() ? body.key.trim().slice(0, 80) : undefined,
      title: typeof body.title === 'string' ? body.title.slice(0, 200) : undefined,
      summary: typeof body.summary === 'string' ? body.summary.slice(0, 2000) : undefined,
    })
    return NextResponse.json({ curriculum })
  } catch (error) {
    console.error('[curriculum] create failed', error)
    const message = error instanceof Error ? error.message : 'Unknown error'
    return NextResponse.json({ error: message }, { status: errorStatus(message) })
  }
}
