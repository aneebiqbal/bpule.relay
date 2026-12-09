/**
 * Objective-scoped recipient evidence (Agent 4).
 *
 * Deterministic: no AI, no DB. Locks the contract that a rich canonical profile
 * is retrieved down to the two strongest items for ONE objective, that
 * unrelated evidence is excluded, and that the writer prompt carries that cap.
 */
import { describe, expect, it } from 'vitest'
import {
  buildCommercialProfile,
  readSourceFacts,
  type CommercialProfile,
} from '@/lib/intelligence-v3/source-facts-model'
import {
  deriveObjectiveFromStrategy,
  selectEvidenceForObjective,
} from '@/lib/relay/routing-context'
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

function richProfile(): CommercialProfile {
  const profile = buildCommercialProfile(readSourceFacts(PASTE), PASTE)
  // Unrelated, fresh, zero-weight kinds: must never reach the writer.
  profile.interests.push({ value: 'vintage synthesizers', line: null, section: 'post', uncertainty: 'LOW', ageDays: 10 })
  profile.achievements.push({ value: 'restore a 1970s synthesizer', line: null, section: 'post', uncertainty: 'LOW', ageDays: 5 })
  // Stale evidence is dropped, not ranked last.
  profile.recentPosts.push({ value: 'Old rebrand announcement', line: null, section: 'post', uncertainty: 'LOW', ageDays: 400 })
  return profile
}

function canonical(): Record<string, unknown> {
  return { profile: richProfile() }
}

function draftInput(canonicalBlob: Record<string, unknown>): DraftInput {
  return {
    leadId: 'lead-1',
    lead: {
      company: 'FreightStack',
      contactName: 'Dana Reyes',
      contactTitle: 'Head of Engineering',
      tags: [],
      canonicalIntelligence: canonicalBlob,
    },
    extracted: {
      name: 'Dana Reyes',
      title: 'Head of Engineering',
      signalType: 7,
      signalEvidence: 'rebuilding the dispatch migration pipeline',
      tags: [],
    },
    score: { verdict: 'send', total: 10, breakdown: [] },
    type: 'dm',
    plays: [],
    facts: [],
    styleCard: null,
    history: [],
    profile: null,
    strategy: {
      leadContext: 'Company: FreightStack. Commercial objective: service_opportunity (Service opportunity)',
      messageJob: 'CONFIRM_RELEVANCE',
      allowedNow: ['rebuilding the dispatch migration pipeline'],
    },
  } as unknown as DraftInput
}

function recipientEvidenceBullets(prompt: string): string[] {
  const start = prompt.indexOf('## RECIPIENT EVIDENCE')
  if (start < 0) return []
  const rest = prompt.slice(start)
  const end = rest.indexOf('\n## ', '## RECIPIENT EVIDENCE'.length)
  const block = end >= 0 ? rest.slice(0, end) : rest
  return block.split('\n').filter((line) => line.startsWith('•'))
}

describe('selectEvidenceForObjective — objective scoping', () => {
  it('returns the top-scored relevant items, capped at two, excluding unrelated and stale evidence', () => {
    const result = selectEvidenceForObjective(canonical(), 'service_opportunity', {
      terms: ['migration', 'dispatch'],
    })

    expect(result.length).toBe(2)
    expect(result[0].score).toBeGreaterThanOrEqual(result[1].score)
    expect(result[0].text).toMatch(/struggling with legacy routing/i)
    expect(result.some((item) => item.text.includes('vintage synthesizers'))).toBe(false)
    expect(result.some((item) => item.text.includes('1970s synthesizer'))).toBe(false)
    expect(result.some((item) => item.ageDays === 400)).toBe(false)
    for (const item of result) {
      expect(item.reason).toBeTruthy()
      expect(item.uncertainty).toMatch(/^(LOW|MEDIUM|HIGH)$/)
    }
  })

  it('is a pure function of canonical + objective + thread terms', () => {
    const context = { terms: ['migration', 'dispatch'] }
    const a = selectEvidenceForObjective(canonical(), 'service_opportunity', context)
    const b = selectEvidenceForObjective(canonical(), 'service_opportunity', context)
    expect(a).toEqual(b)
  })

  it('changes the ranking when the objective changes', () => {
    const product = selectEvidenceForObjective(canonical(), 'product_collaboration', {})
    expect(product.length).toBeGreaterThan(0)
    expect(product[0].kind).toBe('product')
  })
})

describe('deriveObjectiveFromStrategy', () => {
  it('reads the revenue objective the strategy already carries', () => {
    expect(deriveObjectiveFromStrategy({
      leadContext: 'Company: FreightStack. Commercial objective: technical_exchange (Technical exchange)',
    } as never)).toBe('technical_exchange')
  })

  it('falls back to messageJob, then to the service default', () => {
    expect(deriveObjectiveFromStrategy({ leadContext: 'Company: Acme', messageJob: 'CLOSE_LOOP' } as never)).toBe('future_relationship')
    expect(deriveObjectiveFromStrategy({ leadContext: 'Company: Acme', messageJob: 'CONFIRM_RELEVANCE' } as never)).toBe('service_opportunity')
    expect(deriveObjectiveFromStrategy(null)).toBe('service_opportunity')
  })
})

describe('buildUserPrompt — recipient evidence injection', () => {
  it('injects the selected evidence, capped at two items, and does not dump the profile', () => {
    const prompt = buildUserPrompt(draftInput(canonical()))

    expect(prompt).toContain('## RECIPIENT EVIDENCE — Service opportunity')
    expect(prompt).toContain('struggling with legacy routing')
    expect(prompt).toContain('never "I work on similar problems"')
    // Unrelated and unselected research never reaches the writer.
    expect(prompt).not.toContain('vintage synthesizers')
    expect(prompt).not.toContain('1970s synthesizer')
    const bullets = recipientEvidenceBullets(prompt)
    expect(bullets).toHaveLength(2)
    expect(bullets[0]).not.toBe(bullets[1])
  })

  it('omits the block when the canonical profile carries no usable evidence', () => {
    const prompt = buildUserPrompt(draftInput({ profile: { ...richProfile(), problems: [], initiatives: [], providers: [], recentPosts: [], products: [], positioning: [], technicalCapabilities: [], services: [] } }))
    expect(prompt).not.toContain('## RECIPIENT EVIDENCE')
  })
})
