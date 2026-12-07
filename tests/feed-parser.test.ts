import { describe, expect, it } from 'vitest'
import { parseFeed } from '@/lib/content/research/feed-parser'

describe('parseFeed', () => {
  it('parses RSS 2.0 items without throwing', () => {
    const xml = '<?xml version="1.0"?><rss version="2.0"><channel><title>Test Feed</title>'
      + '<item><title>First Post</title><link>https://example.com/1</link>'
      + '<description>Hello &amp; world</description>'
      + '<pubDate>Mon, 01 Dec 2026 10:00:00 GMT</pubDate></item></channel></rss>'
    const feed = parseFeed(xml)
    expect(feed.title).toBe('Test Feed')
    expect(feed.items).toHaveLength(1)
    expect(feed.items[0]).toMatchObject({
      title: 'First Post',
      link: 'https://example.com/1',
      summary: 'Hello & world',
      publishedAt: '2026-12-01T10:00:00.000Z',
    })
  })

  it('parses Atom entries', () => {
    const xml = '<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><title>Atom Feed</title>'
      + '<entry><title>Atom Post</title><link href="https://example.com/a"/>'
      + '<summary>Sum</summary><updated>2026-12-02T10:00:00Z</updated></entry></feed>'
    const feed = parseFeed(xml)
    expect(feed.title).toBe('Atom Feed')
    expect(feed.items[0]).toMatchObject({ title: 'Atom Post', link: 'https://example.com/a', publishedAt: '2026-12-02T10:00:00.000Z' })
  })

  it('returns empty on empty or malformed input', () => {
    expect(parseFeed('')).toEqual({ title: null, items: [] })
    expect(parseFeed('<not-a-feed')).toEqual({ title: null, items: [] })
  })
})
