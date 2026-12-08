import { NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { createServerSupabase } from '@/lib/supabase/server'
import { publishCurriculum } from '@/lib/training/curriculum-service'

export const dynamic = 'force-dynamic'

/** POST /api/team/training/curriculum/[id]/publish — supersede the live version. */
export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await getAuthContext()
  if (!auth) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  if (!(auth.isManager || auth.isAdmin || auth.isOwner)) {
    return NextResponse.json({ error: 'Forbidden.' }, { status: 403 })
  }
  const { id } = await params

  const client = await createServerSupabase()
  try {
    const curriculum = await publishCurriculum(client, auth.orgId, id, auth.repId)
    return NextResponse.json({ curriculum })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error'
    const status = message === 'TRAINING_CURRICULUM_NOT_FOUND' ? 404 : 500
    return NextResponse.json({ error: message }, { status })
  }
}
