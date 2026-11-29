/**
 * Durable image-generation accounting contract.
 *
 * The Studio image route needs three guarantees the old in-memory Map could not
 * give: the quota survives a restart and is shared by every instance, a failed
 * provider call gives the slot back, and a client retry cannot hold the slot
 * twice. The route depends only on this interface; `SqlImageUsageStore` is the
 * PostgreSQL implementation.
 */
import { createHash } from 'node:crypto'

/** Hard ceiling on prompt length; the provider also caps at 4000. */
export const MAX_PROMPT_LENGTH = 4000

/** Per-organization daily ceiling when STUDIO_IMAGE_DAILY_LIMIT is unset. */
export const DEFAULT_DAILY_IMAGE_LIMIT = 20

/**
 * The image model actually available to this account. `gpt-image-1` 400s, and
 * `gpt-image-1.5` / `gpt-image-1-mini` are retired 2026-12-01. Verified against
 * `GET /v1/models`; override with OPENAI_IMAGE_MODEL. See
 * src/lib/content/image-provider-model-matrix.md.
 */
export const DEFAULT_IMAGE_MODEL = 'gpt-image-2.6-flare'

export type ImageAttemptStatus = 'succeeded' | 'failed'
export type ImageReservationStatus = 'reserved' | 'committed' | 'released'

export interface ImageUsageReservation {
  id: string
  organizationId: string
  authUserId: string | null
  personaId: string | null
  draftId: string | null
  promptHash: string
  idempotencyKey: string | null
  day: string
  status: ImageReservationStatus
  createdAt: string
}

export interface ImageUsageQuota {
  used: number
  limit: number
}

export type ImageReservationOutcome =
  | { outcome: 'reserved'; reservation: ImageUsageReservation; used: number; limit: number }
  | { outcome: 'duplicate'; reservation: ImageUsageReservation | null; used: number; limit: number }
  | { outcome: 'exhausted'; used: number; limit: number }
  /** The organisation already has its ceiling of image jobs in flight. */
  | { outcome: 'busy'; used: number; limit: number }

export interface ReserveImageInput {
  organizationId: string
  authUserId: string
  personaId?: string | null
  draftId?: string | null
  promptHash: string
  idempotencyKey?: string | null
}

export interface ImageAttemptRecord {
  organizationId: string
  personaId?: string | null
  draftId?: string | null
  authUserId: string
  provider: string
  model: string
  status: ImageAttemptStatus
  costUsd: number | null
  estimated: boolean
  promptHash: string
}

export interface ImageUsageStore {
  /** Atomically claim a daily slot, or report duplicate/exhausted. */
  reserve(input: ReserveImageInput): Promise<ImageReservationOutcome>
  /** Refund a held slot after a provider failure. */
  release(reservationId: string): Promise<void>
  /** Keep the slot: the provider returned a usable image. */
  commit(reservationId: string): Promise<void>
  /** Append the attempt to the ledger. Never stores prompt text. */
  recordAttempt(record: ImageAttemptRecord): Promise<void>
  /** Current held count for the organization today. */
  getQuota(organizationId: string): Promise<ImageUsageQuota>
}

/** UTC day, matching the `day` column the quota is keyed on. */
export function todayUtc(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10)
}

/** SHA-256 of the prompt. The ledger stores this, never the prompt. */
export function imagePromptHash(prompt: string): string {
  return createHash('sha256').update(prompt, 'utf8').digest('hex')
}

/** STUDIO_IMAGE_DAILY_LIMIT, falling back to the documented default. */
export function resolveDailyImageLimit(env: NodeJS.ProcessEnv = process.env): number {
  const raw = Number(env.STUDIO_IMAGE_DAILY_LIMIT)
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : DEFAULT_DAILY_IMAGE_LIMIT
}

/** OPENAI_IMAGE_MODEL, falling back to the model available to this account. */
export function resolveImageModel(env: NodeJS.ProcessEnv = process.env): string {
  const raw = (env.OPENAI_IMAGE_MODEL ?? '').trim()
  return raw.length > 0 ? raw : DEFAULT_IMAGE_MODEL
}
