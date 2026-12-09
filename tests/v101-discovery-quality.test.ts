/**
 * V10.1 discovery quality — classification, ICP, rejection, stale review,
 * identity dedupe and deterministic shortlist ranking.
 *
 * All cases are pure/in-memory: no model calls, no database required.
 */
import { describe, expect, it } from 'vitest'
import { classifySignalIntent, isQualifiedIntent } from '@/lib/opportunities/intent'
import {
  assembleDossier,
  buildDedupeKey,
  isStaleDossier,
  normalizeCompanyDomain,
  STALE_AFTER_DAYS,
} from '@/lib/opportunities/dossier'
import { defaultIcpProfile, scoreIcp } from '@/lib/opportunities/icp'
import {
  deriveRejectionReason,
  rankDossiers,
  REJECTION_REASON_FULL_TIME_EMPLOYMENT,
  type RankableDossier,
} from '@/lib/opportunities/shortlist'
import {
  DossierRejectionError,
  markStaleDossiers,
  partitionStaleDossiers,
  rejectDossier,
} from '@/lib/opportunities/service'
import { qualifiedYieldFromHealth, type SourceHealthRow } from '@/lib/opportunities/sources'
import { createFakeSupabase } from './helpers/fake-supabase'

const NOW = new Date('2026-12-12T12:00:00.000Z')

describe('V10.1 intent classification', () => {
  it('treats a job post as hiring intelligence, not a prospect', () => {
    const result = classifySignalIntent({
      title: 'Senior Backend Engineer',
      body: 'We are hiring a senior backend engineer. This is a full-time role. Apply now.',
      sourceKind: 'ats',
    })
    expect(result.classification).toBe('hiring')
    expect(result.employmentSignal).toBe(true)
    expect(result.reasons.length).toBeGreaterThan(0)
  })

  it('classifies a budgeted scope request as purchasing demand with evidence', () => {
    const result = classifySignalIntent({
      title: 'Rebuild our checkout and payments',
      body: 'Budget approved for a full replatform. We are looking for a development studio.',
      sourceKind: 'rss',
    })
    expect(result.classification).toBe('purchasing_intent')
    expect(result.purchaseScore).toBeGreaterThanOrEqual(3)
    // Evidence text is mandatory: a purchasing label can never be bare.
    expect(result.reasons.length).toBeGreaterThan(0)
    expect(result.reasons.some((reason) => reason.includes('"'))).toBe(true)
  })

  it('reads an imperative build headline as scope demand', () => {
    const result = classifySignalIntent({
      title: 'Rebuild checkout and payments',
      body: '',
      sourceKind: null,
    })
    expect(result.classification).toBe('purchasing_intent')
    expect(result.reasons[0]).toContain('product build scope')
  })

  it('keeps an announcement without buyer language strategic', () => {
    const result = classifySignalIntent({
      title: 'Acme announces partnership with Globex',
      body: 'Today we announced a partnership and shared plans for expansion.',
      sourceKind: 'rss',
    })
    expect(result.classification).toBe('strategic_hypothesis')
  })

  it('does not read vendor wording inside a job ad as demand', () => {
    const result = classifySignalIntent({
      title: 'Account Executive, Enterprise and Direct Sales Development',
      body: 'You will respond to RFPs, negotiate vendor contracts and discuss pricing with enterprise buyers.',
      sourceKind: 'feed',
    })
    expect(result.classification).toBe('hiring')
    expect(result.employmentSignal).toBe(true)
  })

  it('does not read a vendor sales CTA as a buying organisation', () => {
    const result = classifySignalIntent({
      title: 'Expanding AI access for California’s public servants',
      body: 'Eligible agencies can get ChatGPT Enterprise. Learn how to request a quote.',
      sourceKind: 'rss',
    })
    expect(result.classification).not.toBe('purchasing_intent')
  })

  it('classifies an Upwork service buyer from a base-form scope request', () => {
    const result = classifySignalIntent({
      title: 'Need a React developer to build a web app',
      body: 'Must integrate with our API.',
      sourceKind: 'upwork',
    })
    expect(result.classification).toBe('purchasing_intent')
  })

  it('does not read a third-party customer build story as demand', () => {
    const result = classifySignalIntent({
      title: 'Sierra completes 3 months of work in 2 days with Codex',
      body: 'Sierra built and scaled an internal AI platform on Codex.',
      sourceKind: 'rss',
    })
    expect(result.classification).toBe('strategic_hypothesis')
  })

  it('separates a channel/agency partner programme', () => {
    const result = classifySignalIntent({
      title: 'Become a channel partner',
      body: 'Join our partner programme and resell the platform to your clients.',
      sourceKind: 'rss',
    })
    expect(result.classification).toBe('partner_channel')
  })

  it('is deterministic across runs', () => {
    const input = {
      title: 'Wanted: development partner for a marketplace rebuild',
      body: 'Budget allocated. We need a software studio.',
      sourceKind: 'rss' as const,
    }
    expect(classifySignalIntent(input)).toEqual(classifySignalIntent(input))
  })

  it('does not read funding, self-description, guides or role hires as demand', () => {
    const notPurchasing = [
      { title: 'Acme raises $40M Series B', body: 'We raised a Series B to build our AI platform and expand globally.', sourceKind: 'rss' },
      { title: 'How Acme scales its infrastructure', body: 'We build internal tools for our platform and hire engineers.', sourceKind: 'rss' },
      { title: 'Choosing a new ERP vendor', body: 'A guide to choosing the right software vendor for your business.', sourceKind: 'rss' },
      { title: 'Hiring: Content Studio Manager', body: 'We are hiring a Content Studio Manager to lead client work.', sourceKind: 'rss' },
      { title: 'Notes from our vendor POC', body: 'Our POC with the incumbent went well; the team learned a lot.', sourceKind: 'rss' },
    ]
    for (const input of notPurchasing) {
      expect(classifySignalIntent(input).classification).not.toBe('purchasing_intent')
    }
  })

  it('keeps a capacity gap and a first-person provider search as purchasing demand', () => {
    expect(
      classifySignalIntent({
        title: 'Capacity update',
        body: 'Our backlog is growing and we need a software house to help ship.',
        sourceKind: 'rss',
      }).classification,
    ).toBe('purchasing_intent')
    expect(
      classifySignalIntent({
        title: 'We are looking for a development studio',
        body: 'Budget approved for a full replatform.',
        sourceKind: 'rss',
      }).classification,
    ).toBe('purchasing_intent')
  })

  it('does not read a job ad’s agency roster as a partner channel', () => {
    expect(
      classifySignalIntent({
        title: 'Agency Operations Manager',
        body: 'You will manage our agency partners and vendor contracts. Full-time role.',
        sourceKind: 'rss',
      }).classification,
    ).toBe('hiring')
  })

  it('keeps an agency partner programme as partner_channel', () => {
    expect(
      classifySignalIntent({
        title: 'Looking for agency partners',
        body: 'Join our partner programme and resell the platform.',
        sourceKind: 'rss',
      }).classification,
    ).toBe('partner_channel')
  })

  it('counts only purchasing and partner-channel labels as qualified', () => {
    expect(isQualifiedIntent('purchasing_intent')).toBe(true)
    expect(isQualifiedIntent('partner_channel')).toBe(true)
    expect(isQualifiedIntent('hiring')).toBe(false)
    expect(isQualifiedIntent('strategic_hypothesis')).toBe(false)
    expect(isQualifiedIntent(null)).toBe(false)
  })

  it('derives real qualified yield from stored source counts, never zero for absent data', () => {
    const health = [
      { dossiers: 4, conversions: 1 },
      { dossiers: 2, conversions: 1 },
    ] as unknown as SourceHealthRow[]
    expect(qualifiedYieldFromHealth(health)).toBe(0.3333)
    expect(qualifiedYieldFromHealth([])).toBeNull()
    expect(qualifiedYieldFromHealth([{ dossiers: 0, conversions: 0 }] as unknown as SourceHealthRow[])).toBeNull()
  })
})

describe('V10.1 ICP scoring', () => {
  const profile = {
    ...defaultIcpProfile('org-test'),
    min_score: 0,
  }
  const strong = {
    company_name: 'Acme',
    title: 'Custom software platform rebuild',
    service_fit: { capabilities: ['react', 'typescript'], reasons: [] },
    evidence: [{ text: 'Budget approved for a web application.' }],
  }
  const weak = {
    company_name: 'Globex',
    title: 'Office cleaner',
    service_fit: { capabilities: [], reasons: [] },
    evidence: [{ text: 'No relevant scope.' }],
  }

  it('scores a matching dossier above a non-matching one', () => {
    expect(scoreIcp(strong, profile)).toBeGreaterThan(scoreIcp(weak, profile))
  })

  it('stays bounded and deterministic at 0..1', () => {
    const a = scoreIcp(strong, profile)
    const b = scoreIcp(strong, profile)
    expect(a).toBe(b)
    expect(a).toBeGreaterThan(0)
    expect(a).toBeLessThanOrEqual(1)
  })

  it('penalises negative terms', () => {
    const base = { ...weak, title: 'Custom software engagement' }
    const hiring = { ...base, evidence: [{ text: 'We are hiring a sales rep. Salary and benefits.' }] }
    const neutral = { ...base, evidence: [{ text: 'A customs warehouse project.' }] }
    expect(scoreIcp(hiring, profile)).toBeLessThan(scoreIcp(neutral, profile))
  })
})

describe('V10.1 rejection and employment signal', () => {
  it('flags a pure employment post with no buying signal', () => {
    const reason = deriveRejectionReason({
      rejected_reason: null,
      intent: 'hiring',
      employment_signal: true,
      signals: [{ topic: 'intent_hiring', polarity: 'positive' }],
    })
    expect(reason).toBe(REJECTION_REASON_FULL_TIME_EMPLOYMENT)
  })

  it('does not flag a purchasing-intent row even when keyword noise exists', () => {
    expect(
      deriveRejectionReason({
        rejected_reason: null,
        intent: 'purchasing_intent',
        employment_signal: true,
        signals: [{ topic: 'vendor_search', polarity: 'positive' }],
      }),
    ).toBeNull()
  })

  it('prefers a stored human rejection over the derived one', () => {
    expect(
      deriveRejectionReason({
        rejected_reason: 'duplicate',
        intent: 'purchasing_intent',
        employment_signal: false,
      }),
    ).toBe('duplicate')
  })

  it('validates the reason allowlist and is idempotent per reason', async () => {
    const row = {
      id: 'dossier-1',
      organization_id: 'org-1',
      status: 'OPEN',
      rejected_reason: null,
      converted_lead_id: null,
    }
    const fake = createFakeSupabase({ opportunity_dossiers: [row] })
    const client = fake.client

    await expect(rejectDossier(client, 'org-1', 'dossier-1', 'nope')).rejects.toBeInstanceOf(DossierRejectionError)

    const rejected = await rejectDossier(client, 'org-1', 'dossier-1', 'not_a_fit', { now: NOW })
    expect(rejected.rejected_reason).toBe('not_a_fit')
    expect(rejected.rejected_at).toBe(NOW.toISOString())
    // Same reason again is a no-op that returns the stored row.
    const again = await rejectDossier(client, 'org-1', 'dossier-1', 'not_a_fit', { now: new Date() })
    expect(again.rejected_reason).toBe('not_a_fit')
    expect(fake.tables.opportunity_dossiers[0].rejected_at).toBe(NOW.toISOString())
  })

  it('refuses to reject a converted dossier', async () => {
    const fake = createFakeSupabase({
      opportunity_dossiers: [
        { id: 'dossier-2', organization_id: 'org-1', status: 'CONVERTED', converted_lead_id: 'lead-1' },
      ],
    })
    await expect(rejectDossier(fake.client, 'org-1', 'dossier-2', 'other')).rejects.toMatchObject({ status: 409 })
  })
})

describe('V10.1 stale derivation', () => {
  const evidence = [{ observedAt: new Date(NOW.getTime() - 60 * 86_400_000).toISOString() }]

  it('derives staleness from evidence age, not the stored bucket alone', () => {
    expect(isStaleDossier({ evidence }, NOW)).toBe(true)
    expect(isStaleDossier({ evidence }, NOW, 90)).toBe(false)
    expect(STALE_AFTER_DAYS).toBe(30)
    expect(isStaleDossier({ evidence: [] }, NOW)).toBe(false)
  })

  it('never auto-archives purchasing intent without the review flag', () => {
    const rows = [
      { id: 'a', status: 'OPEN', intent: 'hiring', evidence },
      { id: 'b', status: 'OPEN', intent: 'purchasing_intent', evidence },
      { id: 'c', status: 'ARCHIVED', intent: 'hiring', evidence },
    ]
    const guarded = partitionStaleDossiers(rows, NOW)
    expect(guarded.archiveIds).toEqual(['a'])
    expect(guarded.skippedPurchasing).toEqual(['b'])

    const reviewed = partitionStaleDossiers(rows, NOW, STALE_AFTER_DAYS, true)
    expect(reviewed.archiveIds).toContain('b')
  })

  it('sweeps idempotently and reports purchases for review', async () => {
    const fake = createFakeSupabase({
      opportunity_dossiers: [
        { id: 'a', organization_id: 'org-1', status: 'OPEN', intent: 'hiring', evidence },
        { id: 'b', organization_id: 'org-1', status: 'OPEN', intent: 'purchasing_intent', evidence },
        { id: 'c', organization_id: 'org-1', status: 'ARCHIVED', intent: 'hiring', evidence },
      ],
    })
    const first = await markStaleDossiers(fake.client, 'org-1', { now: NOW })
    expect(first.archived).toBe(1)
    expect(first.skippedPurchasing).toBe(1)
    expect(fake.tables.opportunity_dossiers.find((row) => row.id === 'a').archive_reason).toBe('stale')
    expect(fake.tables.opportunity_dossiers.find((row) => row.id === 'b').status).toBe('OPEN')

    const second = await markStaleDossiers(fake.client, 'org-1', { now: NOW })
    expect(second.archived).toBe(0)
    expect(second.skippedPurchasing).toBe(1)
  })
})

describe('V10.1 cross-source identity dedupe', () => {
  it('normalizes domains and collapses the same account across sources', () => {
    const a = buildDedupeKey('Acme Inc', 'job:remoteok:1', 'https://www.Acme.com/')
    const b = buildDedupeKey('acme llc', 'job:arbeitnow:other', 'acme.com')
    expect(a).toBe(b)
    expect(normalizeCompanyDomain('WWW.Acme.com.')).toBe('acme.com')
  })

  it('falls back to the source ref when no real domain is known', () => {
    expect(buildDedupeKey('Acme', 'job:a:1')).not.toBe(buildDedupeKey('Acme', 'job:b:2'))
  })

  it('stores the label and normalized domain on the assembled dossier', () => {
    const dossier = assembleDossier({
      company: 'Acme Inc',
      title: 'Senior Backend Engineer',
      companyDomain: 'acme.com',
      text: 'We are hiring a senior backend engineer. Full-time role.',
      sourceKind: 'ats',
    })
    expect(dossier.intent).toBe('hiring')
    expect(dossier.employmentSignal).toBe(true)
    expect(dossier.companyDomain).toBe('acme.com')
    expect(dossier.dedupeKey).toBe('acme.com::acme')
  })

  it('leaves intent null when there is no text to classify', () => {
    expect(assembleDossier({ company: 'Acme' }).intent).toBeNull()
  })
})

describe('V10.1 shortlist ranking', () => {
  function makeDossier(overrides: Partial<RankableDossier> & { id: string }): RankableDossier {
    return {
      status: 'OPEN',
      intent: null,
      employment_signal: false,
      rejected_reason: null,
      converted_lead_id: null,
      service_fit: { score: null },
      signals: [],
      evidence: [{ text: 'Stored source excerpt.', observedAt: new Date(NOW.getTime() - 86_400_000).toISOString() }],
      potential_value: null,
      potential_value_basis: 'UNKNOWN',
      created_at: NOW.toISOString(),
      context: {},
      ...overrides,
    }
  }

  const icp = { ...defaultIcpProfile('org-test'), min_score: 0 }

  const purchase = makeDossier({
    id: 'a-purchase',
    intent: 'purchasing_intent',
    company_name: 'Acme',
    title: 'Custom software platform rebuild',
    service_fit: { score: 80, capabilities: ['react'], reasons: [] },
    potential_value: '45000',
    potential_value_basis: 'VERIFIED',
    signals: [{ topic: 'buyer_request', polarity: 'positive' }],
    context: { discovery: { sourceId: 'remoteok' } },
  })
  const strategic = makeDossier({
    id: 'b-strategic',
    intent: 'strategic_hypothesis',
    company_name: 'Globex',
    title: 'Series B announced',
    service_fit: { score: 40, capabilities: [], reasons: [] },
    context: { discovery: { sourceId: 'arbeitnow' } },
  })

  it('ranks purchasing demand above strategic noise, deterministically', () => {
    const health = [
      { id: 'remoteok', name: 'RemoteOK', conversion_rate: 0.5 },
      { id: 'arbeitnow', name: 'Arbeitnow', conversion_rate: 0 },
    ]
    const first = rankDossiers([strategic, purchase], icp, NOW, { sourceHealth: health })
    const second = rankDossiers([strategic, purchase], icp, NOW, { sourceHealth: health })
    expect(first).toEqual(second)
    expect(first.map((item) => item.dossier.id)).toEqual(['a-purchase', 'b-strategic'])
    expect(first[0].rank_reasons.join(' | ')).toContain('purchasing_intent')
    expect(first[0].source_conversion_rate).toBe(0.5)
  })

  it('excludes converted, archived, rejected and employment-only rows', () => {
    const items = rankDossiers(
      [
        purchase,
        { ...strategic, id: 'converted', status: 'CONVERTED' },
        { ...strategic, id: 'archived', status: 'ARCHIVED' },
        { ...strategic, id: 'rejected', rejected_reason: 'no_budget' },
        {
          ...strategic,
          id: 'employment',
          intent: 'hiring',
          employment_signal: true,
          signals: [{ topic: 'intent_hiring', polarity: 'positive' }],
        },
      ],
      icp,
      NOW,
    )
    expect(items.map((item) => item.dossier.id)).toEqual(['a-purchase'])
  })

  it('applies the ICP floor and deterministic tie-breaks', () => {
    const lowIcp = { ...icp, min_score: 90 }
    expect(rankDossiers([purchase, strategic], lowIcp, NOW)).toEqual([])

    const left = makeDossier({ id: 'z-left', intent: 'strategic_hypothesis' })
    const right = makeDossier({ id: 'a-right', intent: 'strategic_hypothesis' })
    const ranked = rankDossiers([left, right], icp, NOW)
    expect(ranked).toEqual(rankDossiers([right, left], icp, NOW))
    // Equal score → newest first, then id ascending.
    expect(ranked[0].dossier.id).toBe(right.id)
  })

  it('lets real source yield change the ordering', () => {
    const without = rankDossiers([purchase], icp, NOW)[0].score
    const withYield = rankDossiers([purchase], icp, NOW, {
      sourceHealth: [{ id: 'remoteok', name: 'RemoteOK', conversion_rate: 1 }],
    })[0].score
    expect(withYield).toBeGreaterThan(without)
  })

  it('drops stale dossiers from the daily shortlist', () => {
    const stale = makeDossier({
      id: 'stale-purchase',
      intent: 'purchasing_intent',
      company_name: 'OldCo',
      title: 'Old platform rebuild',
      service_fit: { score: 90, capabilities: ['react'], reasons: [] },
      evidence: [{ text: 'old evidence', observedAt: new Date(NOW.getTime() - 120 * 86_400_000).toISOString() }],
    })
    const items = rankDossiers([stale, purchase], icp, NOW)
    expect(items.map((item) => item.dossier.id)).toEqual(['a-purchase'])
  })

  it('discounts a disabled or failing source even when its yield was high', () => {
    const healthy = rankDossiers([purchase], icp, NOW, {
      sourceHealth: [{ id: 'remoteok', name: 'RemoteOK', conversion_rate: 1 }],
    })[0].score
    const disabled = rankDossiers([purchase], icp, NOW, {
      sourceHealth: [{ id: 'remoteok', name: 'RemoteOK', conversion_rate: 1, enabled: false }],
    })[0].score
    expect(disabled).toBeLessThan(healthy)
  })
})
