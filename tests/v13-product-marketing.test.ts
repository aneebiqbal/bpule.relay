/**
 * V13 — product marketing effectiveness guards.
 *
 * Pins the four mission guarantees:
 *   1. a product revision changes the selection's revision stamp, so a cached
 *      prompt/claim set cannot outlive the revision;
 *   2. an archived product cannot be re-promoted and is not selectable;
 *   3. relevance gating — an irrelevant product is omitted, a relevant one is
 *      named, and its admin-approved claim is supported by the gate while an
 *      unsupported one is still withheld;
 *   4. a decline or opt-out never receives a product pitch.
 */
import { describe, expect, it } from 'vitest'
import { buildCommunicationBrief, compileCommunicationBrief } from '@/lib/ai/brief'
import { evaluateCommunication } from '@/lib/relay/message-forge'
import {
  isMarketableProduct,
  productRevisionKey,
} from '@/lib/relay/product-marketing'
import {
  KnowledgeEntryArchived,
  projectPublishedProducts,
  publishEntry,
  type CompanyKnowledgeEntry,
} from '@/lib/knowledge/service'

const NOW = new Date('2026-12-15T00:00:00.000Z')

const PROFILE = {
  name: 'Relay',
  description: 'Operational sales platform.',
  website: 'https://relay.example',
  status: 'active',
  targetCustomerProfiles: ['Revenue teams'],
  problemsSolved: ['Scattered pipeline context'],
  verifiedCapabilities: ['AI-assisted drafting'],
  useCases: ['Outbound sequencing'],
  pricing: null,
  supportingEvidence: ['Shipped in this repo'],
  approvedClaims: ['Automates outbound sequencing.'],
  prohibitedClaims: ['Guaranteed pipeline growth'],
  industries: ['B2B SaaS'],
  commercialObjectives: ['product_collaboration'],
}

function productRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'e1',
    organizationId: 'org-a',
    key: 'product:relay',
    category: 'product',
    title: 'Relay',
    body: 'Operational sales platform.',
    source: 'product:admin',
    status: 'published',
    supersedesId: null,
    version: 1,
    approvedBy: 'rep-admin',
    approvedAt: NOW.toISOString(),
    expiresAt: null,
    createdBy: null,
    createdAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
    product: { ...PROFILE },
    ...overrides,
  } as unknown as CompanyKnowledgeEntry
}

const briefBase = {
  lead: {
    id: 'l1', company: 'Acme', contactName: 'Dana', status: 'new', ownerRepId: 'rep-1',
    signalEvidence: 'Building a fleet booking platform.', tags: [], messages: [],
  },
  extracted: { name: 'Dana', title: 'Operations Director', company: 'Acme', signalEvidence: 'fleet booking' },
  profile: { displayName: 'Aneeb', platform: 'linkedin', repId: 'rep-1' },
  strategy: {
    leadContext: 'Company: Acme. Commercial objective: service_opportunity (service opportunity)',
    safeTrigger: 'fleet booking platform',
    contact: { messageRecommended: true, action: 'WRITE' },
    neverClaim: [],
    relevantProof: [],
    wordBudget: { min: 20, max: 55 },
  },
  communicationMode: 'commercial',
  selectedProduct: {
    id: 'p1',
    name: 'Relay',
    description: 'Operational sales and work-management platform.',
    approvedClaims: ['Automates outbound sequencing.'],
    prohibitedClaims: ['Guaranteed pipeline growth'],
  },
} as unknown as Parameters<typeof compileCommunicationBrief>[0]

describe('product revision stamp', () => {
  it('uses key@version when known and falls back to the entry id', () => {
    expect(productRevisionKey({ id: 'e1', key: 'product:relay', version: 2 })).toBe('product:relay@v2')
    expect(productRevisionKey({ id: 'e1' })).toBe('e1')
  })

  it('changes when the revision changes, so a cached brief cannot outlive it', () => {
    const v1 = compileCommunicationBrief({ ...briefBase, selectedProduct: { ...briefBase.selectedProduct, id: 'p1' } })
    const v2 = compileCommunicationBrief({ ...briefBase, selectedProduct: { ...briefBase.selectedProduct, id: 'p2' } })
    expect(v1.product?.revision).toBe('p1')
    expect(v2.product?.revision).toBe('p2')
    expect(buildCommunicationBrief({ ...briefBase, selectedProduct: { ...briefBase.selectedProduct, id: 'p1' } }))
      .not.toBe(buildCommunicationBrief({ ...briefBase, selectedProduct: { ...briefBase.selectedProduct, id: 'p2' } }))
  })

  it('keeps the same stamp for the same revision', () => {
    expect(buildCommunicationBrief(briefBase)).toBe(buildCommunicationBrief(briefBase))
  })
})

describe('archived products', () => {
  it('refuses to re-publish an archived entry', async () => {
    const archived = productRow({ status: 'archived' }) as unknown as Record<string, unknown>
    const client = {
      from: () => {
        const chain: Record<string, unknown> = {}
        chain.select = () => chain
        chain.eq = () => chain
        chain.maybeSingle = async () => ({ data: archived, error: null })
        chain.update = () => ({ eq: () => ({ eq: () => ({ select: () => ({ single: async () => ({ data: null, error: null }) }) }) }) })
        return chain
      },
    } as never
    await expect(publishEntry(client, 'org-a', 'e1', 'rep-admin')).rejects.toBeInstanceOf(KnowledgeEntryArchived)
  })

  it('omits an archived entry and a retired product from the published catalog', () => {
    const products = projectPublishedProducts([
      productRow({ id: 'live', status: 'published' }),
      productRow({ id: 'archived', status: 'archived' }),
      productRow({ id: 'retired', product: { ...PROFILE, status: 'retired' } }),
      productRow({ id: 'draft', status: 'draft' }),
    ], NOW)
    expect(products.map((product) => product.id)).toEqual(['live'])
  })

  it('degrades a stale selection to no pitch instead of pitching an unapproved product', () => {
    // The draft route resolves a selection by id against this catalog, so an
    // id that is absent here yields no product — never a stale pitch.
    const live = projectPublishedProducts([productRow({ id: 'live' })], NOW)
    expect(live.find((product) => product.id === 'live')).toBeTruthy()
    expect(live.find((product) => product.id === 'unknown')).toBeUndefined()

    const retired = projectPublishedProducts([
      productRow({ id: 'retired', product: { ...PROFILE, status: 'retired' } }),
    ], NOW)
    expect(retired.find((product) => product.id === 'retired')).toBeUndefined()
    expect(isMarketableProduct({ status: 'retired' })).toBe(false)
    expect(isMarketableProduct({ status: 'active' })).toBe(true)
    expect(isMarketableProduct(null)).toBe(false)
  })
})

describe('relevance gating', () => {
  it('names the product only in commercial mode with a commercial objective', () => {
    expect(compileCommunicationBrief(briefBase).product?.name).toBe('Relay')
    expect(compileCommunicationBrief({ ...briefBase, communicationMode: 'personal' }).product).toBeNull()
    // Automatic keeps the derived recommendation, which is commercial here.
    expect(compileCommunicationBrief({ ...briefBase, communicationMode: 'auto' }).product?.name).toBe('Relay')
  })

  it('omits the product when no message is warranted', () => {
    const silent = compileCommunicationBrief({
      ...briefBase,
      strategy: { ...briefBase.strategy, contact: { messageRecommended: false, noMessageReason: 'Not now' } },
    })
    expect(silent.product).toBeNull()
  })

  it('surfaces prohibited claims but never treats them as approved expertise', () => {
    const brief = compileCommunicationBrief(briefBase)
    expect(brief.neverClaim.join(' ')).toMatch(/guaranteed pipeline growth/i)
    expect(brief.expertise.join(' ')).not.toMatch(/guaranteed pipeline growth/i)
  })

  it('supports an admin-approved product claim at the gate and still withholds an unsupported one', () => {
    const text = 'Hi Dana, Acme is building a fleet booking platform. Our platform automates outbound sequencing.'
    const gate = {
      channel: 'dm',
      identity: { expectedRecipientName: 'Dana', expectedCompany: 'Acme', senderCompany: 'SenderCo' },
      stageContext: { prospectName: 'Dana', company: 'Acme', priorMessages: [], connectionNote: null, firstDm: null },
      permission: 'permitted',
      threadStatus: 'VERIFIED',
      grounding: ['Acme is building a fleet booking platform.'],
    } as const
    const without = evaluateCommunication({ ...gate, text, approvedClaims: [] })
    expect(without.status).toBe('REVIEW')
    expect(without.kinds).toContain('grounding')

    const withClaim = evaluateCommunication({ ...gate, text, approvedClaims: ['Automates outbound sequencing.'] })
    expect(withClaim.status).toBe('PASS')
  })
})

describe('decline and opt-out protection', () => {
  const inbound = (sentText: string) => ({
    direction: 'inbound' as const,
    sentText,
    threadStatus: 'VERIFIED' as const,
    sentAt: '2026-12-14T00:00:00.000Z',
  })

  it('never pitches a product to a lead that declined', () => {
    const brief = compileCommunicationBrief({ ...briefBase, history: [inbound('Not interested.')] })
    expect(brief.permission).toBe('requires_review')
    expect(brief.product).toBeNull()
  })

  it('never pitches a product to an explicit opt-out', () => {
    const brief = compileCommunicationBrief({ ...briefBase, history: [inbound('Please stop messaging me.')] })
    expect(brief.permission).toBe('opted_out')
    expect(brief.product).toBeNull()
  })

  it('never pitches a product on a do-not-contact or closed lead', () => {
    expect(compileCommunicationBrief({ ...briefBase, lead: { ...briefBase.lead, status: 'dead' } }).product).toBeNull()
    expect(compileCommunicationBrief({ ...briefBase, lead: { ...briefBase.lead, status: 'no' } }).product).toBeNull()
  })

  it('never pitches a product on a closed conversation', () => {
    const brief = compileCommunicationBrief({ ...briefBase, history: [inbound('We went with another vendor.')] })
    expect(brief.product).toBeNull()
  })
})
