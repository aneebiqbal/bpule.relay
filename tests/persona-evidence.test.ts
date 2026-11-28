/**
 * Evidence confirmation gate + confidentiality contracts.
 *
 * A fact read out of a CV/LinkedIn/writing sample may only reach research or
 * generated text after an explicit approve/correct/reject ruling. Anything
 * without a ruling is rejected; "keep private" facts are confirmed but held
 * out of the profile that feeds generation.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { extractIdentityFromSource } from '@/lib/content/onboarding-extract'
import {
  applyEvidenceApprovals,
  collectEvidenceFacts,
  factId,
  normalizeTopicsToAvoid,
} from '@/lib/content/onboarding-evidence'

const ROOT = process.cwd()
const BIO = `Sofia Marin is a Senior Frontend Engineer at Northwind Labs.
She built a design system used by 40 engineers and cut bundle size by 38%.
Previously, she led the React migration at Acme Corp from 2018 to 2022.`

function identity() {
  return extractIdentityFromSource(BIO)
}

/**
 * Only the gated fields can reach research/writing. Suggestions (audiences,
 * territories, goals) are not evidence claims and stay user-controlled.
 */
function gatedValues(identity: ReturnType<typeof applyEvidenceApprovals>['identity']): string {
  return [
    identity.role,
    identity.seniority,
    identity.company,
    ...identity.industries,
    ...identity.expertise.map((e) => e.area),
    ...identity.opinions.map((o) => o.belief),
    ...identity.projects.map((p) => p.name),
    ...identity.experiences.map((e) => e.description),
    ...identity.technologies,
  ]
    .join('||')
    .toLowerCase()
}

describe('EVIDENCE_FACT_COLLECTION', () => {
  it('surfaces employers, titles, projects, achievements and inferred claims', () => {
    const facts = collectEvidenceFacts(identity())
    const values = new Set(facts.map((f) => f.value))
    expect(values).toContain('Northwind Labs')
    expect(values).toContain('Senior Software Engineer')
    expect(facts.some((f) => f.kind === 'project')).toBe(true)
    expect(facts.some((f) => f.kind === 'metric' || f.kind === 'date')).toBe(true)
  })

  it('marks role-derived expertise as inferred so the user can see it is not sourced', () => {
    const facts = collectEvidenceFacts(identity())
    const inferred = facts.filter((f) => f.inferred).map((f) => `${f.kind}:${f.value}`)
    expect(inferred).toContain('seniority:Senior')
    expect(inferred.some((id) => id.startsWith('expertise:'))).toBe(true)
  })
})

describe('APPROVAL_GATE_UNAPPROVED_FACTS_NEVER_EMITTED', () => {
  it('with no manifest, every fact is pending and the identity carries none of them', () => {
    const review = applyEvidenceApprovals(identity(), {})
    expect(review.pending).toHaveLength(review.facts.length)
    expect(review.privateFacts).toEqual([])
    const emitted = gatedValues(review.identity)
    for (const fact of review.facts) {
      if (fact.value.length >= 4) expect(emitted).not.toContain(fact.value.toLowerCase())
    }
    expect(review.identity.role).toBe('')
    expect(review.identity.company).toBe('')
    expect(review.identity.projects).toEqual([])
  })

  it('approves, corrects and rejects per fact', () => {
    const facts = collectEvidenceFacts(identity())
    const company = facts.find((f) => f.kind === 'company')!
    const project = facts.find((f) => f.kind === 'project')!
    const review = applyEvidenceApprovals(identity(), {
      [company.id]: { status: 'corrected', value: 'Northwind' },
      [project.id]: { status: 'rejected' },
    })

    expect(review.identity.company).toBe('Northwind')
    expect(gatedValues(review.identity)).not.toContain(project.value.toLowerCase())
    // Everything else is still undecided and therefore dropped.
    expect(review.identity.role).toBe('')
    expect(review.pending).toHaveLength(facts.length - 2)
  })

  it('applies corrections to nested expertise, project and experience items', () => {
    const source = extractIdentityFromSource(
      'Jamal Owens is a Staff Engineer at Acme Corp. I launched the billing rewrite in 2023.',
    )
    const facts = collectEvidenceFacts(source)
    const expertise = facts.find((f) => f.kind === 'expertise')!
    const project = facts.find((f) => f.kind === 'project')!
    const achievement = facts.find((f) => f.kind === 'achievement')!
    const review = applyEvidenceApprovals(source, {
      [expertise.id]: { status: 'corrected', value: 'Distributed Systems' },
      [project.id]: { status: 'corrected', value: 'Billing rewrite' },
      [achievement.id]: { status: 'corrected', value: 'Shipped the billing rewrite' },
    })

    expect(review.identity.expertise.map((e) => e.area)).toContain('Distributed Systems')
    expect(review.identity.projects.map((p) => p.name)).toContain('Billing rewrite')
    expect(review.identity.experiences.map((e) => e.description)).toContain('Shipped the billing rewrite')
  })

  it('ignores rulings for fact ids that do not exist, so a forged manifest cannot inject one', () => {
    const review = applyEvidenceApprovals(identity(), {
      'company:fabricated-employer': { status: 'approved' },
      'role:chief-executive-officer': { status: 'approved', value: 'CEO' },
    })
    expect(review.identity.company).toBe('')
    expect(review.identity.role).toBe('')
    expect(review.pending).toHaveLength(review.facts.length)
  })

  it('rejects a fact even when another fact shares its value', () => {
    const facts = collectEvidenceFacts(identity())
    const target = facts.find((f) => f.kind === 'technology')!
    const review = applyEvidenceApprovals(identity(), { [target.id]: { status: 'rejected' } })
    expect(review.identity.technologies).not.toContain(target.value)
  })
})

describe('CONFIDENTIALITY', () => {
  it('"keep private" confirms a fact but keeps it out of the emitted identity', () => {
    const facts = collectEvidenceFacts(identity())
    const company = facts.find((f) => f.kind === 'company')!
    const role = facts.find((f) => f.kind === 'role')!
    const review = applyEvidenceApprovals(identity(), {
      [company.id]: { status: 'approved', private: true },
      [role.id]: { status: 'approved' },
    })

    expect(review.privateFacts.map((f) => f.value)).toContain('Northwind Labs')
    expect(review.identity.company).toBe('')
    expect(gatedValues(review.identity)).not.toContain('northwind labs')
    expect(review.identity.role).toBe('Senior Software Engineer')
  })

  it('normalizes user-authored topics-to-avoid and drops junk', () => {
    expect(normalizeTopicsToAvoid(['  Acme Corp ', 'Acme Corp', 7, null, 'client project'])).toEqual([
      'Acme Corp',
      'client project',
    ])
    expect(normalizeTopicsToAvoid('not-an-array')).toEqual([])
  })
})

describe('GATE_IS_ENFORCED_SERVER_SIDE', () => {
  it('the complete route re-applies the gate instead of trusting the client', () => {
    const source = readFileSync(path.join(ROOT, 'src/app/api/content/onboarding/complete/route.ts'), 'utf8')
    expect(source).toContain('applyEvidenceApprovals')
    expect(source).toContain('isEvidenceApprovals')
    expect(source).toContain('topicsAvoided')
  })

  it('fact ids are stable so a draft saved before review still matches later', () => {
    expect(factId('company', 'Northwind Labs')).toBe('company:northwind-labs')
    expect(factId('company', 'Northwind Labs')).toBe(factId('company', '  northwind   labs '))
  })
})
