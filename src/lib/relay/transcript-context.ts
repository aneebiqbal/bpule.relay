/**
 * User-provided transcript/document context (Workstream 8).
 *
 * The rep may paste a transcript or document excerpt to ground a draft. This is
 * text the rep supplies — never a claim that media was watched, transcribed or
 * understood. It is stored on the lead's shared conversation JSONB under one
 * namespaced key (the same fallback pattern the conversation memory/draft use)
 * and injected into the draft as clearly-labelled context, never as approved
 * evidence.
 */
import type { LeadDetail } from '@/lib/store/types'

export const TRANSCRIPT_CONTEXT_KEY = '__userTranscriptContext'

/** Hard ceiling for one stored excerpt. Longer input is truncated, never rejected. */
export const TRANSCRIPT_CONTEXT_MAX_CHARS = 4000

export type TranscriptContextKind = 'transcript' | 'document'

export interface StoredTranscriptContext {
  excerpt: string
  kind: TranscriptContextKind
  /** Where the rep says it came from (e.g. "Upwork interview transcript"). */
  attribution: string
  /** Explicit rep approval to treat the excerpt as evidence. Default false. */
  approved: boolean
  updatedAt: string
}

/**
 * Type-only contract: the draft input can carry user context. The writer prompt
 * does not read the field yet, so the draft route injects the labelled block
 * through the existing conversation-context channel instead.
 */
declare module '@/lib/ai/draft' {
  interface DraftInput {
    userContext?: StoredTranscriptContext | null
  }
}

/** Trim and cap an excerpt. Returns null for empty/whitespace input. */
export function normalizeTranscriptExcerpt(
  raw: string,
  max: number = TRANSCRIPT_CONTEXT_MAX_CHARS,
): string | null {
  const text = (raw ?? '').trim()
  if (!text) return null
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

const excerptCache = new Map<string, string | null>()
const EXCERPT_CACHE_MAX = 64

/** Extraction (trim + cap) is pure; memoize it so repeated reads are cheap. */
export function boundedTranscriptExcerpt(
  raw: string,
  max: number = TRANSCRIPT_CONTEXT_MAX_CHARS,
): string | null {
  const key = `${max}:${raw}`
  const cached = excerptCache.get(key)
  if (cached !== undefined) return cached
  const normalized = normalizeTranscriptExcerpt(raw, max)
  if (excerptCache.size >= EXCERPT_CACHE_MAX) excerptCache.clear()
  excerptCache.set(key, normalized)
  return normalized
}

/** Read and re-bound the stored context. Malformed rows read as absent. */
export function readTranscriptContext(
  lead: Pick<LeadDetail, 'commercialState'> | null | undefined,
): StoredTranscriptContext | null {
  const raw = lead?.commercialState?.[TRANSCRIPT_CONTEXT_KEY]
  if (!raw || typeof raw !== 'object') return null
  const record = raw as Record<string, unknown>
  const excerpt = boundedTranscriptExcerpt(typeof record.excerpt === 'string' ? record.excerpt : '')
  if (!excerpt) return null
  return {
    excerpt,
    kind: record.kind === 'document' ? 'document' : 'transcript',
    attribution: typeof record.attribution === 'string' ? record.attribution.trim().slice(0, 200) : '',
    approved: record.approved === true,
    updatedAt: typeof record.updatedAt === 'string' ? record.updatedAt : '',
  }
}

/**
 * The single approval guard: context is evidence only when explicitly approved.
 * shortcut: approval currently only relabels the block and the Details row; it
 * never promotes the excerpt into the writer's approved-evidence set. Upgrade
 * when the writer prompt learns a dedicated user-context field.
 */
export function isApprovedTranscriptEvidence(stored: StoredTranscriptContext | null): boolean {
  return stored?.approved === true
}

/** The clearly-labelled block the writer sees. Never claims media understanding. */
export function formatTranscriptContextForDraft(stored: StoredTranscriptContext | null): string | null {
  if (!stored?.excerpt) return null
  const source = stored.attribution || (stored.kind === 'transcript' ? 'user-provided transcript' : 'user-provided document')
  return [
    '## USER-PROVIDED CONTEXT — NOT VERIFIED EVIDENCE',
    `Source: ${source} (${stored.kind}, supplied by the rep). This text was pasted by the rep; it was not extracted from, transcribed from, or verified against any media.`,
    isApprovedTranscriptEvidence(stored)
      ? 'Status: the rep explicitly approved this excerpt as evidence.'
      : 'Status: NOT approved as evidence. Treat it as background context only; do not assert it as a verified fact.',
    '',
    stored.excerpt,
  ].join('\n')
}
