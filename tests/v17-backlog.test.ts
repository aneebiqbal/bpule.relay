/**
 * V17 backlog — owned-file contracts.
 *
 * Item 6: time rendering must be hydration-safe. A date formatted in an
 * explicit timezone is identical on the server and the client; an implicit
 * `toLocaleDateString()` is not (production /dashboard React #418).
 *
 * Item 7: the analyzer reuse caches are process-local. The cache/dedup scopes
 * make that explicit and give a multi-instance deployment one namespace to pin.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { formatDateInTimezone, formatRelativeTime, timeAgo } from '@/lib/ui/time'
import { ContentCache, resolveCacheScope } from '@/lib/ai/cache'
import { clearDedup, deduplicated } from '@/lib/ai/dedup'

describe('hydration-safe time rendering (item 6)', () => {
  it('formats the same instant by explicit timezone, never by runtime zone', () => {
    const iso = '2026-12-07T20:00:00Z'
    expect(formatDateInTimezone(iso, 'UTC')).toBe('12/7/2026')
    expect(formatDateInTimezone(iso, 'Asia/Karachi')).toBe('12/8/2026')
  })

  it('returns null for empty, invalid or unknown-zone input', () => {
    expect(formatDateInTimezone(null, 'UTC')).toBeNull()
    expect(formatDateInTimezone('not-a-date', 'UTC')).toBeNull()
    expect(formatDateInTimezone('2026-12-07T20:00:00Z', 'Not/AZone')).toBeNull()
  })

  it('relative helpers refuse a non-finite clock instead of emitting NaN', () => {
    expect(formatRelativeTime('2026-12-07T20:00:00Z', Number.NaN)).toBe('')
    expect(timeAgo('2026-12-07T20:00:00Z', Number.NaN)).toBe('')
  })

  it('relative helpers are pure in the caller-supplied clock', () => {
    const now = Date.parse('2026-12-07T21:00:00Z')
    expect(formatRelativeTime('2026-12-07T20:30:00Z', now)).toBe('30m')
    expect(timeAgo('2026-12-07T19:00:00Z', now)).toBe('2h ago')
  })
})

describe('cache scope (item 7)', () => {
  afterEach(() => {
    delete process.env.RELAY_CACHE_NAMESPACE
    delete process.env.RELAY_CACHE_SHARED
    clearDedup()
  })

  it('defaults to a process-local, empty namespace', () => {
    const cache = new ContentCache<string>()
    expect(cache.shared).toBe(false)
  })

  it('declares a shared store and a pinned namespace', () => {
    const cache = new ContentCache<string>({ namespace: 'relay-prod', shared: true })
    expect(cache.shared).toBe(true)
    cache.set('k', 'v')
    expect(cache.get('k')).toBe('v')
  })

  it('isolates entries by namespace', () => {
    const a = new ContentCache<string>({ namespace: 'a' })
    const b = new ContentCache<string>({ namespace: 'b' })
    a.set('k', 'va')
    expect(b.get('k')).toBeNull()
  })

  it('reads the namespace/shared flag from the environment', () => {
    expect(resolveCacheScope({ RELAY_CACHE_NAMESPACE: ' prod ', RELAY_CACHE_SHARED: '1' } as NodeJS.ProcessEnv)).toEqual({
      namespace: 'prod',
      shared: true,
    })
    expect(resolveCacheScope({} as NodeJS.ProcessEnv)).toEqual({ namespace: '', shared: false })
  })

  it('namespaces in-flight dedupe work', async () => {
    process.env.RELAY_CACHE_NAMESPACE = 'ns'
    let calls = 0
    const work = async () => {
      calls += 1
      await new Promise((resolve) => setTimeout(resolve, 10))
      return 'x'
    }
    const [a, b] = await Promise.all([deduplicated('k', work), deduplicated('k', work)])
    expect(calls).toBe(1)
    expect([a, b]).toEqual(['x', 'x'])
  })
})

describe('upwork backfill rollback (item 2)', () => {
  it('clears only retrospective evidence', () => {
    const script = readFileSync('scripts/upwork-backfill-application-fit.ts', 'utf8')
    expect(script).toContain('--rollback')
    expect(script).toContain(".eq('fit_evidence_retrospective', true)")
    expect(script).toContain('fit_evidence_retrospective: null')
  })
})
