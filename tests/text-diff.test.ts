import { describe, expect, it } from 'vitest'
import { diffStats, diffText } from '@/lib/content/editorial/text-diff'

describe('diffText', () => {
  it('marks inserted and removed words and keeps unchanged text', () => {
    expect(diffText('the cat sat', 'the dog sat')).toEqual([
      { op: 'same', text: 'the ' },
      { op: 'removed', text: 'cat' },
      { op: 'added', text: 'dog' },
      { op: 'same', text: ' sat' },
    ])
  })

  it('handles insertions from empty and identical input', () => {
    expect(diffText('', 'a b')).toEqual([{ op: 'added', text: 'a b' }])
    expect(diffText('same text', 'same text')).toEqual([{ op: 'same', text: 'same text' }])
    expect(diffText('', '')).toEqual([])
  })

  it('counts added and removed words', () => {
    expect(diffStats(diffText('the cat sat', 'the dog sat'))).toEqual({ added: 1, removed: 1 })
    expect(diffStats(diffText('a b c', 'a b c d'))).toEqual({ added: 1, removed: 0 })
  })
})
