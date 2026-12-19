/**
 * Safe public-URL inspection.
 *
 * Both live web-fetch paths (growth product/competitor research and job-apply
 * URL verification) previously followed redirects to arbitrary hosts with no
 * robots handling. This module is the shared guard: scheme allowlist, private
 * address and localhost rejection (literal and DNS-resolved), bounded redirects
 * that are re-validated at every hop, robots.txt honours for `User-agent: *`,
 * and size limits.
 *
 * shortcut: DNS is resolved before the request but the connection still uses
 * the hostname, so a host that resolves differently between the check and the
 * fetch (rebinding) is not fully excluded. Upgrade when a resolved-IP fetch
 * with Host/SNI override becomes available.
 */

export interface SafeFetchOk {
  ok: true
  status: number
  text: string
  finalUrl: string
}
export interface SafeFetchFail {
  ok: false
  error: string
}
export type SafeFetchResult = SafeFetchOk | SafeFetchFail

const DEFAULT_TIMEOUT_MS = 8_000
const MAX_BYTES = 400_000
const MAX_REDIRECTS = 3

export const RELAY_RESEARCH_UA =
  'Mozilla/5.0 (compatible; RelayResearch/1.0; +https://relay.bpulse.dev)'

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.').map((p) => Number(p))
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false
  const [a, b] = parts
  return (
    a === 0 || a === 10 || a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  )
}

function isPrivateIpv6(ip: string): boolean {
  const lower = ip.toLowerCase()
  if (lower === '::1' || lower === '::' || lower.startsWith('fe80:') || lower.startsWith('fc') || lower.startsWith('fd')) return true
  // IPv4-mapped IPv6.
  const mapped = lower.match(/::ffff:(\d+\.\d+\.\d+\.\d+)/)
  return mapped ? isPrivateIpv4(mapped[1]) : false
}

function isPrivateAddress(ip: string): boolean {
  return ip.includes(':') ? isPrivateIpv6(ip) : isPrivateIpv4(ip)
}

const BLOCKED_HOSTNAMES = new Set(['localhost', 'localhost.localdomain', 'metadata.google.internal', 'instance-data'])

export interface ValidatedUrl {
  ok: boolean
  url: URL
  reason?: string
}

export function validatePublicUrl(raw: string): ValidatedUrl {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return { ok: false, url: undefined as never, reason: 'Not a valid absolute URL.' }
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { ok: false, url, reason: `Unsupported protocol ${url.protocol}.` }
  }
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (!host) return { ok: false, url, reason: 'Missing host.' }
  if (BLOCKED_HOSTNAMES.has(host) || host.endsWith('.localhost') || host.endsWith('.internal') || host.endsWith('.local')) {
    return { ok: false, url, reason: 'Host resolves to a private or special-use name.' }
  }
  if (isPrivateAddress(host)) return { ok: false, url, reason: 'Host is a private or loopback address.' }
  const port = url.port ? Number(url.port) : null
  if (port != null && port !== 80 && port !== 443 && port !== 8080) {
    return { ok: false, url, reason: `Non-standard port ${port} is not allowed.` }
  }
  return { ok: true, url }
}

async function assertPublicHost(host: string): Promise<string | null> {
  try {
    const dns = await import('node:dns/promises')
    const addresses = await dns.lookup(host, { all: true })
    for (const address of addresses) {
      if (isPrivateAddress(address.address)) return `Host resolves to a private address (${address.address}).`
    }
    return null
  } catch {
    // Resolution failure surfaces as a fetch error below.
    return null
  }
}

// robots.txt cache: host → { blocked: boolean, fetchedAt: number }
const robotsCache = new Map<string, { blocked: boolean; fetchedAt: number }>()
const ROBOTS_TTL_MS = 6 * 60 * 60 * 1000

async function robotsBlocksPath(fetchImpl: typeof fetch, url: URL): Promise<boolean> {
  const cached = robotsCache.get(url.host)
  if (cached && Date.now() - cached.fetchedAt < ROBOTS_TTL_MS) return cached.blocked
  let blocked = false
  try {
    const robotsUrl = `${url.protocol}//${url.host}/robots.txt`
    const res = await fetchImpl(robotsUrl, {
      signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
      headers: { 'user-agent': RELAY_RESEARCH_UA },
      redirect: 'manual',
    })
    if (res.ok) {
      const body = await res.text()
      blocked = parseRobotsDisallowAll(body, url.pathname)
    }
  } catch {
    // Unreachable robots.txt is treated as allow; the fetch itself still runs.
  }
  robotsCache.set(url.host, { blocked, fetchedAt: Date.now() })
  return blocked
}

/** Minimal `User-agent: *` parser: true only when `/` is disallowed. */
function parseRobotsDisallowAll(body: string, path: string): boolean {
  const lines = body.split(/\r?\n/).map((l) => l.trim())
  let appliesToAll = false
  let inWildcardGroup = false
  for (const line of lines) {
    if (!line || line.startsWith('#')) continue
    const [key, ...rest] = line.split(':')
    const value = rest.join(':').trim()
    if (key.toLowerCase() === 'user-agent') {
      if (!appliesToAll && inWildcardGroup) inWildcardGroup = false
      if (value === '*') { appliesToAll = true; inWildcardGroup = true }
      continue
    }
    if (!inWildcardGroup) continue
    if (key.toLowerCase() === 'disallow' && value === '/') return true
    if (key.toLowerCase() === 'allow' && value === '/' && path === '/') return false
    if (key.toLowerCase() === 'disallow' && value && path.startsWith(value)) return true
  }
  return false
}

/**
 * Pre-flight check for callers that only need to know whether a URL may be
 * fetched (liveness checks that bring their own injectable fetch).
 */
export async function fetchPreflightError(rawUrl: string): Promise<string | null> {
  const validated = validatePublicUrl(rawUrl)
  if (!validated.ok) return validated.reason ?? 'Blocked URL.'
  return assertPublicHost(validated.url.hostname)
}

export interface SafeFetchOptions {
  timeoutMs?: number
  maxBytes?: number
  /** Defaults to true; a robots.txt `Disallow: /` blocks the fetch. */
  respectRobots?: boolean
  fetchImpl?: typeof fetch
}

export async function fetchPublic(rawUrl: string, options: SafeFetchOptions = {}): Promise<SafeFetchResult> {
  const fetchImpl = options.fetchImpl ?? fetch
  const maxBytes = options.maxBytes ?? MAX_BYTES
  const respectRobots = options.respectRobots ?? true
  let current = rawUrl
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const validated = validatePublicUrl(current)
    if (!validated.ok) return { ok: false, error: validated.reason ?? 'Blocked URL.' }
    const dnsError = await assertPublicHost(validated.url.hostname)
    if (dnsError) return { ok: false, error: dnsError }

    if (respectRobots && await robotsBlocksPath(fetchImpl, validated.url)) {
      return { ok: false, error: 'robots.txt disallows this path.' }
    }

    let response: Response
    try {
      response = await fetchImpl(current, {
        signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
        headers: {
          'user-agent': RELAY_RESEARCH_UA,
          accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
        },
        redirect: 'manual',
      })
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : 'fetch failed' }
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location')
      if (!location) return { ok: false, error: `HTTP ${response.status} without a location.` }
      current = new URL(location, current).toString()
      continue
    }
    if (!response.ok) return { ok: false, error: `HTTP ${response.status}` }

    const body = await response.text()
    if (body.length > maxBytes) return { ok: false, error: 'response too large' }
    return { ok: true, status: response.status, text: body, finalUrl: current }
  }
  return { ok: false, error: 'Too many redirects.' }
}
