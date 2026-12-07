/**
 * Minimal RSS 2.0 / Atom / RDF parser for the reviewed publisher feeds.
 * Regex-based on purpose (no XML dependency, no entity expansion, no DTDs):
 * a feed is untrusted input and is only ever reduced to plain strings.
 */
import { extractReadableText, sanitizeUntrustedText } from '@/lib/safe-fetch'

export interface FeedItem {
  title: string
  link: string
  /** Plain-text summary (tags stripped), bounded. */
  summary: string | null
  author: string | null
  /** ISO timestamp, or null when the feed gave no parseable date. */
  publishedAt: string | null
  /** `<source>` name on aggregator feeds (the original publisher). */
  sourceName: string | null
}

export interface ParsedFeed {
  title: string | null
  items: FeedItem[]
}

const MAX_ITEMS = 60
const MAX_FEED_CHARS = 3_000_000

function decodeXml(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (match, body: string) => {
    const key = body.toLowerCase()
    if (key === 'amp') return '&'
    if (key === 'lt') return '<'
    if (key === 'gt') return '>'
    if (key === 'quot') return '"'
    if (key === 'apos') return "'"
    const code = key[1] === 'x' ? parseInt(key.slice(2), 16) : parseInt(key.slice(1), 10)
    if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return ' '
    try {
      return String.fromCodePoint(code)
    } catch {
      return match
    }
  })
}

function unwrap(raw: string): string {
  const cdata = /^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/.exec(raw)
  if (cdata) return cdata[1]
  return decodeXml(raw.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, inner: string) => inner))
}

function tag(block: string, names: string[]): string | null {
  for (const name of names) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const match = new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)</${escaped}\\s*>`, 'i').exec(block)
    if (match && match[1].trim()) return unwrap(match[1]).trim()
  }
  return null
}

function plain(html: string | null, maxChars: number): string | null {
  if (!html) return null
  const text = /<[a-z!/]/i.test(html) || /&[a-z#0-9]+;/i.test(html)
    ? extractReadableText(`<body><div>${html}</div></body>`, { maxChars: maxChars * 2 }).text
    : html
  const clean = sanitizeUntrustedText(text).replace(/\s+/g, ' ').trim()
  return clean ? clean.slice(0, maxChars) : null
}

function toIso(value: string | null): string | null {
  if (!value) return null
  const time = Date.parse(value.trim())
  if (!Number.isFinite(time)) return null
  const year = new Date(time).getUTCFullYear()
  if (year < 1995 || year > 2100) return null
  return new Date(time).toISOString()
}

function atomLink(block: string): string | null {
  let fallback: string | null = null
  for (const match of block.matchAll(/<link\b([^>]*)\/?>/gi)) {
    const attrs = match[1]
    const href = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs)
    if (!href) continue
    const url = decodeXml(href[1] ?? href[2] ?? '').trim()
    const rel = /\brel\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs)
    const relValue = (rel?.[1] ?? rel?.[2] ?? 'alternate').toLowerCase()
    if (relValue === 'alternate') return url
    if (!fallback && relValue !== 'self' && relValue !== 'enclosure' && relValue !== 'replies') fallback = url
  }
  return fallback
}

function httpUrl(value: string | null): string | null {
  if (!value) return null
  try {
    const url = new URL(value.trim())
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null
  } catch {
    return null
  }
}

/** Parses a feed document. Returns no items (never throws) for non-feed input. */
export function parseFeed(xml: string): ParsedFeed {
  const source = xml.length > MAX_FEED_CHARS ? xml.slice(0, MAX_FEED_CHARS) : xml
  const isAtom = /<feed\b[^>]*>/i.test(source) && !/<rss\b/i.test(source)
  const blocks = [...source.matchAll(isAtom ? /<entry\b[^>]*>([\s\S]*?)<\/entry\s*>/gi : /<item\b[^>]*>([\s\S]*?)<\/item\s*>/gi)]
  const head = blocks.length > 0 ? source.slice(0, blocks[0].index ?? 0) : source
  const items: FeedItem[] = []

  for (const match of blocks.slice(0, MAX_ITEMS)) {
    const block = match[1]
    const title = plain(tag(block, ['title']), 300)
    const link = httpUrl(isAtom ? atomLink(block) : tag(block, ['link']) ?? atomLink(block) ?? tag(block, ['guid']))
    if (!title || !link) continue
    const authorBlock = /<author\b[^>]*>([\s\S]*?)<\/author\s*>/i.exec(block)?.[1] ?? null
    const author = plain(tag(block, ['dc:creator']) ?? (authorBlock ? tag(authorBlock, ['name']) ?? unwrap(authorBlock) : null), 120)
    items.push({
      title,
      link,
      summary: plain(tag(block, ['description', 'summary', 'content:encoded', 'content']), 1200),
      author: author && !/@/.test(author) ? author : null,
      publishedAt: toIso(tag(block, ['pubDate', 'published', 'dc:date', 'updated', 'date'])),
      sourceName: plain(tag(block, ['source', 'News:Source']), 120),
    })
  }

  return { title: plain(tag(head, ['title']), 200), items }
}
