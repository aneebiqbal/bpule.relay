/**
 * BUG-62 — Upwork paste keyboard contract.
 *
 * Enter commits the paste exactly like the Extract button. Ctrl/Cmd+Enter and
 * Shift+Enter insert a newline so a multi-line job description stays editable.
 * Kept as a pure predicate so the interaction is testable without a DOM.
 */
export interface PasteKeyEvent {
  key: string
  metaKey: boolean
  ctrlKey: boolean
  shiftKey: boolean
}

export function shouldSubmitOnPasteEnter(event: PasteKeyEvent): boolean {
  return event.key === 'Enter' && !event.metaKey && !event.ctrlKey && !event.shiftKey
}

/**
 * Insert a newline at the caret. Chromium does not insert one natively for
 * Ctrl/Cmd+Enter in a textarea, so the handler does it explicitly to keep the
 * "Ctrl / Cmd + Enter for a new line" hint true.
 */
export function insertPasteNewline(value: string, start: number, end: number = start): string {
  return `${value.slice(0, start)}\n${value.slice(end)}`
}
