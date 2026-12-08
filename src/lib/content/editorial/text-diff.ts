/**
 * Readable word-level diff for revision previews and AI before/after. Pure.
 * LCS over word/whitespace tokens; falls back to a line diff for very long
 * inputs so the table stays bounded.
 */
export type DiffOp = 'same' | 'added' | 'removed'

export interface DiffPart {
  op: DiffOp
  text: string
}

const MAX_CELLS = 4_000_000

function tokenize(text: string, byLine: boolean): string[] {
  if (!text) return []
  return byLine ? text.split(/(?<=\n)/) : text.split(/(\s+)/).filter((token) => token !== '')
}

function lcsDiff(a: string[], b: string[]): DiffPart[] {
  // Trim the common prefix/suffix first: edits are usually local.
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1
  let endA = a.length
  let endB = b.length
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA -= 1; endB -= 1 }

  const midA = a.slice(start, endA)
  const midB = b.slice(start, endB)
  const n = midA.length
  const m = midB.length
  const parts: DiffPart[] = []
  const push = (op: DiffOp, text: string) => {
    if (!text) return
    const last = parts[parts.length - 1]
    if (last && last.op === op) last.text += text
    else parts.push({ op, text })
  }

  push('same', a.slice(0, start).join(''))

  if (n === 0 || m === 0) {
    push('removed', midA.join(''))
    push('added', midB.join(''))
  } else {
    const width = m + 1
    const table = new Uint32Array((n + 1) * width)
    for (let i = n - 1; i >= 0; i -= 1) {
      for (let j = m - 1; j >= 0; j -= 1) {
        table[i * width + j] = midA[i] === midB[j]
          ? table[(i + 1) * width + j + 1] + 1
          : Math.max(table[(i + 1) * width + j], table[i * width + j + 1])
      }
    }
    let i = 0
    let j = 0
    while (i < n && j < m) {
      if (midA[i] === midB[j]) { push('same', midA[i]); i += 1; j += 1 }
      else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) { push('removed', midA[i]); i += 1 }
      else { push('added', midB[j]); j += 1 }
    }
    while (i < n) { push('removed', midA[i]); i += 1 }
    while (j < m) { push('added', midB[j]); j += 1 }
  }

  push('same', a.slice(endA).join(''))
  return parts
}

export function diffText(before: string, after: string): DiffPart[] {
  if (before === after) return before ? [{ op: 'same', text: before }] : []
  const wordsA = tokenize(before, false)
  const wordsB = tokenize(after, false)
  if (wordsA.length * wordsB.length <= MAX_CELLS) return lcsDiff(wordsA, wordsB)
  const linesA = tokenize(before, true)
  const linesB = tokenize(after, true)
  if (linesA.length * linesB.length <= MAX_CELLS) return lcsDiff(linesA, linesB)
  return [{ op: 'removed', text: before }, { op: 'added', text: after }]
}

export function diffStats(parts: DiffPart[]): { added: number; removed: number } {
  let added = 0
  let removed = 0
  for (const part of parts) {
    const words = part.text.trim() ? part.text.trim().split(/\s+/).length : 0
    if (part.op === 'added') added += words
    if (part.op === 'removed') removed += words
  }
  return { added, removed }
}
