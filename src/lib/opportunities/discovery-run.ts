/**
 * Permitted discovery run — turn public provider results into dossiers.
 *
 * Only the existing enrichment adapters are used (Prospeo / Snov). Apollo is a
 * non-dependency and is refused. There is no keyless adapter today, so when no
 * provider is configured or the network call fails the run reports
 * `mode: 'fixture'` with an empty result set — it never invents live data.
 */
import type { DbClient } from '@/lib/db/types'
import { getProviderAdapter, providerConfigured } from '@/lib/enrichment/provider-registry'
import { scoreProviderPersonWithIntent, intentSignalsForPerson } from '@/lib/enrichment/buyer-intent-match'
import type { ProviderName, ProviderPerson, ProviderSearchQuery } from '@/lib/enrichment/providers/types'
import { upsertDossier, type OpportunityDossierRow } from './service'
import { signalsFromText, type DossierSignal } from './dossier'

export interface DiscoveryProviderSummary {
  name: string
  /** True only for an adapter that needs no credential. None exists today. */
  keyless: boolean
  configured: boolean
  /** The adapter only reads public professional feeds. */
  publicFeed: boolean
  note: string
}

export const PROVIDER_REGISTRY: DiscoveryProviderSummary[] = [
  {
    name: 'prospeo',
    keyless: false,
    configured: providerConfigured('prospeo'),
    publicFeed: true,
    note: 'Public professional profiles. Requires PROSPEO_API_KEY.',
  },
  {
    name: 'snov',
    keyless: false,
    configured: providerConfigured('snov'),
    publicFeed: true,
    note: 'Public professional profiles. Requires SNOV_CLIENT_ID / SNOV_CLIENT_SECRET.',
  },
  {
    name: 'apollo',
    keyless: false,
    configured: false,
    publicFeed: true,
    note: 'Disabled by design — a non-dependency, never called.',
  },
]

export interface DiscoveryRunQuery {
  titles?: string[]
  seniority?: string[]
  countries?: string[]
  industries?: string[]
  page?: number
}

export interface DiscoveryRunInput {
  client: DbClient
  orgId: string
  provider: string
  query: DiscoveryRunQuery
  limit?: number
}

export interface DiscoveredPersonDossier {
  person: ProviderPerson
  dossier: OpportunityDossierRow
  score: number
  qualification: string
  reasons: string[]
  evidenceUrl: string | null
}

export interface DiscoveryRunResult {
  provider: string
  mode: 'live' | 'fixture'
  people: DiscoveredPersonDossier[]
  creditsUsed: number
  reason?: string
}

const PERMITTED_PROVIDERS: readonly ProviderName[] = ['prospeo', 'snov']

export async function runPermittedDiscoveryRun(input: DiscoveryRunInput): Promise<DiscoveryRunResult> {
  const { client, orgId, provider } = input
  const limit = Math.max(1, Math.min(input.limit ?? 25, 50))

  if (!PERMITTED_PROVIDERS.includes(provider as ProviderName)) {
    return { provider, mode: 'fixture', people: [], creditsUsed: 0, reason: `${provider} is not a permitted public discovery adapter` }
  }
  if (provider === 'apollo') {
    return { provider, mode: 'fixture', people: [], creditsUsed: 0, reason: 'apollo is disabled by design' }
  }
  if (!providerConfigured(provider as ProviderName)) {
    return { provider, mode: 'fixture', people: [], creditsUsed: 0, reason: `${provider} is not configured on the server` }
  }

  const query: ProviderSearchQuery = {
    titles: input.query.titles ?? [],
    seniority: input.query.seniority ?? [],
    countries: input.query.countries ?? [],
    companySize: [],
    industries: input.query.industries ?? [],
    excludeTitles: [],
    page: input.query.page ?? 1,
    perPage: limit,
  }

  const adapter = getProviderAdapter(provider as ProviderName, { organizationId: orgId })

  let page
  try {
    page = await adapter.search(query, AbortSignal.timeout(15000))
  } catch (error) {
    return {
      provider,
      mode: 'fixture',
      people: [],
      creditsUsed: 0,
      reason: error instanceof Error ? error.message : String(error),
    }
  }

  const now = new Date().toISOString()
  const searchLike = {
    titles: query.titles,
    seniority: query.seniority,
    countries: query.countries,
    industries: query.industries,
  }

  const people: DiscoveredPersonDossier[] = []
  for (const person of page.people.slice(0, limit)) {
    const scored = scoreProviderPersonWithIntent(person, searchLike)
    const intent = intentSignalsForPerson(person)
    const signals: DossierSignal[] = [...signalsFromText(`${person.title} ${person.company} ${person.companyDomain}`)]
    if (intent.intent.explicitAsk || intent.intent.seekingVendor) {
      signals.push({ topic: 'buyer_request', polarity: 'positive', strength: 'strong', evidence: 'source states a request or vendor search' })
    }
    if (intent.person.isRecruiter) {
      signals.push({ topic: 'authority', polarity: 'negative', strength: 'strong', evidence: 'recruiter/hiring role, not a buyer' })
    }

    const evidence = [
      {
        text: `${person.displayName} — ${person.title} at ${person.company}`,
        source: provider,
        observedAt: now,
        topic: 'profile',
        polarity: 'positive' as const,
      },
      {
        text: person.linkedinUrl,
        source: provider,
        observedAt: now,
        topic: 'profile_url',
        polarity: 'neutral' as const,
      },
    ]

    const dossier = await upsertDossier(client, orgId, {
      company: person.company,
      title: `${person.title} · ${person.company}`,
      domain: person.companyDomain,
      context: {
        provider,
        providerPersonId: person.providerPersonId,
        linkedinUrl: person.linkedinUrl,
        city: person.city,
        country: person.country,
        search: searchLike,
      },
      signals,
      evidence,
      decisionMakers: [
        { name: person.displayName, title: person.title, role: null, evidence: person.linkedinUrl },
      ],
      risks: intent.person.isRecruiter
        ? [{ topic: 'authority', detail: 'Recruiter/hiring role, not a buyer', severity: 'HIGH' as const }]
        : [],
      serviceFit: {
        score: scored.score,
        level: scored.qualification.qualification,
        reasons: scored.reasons,
        capabilities: [],
      },
      value: { amount: null, currency: null, basis: 'UNKNOWN', note: null },
      source: 'discovery',
      sourceRef: person.providerPersonId,
      signalKey: `${provider}:${person.providerPersonId}`,
    })

    people.push({
      person,
      dossier,
      score: scored.score,
      qualification: scored.qualification.qualification,
      reasons: scored.reasons,
      evidenceUrl: person.linkedinUrl,
    })
  }

  return { provider, mode: 'live', people, creditsUsed: page.creditsUsed }
}
