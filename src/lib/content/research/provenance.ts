import type { EvidenceQuality } from '@/lib/domain/types'

/** A verified source. `publishedAt` is null when the outlet exposes no date; `relevance` is 0..1. */
export interface SourceRecord {
  url: string
  title: string
  publishedAt: string | null
  fetchedAt: string
  relevance: number
  professionTags: string[]
  evidenceQuality: EvidenceQuality
  excerpt?: string
}

const HOUR_MS = 3_600_000

/** Stale only when a parseable publication date is older than `maxAgeHours`; undated is unknown, not stale. */
export function isSourceStale(source: SourceRecord, maxAgeHours: number): boolean {
  if (!source.publishedAt) return false
  const published = Date.parse(source.publishedAt)
  if (Number.isNaN(published)) return false
  return (Date.now() - published) / HOUR_MS > maxAgeHours
}

export function describeSource(source: SourceRecord): string {
  const parsed = source.publishedAt ? Date.parse(source.publishedAt) : Number.NaN
  const date = Number.isNaN(parsed) ? 'undated' : new Date(parsed).toISOString().slice(0, 10)
  return `"${source.title}" — ${source.evidenceQuality} evidence, relevance ${source.relevance.toFixed(2)}, ${date}, ${source.url}`
}
