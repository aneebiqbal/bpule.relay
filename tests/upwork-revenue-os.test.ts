/**
 * Upwork Revenue OS — deterministic engine contracts.
 *
 * These guard the defects the mission names: a 6/10 job with two 100% profile
 * matches, a DevOps engineer presented as a fractional CTO, keyword-only
 * matches, and Connects counted from generated proposals.
 */
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_FRESHNESS_POLICY,
  freshnessOf,
  isRapidEligible,
  postedAtFromHoursAgo,
  requiresRequalification,
  overrideActive,
  submittedBeforeCutoff,
  isPastRapidCutoff,
} from '@/lib/upwork-os/freshness'
import { canonicalJobIdentity, captureSourceHash, isDuplicateCapture } from '@/lib/upwork-os/identity'
import { detectRole, matchOrgWide, evaluateEligibility, evaluateSuitability } from '@/lib/upwork-os/matching'
import { aggregateDemand, suggestProfileTitles } from '@/lib/upwork-os/market'
import { summarizeConnects } from '@/lib/upwork-os/connects'
import { reviewProposalQuality } from '@/lib/upwork-os/quality'
import { assembleDossier } from '@/lib/upwork-os/dossier'
import { buildActionQueue } from '@/lib/upwork-os/action-queue'
import { connectsBudgetWarnings } from '@/lib/upwork-os/service'
import { analyzeApplications, compareProfileVariants, type LearningApplication } from '@/lib/upwork-os/learning'
import { recommendCatalogProjects } from '@/lib/upwork-os/catalog'
import { readUpworkJobFacts } from '@/lib/upwork/facts'
import type { SenderProfile } from '@/lib/relay/sender-routing-engine'
import type { UpworkJob } from '@/lib/domain/types'
import type { Profile, ProofCard, ProofItem } from '@/lib/domain/types'

const NOW = new Date('2026-12-26T12:00:00.000Z')

function iso(minutesAgo: number): string {
  return new Date(NOW.getTime() - minutesAgo * 60_000).toISOString()
}

function sender(overrides: Partial<SenderProfile> = {}): SenderProfile {
  return {
    id: 'p1',
    name: 'Aneeb',
    role: 'Senior AI Product Engineer',
    platform: 'upwork',
    channels: ['upwork'],
    skills: ['react', 'typescript', 'node', 'aws'],
    industries: ['saas'],
    proof: [],
    holders: [{ repId: 'r1', name: 'Aneeb' }],
    accessibleToRep: true,
    knowledgeReady: true,
    ...overrides,
  }
}

function job(overrides: Partial<UpworkJob> = {}): UpworkJob {
  return {
    id: 'j1',
    organizationId: 'o1',
    ownerRepId: 'r1',
    title: 'Fractional CTO for healthcare SaaS',
    description: 'Own the technical roadmap, architecture and delivery for a healthcare SaaS platform. Lead the team and report to the CEO.',
    budgetMin: null,
    budgetMax: null,
    hourlyRateMin: 80,
    hourlyRateMax: 120,
    proposalCount: 8,
    connectsCost: 8,
    requiredSkills: ['aws', 'azure', 'devops'],
    urgencySignal: null,
    score: 6,
    verdict: 'apply',
    status: 'SAVED',
    extractedFields: {},
    rawInput: null,
    tags: [],
    screeningQuestions: [],
    applicationRequirements: [],
    engagementType: 'contract_to_hire',
    weeklyHours: null,
    duration: null,
    experienceLevel: 'expert',
    createdAt: NOW.toISOString(),
    ...overrides,
  }
}

describe('freshness policy', () => {
  it('bands by the source-reported posting time', () => {
    expect(freshnessOf(iso(5), iso(5), NOW, DEFAULT_FRESHNESS_POLICY).state).toBe('fresh')
    expect(freshnessOf(iso(15), iso(15), NOW, DEFAULT_FRESHNESS_POLICY).state).toBe('priority')
    // The cutoff is 30 minutes: the 30th minute is still actionable, the 31st
    // is not. Jobs past it move to the research library by default.
    expect(freshnessOf(iso(30), iso(30), NOW, DEFAULT_FRESHNESS_POLICY).state).toBe('priority')
    expect(freshnessOf(iso(31), iso(31), NOW, DEFAULT_FRESHNESS_POLICY).state).toBe('stale')
  })

  it('never treats capture time as posting time', () => {
    const freshness = freshnessOf(iso(120), iso(0), NOW, DEFAULT_FRESHNESS_POLICY)
    expect(freshness.state).toBe('stale')
    expect(freshness.ageMinutes).toBe(120)
  })

  it('reports unverified instead of fabricating a countdown', () => {
    const freshness = freshnessOf(null, iso(0), NOW, DEFAULT_FRESHNESS_POLICY)
    expect(freshness.state).toBe('unverified')
    expect(freshness.ageMinutes).toBeNull()
    expect(isRapidEligible(freshness, false)).toBe(false)
    expect(requiresRequalification(freshness, false)).toBe(false)
  })

  it('counts down to the cutoff and stops at zero', () => {
    expect(freshnessOf(iso(5), iso(5), NOW, DEFAULT_FRESHNESS_POLICY).minutesRemaining).toBe(25)
    expect(freshnessOf(iso(30), iso(30), NOW, DEFAULT_FRESHNESS_POLICY).minutesRemaining).toBe(0)
    expect(freshnessOf(iso(31), iso(31), NOW, DEFAULT_FRESHNESS_POLICY).minutesRemaining).toBeNull()
    expect(freshnessOf(null, iso(0), NOW, DEFAULT_FRESHNESS_POLICY).minutesRemaining).toBeNull()
  })

  it('accepts an attested submission at or before the cutoff, never after it', () => {
    const posted = new Date(NOW.getTime() - 40 * 60_000).toISOString()
    expect(submittedBeforeCutoff(new Date(NOW.getTime() - 35 * 60_000).toISOString(), posted, NOW, DEFAULT_FRESHNESS_POLICY)).toBe(true)
    // Exactly at the cutoff is still inside the window.
    const cutoff = new Date(Date.parse(posted) + 30 * 60_000).toISOString()
    expect(submittedBeforeCutoff(cutoff, posted, NOW, DEFAULT_FRESHNESS_POLICY)).toBe(true)
    expect(submittedBeforeCutoff(new Date(Date.parse(cutoff) + 1000).toISOString(), posted, NOW, DEFAULT_FRESHNESS_POLICY)).toBe(false)
    expect(submittedBeforeCutoff(new Date(NOW.getTime() + 60_000).toISOString(), posted, NOW, DEFAULT_FRESHNESS_POLICY)).toBe(false)
    expect(submittedBeforeCutoff('not-a-time', posted, NOW, DEFAULT_FRESHNESS_POLICY)).toBe(false)
    expect(submittedBeforeCutoff(cutoff, null, NOW, DEFAULT_FRESHNESS_POLICY)).toBe(false)
  })

  it('blocks a provably stale job but never an undated one', () => {
    const stale = freshnessOf(iso(31), iso(31), NOW, DEFAULT_FRESHNESS_POLICY)
    const undated = freshnessOf(null, iso(0), NOW, DEFAULT_FRESHNESS_POLICY)
    expect(isPastRapidCutoff(stale, false)).toBe(true)
    expect(isPastRapidCutoff(stale, true)).toBe(false) // an active override restores eligibility
    expect(isPastRapidCutoff(undated, false)).toBe(false) // unknown is not claimed stale
  })

  it('requires requalification only for stale jobs without an override', () => {    const stale = freshnessOf(iso(31), iso(31), NOW, DEFAULT_FRESHNESS_POLICY)
    expect(requiresRequalification(stale, false)).toBe(true)
    expect(requiresRequalification(stale, true)).toBe(false)
    expect(isRapidEligible(stale, true)).toBe(true)
  })

  it('derives a posting time from the source relative wording', () => {
    const posted = postedAtFromHoursAgo(0.5, NOW)
    expect(posted).not.toBeNull()
    expect(Math.abs(Date.parse(posted!) - (NOW.getTime() - 30 * 60_000)) < 1000).toBe(true)
  })

  it('keeps an override only inside its window', () => {
    expect(overrideActive(iso(-60), NOW)).toBe(true)
    expect(overrideActive(iso(60), NOW)).toBe(false)
  })
})

describe('canonical job identity', () => {
  it('extracts a verified Upwork job id from the URL', () => {
    const identity = canonicalJobIdentity({
      url: 'https://www.upwork.com/jobs/~0123456789abcdef0123456789abcdef',
      title: 'Anything',
      description: 'Anything',
    })
    expect(identity.verified).toBe(true)
    expect(identity.upworkJobId).toBe('0123456789abcdef0123456789abcdef')
    expect(identity.key).toContain('upwork:job:')
  })

  it('falls back to a content hash when no id is available', () => {
    const identity = canonicalJobIdentity({ title: 'React Developer', description: 'Build a dashboard' })
    expect(identity.verified).toBe(false)
    expect(identity.key).toContain('upwork:content:')
  })

  it('deduplicates a re-capture of the same job', () => {
    const a = { sourceKey: 'upwork:job:abc', sourceHash: captureSourceHash('same text') }
    const b = { sourceKey: 'upwork:job:abc', sourceHash: captureSourceHash('same text') }
    expect(isDuplicateCapture(b, [a])).toBe(true)
  })
})

describe('organization-wide matching', () => {
  const facts = readUpworkJobFacts(job().description)

  it('detects the fractional CTO role', () => {
    expect(detectRole('Fractional CTO for healthcare SaaS', job().description).key).toBe('fractional_cto')
  })

  it('does not present a DevOps engineer as a fractional CTO on keywords alone', () => {
    const devops = sender({
      id: 'devops',
      name: 'DevOps Engineer',
      role: 'DevOps Engineer',
      skills: ['aws', 'azure', 'kubernetes', 'terraform'],
      proof: [{ text: 'Managed AWS and Azure infrastructure. CI/CD pipelines.', tags: ['aws', 'azure'], strong: true, verified: true }],
    })
    const report = matchOrgWide({ job: job(), facts, profiles: [devops] })
    const candidate = report.candidates[0]
    expect(candidate.suitability).toBeLessThan(70)
    expect(candidate.keywordOnly).toBe(true)
    expect(candidate.recommendation).not.toBe('apply')
    expect(report.bestProfileId).toBeNull()
    expect(report.bestReason).toMatch(/no profile/i)
  })

  it('recognizes a real leadership candidate but never auto-applies a single candidate', () => {
    const cto = sender({
      id: 'cto',
      name: 'Former CTO',
      role: 'Former Fractional CTO',
      skills: ['aws', 'azure', 'devops', 'architecture', 'team leadership'],
      industries: ['healthcare', 'saas'],
      proof: [{ text: 'Owned the architecture and led the engineering team through a healthcare SaaS launch.', tags: ['architecture', 'leadership'], strong: true, verified: true }],
    })
    const alone = matchOrgWide({ job: job(), facts, profiles: [cto] })
    expect(alone.comparisonReady).toBe(false)
    expect(alone.candidates[0].suitability).toBeLessThanOrEqual(85)
    expect(alone.candidates[0].recommendation).not.toBe('apply')
    expect(alone.bestProfileId).toBeNull()

    // A second knowledgeable candidate makes the comparison meaningful, so the
    // strongest evidenced profile can be recommended for application.
    const other = sender({
      id: 'other',
      name: 'Platform Lead',
      role: 'Platform Lead',
      skills: ['aws', 'devops', 'architecture'],
      industries: ['saas'],
      proof: [{ text: 'Led platform architecture on a B2B SaaS product.', tags: ['architecture'], strong: true, verified: true }],
    })
    const paired = matchOrgWide({ job: job(), facts, profiles: [cto, other] })
    expect(paired.comparisonReady).toBe(true)
    expect(paired.candidates[0].profileId).toBe('cto')
    expect(paired.bestProfileId).toBe('cto')
    // Attractiveness is the canonical job score, identical for every candidate.
    expect(paired.candidates[0].attractiveness).toBe(job().canonicalScore ?? job().score! * 10)
  })

  it('blocks a total stack mismatch at the eligibility stage', () => {
    const designer = sender({ id: 'd', role: 'Designer', skills: ['figma'], proof: [] })
    const eligibility = evaluateEligibility(designer, { job: job(), facts })
    expect(eligibility.eligible).toBe(false)
    expect(eligibility.blockers.join(' ')).toMatch(/skill/i)
  })
})

describe('market demand', () => {
  it('aggregates captured demand without claiming search volume', () => {
    const jobs = [
      job({ id: 'a', title: 'React Developer', description: 'React and TypeScript dashboard', requiredSkills: ['react', 'typescript'], createdAt: iso(1) }),
      job({ id: 'b', title: 'React Native Developer', description: 'React Native mobile app', requiredSkills: ['react native'], createdAt: iso(2) }),
    ]
    const facts = { a: readUpworkJobFacts(jobs[0].description), b: readUpworkJobFacts(jobs[1].description) }
    const demand = aggregateDemand(jobs, facts, NOW, 30)
    expect(demand.jobsConsidered).toBe(2)
    const react = demand.top.skill.find((row) => row.key === 'react')
    expect(react?.count).toBe(1)
  })

  it('only suggests a title capability the profile actually evidences', () => {
    const demand = {
      windowDays: 30,
      jobsConsidered: 5,
      rows: [],
      top: { skill: [{ key: 'react', count: 5 }, { key: 'kubernetes', count: 4 }], role: [], industry: [], engagement: [], experience: [], title: [] },
    }
    const suggestions = suggestProfileTitles(sender({ role: 'Frontend Engineer', skills: ['react'] }), demand)
    const keys = suggestions.flatMap((s) => s.demand.map((d) => d.key))
    expect(keys).toContain('react')
    expect(keys).not.toContain('kubernetes')
    for (const suggestion of suggestions) expect(suggestion.hypothesis).toMatch(/not Upwork search volume/)
  })
})

describe('Connects intelligence', () => {
  it('counts only confirmed submissions and computes real ratios', () => {
    const summary = summarizeConnects([
      { id: 'a1', jobId: 'j1', repId: 'r1', profileId: 'p1', connectsSpent: 8, boostConnects: 0, firstReplyAt: iso(1), interviewAt: null, wonAt: null },
      { id: 'a2', jobId: 'j2', repId: 'r1', profileId: 'p1', connectsSpent: 8, boostConnects: 0, firstReplyAt: null, interviewAt: null, wonAt: null },
    ])
    expect(summary.confirmedConnects).toBe(16)
    expect(summary.applications).toBe(2)
    expect(summary.replies).toBe(1)
    expect(summary.costPerReply).toBe(16)
  })

  it('warns on substantial spend with no outcome', () => {
    const summary = summarizeConnects([
      { id: 'a1', jobId: 'j1', repId: 'r1', profileId: 'p1', connectsSpent: 60, boostConnects: 0, firstReplyAt: null, interviewAt: null, wonAt: null },
    ])
    expect(summary.warnings.length).toBeGreaterThan(0)
  })
})

describe('proposal quality intelligence', () => {
  const facts = readUpworkJobFacts(job().description)

  it('blocks a leadership claim with no evidence and says what to do', () => {
    const review = reviewProposalQuality({
      text: 'I have led large engineering teams and owned the architecture for many healthcare products. I am confident that I can help.',
      job: job(),
      facts,
      role: detectRole(job().title, job().description),
      evidence: [],
    })
    const issue = review.issues.find((i) => i.code === 'UNSUPPORTED_LEADERSHIP')
    expect(issue).toBeTruthy()
    expect(issue!.severity).toBe('block')
    expect(issue!.action).toMatch(/verified example|acknowledge/i)
    expect(review.blocking).toBe(true)
  })

  it('flags a keyword-only role gap with actionable guidance', () => {
    const review = reviewProposalQuality({
      text: 'I have extensive experience with AWS and Azure infrastructure and CI/CD pipelines. I build scalable platforms and ensure robust performance.',
      job: job(),
      facts,
      role: detectRole(job().title, job().description),
      evidence: ['Managed AWS and Azure infrastructure'],
      roleSuitability: 30,
    })
    const issue = review.issues.find((i) => i.code === 'ROLE_EVIDENCE_GAP')
    expect(issue).toBeTruthy()
    expect(issue!.action).toMatch(/stronger role evidence|state honestly/i)
  })

  it('blocks invented numbers', () => {
    const review = reviewProposalQuality({
      text: 'I reduced deployment time by 47% using GitHub Actions for this exact stack.',
      job: job({ description: 'Own the roadmap.' }),
      facts,
      role: detectRole(job().title, 'Own the roadmap.'),
      evidence: [],
      allowedNumbers: [],
    })
    expect(review.issues.some((i) => i.code === 'INVENTED_NUMBER')).toBe(true)
  })
})

describe('profile dossier', () => {
  const profile: Profile = {
    id: 'p1',
    repId: 'r1',
    organizationId: 'o1',
    platform: 'upwork',
    label: 'Aneeb',
    profileUrl: 'https://www.upwork.com/freelancers/~01',
    headline: 'Senior AI Product Engineer',
    cvPath: null,
    createdAt: NOW.toISOString(),
    primarySkills: ['react', 'typescript'],
    secondarySkills: ['node'],
    industries: ['saas'],
  }

  const card: ProofCard = {
    id: 'c1', organizationId: 'o1', profileId: 'p1', capability: 'AI agent delivery',
    strength: 'strong', safeClaim: 'Built a RAG support agent for a SaaS client', sourceType: 'approved_fact',
    sourceReference: null, tags: ['rag', 'openai'], verified: true, forbiddenClaims: [],
    createdAt: NOW.toISOString(), updatedAt: NOW.toISOString(),
  }

  const item: ProofItem = {
    id: 'i1', organizationId: 'o1', profileId: 'p1', clientNamed: true, clientName: 'Acme',
    permissionOnFile: true, projectSummary: 'Rebuilt the checkout flow', reviewQuote: 'Excellent', tags: ['react'], createdAt: NOW.toISOString(),
  }

  it('assembles a complete dossier and asks targeted questions', () => {
    const dossier = assembleDossier({ profile, proofCards: [card], proofItems: [item] })
    expect(dossier.title).toBe('Senior AI Product Engineer')
    expect(dossier.skills).toContain('react')
    expect(dossier.portfolio.length).toBe(2)
    expect(dossier.sources.some((s) => s.kind === 'proof_card' && s.verified)).toBe(true)
    expect(dossier.targetedQuestions.length).toBeGreaterThan(0)
    expect(dossier.overall).toBeGreaterThan(0)
  })

  it('separates missing information instead of inventing it', () => {
    const dossier = assembleDossier({ profile: { ...profile, headline: null, professionalSummary: null }, proofCards: [], proofItems: [] })
    expect(dossier.missing.length).toBeGreaterThan(0)
    expect(dossier.title).toBe('Aneeb')
  })

  it('scores photo readiness and education as user-provided facts', () => {
    const ready = assembleDossier({
      profile,
      proofCards: [],
      proofItems: [],
      prior: { positioning: { photoReady: true, education: ['BSc Computer Science'] } },
    })
    const photo = ready.sections.find((section) => section.key === 'photo')
    const education = ready.sections.find((section) => section.key === 'education')
    expect(photo?.completeness).toBe(100)
    expect(education?.completeness).toBe(100)

    const missing = assembleDossier({ profile, proofCards: [], proofItems: [] })
    expect(missing.sections.find((section) => section.key === 'photo')?.completeness).toBe(0)
    expect(missing.sections.find((section) => section.key === 'education')?.completeness).toBe(0)
  })
})

describe('Connects budget policy', () => {
  it('warns only when confirmed spend crosses a configured budget', () => {
    expect(connectsBudgetWarnings(120, { dailyBudget: 100, monthlyBudget: null })).toHaveLength(1)
    expect(connectsBudgetWarnings(120, { dailyBudget: null, monthlyBudget: 100 })).toHaveLength(1)
    expect(connectsBudgetWarnings(80, { dailyBudget: 100, monthlyBudget: 200 })).toHaveLength(0)
    expect(connectsBudgetWarnings(500, { dailyBudget: null, monthlyBudget: null })).toHaveLength(0)
  })
})

describe('rep action queue', () => {
  const now = NOW

  it('puts a client reply above a fresh opportunity', () => {
    const actions = buildActionQueue({
      repId: 'r1',
      isAdmin: false,
      jobs: [
        { id: 'j1', title: 'Fresh job', status: 'SAVED', ownerRepId: 'r1', createdAt: iso(5), freshness: freshnessOf(iso(5), iso(5), now, DEFAULT_FRESHNESS_POLICY), canonicalScore: 90, connectsCost: 8, requiredSkills: [] },
        { id: 'j2', title: 'Replied job', status: 'CLIENT_REPLIED', ownerRepId: 'r1', createdAt: iso(2000), freshness: freshnessOf(iso(2000), iso(2000), now, DEFAULT_FRESHNESS_POLICY), canonicalScore: 80, connectsCost: 8, requiredSkills: [] },
      ],
      applications: [
        { jobId: 'j2', repId: 'r1', profileId: 'p1', submittedAt: iso(2000), firstReplyAt: iso(1), latestReplyAt: iso(1), interviewAt: null, wonAt: null, lostAt: null, connectsSpent: 8 },
      ],
      referrals: [],
      profiles: [],
      matchesByJob: {},
      now,
    })
    expect(actions[0].kind).toBe('client_reply')
    expect(actions[0].jobId).toBe('j2')
  })

  it('puts a fresh opportunity above a referred job', () => {
    const actions = buildActionQueue({
      repId: 'r1',
      isAdmin: false,
      jobs: [
        { id: 'j1', title: 'Fresh job', status: 'SAVED', ownerRepId: 'r1', createdAt: iso(5), freshness: freshnessOf(iso(5), iso(5), now, DEFAULT_FRESHNESS_POLICY), canonicalScore: 90, connectsCost: 8, requiredSkills: [] },
      ],
      applications: [],
      referrals: [{ id: 'ref1', jobId: 'j9', toRepId: 'r1', status: 'pending', priority: 'normal', reviewDeadline: null, reason: 'Better fit' }],
      profiles: [],
      matchesByJob: {},
      now,
    })
    expect(actions[0].kind).toBe('fresh_opportunity')
  })
})

describe('acquisition learning', () => {
  const learningJob = job({ id: 'lj', title: 'React developer for a SaaS dashboard', description: 'Build a React and TypeScript dashboard for a SaaS team.', requiredSkills: ['react', 'typescript'], canonicalScore: 70 })

  function learningApp(overrides: Partial<LearningApplication> = {}): LearningApplication {
    return {
      applicationId: 'a1',
      job: learningJob,
      profileId: 'p1',
      profileName: 'Aneeb',
      profileVariantId: null,
      proposalVersionId: 'v1',
      proposalText: 'I came across your job posting. I am thrilled to apply. I have extensive experience with React and TypeScript. I am confident that I can help.',
      approach: 'concise',
      proofRefs: [],
      connectsSpent: 8,
      submittedAt: iso(20),
      firstReplyAt: null,
      interviewAt: null,
      wonAt: null,
      lostAt: null,
      risks: [],
      ...overrides,
    }
  }

  it('reports a recurring generic-language weakness only when it repeats', () => {
    const one = analyzeApplications([learningApp()], NOW)
    const generic = one.findings.find((finding) => finding.code === 'GENERIC_LANGUAGE' || finding.code === 'BANNED_PHRASE')
    expect(generic?.severity).toBe('isolated')

    const two = analyzeApplications([learningApp({ applicationId: 'a1' }), learningApp({ applicationId: 'a2', profileVariantId: 'var-2' })], NOW)
    const recurring = two.findings.find((finding) => finding.code === generic?.code)
    expect(recurring?.severity).toBe('recurring')
    expect(recurring?.observedCount).toBe(2)
    expect(recurring?.hypothesis).toMatch(/hypothesis|unproven|not proven/i)
  })

  it('never treats a missing reply as a proposal defect', () => {
    const report = analyzeApplications([learningApp({ submittedAt: iso(14 * 24 * 60) })], NOW)
    expect(report.observations.join(' ')).toMatch(/missing reply is not evidence/i)
    expect(report.replies).toBe(0)
  })

  it('compares profile variants and flags small samples', () => {
    const metrics = compareProfileVariants([
      learningApp({ profileVariantId: 'var-1', submittedAt: iso(20) }),
      learningApp({ applicationId: 'a2', profileVariantId: 'var-1', submittedAt: iso(10) }),
      learningApp({ applicationId: 'a3', profileVariantId: 'var-2', submittedAt: iso(2) }),
    ], NOW)
    const v1 = metrics.find((row) => row.variantId === 'var-1')
    const v2 = metrics.find((row) => row.variantId === 'var-2')
    expect(v1?.applications).toBe(2)
    expect(v1?.sampleAdequate).toBe(false)
    expect(v2?.applications).toBe(1)
  })

  it('warns at the configured threshold and at the weekly budget', () => {
    expect(connectsBudgetWarnings(90, { dailyBudget: 100, weeklyBudget: null, monthlyBudget: null, warningPercent: 80, approvalThreshold: null })).toHaveLength(1)
    expect(connectsBudgetWarnings(90, { dailyBudget: null, weeklyBudget: 80, monthlyBudget: null, warningPercent: null, approvalThreshold: null })).toHaveLength(1)
    expect(connectsBudgetWarnings(90, { dailyBudget: null, weeklyBudget: null, monthlyBudget: null, warningPercent: null, approvalThreshold: 80 })).toHaveLength(1)
  })
})

describe('Project Catalog preparation', () => {
  it('proposes only demanded capabilities the profile can evidence', () => {
    const recommendations = recommendCatalogProjects({
      title: 'Senior AI Product Engineer',
      overview: 'I build AI products and have shipped RAG assistants for SaaS teams.',
      skills: ['react', 'openai', 'rag'],
      industries: ['saas'],
      rate: 90,
      proof: [{ capability: 'AI agent delivery', safeClaim: 'Built a RAG support agent for a SaaS client.', tags: ['rag', 'openai'], verified: true }],
    }, {
      skill: [{ key: 'openai', count: 4 }, { key: 'kubernetes', count: 3 }],
      role: [{ key: 'ai_engineer', count: 2 }],
      industry: [{ key: 'saas', count: 5 }],
    })
    const keys = recommendations.map((row) => row.key)
    expect(keys).toContain('openai')
    expect(keys).not.toContain('kubernetes')
    const openai = recommendations.find((row) => row.key === 'openai')
    expect(openai?.packages).toHaveLength(3)
    expect(openai?.evidence.length).toBeGreaterThan(0)
    expect(openai?.missing).toEqual([])
  })

  it('names missing evidence instead of inventing it', () => {
    const recommendations = recommendCatalogProjects({
      title: 'Engineer',
      overview: 'Short.',
      skills: ['rag'],
      industries: [],
      rate: null,
      proof: [],
    }, { skill: [{ key: 'rag', count: 2 }], role: [], industry: [] })
    const rec = recommendations.find((row) => row.key === 'rag')
    expect(rec?.missing.length).toBeGreaterThan(0)
    expect(rec?.evidence).toEqual([])
  })
})
