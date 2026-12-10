/**
 * V11-4 ingestion + research-to-message.
 *
 * Deterministic commercial-profile extraction, noisy LinkedIn paste handling,
 * objective-scoped evidence selection and cached research reuse. No AI, no DB.
 */
import { describe, expect, it, vi } from 'vitest'
import { normalizeProspectPaste } from '@/lib/prospect/paste-normalize'
import {
  buildCommercialProfile,
  COMMERCIAL_PROFILE_VERSION,
  readSourceFacts,
  type CommercialProfile,
} from '@/lib/intelligence-v3/source-facts-model'
import { selectEvidenceForObjective } from '@/lib/relay/routing-context'
import {
  findingsToEvidence,
  startDossierResearch,
  type DossierResearchStore,
  type OrchestratorRun,
} from '@/lib/research/orchestrator'
import { RESEARCH_STAGES } from '@/lib/content/research/run'

const OLD_ROLE_PASTE = `### **Mara Voss**
CTO at Northwind Labs | AI Platform

About
We are building an internal analytics platform on TypeScript and PostgreSQL.

Experience
Mara Voss
CTO at OldCorp
Jan 2018 - Dec 2022
Built a Java trading system for OldCorp.

People also viewed
`

function profileFrom(paste: string): CommercialProfile {
  const normalized = normalizeProspectPaste(paste)
  return buildCommercialProfile(readSourceFacts(normalized), normalized)
}

describe('noisy LinkedIn paste', () => {
  it('collapses repeated headings, duplicate posts and UI labels', () => {
    const noisy = [
      'About',
      'About',
      'We build a logistics platform.',
      '',
      'Experience',
      'Experience',
      'Some role',
      '',
      'Contact info',
      'People also viewed',
      '',
      'We build a logistics platform.',
    ].join('\n')

    const out = normalizeProspectPaste(noisy)
    const lines = out.toLowerCase().split('\n')

    expect(lines.filter((line) => line === 'about')).toHaveLength(1)
    expect(lines.filter((line) => line === 'experience')).toHaveLength(1)
    expect(out).not.toContain('Contact info')
    expect(out).not.toContain('People also viewed')
    expect(lines.filter((line) => line.includes('logistics platform'))).toHaveLength(1)
  })
})

describe('commercial profile extraction', () => {
  it('never promotes an old role into a current field', () => {
    const normalized = normalizeProspectPaste(OLD_ROLE_PASTE)
    const facts = readSourceFacts(normalized)
    const profile = buildCommercialProfile(facts, normalized)

    const capabilities = profile.technicalCapabilities.map((item) => item.value.toLowerCase())
    expect(capabilities).toContain('typescript')
    expect(capabilities).toContain('postgresql')
    expect(capabilities).not.toContain('java')

    // The past employer is background only; no current field cites it.
    expect(facts.pastRoleLines.some((line) => line.includes('OldCorp'))).toBe(true)
    expect(JSON.stringify(profile)).not.toContain('OldCorp')
  })

  it('persists every field with evidence and uncertainty', () => {
    const profile = profileFrom(OLD_ROLE_PASTE)

    expect(profile.version).toBe(COMMERCIAL_PROFILE_VERSION)
    expect(profile.extractedAt).toBeTruthy()
    expect(profile.technicalCapabilities.length).toBeGreaterThan(0)
    expect(profile.positioning.length).toBeGreaterThan(0)
    expect(profile.businessModel.value).toBe('PRODUCT')
    expect(profile.relationship.value).toBe('UNKNOWN')

    for (const item of [...profile.positioning, ...profile.technicalCapabilities]) {
      expect(item.uncertainty).toMatch(/^(LOW|MEDIUM|HIGH)$/)
      if (item.line) expect(item.section).toBeTruthy()
    }
    // A value with no verbatim line is still honest uncertainty.
    const inferred = profile.technicalCapabilities.filter((item) => item.line === null)
    if (inferred.length > 0) expect(inferred.every((item) => item.uncertainty !== 'LOW')).toBe(true)
  })

  it('keeps business model and relationship honest from the evidence', () => {
    const seller = profileFrom(`### **Ivo Chen**
Founder at AgentAce

About
We are an agency offering React and Node development services to clients.
`)
    expect(seller.businessModel.value).toBe('SERVICE_PROVIDER')
    expect(seller.relationship.value).toBe('POTENTIAL_PARTNER')

    const buyer = profileFrom(`### ** Lena Park**
CTO at Northwind

About
We are looking for a development partner to rebuild our mobile app.
`)
    expect(buyer.relationship.value).toBe('POTENTIAL_BUYER')
  })
})

describe('selectEvidenceForObjective', () => {
  function richProfile(): CommercialProfile {
    const profile = profileFrom(`### **Dana Reyes**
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
`)
    profile.recentPosts.push({ value: 'Old rebrand announcement', line: null, section: 'post', uncertainty: 'LOW', ageDays: 400 })
    profile.interests.push({ value: 'vintage synthesizers', line: null, section: 'post', uncertainty: 'LOW', ageDays: 10 })
    return profile
  }

  it('ranks by objective and excludes stale and unrelated evidence', () => {
    const canonical = { profile: richProfile() }
    const result = selectEvidenceForObjective(canonical, 'service_opportunity', { terms: ['migration', 'dispatch'] }, 12)

    expect(result.length).toBeGreaterThan(0)
    const kinds = result.map((item) => item.kind)
    expect(kinds).toContain('problem')
    expect(kinds).toContain('provider')
    // No overlap with the objective or the thread, so it is unrelated.
    expect(result.find((item) => item.text.includes('vintage synthesizers'))).toBeUndefined()
    // Stale evidence is dropped, not ranked last.
    expect(result.some((item) => item.ageDays === 400)).toBe(false)
    for (const item of result) expect(item.reason).toBeTruthy()
  })

  it('changes ranking with the objective', () => {
    const canonical = { profile: richProfile() }
    const product = selectEvidenceForObjective(canonical, 'product_collaboration', {}, 3)
    expect(product[0].kind).toBe('product')
  })

  it('accepts already-loaded research findings without re-analysis', () => {
    const canonical = { profile: richProfile() }
    const result = selectEvidenceForObjective(canonical, 'service_opportunity', {
      terms: ['migration'],
      researchFindings: [{ title: 'FreightStack migration', summary: 'FreightStack is migrating its dispatch platform.', sourceUrl: 'https://example.com/news', ageDays: 5 }],
    }, 8)
    expect(result.some((item) => item.kind === 'research')).toBe(true)
  })
})

describe('cached research reuse', () => {
  const ORG = 'org-v11-4'
  const ACTOR = { orgId: ORG, isManager: true }
  const DOSSIER = {
    id: 'dossier-1',
    companyName: 'Acme',
    domain: 'acme.com',
    evidence: [{ text: 'Acme announced a pipeline modernization program.', source: 'https://acme.com/news' }],
  }

  function succeededRun(query: string): OrchestratorRun {
    const iso = new Date().toISOString()
    return {
      id: 'run-cached',
      organizationId: ORG,
      personaId: null,
      profession: 'dossier-research',
      query,
      status: 'succeeded',
      stages: RESEARCH_STAGES.map((stage) => ({ stage, status: 'done', progress: 1 })),
      sources: [],
      findings: [{ id: 'f1', title: 'Cached finding', summary: 'From the earlier run.', sourceUrls: ['https://acme.com/news'], score: 0.8, evidenceQuality: 'medium', professionTags: [] }],
      error: null,
      cancelRequested: false,
      createdAt: iso,
      updatedAt: iso,
      completedAt: iso,
      subjectType: 'opportunity',
      subjectId: DOSSIER.id,
      budgetCents: null,
      aiCalls: 0,
    }
  }

  it('returns the cached run and never calls the model', async () => {
    const query = 'Acme pipeline modernization'
    const cached = succeededRun(query)
    const store: DossierResearchStore = {
      append: async () => {},
      list: async () => [cached],
      listBySubject: async () => [cached],
      get: async () => cached,
      findCached: async () => cached,
      reserveAiBudget: async () => ({ ok: true, calls: 1, cents: 1 }),
      releaseAiBudget: async () => ({ ok: true }),
    }
    const infer = vi.fn(async () => 'must not run')

    const result = await startDossierResearch(store, ACTOR, {
      dossierId: DOSSIER.id,
      query,
      dossier: DOSSIER,
      infer,
    })

    expect(result.fromCache).toBe(true)
    expect(infer).not.toHaveBeenCalled()
    expect(findingsToEvidence(result.run)).toHaveLength(1)
  })
})
