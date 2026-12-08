/**
 * Lexical helpers shared by the research stages and the idea filters.
 * Pure and dependency-free (safe to import from tests and client code).
 */

const STOPWORDS = new Set(
  `a about above after again against all also am an and any are as at be because been before being below between both but by can
could did do does doing down during each few for from further had has have having he her here hers him his how i if in into is it
its just me more most my new no nor not now of off on once only or other our ours out over own same she should so some such than
that the their theirs them then there these they this those through to too under until up very was we were what when where which
while who whom why will with would you your yours get got one two three says said say make made many much may might must like via
per vs versus amid among around across within without using use used year years week weeks day days today month months`.split(/\s+/),
)

/** Short tokens that carry meaning in professional topics and must survive the length filter. */
const SHORT_KEEP = new Set(['hr', 'ai', 'ux', 'ui', 'pr', 'seo', 'b2b', 'b2c', 'cx', 'ml', 'qa', 'vc', 'dei', 'ceo', 'cto', 'cfo', 'cmo', 'api', 'llm', 'ats', 'okr', 'kpi'])

function stem(token: string): string {
  if (token.length > 4 && token.endsWith('ies')) return `${token.slice(0, -3)}y`
  if (token.length > 3 && token.endsWith('s') && !token.endsWith('ss') && !token.endsWith('us') && !token.endsWith('is')) return token.slice(0, -1)
  return token
}

/** Lower-cased, stop-word-free, lightly stemmed word tokens. */
export function tokenize(text: string | null | undefined): string[] {
  if (!text) return []
  const out: string[] = []
  for (const raw of text.toLowerCase().normalize('NFKC').split(/[^a-z0-9+#]+/)) {
    if (!raw) continue
    if (raw.length < 3 && !SHORT_KEEP.has(raw)) continue
    if (STOPWORDS.has(raw) || /^\d+$/.test(raw)) continue
    out.push(stem(raw))
  }
  return out
}

export function tokenSet(text: string | null | undefined): Set<string> {
  return new Set(tokenize(text))
}

export function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0
  let shared = 0
  for (const token of a) if (b.has(token)) shared += 1
  return shared / (a.size + b.size - shared)
}

/** Share of `needle` tokens that also appear in `haystack` (0..1). */
export function containment(needle: Set<string>, haystack: Set<string>): number {
  if (needle.size === 0) return 0
  let shared = 0
  for (const token of needle) if (haystack.has(token)) shared += 1
  return shared / needle.size
}

export function overlapCount(a: Set<string>, b: Set<string>): number {
  let shared = 0
  for (const token of a) if (b.has(token)) shared += 1
  return shared
}

function fold(text: string): string {
  return text
    .normalize('NFKC')
    .replace(/[\u2018\u2019\u201A\u201B\u2032]/g, "'")
    .replace(/[\u201C\u201D\u201E\u201F\u2033]/g, '"')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/\u2026/g, '...')
    .toLowerCase()
}

/**
 * Canonical form used to compare a model-supplied quote with stored source
 * text: typographic quotes/dashes folded, whitespace collapsed, lower-cased.
 */
export function normalizeForMatch(text: string): string {
  return fold(text).replace(/\s+/g, ' ').trim()
}

/**
 * Finds `quote` in `source` ignoring whitespace/typography/case differences and
 * returns the passage exactly as the source has it, or null when it is absent.
 */
export function findVerbatim(source: string, quote: string): string | null {
  const needle = normalizeForMatch(quote)
    .replace(/^["']+|["']+$/g, '')
    .replace(/^\.\.\.\s*|\s*\.\.\.$/g, '')
    .trim()
  if (needle.length < 12) return null
  // Build the normalised haystack while remembering where each character came from.
  const origin: number[] = []
  let normalised = ''
  let lastWasSpace = true
  for (let index = 0; index < source.length; index++) {
    const char = source[index]
    if (/\s/.test(char)) {
      if (!lastWasSpace) {
        normalised += ' '
        origin.push(index)
        lastWasSpace = true
      }
      continue
    }
    for (const folded of fold(char)) {
      normalised += folded
      origin.push(index)
    }
    lastWasSpace = false
  }
  const at = normalised.indexOf(needle)
  if (at < 0) return null
  return source.slice(origin[at], origin[at + needle.length - 1] + 1).replace(/\s+/g, ' ').trim()
}

export function clip(text: string | null | undefined, max: number): string {
  const value = (text ?? '').replace(/\s+/g, ' ').trim()
  return value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value
}

/** Registrable-ish host: lower-case, no leading www. */
export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '')
  } catch {
    return ''
  }
}
