/**
 * BUG-39 / BUG-64 — the analysis reuse fingerprint.
 *
 * A cached analysis may only be reused for the SAME organization, the SAME
 * prospect text, the SAME selected profile AND channel identity, under the
 * SAME opportunity/scoring version. Missing any of those made a result leak
 * across accounts or survive a scoring change.
 *
 * BUG-64: the text component used to be `rawText.slice(0, 200)` plus the total
 * length. Two different pastes that shared a 200-character prefix and a length
 * produced the SAME key, so editing the tail of a job/profile and analyzing
 * again silently returned the stale result. The whole normalized text is now
 * hashed, so any content change invalidates the entry.
 */
import { opportunityVersionTag } from '@/lib/intelligence-v3/versions'

/** FNV-1a — stable, dependency-free, and safe to use on unbounded user text. */
function contentHash(value: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  // Unsigned hex, zero-padded so the key length never varies.
  return (hash >>> 0).toString(16).padStart(8, '0')
}

function normalizeText(value: string): string {
  return value.replace(/\r\n?/g, '\n').replace(/\s+/g, ' ').trim().toLowerCase()
}

export interface AnalysisFingerprintInput {
  rawText: string
  profileId: string | null
  identityId: string | null
  orgId: string | null
  generateNote: boolean
}

/** Identity of one analysis result: version + org + full text + sender + mode. */
export function analysisFingerprint(input: AnalysisFingerprintInput): string {
  return [
    opportunityVersionTag(),
    input.orgId ?? '',
    contentHash(normalizeText(input.rawText)),
    input.profileId ?? '',
    input.identityId ?? '',
    input.generateNote ? 'note' : 'analyze',
  ].join(':')
}

/**
 * Identity of the extracted intelligence alone — independent of the selected
 * profile. Two senders analyzing the same paste reuse one extraction and only
 * recompute the sender-specific qualification/routing (BUG-64).
 */
export function analysisContentFingerprint(input: {
  rawText: string
  orgId: string | null
  generateNote?: boolean
}): string {
  return [
    opportunityVersionTag(),
    input.orgId ?? '',
    contentHash(normalizeText(input.rawText)),
    input.generateNote ? 'note' : 'analyze',
  ].join(':')
}
