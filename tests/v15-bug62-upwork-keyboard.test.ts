import { describe, expect, it } from 'vitest'
import { insertPasteNewline, shouldSubmitOnPasteEnter } from '@/lib/upwork/keyboard'

/**
 * BUG-62 — Enter commits the paste; Ctrl/Cmd+Enter and Shift+Enter keep the
 * newline so multi-line job descriptions stay editable.
 */
describe('shouldSubmitOnPasteEnter (BUG-62)', () => {
  it('submits on a bare Enter', () => {
    expect(shouldSubmitOnPasteEnter({ key: 'Enter', metaKey: false, ctrlKey: false, shiftKey: false })).toBe(true)
  })

  it('does not submit on Ctrl/Cmd+Enter (newline for a multi-line description)', () => {
    expect(shouldSubmitOnPasteEnter({ key: 'Enter', metaKey: true, ctrlKey: false, shiftKey: false })).toBe(false)
    expect(shouldSubmitOnPasteEnter({ key: 'Enter', metaKey: false, ctrlKey: true, shiftKey: false })).toBe(false)
  })

  it('does not submit on Shift+Enter', () => {
    expect(shouldSubmitOnPasteEnter({ key: 'Enter', metaKey: false, ctrlKey: false, shiftKey: true })).toBe(false)
  })

  it('ignores other keys', () => {
    expect(shouldSubmitOnPasteEnter({ key: 'a', metaKey: false, ctrlKey: false, shiftKey: false })).toBe(false)
  })
})

describe('insertPasteNewline (BUG-62)', () => {
  it('inserts a newline at the caret', () => {
    expect(insertPasteNewline('line oneline two', 8)).toBe('line one\nline two')
  })

  it('replaces the selected range', () => {
    expect(insertPasteNewline('abcdef', 2, 4)).toBe('ab\nef')
  })
})
