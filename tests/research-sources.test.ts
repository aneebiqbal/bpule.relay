import { describe, it, expect } from 'vitest'
import { getProfession, listProfessions, PROFESSIONS } from '@/lib/content/research/professions'
import { describeSource, isSourceStale, type SourceRecord } from '@/lib/content/research/provenance'

const REQUIRED = ['software-engineer', 'founder', 'hr', 'recruiting', 'marketing', 'product', 'design', 'writer']
const source = (overrides: Partial<SourceRecord> = {}): SourceRecord => ({
  url: 'https://example.com/a',
  title: 'A source',
  publishedAt: new Date().toISOString(),
  fetchedAt: new Date().toISOString(),
  relevance: 0.5,
  professionTags: ['software-engineering'],
  evidenceQuality: 'medium',
  ...overrides,
})

describe('profession coverage', () => {
  it('covers every required profession with >=4 source-specific outlets and no generic search entries', () => {
    expect(listProfessions()).toEqual(expect.arrayContaining(REQUIRED))
    for (const key of REQUIRED) {
      const profile = getProfession(key)!
      expect(profile.sources.length, key).toBeGreaterThanOrEqual(4)
      for (const entry of profile.sources) {
        expect(entry.outlet.length, `${key}:${entry.outlet}`).toBeGreaterThan(0)
        expect(entry.query.length, `${key}:${entry.outlet}`).toBeGreaterThan(3)
        expect(entry.feedUrl ?? entry.trendSourceKey ?? '', `${key}:${entry.outlet}`).toBeTruthy()
        const haystack = `${entry.outlet} ${entry.query} ${entry.feedUrl ?? ''}`.toLowerCase()
        expect(haystack, `${key}:${entry.outlet}`).not.toContain('google')
        expect(haystack).not.toContain('search engine')
      }
    }
  })
})

describe('source provenance', () => {
  it('flags a source older than maxAgeHours and treats undated sources as unknown', () => {
    const twoHoursAgo = new Date(Date.now() - 2 * 3_600_000).toISOString()
    expect(isSourceStale(source({ publishedAt: twoHoursAgo }), 1)).toBe(true)
    expect(isSourceStale(source({ publishedAt: twoHoursAgo }), 3)).toBe(false)
    expect(isSourceStale(source({ publishedAt: null }), 0)).toBe(false)
  })

  it('describes a source with its title, quality and url', () => {
    const text = describeSource(source({ title: 'Postmortems', evidenceQuality: 'high', url: 'https://example.com/p' }))
    expect(text).toContain('Postmortems')
    expect(text).toContain('high')
    expect(text).toContain('https://example.com/p')
  })
})
