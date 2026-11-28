import { NextRequest, NextResponse } from 'next/server'
import { getCurrentUser } from '@/lib/auth/current'
import { enqueueResearchRun } from '@/lib/content/research/capture'
import { serviceDbClient } from '@/lib/db/client'

export const dynamic = 'force-dynamic'

interface StartResearchBody { personaId?: string; profession?: string; query?: string }

function getLocalDate(timezone: string): string {
  try {
    return new Date().toLocaleDateString('en-CA', { timeZone: timezone })
  } catch {
    return new Date().toISOString().slice(0, 10)
  }
}

/**
 * POST /api/content/research — enqueue a research run scoped to the signed-in
 * organization. Execution is asynchronous: the operational worker owns the run,
 * its progress and its retries. The response carries the run id to poll.
 */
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

  const localDate = getLocalDate(user.rep.timezone ?? 'UTC')
  const { runId, enqueued } = await enqueueResearchRun(serviceDbClient(), {
    organizationId: user.organization.id,
    personaId,
    profession,
    query,
    businessDate: localDate,
  })

  return NextResponse.json({ runId, enqueued })
}
