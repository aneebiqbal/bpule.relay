/**
 * Canonical Upwork job identity and deduplication.
 *
 * A job is one canonical record no matter how many reps capture it or how many
 * profiles match it. Identity is, in order:
 *   1. an Upwork job id in the URL (`/jobs/~01abc...`, `?job_id=`, `/apply/...`)
 *   2. an explicit canonical id supplied by an approved integration
 *   3. a content hash of the normalized title + description
 *
 * A content hash is a fallback, not a claim: two different jobs with identical
 * text are almost always the same repost, but the UI must never call it a
 * verified Upwork id.
 */
import { createHash } from 'node:crypto'

export const CAPTURE_IDENTITY_VERSION = 'upwork_capture_identity_v1'

const UPWORK_HOSTS = new Set(['upwork.com', 'www.upwork.com'])

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

/** Normalize text for identity: case/whitespace/punctuation-insensitive. */
export function normalizeIdentityText(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFKC')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

export interface CanonicalJobIdentity {
  key: string
  /** The Upwork job id when the URL carried one; null for a content fallback. */
  upworkJobId: string | null
  /** True when the identity is a verified Upwork id rather than a content hash. */
  verified: boolean
  contentHash: string
}

function upworkIdFromUrl(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) return null
  let url: URL
  try {
    url = new URL(rawUrl)
  } catch {
    return null
  }
  if (!UPWORK_HOSTS.has(url.hostname.toLowerCase())) return null
  const fromQuery = url.searchParams.get('job_id') ?? url.searchParams.get('jobId')
  if (fromQuery && /^[A-Za-z0-9~_-]{6,}$/.test(fromQuery)) return fromQuery.replace(/^~/, '')
  // /jobs/~01abc... and /freelance-jobs/apply/~01abc... and /ab/proposals/...
  const match = url.pathname.match(/~(01[0-9a-f]{10,}|[0-9a-f]{16,})/i)
    ?? url.pathname.match(/(?:jobs|apply|proposals)\/([A-Za-z0-9_-]{16,})/)
  return match ? match[1] : null
}

export function canonicalJobIdentity(input: {
  url?: string | null
  canonicalId?: string | null
  title?: string | null
  description?: string | null
}): CanonicalJobIdentity {
  const contentSource = `${input.title ?? ''}\n${input.description ?? ''}`
  const contentHash = sha256(normalizeIdentityText(contentSource) || sha256(''))
  const urlId = upworkIdFromUrl(input.url ?? null)
  const explicit = input.canonicalId?.trim()
  const upworkJobId = urlId ?? (explicit && /^[A-Za-z0-9_-]{6,}$/.test(explicit) ? explicit : null)
  if (upworkJobId) {
    return { key: `upwork:job:${upworkJobId}`, upworkJobId, verified: true, contentHash }
  }
  return { key: `upwork:content:${contentHash}`, upworkJobId: null, verified: false, contentHash }
}

/** Hash of the captured source text, used to skip re-processing identical pastes. */
export function captureSourceHash(rawInput: string): string {
  return sha256(rawInput.replace(/\r\n?/g, '\n').trim())
}

/**
 * Detect a duplicate capture for the same canonical job inside one organization.
 * The caller supplies the existing captures; a duplicate is the same source key
 * with the same source hash (identical paste) or the same verified job id.
 */
export function isDuplicateCapture<T extends { sourceKey: string; sourceHash: string }>(
  candidate: { sourceKey: string; sourceHash: string },
  existing: readonly T[],
): boolean {
  return existing.some((row) => row.sourceKey === candidate.sourceKey && row.sourceHash === candidate.sourceHash)
    || existing.some((row) => row.sourceKey === candidate.sourceKey && candidate.sourceKey.startsWith('upwork:job:'))
}
