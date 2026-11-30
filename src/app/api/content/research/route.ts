import { NextRequest, NextResponse } from 'next/server'
import { randomUUID } from 'node:crypto'
import { getCurrentUser } from '@/lib/auth/current'
import { dbClientFor } from '@/lib/db/client'
import { createScoutStore } from '@/lib/store'
import { createDbResearchStore } from '@/lib/content/research/db-store'
import { resolveResearchIo, runPersonaResearch } from '@/lib/content/research/persona-research'
import { researchFailureMode } from '@/lib/content/research/persona-research'
import { startResearchRun } from '@/lib/content/research/run'
import { claimWork, researchWorkLimit, resolveWorkLimits } from '@/lib/content/work-limits'

export const dynamic = 'force-dynamic'

/**
 * Research failures arrive as Error, thrown strings or provider error objects.
 * The UI renders this verbatim, so a plain object must never surface as
 * "[object Object]".
 */
export function researchErrorLabel(error: unknown): string {
  if (error instanceof Error) return error.message
  if (typeof error === 'object' && error !== null) {
    const message = (error as { message?: unknown }).message
    if (typeof message === 'string' && message.length > 0) return message
    try {
      return JSON.stringify(error)
    } catch {
      return 'research failed'
    }
  }
  return String(error)
}

interface StartResearchBody { personaId?: string; profession?: string; query?: string }

/** POST /api/content/research — start (or resume) a run scoped to the signed-in organization. */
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

  const store = await createScoutStore()
  const persona = await store.getContentPersona(personaId)
  if (!persona) return NextResponse.json({ error: 'Persona not found' }, { status: 404 })
  if (persona.organizationId !== user.organization.id) {
    return NextResponse.json({ error: 'Not authorized' }, { status: 403 })
  }

  const dbClient = dbClientFor(user.authUserId)
  const io = resolveResearchIo(dbClient)
  const claim = await claimWork(
    dbClient,
    [researchWorkLimit(resolveWorkLimits())],
    `research:${user.organization.id}:${randomUUID()}`,
  )
  if (!claim) {
    return NextResponse.json(
      { error: 'Research concurrency limit reached. Try again shortly.' },
      { status: 429 },
    )
  }
  try {
    const started = await startResearchRun({
      personaId,
      organizationId: user.organization.id,
      profession,
      query,
      store: io.store,
      fetchSource: io.fetcher,
    })
    return NextResponse.json({
      run: started.run,
      fromCache: started.fromCache,
      injectedFailure: io.injectedFailure,
    })
  } catch (error) {
    // Honest failure: no fabricated findings, a classified reason.
    return NextResponse.json(
      {
        run: null,
        error: researchErrorLabel(error),
        injectedFailure: researchFailureMode(),
      },
      { status: 502 },
    )
  } finally {
    await claim.release()
  }
}

/** GET /api/content/research?personaId=… — the persona's newest run (for progress restore). */
export async function GET(req: NextRequest) {
  const user = await getCurrentUser()
  if (!user) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })

  const personaId = req.nextUrl.searchParams.get('personaId')?.trim()
  if (!personaId) return NextResponse.json({ error: 'personaId is required' }, { status: 400 })

  const store = await createScoutStore()
  const persona = await store.getContentPersona(personaId)
  if (!persona || persona.organizationId !== user.organization.id) {
    return NextResponse.json({ error: 'Not authorized' }, { status: 403 })
  }

  const researchStore = createDbResearchStore(dbClientFor(user.authUserId))
  let run = (await researchStore.list(user.organization.id)).find((entry) => entry.personaId === personaId) ?? null

  // `?start=1` (what Studio calls on mount) begins a run when none exists, so
  // a first visit shows real research state instead of an empty banner.
  if (!run && req.nextUrl.searchParams.get('start') === '1') {
    const started = await runPersonaResearch({ persona, client: dbClientFor(user.authUserId) })
    run = started.run
  }

  return NextResponse.json({
    run,
    error: run?.status === 'failed' ? run.error ?? 'research failed' : null,
  })
}

export { runPersonaResearch }
