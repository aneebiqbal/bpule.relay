/**
 * V12.2 — marketing mode names an approved product only when it is legitimate.
 * A product never appears in personal/auto mode, on a silent objective, or when
 * no message is warranted; its prohibited claims are always surfaced.
 */
import { describe, expect, it } from 'vitest'
import { compileCommunicationBrief, buildCommunicationBrief } from '@/lib/ai/brief'

const base = {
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
    approvedClaims: ['Built by the same team that runs this workspace.'],
    prohibitedClaims: ['No claimed customer counts or revenue.'],
  },
} as unknown as Parameters<typeof compileCommunicationBrief>[0]

describe('marketing-mode product wiring', () => {
  it('names the product and surfaces its prohibited claims in commercial mode', () => {
    const brief = compileCommunicationBrief(base)
    expect(brief.product?.name).toBe('Relay')
    expect(brief.product?.approvedClaims.length).toBe(1)
    expect(brief.neverClaim.join(' ')).toMatch(/customer counts or revenue/)
    expect(buildCommunicationBrief(base)).toMatch(/Product: Relay/)
  })

  it('never names the product in personal mode', () => {
    const brief = compileCommunicationBrief({ ...base, communicationMode: 'personal' })
    expect(brief.product).toBeNull()
    expect(buildCommunicationBrief({ ...base, communicationMode: 'personal' })).not.toMatch(/Product: Relay/)
  })

  it('never names the product on a silent (no-action) objective', () => {
    const brief = compileCommunicationBrief({
      ...base,
      strategy: { ...base.strategy, contact: { messageRecommended: false, noMessageReason: 'Not now' } },
    })
    expect(brief.product).toBeNull()
  })

  it('does not treat prohibited claims as approved expertise', () => {
    const brief = compileCommunicationBrief(base)
    expect(brief.expertise.join(' ')).not.toMatch(/customer counts/i)
  })
})
