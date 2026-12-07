import { describe, expect, it } from 'vitest'
import type { DbClient } from '@/lib/db/types'
import {
  cacheAdvisory,
  contentHash,
  findUsableResearchRun,
  isDuplicateResearchKey,
  researchCacheKey,
} from '@/lib/intelligence/research-cache'
import {
  classifyFreshness,
  formatFreshnessLabel,
  freshnessForEvidence,
  staleRecommendationWarning,
} from '@/lib/intelligence/freshness'
import { listReviewQueue, projectReviewQueue } from '@/lib/training/review-queue'

const NOW = '2026-12-08T00:00:00.000Z'
const NOW_MS = Date.parse(NOW)

describe('classifyFreshness — bucket boundaries', () => {
  it('buckets by age in days: 1d fresh, 7d recent, 30d aging, beyond stale', () => {
    expect(classifyFreshness('2026-12-07T12:00:00Z', { now: NOW })).toBe('FRESH')
    expect(classifyFreshness('2026-12-07T00:00:00Z', { now: NOW })).toBe('FRESH')
    expect(classifyFreshness('2026-12-06T00:00:00Z', { now: NOW })).toBe('RECENT')
    expect(classifyFreshness('2026-12-01T00:00:00Z', { now: NOW })).toBe('RECENT')
    expect(classifyFreshness('2026-11-30T00:00:00Z', { now: NOW })).toBe('AGING')
    expect(classifyFreshness('2026-11-08T00:00:00Z', { now: NOW })).toBe('AGING')
    expect(classifyFreshness('2026-11-07T00:00:00Z', { now: NOW })).toBe('STALE')
  })

  it('honours a custom staleDays threshold', () => {
    expect(classifyFreshness('2026-11-24T00:00:00Z', { now: NOW, staleDays: 14 })).toBe('AGING')
    expect(classifyFreshness('2026-11-23T00:00:00Z', { now: NOW, staleDays: 14 })).toBe('STALE')
  })

  it('treats future instants as fresh and invalid input as UNKNOWN', () => {
    expect(classifyFreshness('2026-12-09T00:00:00Z', { now: NOW })).toBe('FRESH')
    expect(classifyFreshness('not-a-date', { now: NOW })).toBe('UNKNOWN')
    expect(classifyFreshness(null, { now: NOW })).toBe('UNKNOWN')
    expect(classifyFreshness('', { now: NOW })).toBe('UNKNOWN')
    expect(classifyFreshness('2026-12-01T00:00:00Z', { now: 'bad-now' })).toBe('UNKNOWN')
  })

  it('is timezone-safe: an explicit offset and Z denote the same instant', () => {
    expect(classifyFreshness('2026-12-07T05:00:00+05:00', { now: NOW })).toBe(
      classifyFreshness('2026-12-07T00:00:00Z', { now: NOW }),
    )
  })
})

describe('freshnessForEvidence — roll-up', () => {
  it('reports the worst bucket, the oldest/newest instants and the stale count', () => {
    const result = freshnessForEvidence(
      [
        { observedAt: '2026-12-07T00:00:00Z' },
        { publishedAt: '2026-12-05T00:00:00Z' },
        { capturedAt: '2026-11-01T00:00:00Z' },
      ],
      { now: NOW, staleDays: 30 },
    )
    expect(result.overall).toBe('STALE')
    expect(result.oldestAt).toBe('2026-11-01T00:00:00.000Z')
    expect(result.newestAt).toBe('2026-12-07T00:00:00.000Z')
    expect(result.staleCount).toBe(1)
  })

  it('ignores rows without a readable timestamp and stays UNKNOWN when none qualify', () => {
    expect(freshnessForEvidence([{ observedAt: 'nope' }, null, {}], { now: NOW })).toEqual({
      overall: 'UNKNOWN',
      oldestAt: null,
      newestAt: null,
      staleCount: 0,
    })
    expect(freshnessForEvidence([], { now: NOW }).overall).toBe('UNKNOWN')
  })

  it('accepts raw instants as well as objects', () => {
    const result = freshnessForEvidence(['2026-12-08T00:00:00Z', '2026-12-01T00:00:00Z'], { now: NOW })
    expect(result.overall).toBe('RECENT')
    expect(result.staleCount).toBe(0)
  })
})

describe('staleRecommendationWarning', () => {
  it('warns when the subject changed after the last outcome', () => {
    const warning = staleRecommendationWarning({
      lastOutcomeAt: '2026-12-01T00:00:00Z',
      subjectChangedAt: '2026-12-05T00:00:00Z',
      now: NOW,
    })
    expect(warning).toMatch(/subject changed/i)
  })

  it('warns when the last outcome is older than the staleness window', () => {
    expect(
      staleRecommendationWarning({ lastOutcomeAt: '2026-11-01T00:00:00Z', subjectChangedAt: null, now: NOW }),
    ).toMatch(/37 days old/i)
    expect(
      staleRecommendationWarning({
        lastOutcomeAt: '2026-11-01T00:00:00Z',
        subjectChangedAt: null,
        now: NOW,
        staleDays: 60,
      }),
    ).toBeNull()
  })

  it('stays quiet for a fresh outcome and for a missing outcome', () => {
    expect(
      staleRecommendationWarning({ lastOutcomeAt: '2026-12-07T00:00:00Z', subjectChangedAt: null, now: NOW }),
    ).toBeNull()
    expect(staleRecommendationWarning({ lastOutcomeAt: null, subjectChangedAt: null, now: NOW })).toBeNull()
    expect(
      staleRecommendationWarning({
        lastOutcomeAt: '2026-11-08T00:00:00Z',
        subjectChangedAt: null,
        now: NOW,
      }),
    ).toBeNull()
  })
})

describe('formatFreshnessLabel', () => {
  it('renders a human label and falls back to Unknown', () => {
    expect(formatFreshnessLabel('FRESH')).toBe('Fresh')
    expect(formatFreshnessLabel('STALE')).toBe('Stale')
    expect(formatFreshnessLabel(null)).toBe('Unknown')
    expect(formatFreshnessLabel(undefined)).toBe('Unknown')
  })
})

describe('contentHash — stable stringify', () => {
  it('is independent of object key order but sensitive to values and array order', () => {
    const a = contentHash({ a: 1, b: [2, 3], c: { d: 4 } })
    const b = contentHash({ c: { d: 4 }, a: 1, b: [2, 3] })
    expect(a).toBe(b)
    expect(a).not.toBe(contentHash({ a: 2, b: [2, 3], c: { d: 4 } }))
    expect(contentHash({ b: [2, 3] })).not.toBe(contentHash({ b: [3, 2] }))
  })

  it('is deterministic for null, undefined, numbers and strings', () => {
    expect(contentHash(null)).toBe(contentHash(null))
    expect(contentHash(undefined)).toBe(contentHash(undefined))
    expect(contentHash('x')).toBe(contentHash('x'))
    expect(contentHash(1.5)).toBe(contentHash(1.5))
    expect(typeof contentHash({})).toBe('string')
  })
})

describe('researchCacheKey + duplicate prevention', () => {
  it('normalizes query/profession so cosmetic differences hit the same key', () => {
    const a = researchCacheKey({ personaId: 'p1', profession: 'Engineering', query: 'Hiring React Developers' })
    const b = researchCacheKey({ personaId: 'p1', profession: 'engineering', query: '  hiring   react developers ' })
    expect(a).toBe(b)
  })

  it('detects duplicate keys across case and whitespace', () => {
    expect(isDuplicateResearchKey(['abc'], 'abc')).toBe(true)
    expect(isDuplicateResearchKey(['ABC'], ' abc ')).toBe(true)
    expect(isDuplicateResearchKey(['abc', null, undefined], 'ABC')).toBe(true)
    expect(isDuplicateResearchKey(['abc'], 'def')).toBe(false)
    expect(isDuplicateResearchKey([], 'abc')).toBe(false)
    expect(isDuplicateResearchKey(['abc'], '')).toBe(false)
  })
})

function researchClient(rows: Array<Record<string, unknown>>) {
  const builder: Record<string, unknown> = {}
  for (const method of ['select', 'eq', 'gte', 'order', 'limit']) builder[method] = () => builder
  builder.then = (resolve: (value: unknown) => unknown, reject?: (error: unknown) => unknown) =>
    Promise.resolve({ data: rows, error: null }).then(resolve, reject)
  return { from: () => builder } as unknown as DbClient
}

describe('findUsableResearchRun', () => {
  const KEY = researchCacheKey({ personaId: 'p1', profession: 'Engineering', query: 'Hiring React Developers' })

  function row(id: string, createdAt: string, query = 'hiring react developers') {
    return {
      id,
      persona_id: 'p1',
      profession: 'engineering',
      query,
      created_at: createdAt,
      completed_at: createdAt,
      findings: [{ id: 'f1' }],
      sources: [{ url: 'https://example.com' }],
    }
  }

  it('returns the newest successful run matching the key', async () => {
    const client = researchClient([
      row('older-match', '2026-12-06T00:00:00Z'),
      row('newest-match', '2026-12-07T00:00:00Z'),
    ])
    const run = await findUsableResearchRun(client, 'org1', KEY, { now: NOW_MS })
    expect(run?.id).toBe('newest-match')
    expect(run?.findingsCount).toBe(1)
    expect(run?.sourcesCount).toBe(1)
  })

  it('returns null when no run matches the key', async () => {
    const client = researchClient([row('other', '2026-12-07T00:00:00Z', 'a different query')])
    expect(await findUsableResearchRun(client, 'org1', KEY, { now: NOW_MS })).toBeNull()
  })

  it('throws on a lookup error instead of fabricating a cache hit', async () => {
    const builder: Record<string, unknown> = {}
    for (const method of ['select', 'eq', 'gte', 'order', 'limit']) builder[method] = () => builder
    builder.then = (resolve: (value: unknown) => unknown, reject?: (error: unknown) => unknown) =>
      Promise.resolve({ data: null, error: { message: 'boom' } }).then(resolve, reject)
    const client = { from: () => builder } as unknown as DbClient
    await expect(findUsableResearchRun(client, 'org1', KEY, { now: NOW_MS })).rejects.toThrow('boom')
  })
})

describe('cacheAdvisory', () => {
  it('advises reuse inside the window and a fresh search outside it', () => {
    const run = {
      id: 'r1',
      personaId: 'p1',
      profession: 'engineering',
      query: 'q',
      createdAt: '2026-12-07T12:00:00Z',
      completedAt: null,
      findingsCount: 1,
      sourcesCount: 1,
    }
    const fresh = cacheAdvisory(run, { now: NOW_MS, ttlHours: 24 })
    expect(fresh.reused).toBe(true)
    expect(fresh.reason).toMatch(/within the 24h window/)

    expect(cacheAdvisory(null, { now: NOW_MS }).reused).toBe(false)
    const stale = cacheAdvisory(run, { now: NOW_MS, ttlHours: 6 })
    expect(stale.reused).toBe(false)
    expect(stale.reason).toMatch(/fresh search/)
  })
})

describe('projectReviewQueue — ordering and projection', () => {
  const rows = [
    { rep_id: 'r2', rep_name: 'B', exercise_id: 'd1-e2', status: 'submitted', completed_at: '2026-12-07T00:00:00Z', updated_at: null },
    { rep_id: 'r1', rep_name: 'A', exercise_id: 'd1-e1', status: 'submitted', completed_at: '2026-12-01T00:00:00Z', updated_at: null },
    { rep_id: 'r1', rep_name: 'A', exercise_id: 'd1-e3', status: 'passed', completed_at: '2026-12-02T00:00:00Z', updated_at: null },
    { rep_id: 'r3', rep_name: 'C', exercise_id: 'd2-e1', status: 'submitted', completed_at: null, updated_at: '2026-12-05T00:00:00Z' },
  ]

  it('keeps only submitted work and sorts oldest first', () => {
    const items = projectReviewQueue(rows, NOW_MS)
    expect(items.map((item) => item.exerciseId)).toEqual(['d1-e1', 'd2-e1', 'd1-e2'])
    expect(items[0].repName).toBe('A')
    expect(items[0].daysWaiting).toBe(7)
    expect(items[1].submittedAt).toBe('2026-12-05T00:00:00.000Z')
    expect(items[1].daysWaiting).toBe(3)
  })

  it('sorts undated rows last and falls back to Unknown rep', () => {
    const items = projectReviewQueue(
      [
        { rep_id: 'r9', rep_name: null, exercise_id: 'd9-e1', status: 'submitted', completed_at: null, updated_at: null },
        { rep_id: 'r1', rep_name: 'A', exercise_id: 'd1-e1', status: 'submitted', completed_at: '2026-12-01T00:00:00Z', updated_at: null },
      ],
      NOW_MS,
    )
    expect(items[0].exerciseId).toBe('d1-e1')
    expect(items[1].repName).toBe('Unknown rep')
    expect(items[1].submittedAt).toBeNull()
    expect(items[1].daysWaiting).toBe(0)
  })
})

describe('listReviewQueue — DB read', () => {
  it('joins rep names and returns the projected queue for the organization', async () => {
    const tables: Record<string, Array<Record<string, unknown>>> = {
      reps: [
        { id: 'r1', name: 'A' },
        { id: 'r2', name: 'B' },
      ],
      training_progress: [
        { rep_id: 'r2', exercise_id: 'd1-e2', status: 'submitted', completed_at: '2026-12-07T00:00:00Z', updated_at: null },
        { rep_id: 'r1', exercise_id: 'd1-e1', status: 'submitted', completed_at: '2026-12-01T00:00:00Z', updated_at: null },
      ],
    }
    const builderFor = (table: string) => {
      const builder: Record<string, unknown> = {}
      for (const method of ['select', 'eq', 'limit']) builder[method] = () => builder
      builder.then = (resolve: (value: unknown) => unknown, reject?: (error: unknown) => unknown) =>
        Promise.resolve({ data: tables[table] ?? [], error: null }).then(resolve, reject)
      return builder
    }
    const client = { from: (table: string) => builderFor(table) } as unknown as DbClient

    const items = await listReviewQueue(client, 'org1')
    expect(items.map((item) => item.exerciseId)).toEqual(['d1-e1', 'd1-e2'])
    expect(items[0].repName).toBe('A')
  })
})
