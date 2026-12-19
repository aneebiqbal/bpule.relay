import { describe, expect, it } from 'vitest'
import { fetchPublic, validatePublicUrl } from '@/lib/research/safe-fetch'

describe('safe public fetch', () => {
  it('rejects private, loopback and non-http URLs before any request', () => {
    for (const url of ['http://127.0.0.1/admin', 'http://192.168.1.10/', 'http://10.0.0.5/', 'http://169.254.169.254/latest', 'http://localhost/', 'ftp://example.com/file']) {
      expect(validatePublicUrl(url).ok, url).toBe(false)
    }
  })

  it('re-validates every redirect hop and refuses a redirect into a private range', async () => {
    const calls: string[] = []
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const href = String(input)
      calls.push(href)
      if (href === 'https://example.com/job') {
        return new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/internal' } })
      }
      return new Response('should not be reached')
    }) as unknown as typeof fetch

    const result = await fetchPublic('https://example.com/job', { fetchImpl, respectRobots: false })
    expect(result.ok).toBe(false)
    expect(calls).toEqual(['https://example.com/job'])
  })

  it('honours robots.txt Disallow: / without fetching the page', async () => {
    const calls: string[] = []
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const href = String(input)
      calls.push(href)
      if (href.endsWith('/robots.txt')) return new Response('User-agent: *\nDisallow: /\n')
      return new Response('<html>secret</html>')
    }) as unknown as typeof fetch

    const result = await fetchPublic('https://example.com/private', { fetchImpl })
    expect(result.ok).toBe(false)
    expect(calls).toEqual(['https://example.com/robots.txt'])
  })

  it('returns bounded text on success', async () => {
    const fetchImpl = (async (input: RequestInfo | URL) =>
      String(input).endsWith('/robots.txt')
        ? new Response('User-agent: *\nAllow: /\n')
        : new Response('<html><body>hello world</body></html>')) as unknown as typeof fetch
    const result = await fetchPublic('https://example.org/page', { fetchImpl })
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.text).toContain('hello world')
  })
})
