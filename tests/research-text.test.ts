import { describe, expect, it } from 'vitest'
import {
  clip,
  containment,
  findVerbatim,
  hostOf,
  jaccard,
  normalizeForMatch,
  overlapCount,
  tokenize,
  tokenSet,
} from '@/lib/content/research/text'

describe('research text helpers', () => {
  it('tokenizes, drops stopwords and stems', () => {
    expect(tokenize('The quick brown fox jumps over the lazy dog')).toEqual(['quick', 'brown', 'fox', 'jump', 'lazy', 'dog'])
    expect(tokenize('')).toEqual([])
    expect(tokenize('hr ai ux')).toEqual(['hr', 'ai', 'ux'])
  })

  it('computes jaccard / containment / overlap', () => {
    const a = tokenSet('hr hiring strategy')
    const b = tokenSet('hr recruiting strategy')
    expect(jaccard(a, b)).toBe(0.5)
    expect(containment(a, b)).toBeCloseTo(2 / 3)
    expect(overlapCount(a, b)).toBe(2)
    expect(jaccard(new Set(), b)).toBe(0)
  })

  it('normalizes and finds verbatim quotes', () => {
    expect(normalizeForMatch('  “Hello—World”  ')).toBe('"hello-world"')
    expect(findVerbatim('The report said: hiring is up. More text.', 'hiring is up')).toBe('hiring is up')
    expect(findVerbatim('short', 'too short')).toBeNull()
  })

  it('clips and extracts hosts', () => {
    expect(clip('a b c d e', 7)).toBe('a b c…')
    expect(hostOf('https://WWW.Example.com/x')).toBe('example.com')
    expect(hostOf('not a url')).toBe('')
  })
})
