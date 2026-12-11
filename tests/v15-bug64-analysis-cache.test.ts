import { describe, expect, it } from 'vitest'
import { analysisContentFingerprint, analysisFingerprint } from '@/lib/prospect/analysis-fingerprint'
import { deduplicated } from '@/lib/ai/dedup'
import { cacheKey } from '@/lib/ai/runtime'

/**
 * BUG-64 — repeated analysis must reuse valid work and invalidate on content
 * change. The old key used `rawText.slice(0, 200)` plus length, so two pastes
 * with the same prefix and length collided and a modified tail returned stale
 * results.
 */
const BASE = {
  rawText: 'Dana Reyes\nHead of Engineering at FreightStack\nWe are rebuilding our dispatch pipeline.',
  profileId: 'profile-a',
  identityId: 'identity-a',
  orgId: 'org-1',
  generateNote: false,
}

describe('analysisFingerprint (BUG-64)', () => {
  it('changes when only the tail changes, even with the same length and prefix', () => {
    // A shared 200+ character prefix and an identical total length: the old
    // key could not tell these apart.
    const prefix = 'Dana Reyes\nHead of Engineering at FreightStack\n' + 'We are rebuilding our dispatch pipeline. '.repeat(6)
    const a = `${prefix}AAAA`
    const b = `${prefix}BBBB`
    expect(a.length).toBe(b.length)
    expect(a.slice(0, 200)).toBe(b.slice(0, 200))
    expect(analysisFingerprint({ ...BASE, rawText: a })).not.toBe(analysisFingerprint({ ...BASE, rawText: b }))
  })

  it('is stable for identical content', () => {
    expect(analysisFingerprint(BASE)).toBe(analysisFingerprint(BASE))
  })

  it('still changes when the organization or selected profile changes', () => {
    expect(analysisFingerprint({ ...BASE, orgId: 'org-2' })).not.toBe(analysisFingerprint(BASE))
    expect(analysisFingerprint({ ...BASE, profileId: 'profile-b' })).not.toBe(analysisFingerprint(BASE))
  })
})

describe('analysisContentFingerprint (BUG-64)', () => {
  it('is independent of the selected profile, so a profile change reuses the extraction', () => {
    const a = analysisContentFingerprint({ rawText: BASE.rawText, orgId: BASE.orgId })
    const b = analysisContentFingerprint({ rawText: BASE.rawText, orgId: BASE.orgId })
    expect(a).toBe(b)
  })

  it('changes when the content or organization changes', () => {
    const base = analysisContentFingerprint({ rawText: BASE.rawText, orgId: BASE.orgId })
    expect(analysisContentFingerprint({ rawText: `${BASE.rawText} Different.`, orgId: BASE.orgId })).not.toBe(base)
    expect(analysisContentFingerprint({ rawText: BASE.rawText, orgId: 'org-2' })).not.toBe(base)
  })
})

describe('deduplicated (BUG-64 concurrent requests)', () => {
  it('shares one in-flight execution for identical keys', async () => {
    let calls = 0
    const work = async () => {
      calls += 1
      await new Promise((resolve) => setTimeout(resolve, 20))
      return 'result'
    }
    const [a, b, c] = await Promise.all([
      deduplicated('same-key', work),
      deduplicated('same-key', work),
      deduplicated('same-key', work),
    ])
    expect(calls).toBe(1)
    expect([a, b, c]).toEqual(['result', 'result', 'result'])
  })

  it('does not share across different keys', async () => {
    let calls = 0
    const work = async () => {
      calls += 1
      return calls
    }
    await Promise.all([deduplicated('key-a', work), deduplicated('key-b', work)])
    expect(calls).toBe(2)
  })
})

describe('runtime cache salt (BUG-64 Upwork analyzer)', () => {
  const base = {
    task: 'FAST_STRUCTURED',
    system: 'sys',
    user: 'first 10k of a long paste',
    promptVersion: 'upwork-extract',
    schemaName: 'upwork_extraction',
    organizationId: 'org-1',
  }

  it('keys the cache on the full-content salt, so a tail edit cannot collide', () => {
    expect(cacheKey({ ...base, cacheSalt: 'content-a' })).not.toBe(cacheKey({ ...base, cacheSalt: 'content-b' }))
  })

  it('leaves existing keys unchanged when no salt is supplied', () => {
    expect(cacheKey(base)).toBe(cacheKey(base))
    expect(cacheKey(base)).not.toBe(cacheKey({ ...base, cacheSalt: 'content-a' }))
  })
})
