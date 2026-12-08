import { describe, expect, it } from 'vitest'
import { ADAPTERS, adapterFor } from '@/lib/job-discovery/adapters'
import type { AdapterContext } from '@/lib/job-discovery/types'
import { classifySignalIntent } from '@/lib/opportunities/intent'
import { assembleDossier } from '@/lib/opportunities/dossier'
import {
  opportunityDedupeKey,
  opportunityInputFromJob,
  opportunitySignalKey,
} from '@/lib/opportunities/sources'

function mockFetch(payload: unknown, status = 200, contentType = 'application/json'): typeof fetch {
  return (async () =>
    new Response(typeof payload === 'string' ? payload : JSON.stringify(payload), {
      status,
      headers: { 'content-type': contentType, etag: 'W/"test"' },
    })) as typeof fetch
}

const ctx = (
  fetchFn: typeof fetch,
  config: Record<string, unknown> = {},
  cursor: string | null = null,
): AdapterContext => ({ config, cursor, timeoutMs: 1000, fetchFn })

const NOW = new Date('2026-12-08T12:00:00.000Z')

describe('V10-D keyless adapters', () => {
  it('registers arbeitnow and the generic rss adapter', () => {
    expect(adapterFor('arbeitnow')).toBe(ADAPTERS.arbeitnow)
    expect(adapterFor('rss')).toBe(ADAPTERS.rss)
  })

  it('parses arbeitnow and follows page links incrementally', async () => {
    const payload = {
      data: [
        {
          slug: 'marketing-working-student-munich-9591',
          company_name: 'Apaleo',
          title: 'Marketing Working Student',
          description: '<p>Join our team in Munich.</p>',
          remote: false,
          url: 'https://www.arbeitnow.com/jobs/companies/apaleo/marketing-1',
          tags: ['marketing'],
          job_types: ['Working student'],
          location: 'Munich, Germany',
          created_at: 1_700_000_000,
        },
        {
          slug: 'backend-engineer-remote-2',
          company_name: 'Globex',
          title: 'Backend Engineer',
          description: '<p>Remote role.</p>',
          remote: true,
          url: 'https://www.arbeitnow.com/jobs/companies/globex/backend-2',
          tags: [],
          job_types: ['Full Time'],
          location: '',
          created_at: 1_700_000_001,
        },
      ],
      links: { next: 'https://www.arbeitnow.com/api/job-board-api?page=2' },
    }
    const first = await ADAPTERS.arbeitnow(ctx(mockFetch(payload)))
    expect(first.jobs).toHaveLength(2)
    expect(first.jobs[0].sourceId).toBe('arbeitnow')
    expect(first.jobs[0].company).toBe('Apaleo')
    expect(first.jobs[0].employmentType).toBe('working-student')
    expect(first.jobs[0].postedAt).toBe(new Date(1_700_000_000_000).toISOString())
    expect(first.jobs[1].remote).toBe(true)
    expect(first.jobs[1].locationRaw).toBe('Remote')
    expect(first.cursor).toBe('2')

    const exhausted = await ADAPTERS.arbeitnow(
      ctx(mockFetch({ data: [], links: {} }), {}, '2'),
    )
    expect(exhausted.jobs).toHaveLength(0)
    expect(exhausted.cursor).toBeNull()
  })

  it('parses RSS items, ignoring the feed self-link', async () => {
    const xml = `<?xml version="1.0"?>
      <rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
        <channel>
          <title>Acme Announcements</title>
          <item>
            <title><![CDATA[Acme raises $40M Series B]]></title>
            <link>https://acme.example/news/series-b</link>
            <guid isPermaLink="true">https://acme.example/news/series-b</guid>
            <description><![CDATA[We raised a Series B to expand globally.]]></description>
            <category>Funding</category>
            <pubDate>Mon, 07 Dec 2026 09:00:00 GMT</pubDate>
          </item>
        </channel>
      </rss>`
    const result = await ADAPTERS.rss(
      ctx(mockFetch(xml, 200, 'application/rss+xml'), {
        url: 'https://acme.example/feed.xml',
        company: 'Acme',
      }),
    )
    expect(result.jobs).toHaveLength(1)
    expect(result.jobs[0].sourceId).toBe('rss')
    expect(result.jobs[0].company).toBe('Acme')
    expect(result.jobs[0].applyUrl).toBe('https://acme.example/news/series-b')
    expect(result.jobs[0].categories).toEqual(['Funding'])
    expect(result.snapshot.httpStatus).toBe(200)
  })

  it('parses Atom entries with self-closing alternate links', async () => {
    const xml = `<?xml version="1.0"?>
      <feed xmlns="http://www.w3.org/2005/Atom">
        <title>Globex Blog</title>
        <entry>
          <title>Picking a new ERP vendor</title>
          <link rel="self" href="https://feed.globex.example/self"/>
          <link rel="alternate" type="text/html" href="https://globex.example/blog/erp"/>
          <id>urn:uuid:1225c695-cfb8-4ebb-aaaa-80da344efa6a</id>
          <summary>We are evaluating vendors this quarter.</summary>
          <published>2026-12-01T08:30:00Z</published>
          <author><name>Globex Procurement</name></author>
        </entry>
      </feed>`
    const result = await ADAPTERS.rss(ctx(mockFetch(xml, 200, 'application/atom+xml'), {
      url: 'https://globex.example/atom.xml',
    }))
    expect(result.jobs).toHaveLength(1)
    expect(result.jobs[0].applyUrl).toBe('https://globex.example/blog/erp')
    expect(result.jobs[0].sourceJobId).toBe('urn:uuid:1225c695-cfb8-4ebb-aaaa-80da344efa6a')
    expect(result.jobs[0].company).toBe('Globex Procurement')
  })

  it('requires config.url for rss instead of guessing a feed', async () => {
    await expect(ADAPTERS.rss(ctx(mockFetch('<rss/>')))).rejects.toThrow(/config\.url/)
  })
})

describe('V10-D deterministic intent classification', () => {
  it('distinguishes a purchasing request from hiring', () => {
    const purchase = classifySignalIntent({
      title: 'Request for proposal: CRM implementation',
      body: 'We are seeking a vendor for our CRM rollout. Budget approved.',
      sourceKind: 'rss',
    })
    expect(purchase.classification).toBe('purchasing_intent')

    const hiring = classifySignalIntent({
      title: 'Senior Backend Engineer',
      body: 'We are hiring a senior backend engineer. This is a full-time role. Apply now.',
      sourceKind: 'ats',
    })
    expect(hiring.classification).toBe('hiring')
  })

  it('treats announcements without buyer language as strategic hypotheses', () => {
    const result = classifySignalIntent({
      title: 'Acme announces partnership with Globex',
      body: 'Today we announced a partnership and shared plans for expansion.',
      sourceKind: 'rss',
    })
    expect(result.classification).toBe('strategic_hypothesis')
  })

  it('is deterministic and keeps reasons bounded', () => {
    const input = { title: 'We are hiring a procurement manager', body: 'Apply now.', sourceKind: 'ats' as const }
    const a = classifySignalIntent(input)
    const b = classifySignalIntent(input)
    expect(a).toEqual(b)
    expect(a.reasons.length).toBeLessThanOrEqual(4)
    expect(a.reasons.length).toBeGreaterThan(0)
  })
})

describe('V10-D dossier dedupe and determinism', () => {
  const source = { id: 'remoteok', name: 'RemoteOK', kind: 'feed' }
  const job = {
    sourceId: 'remoteok',
    sourceJobId: 'job-123',
    title: 'Platform Engineer',
    company: 'Acme Inc',
    remote: true,
    description: 'Build our platform. We are hiring.',
    excerpt: 'Build our platform.',
    skills: ['postgres'],
  }

  it('stores intent in signals and evidence metadata', () => {
    const input = opportunityInputFromJob(job, source, NOW)
    expect((input.context.discovery as { intent: { classification: string } }).intent.classification).toBe('hiring')
    expect(input.signals?.some((signal) => signal.topic.startsWith('intent_'))).toBe(true)
    expect(input.evidence?.some((item) => item.topic === 'intent')).toBe(true)
  })

  it('derives a stable normalized dedupe key and is idempotent across runs', () => {
    const signalKey = opportunitySignalKey(source.id, job)
    expect(opportunityDedupeKey(job.company, signalKey)).toBe(
      opportunityDedupeKey('ACME INC', signalKey),
    )

    const first = assembleDossier(opportunityInputFromJob(job, source, NOW))
    const second = assembleDossier(opportunityInputFromJob(job, source, NOW))
    expect(first.dedupeKey).toBe(second.dedupeKey)
    expect(first.dedupeKey).toBe(opportunityDedupeKey(job.company, signalKey))
  })

  it('keeps two distinct postings at one company apart', () => {
    const a = assembleDossier(opportunityInputFromJob(job, source, NOW))
    const b = assembleDossier(
      opportunityInputFromJob({ ...job, sourceJobId: 'job-456' }, source, NOW),
    )
    expect(a.dedupeKey).not.toBe(b.dedupeKey)
  })
})
