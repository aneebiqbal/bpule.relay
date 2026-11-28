import { NextRequest, NextResponse } from 'next/server'
import { getCurrentUser } from '@/lib/auth/current'
import { startResearchRun } from '@/lib/content/research/run'

export const dynamic = 'force-dynamic'

interface StartResearchBody { personaId?: string; profession?: string; query?: string }

/** POST /api/content/research — start a run scoped to the signed-in organization. */
export async function POST(req: NextRequest) {
  const user = await getCurrentUser()
  if (!user) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })

  const body = (await req.json().catch(() => null)) as StartResearchBody | null
  if (!body) return NextResponse.json({ error: 'Invalid body' }, { status: 400 })

  const personaId = body.personaId?.trim()
  const profession = body.profession?.trim()
  const query = body.query?.trim()
  if (!personaId) return NextResponse.json({ error: 'personaId is required' }, { status: 400 })
  if (!profession) return NextResponse.json({ error: 'profession is required' }, { status: 400 })
  if (!query) return NextResponse.json({ error: 'query is required' }, { status: 400 })

  const result = await startResearchRun({
    personaId,
    organizationId: user.organization.id,
    profession,
    query,
  })

  return NextResponse.json({ run: result.run, fromCache: result.fromCache })
}
