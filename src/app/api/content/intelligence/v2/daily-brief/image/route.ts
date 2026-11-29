import { NextResponse } from 'next/server'
import { getCurrentUser } from '@/lib/auth/current'
import { createScoutStore } from '@/lib/store'
import { imageFailureReason, imageRegenerationOutcome } from '@/lib/content/image-failure'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

/** Hard ceiling on prompt length; the provider also caps at 4000. */
const MAX_PROMPT_LENGTH = 4000
/** Per-user daily image ceiling. In-memory, like the AI budget module. */
const DAILY_IMAGE_LIMIT = Number(process.env.STUDIO_IMAGE_DAILY_LIMIT ?? '20')

const dailyCounts = new Map<string, { date: string; count: number }>()

function today(): string {
  return new Date().toISOString().slice(0, 10)
}

function imageQuota(userId: string): { allowed: boolean; used: number; limit: number } {
  const limit = Number.isFinite(DAILY_IMAGE_LIMIT) && DAILY_IMAGE_LIMIT > 0 ? DAILY_IMAGE_LIMIT : 20
  const entry = dailyCounts.get(userId)
  const used = entry && entry.date === today() ? entry.count : 0
  return { allowed: used < limit, used, limit }
}

function consumeImageQuota(userId: string): void {
  const entry = dailyCounts.get(userId)
  const used = entry && entry.date === today() ? entry.count : 0
  dailyCounts.set(userId, { date: today(), count: used + 1 })
}

export async function POST(request: Request) {
  const user = await getCurrentUser()
  if (!user) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })

  const body = await request.json().catch(() => null)
  const prompt = typeof body?.prompt === 'string' ? body.prompt.trim() : ''
  const draftId = typeof body?.draftId === 'string' ? body.draftId : null

  if (!prompt) return NextResponse.json({ error: 'prompt required' }, { status: 400 })
  if (prompt.length > MAX_PROMPT_LENGTH) {
    return NextResponse.json({ error: `prompt must be ${MAX_PROMPT_LENGTH} characters or fewer` }, { status: 400 })
  }

  // Tenant isolation: when a draft is named, the caller must own its persona.
  if (draftId) {
    const store = await createScoutStore()
    const draft = await store.getContentDraft(draftId).catch(() => null)
    if (!draft) return NextResponse.json({ error: 'Draft not found' }, { status: 404 })
    const persona = await store.getContentPersona(draft.personaId).catch(() => null)
    if (persona && persona.repId !== user.rep.id && user.rep.role !== 'admin') {
      return NextResponse.json({ error: 'Not authorized' }, { status: 403 })
    }
  }

  const quota = imageQuota(user.authUserId)
  if (!quota.allowed) {
    return NextResponse.json(
      { error: `Daily image limit reached (${quota.used}/${quota.limit}). Try again tomorrow.` },
      { status: 429 },
    )
  }

  const apiKey = process.env.OPENAI_API_KEY_IMAGE || process.env.OPENAI_API_KEY
  if (!apiKey) return NextResponse.json({ error: 'Image generation not configured' }, { status: 503 })

  try {
    const res = await fetch('https://api.openai.com/v1/images/generations', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: 'gpt-image-1',
        prompt: prompt.slice(0, MAX_PROMPT_LENGTH),
        n: 1,
        size: '1536x1024',
        quality: 'high',
      }),
    })

    if (!res.ok) {
      const providerMessage = await res.text()
      return NextResponse.json({ error: imageFailureReason(res.status, providerMessage) }, { status: 502 })
    }

    const json = await res.json()
    const item = json.data?.[0]
    const imageUrl = item?.b64_json
      ? `data:image/png;base64,${item.b64_json}`
      : item?.url

    // The one decision a regeneration makes: only a successful response carrying
    // a URL replaces the existing image. Any failure keeps it and reports why.
    const outcome = imageRegenerationOutcome(res.status, imageUrl)
    if (outcome.keepExisting) {
      return NextResponse.json({ error: outcome.reason }, { status: 502 })
    }

    consumeImageQuota(user.authUserId)
    return NextResponse.json({ url: imageUrl })
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Unknown error' },
      { status: 500 },
    )
  }
}
