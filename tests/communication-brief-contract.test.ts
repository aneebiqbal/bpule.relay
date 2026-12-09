/**
 * Communication brief contract (token ceiling + section order).
 *
 * The behavioural cases (raw-input exclusion, silence/permission, injection)
 * live in communication-brief.test.ts; this file pins the two properties that
 * make the brief safe to inject: it is compact and its sections never reorder.
 */
import { describe, expect, it } from 'vitest'
import { buildCommercialProfile, readSourceFacts } from '@/lib/intelligence-v3/source-facts-model'
import {
  BRIEF_TOKEN_BUDGET,
  buildCommunicationBrief,
  estimateBriefTokens,
} from '@/lib/ai/brief'
import { buildUserPrompt, type DraftInput } from '@/lib/ai/draft'

const PASTE = `### **Dana Reyes**
Head of Engineering at FreightStack

About
We build dispatch software for freight operators. We are rebuilding our dispatch migration pipeline and struggling with legacy routing. We are using Kafka and Terraform.

Experience
Dana Reyes
Head of Engineering at FreightStack
Jan 2020 - Present
We use Kubernetes and PostgreSQL.

Posts
FreightStack is hiring platform engineers.
2w •
`

function richInput(): DraftInput {
  const profile = buildCommercialProfile(readSourceFacts(PASTE), PASTE)
  profile.interests.push({ value: 'vintage synthesizers', line: null, section: 'post', uncertainty: 'LOW', ageDays: 10 })
  profile.recentPosts.push({ value: 'Old rebrand announcement', line: null, section: 'post', uncertainty: 'LOW', ageDays: 400 })
  return {
    leadId: 'lead-1',
    lead: {
      company: 'FreightStack',
      contactName: 'Dana Reyes',
      contactTitle: 'Head of Engineering',
      ownerRepId: 'rep-42',
      status: 'new',
      tags: ['kafka', 'terraform'],
      rawInput: 'SCRAPED SECRET: revenue $50M and the CTO just quit',
      canonicalIntelligence: { profile },
    },
    extracted: {
      name: 'Dana Reyes',
      title: 'Head of Engineering',
      company: 'FreightStack',
      signalType: 7,
      signalEvidence: 'rebuilding the dispatch migration pipeline',
      tags: ['kafka', 'terraform'],
    },
    score: { verdict: 'send', total: 10, breakdown: [] },
    type: 'dm',
    plays: [],
    facts: [],
    styleCard: null,
    history: [
      {
        id: 'm1', organizationId: 'org-1', leadId: 'lead-1', repId: null, type: 'dm',
        direction: 'outbound', sentText: 'Hi Dana, noticed the dispatch pipeline work.',
        sentAt: '2026-01-01T10:00:00Z', draftText: null, modelUsed: null, createdAt: '2026-01-01T00:00:00Z',
      },
      {
        id: 'm2', organizationId: 'org-1', leadId: 'lead-1', repId: null, type: 'dm',
        direction: 'inbound', threadStatus: 'VERIFIED',
        sentText: 'We are rebuilding the dispatch pipeline and struggling with legacy routing. What have you built?',
        sentAt: '2026-01-02T10:00:00Z', draftText: null, modelUsed: null, createdAt: '2026-01-02T00:00:00Z',
      },
    ],
    profile: {
      id: 'p1', repId: 'rep-42', displayName: 'Fizza', label: 'Fizza', platform: 'linkedin',
      primarySkills: ['kafka', 'terraform'], technologies: ['kafka', 'terraform', 'postgresql'],
      industries: ['freight'], serviceCapabilities: ['data pipelines'],
    } as never,
    matchedProof: {
      id: 'proof-1', organizationId: 'org-1', profileId: 'p1', clientNamed: false, clientName: null,
      permissionOnFile: false, projectSummary: 'Rebuilt a dispatch migration pipeline for a freight operator',
      reviewQuote: null, tags: ['kafka'], createdAt: '2026-01-01',
    },
    strategy: {
      leadContext: 'Company: FreightStack. Commercial objective: service_opportunity (Service opportunity)',
      messageJob: 'CONFIRM_RELEVANCE',
      allowedNow: ['rebuilding the dispatch migration pipeline'],
      neverClaim: ['their budget'],
      contact: { messageRecommended: true },
    },
  } as unknown as DraftInput
}

describe('communication brief — section order', () => {
  it('renders every resolved section in the fixed order', () => {
    const brief = buildCommunicationBrief(richInput())
    const order = [
      'Recipient:',
      'Company:',
      'Sender:',
      'Intent:',
      'Trusted history:',
      'Interest:',
      'Permission:',
      'Shared:',
      'Objective:',
      'Sender expertise:',
      'Evidence points:',
      'Move:',
      'Message:',
      'Never claim:',
    ]
    const positions = order.map((label) => brief.indexOf(label))
    for (const [index, position] of positions.entries()) {
      expect(position, `missing ${order[index]}`).toBeGreaterThanOrEqual(0)
      if (index > 0) expect(position).toBeGreaterThan(positions[index - 1])
    }
  })
})

describe('communication brief — compactness', () => {
  it('stays within the token ceiling on a rich input', () => {
    const brief = buildCommunicationBrief(richInput())
    expect(estimateBriefTokens(brief)).toBeLessThanOrEqual(BRIEF_TOKEN_BUDGET)
  })

  it('never carries raw scraped input into the brief or the writer prompt', () => {
    const input = richInput()
    expect(buildCommunicationBrief(input)).not.toContain('SCRAPED SECRET')
    const prompt = buildUserPrompt(input)
    expect(prompt).not.toContain('SCRAPED SECRET')
    expect(prompt).not.toContain('$50M')
    expect(prompt).not.toContain('CTO just quit')
  })
})
