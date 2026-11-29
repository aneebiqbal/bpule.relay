import { NextResponse } from 'next/server'
import { getCurrentUser } from '@/lib/auth/current'
import { createScoutStore } from '@/lib/store'
import { getDbClient } from '@/lib/db/provider'
import { imageFailureCategory, imageFailureReason, imageRegenerationOutcome } from '@/lib/content/image-failure'
import {
  createImageUsageStore,
  estimateImageCost,
  imagePromptHash,
  resolveImageModel,
  MAX_PROMPT_LENGTH,
  type ImageUsageStore,
} from '@/lib/content/image-usage'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

const IMAGE_URL = 'https://api.openai.com/v1/images/generations'
const IMAGE_SIZE = '1536x1024'
const IMAGE_QUALITY = 'high'
const PROVIDER = 'openai'
const MAX_IDEMPOTENCY_KEY_LENGTH = 255
const MAX_PROVIDER_MESSAGE_LENGTH = 500

/** Telemetry must never turn a provider result into a failed request. */
async function safeRecord(usage: ImageUsageStore, record: Parameters<ImageUsageStore['recordAttempt']>[0]): Promise<void> {
  try {
    await usage.recordAttempt(record)
  } catch (err) {
    console.warn('[image] failed to record attempt', err instanceof Error ? err.message : err)
  }
}

async function safeRelease(usage: ImageUsageStore, reservationId: string): Promise<void> {
  try {
    await usage.release(reservationId)
  } catch (err) {
    console.warn('[image] failed to release reservation', err instanceof Error ? err.message : err)
  }
}

/** The provider's own error text, capped so a huge body cannot bloat the log. */
async function readProviderMessage(res: Response): Promise<string | undefined> {
  const text = await res.text().catch(() => '')
  try {
    const message = (JSON.parse(text) as { error?: { message?: unknown } })?.error?.message
    if (typeof message === 'string' && message.trim()) return message.trim().slice(0, MAX_PROVIDER_MESSAGE_LENGTH)
  } catch {
    // Not JSON; fall through to the raw text.
  }
  return text.trim().slice(0, MAX_PROVIDER_MESSAGE_LENGTH) || undefined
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

  const headerKey = request.headers.get('idempotency-key')?.trim()
  const bodyKey = typeof body?.idempotencyKey === 'string' ? body.idempotencyKey.trim() : ''
  const idempotencyKey = headerKey || bodyKey || null
  if (idempotencyKey && idempotencyKey.length > MAX_IDEMPOTENCY_KEY_LENGTH) {
    return NextResponse.json({ error: `idempotency key must be ${MAX_IDEMPOTENCY_KEY_LENGTH} characters or fewer` }, { status: 400 })
  }

  // Tenant isolation: when a draft is named, the caller must own its persona.
  let personaId: string | null = null
  if (draftId) {
    const store = await createScoutStore()
    const draft = await store.getContentDraft(draftId).catch(() => null)
    if (!draft) return NextResponse.json({ error: 'Draft not found' }, { status: 404 })
    personaId = draft.personaId
    const persona = await store.getContentPersona(draft.personaId).catch(() => null)
    if (persona && persona.repId !== user.rep.id && user.rep.role !== 'admin') {
      return NextResponse.json({ error: 'Not authorized' }, { status: 403 })
    }
  }

  const organizationId = user.organization.id
  const promptHash = imagePromptHash(prompt)
  const model = resolveImageModel()
  const apiKey = process.env.OPENAI_API_KEY_IMAGE || process.env.OPENAI_API_KEY
  if (!apiKey) return NextResponse.json({ error: 'Image generation not configured' }, { status: 503 })

  let client
  try {
    client = await getDbClient(user.authUserId)
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Image accounting unavailable' },
      { status: 500 },
    )
  }
  const usage = createImageUsageStore(client)

  let reservation: Awaited<ReturnType<ImageUsageStore['reserve']>>
  try {
    reservation = await usage.reserve({
      organizationId,
      authUserId: user.authUserId,
      personaId,
      draftId,
      promptHash,
      idempotencyKey,
    })
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Image quota unavailable' },
      { status: 500 },
    )
  }

  if (reservation.outcome === 'exhausted') {
    return NextResponse.json(
      {
        error: `Daily image limit reached (${reservation.used}/${reservation.limit}). Try again tomorrow.`,
        used: reservation.used,
        limit: reservation.limit,
        remaining: 0,
      },
      { status: 429 },
    )
  }
  if (reservation.outcome === 'duplicate') {
    return NextResponse.json(
      {
        error: 'This image request was already submitted. Retry with a new idempotency key.',
        used: reservation.used,
        limit: reservation.limit,
      },
      { status: 409 },
    )
  }
  if (reservation.outcome === 'busy') {
    return NextResponse.json(
      {
        error: 'Too many image generations in progress for this organization. Try again shortly.',
        used: reservation.used,
        limit: reservation.limit,
      },
      { status: 429 },
    )
  }

  const reservationId = reservation.reservation.id
  const quota = { used: reservation.used, limit: reservation.limit }
  const attempt = {
    organizationId,
    personaId,
    draftId,
    authUserId: user.authUserId,
    provider: PROVIDER,
    model,
    promptHash,
  }

  try {
    const res = await fetch(IMAGE_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        prompt: prompt.slice(0, MAX_PROMPT_LENGTH),
        n: 1,
        size: IMAGE_SIZE,
        quality: IMAGE_QUALITY,
      }),
    })

    if (!res.ok) {
      const providerMessage = await readProviderMessage(res)
      await safeRelease(usage, reservationId)
      await safeRecord(usage, { ...attempt, status: 'failed', costUsd: null, estimated: false })
      return NextResponse.json(
        {
          error: imageFailureReason(res.status, providerMessage),
          category: imageFailureCategory(res.status, providerMessage),
          ...quota,
        },
        { status: 502 },
      )
    }

    const json = await res.json().catch(() => null)
    const item = json?.data?.[0]
    const imageUrl = item?.b64_json
      ? `data:image/png;base64,${item.b64_json}`
      : item?.url

    // The one decision a regeneration makes: only a successful response carrying
    // a URL replaces the existing image. Any failure keeps it and reports why.
    const outcome = imageRegenerationOutcome(res.status, imageUrl)
    if (outcome.keepExisting) {
      await safeRelease(usage, reservationId)
      await safeRecord(usage, { ...attempt, status: 'failed', costUsd: null, estimated: false })
      return NextResponse.json(
        { error: outcome.reason, category: imageFailureCategory(res.status), ...quota },
        { status: 502 },
      )
    }

    // The image is usable, so the slot is charged. A failed COMMIT still leaves
    // the reservation counted; it must never turn a good image into an error.
    await usage.commit(reservationId).catch((err: unknown) => {
      console.warn('[image] failed to commit reservation', err instanceof Error ? err.message : err)
    })
    const cost = estimateImageCost(model, json?.usage)
    await safeRecord(usage, {
      ...attempt,
      status: 'succeeded',
      costUsd: cost.costUsd,
      estimated: cost.estimated,
    })
    return NextResponse.json({ url: imageUrl, model, ...quota })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error'
    await safeRelease(usage, reservationId)
    await safeRecord(usage, { ...attempt, status: 'failed', costUsd: null, estimated: false })
    return NextResponse.json(
      { error: imageFailureReason(null, message), category: imageFailureCategory(null, message), ...quota },
      { status: 502 },
    )
  }
}
