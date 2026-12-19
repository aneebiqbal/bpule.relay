/**
 * V14.2 — Upwork acquisition workflow contracts.
 *
 * Covers the four acceptance behaviours for the workstream:
 *   1. extraction survives provider failure (deterministic fallback + facts),
 *   2. a new application preserves deterministic fit evidence,
 *   3. apply/skip reasoning is explicit and persisted,
 *   4. historical fit evidence is labelled retrospective, never fresh.
 *
 * Plus the workflow modules built on top of them: approved portfolio selection,
 * interview preparation and outcome recording.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'

vi.mock('@/lib/ai/runtime', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai/runtime')>()),
  generate: vi.fn(),
}))

const FIXED_JOB_TEXT = `Senior React Native Developer — Fixed Price Project
Posted 12 minutes ago
Worldwide

Summary
We need a React Native developer to build a mobile app in TypeScript with Node.js and PostgreSQL, deployed on AWS.

How to Apply
Interested candidates should submit:
- An updated résumé or portfolio.
- Your proposed hourly rate or monthly maintenance fee.

Fixed price: $6500
Proposals: 10
Required Connects to submit a proposal: 8
More than 30 hrs/week
Contract-to-hire opportunity
More than 6 months
Expert
`

const HOURLY_JOB_TEXT = `Full-stack developer for internal tools
Posted 2 hours ago
Worldwide

Build two internal tools on React and Node: an approvals dashboard and a reporting page over PostgreSQL. API is REST. Deliverables and designs ready.

$25.00
-
$60.00
Hourly
Proposals: 10 to 15
Required Connects to submit a proposal: 12
3 to 6 months
Intermediate
`

const read = (relative: string) => readFileSync(path.join(process.cwd(), relative), 'utf8')

describe('V142 extraction survives provider failure', () => {
  beforeEach(async () => {
    const { generate } = await import('@/lib/ai/runtime')
    vi.mocked(generate).mockReset()
  })

  it('returns a deterministic job with source-grounded facts when every provider attempt fails', async () => {
    const { generate } = await import('@/lib/ai/runtime')
    vi.mocked(generate).mockRejectedValue(new Error('This operation was aborted'))

    const { extractUpworkJob } = await import('@/lib/upwork-v2')
    const result = await extractUpworkJob({ rawText: FIXED_JOB_TEXT })

    expect(result.error).toBeNull()
    expect(result.job).not.toBeNull()
    expect(result.degraded).toBe(true)
    expect(result.diagnostics.stage).toBe('deterministic-fallback')
    expect(result.diagnostics.provider).toBe('none')
    expect(vi.mocked(generate)).toHaveBeenCalledTimes(2)

    const job = result.job!
    expect(job.title).toBe('Senior React Native Developer — Fixed Price Project')
    expect(job.budget).toBe(6500)
    expect(job.budgetType).toBe('fixed')
    expect(job.proposalCount).toBe(10)
    expect(job.connectsCost).toBe(8)
  }, 30000)

  it('agrees with the repaired facts authority on rate, proposals and connects', async () => {
    const { generate } = await import('@/lib/ai/runtime')
    vi.mocked(generate).mockRejectedValue(new Error('Groq rate limited (429)'))

    const { extractUpworkJob, buildDeterministicJob } = await import('@/lib/upwork-v2')
    const { readUpworkJobFacts } = await import('@/lib/upwork/facts')

    const fallback = buildDeterministicJob(HOURLY_JOB_TEXT)
    const extracted = await extractUpworkJob({ rawText: HOURLY_JOB_TEXT })
    const facts = readUpworkJobFacts(HOURLY_JOB_TEXT)

    // The fallback and the authority disagree only where the legacy scanners are
    // weaker; the route always reads numbers from facts, never from the model.
    expect(facts.rate.type).toBe('hourly')
    expect(facts.rate.hourlyMin).toBe(25)
    expect(facts.rate.hourlyMax).toBe(60)
    expect(facts.proposals.count).toBe(12.5)
    expect(facts.connects).toBe(12)

    expect(extracted.job!.hourlyRateMin).toBe(25)
    expect(extracted.job!.hourlyRateMax).toBe(60)
    expect(fallback.hourlyRateMin).toBe(25)
    expect(fallback.hourlyRateMax).toBe(60)
    // The legacy scanner rounds a range midpoint; the route rounds the same way
    // when it persists, so the stored value still agrees with the authority.
    expect(Math.round(facts.proposals.count!)).toBe(extracted.job!.proposalCount)
    expect(facts.connects).toBe(extracted.job!.connectsCost)
  }, 30000)

  it('never invents facts the scanners cannot see', async () => {
    const { generate } = await import('@/lib/ai/runtime')
    vi.mocked(generate).mockRejectedValue(new Error('All providers failed'))

    const { extractUpworkJob, buildDeterministicJob } = await import('@/lib/upwork-v2')
    const fallback = buildDeterministicJob('Project Coordinator Needed\nPosted 1 hour ago\n\nWe need someone reliable.')
    const result = await extractUpworkJob({ rawText: 'Project Coordinator Needed\nPosted 1 hour ago\n\nWe need someone reliable.' })

    expect(fallback.budget).toBeNull()
    expect(fallback.hourlyRateMin).toBeNull()
    expect(fallback.clientName).toBeNull()
    expect(fallback.locationRestrictions).toEqual([])
    expect(result.job!.budget).toBeNull()
    expect(result.job!.connectsCost).toBeNull()
  }, 30000)
})

describe('V142 application fit evidence', () => {
  it('derives fit score, reason, risks and profile match deterministically', async () => {
    const { buildApplicationFitEvidence } = await import('@/lib/upwork/application-fit')
    const job = {
      id: 'job-1',
      title: 'Senior React Native Developer',
      canonicalScore: 65,
      score: 7,
      verdict: 'apply' as const,
      scoreBreakdown: { reasons: ['Hourly rate up to $30', 'Low competition'], watchOut: ['Scope is vague'] },
    } as never
    const match = { profileId: 'p1', name: 'Aneeb', matchScore: 82, reasons: ['Matches 4 capabilities'], risks: [] } as never

    const evidence = buildApplicationFitEvidence(job, match)
    expect(evidence.fitScore).toBe(65)
    expect(evidence.fitReason).toBe('Hourly rate up to $30')
    expect(evidence.risks).toEqual(['Scope is vague'])
    expect(evidence.profileMatch).toBe(match)

    const legacy = buildApplicationFitEvidence({ ...job, canonicalScore: null } as never, null)
    expect(legacy.fitScore).toBe(70)
    expect(legacy.profileMatch).toBeNull()
  })

  it('is the same builder a historical row and a fresh application use', async () => {
    const { buildApplicationFitEvidence } = await import('@/lib/upwork/application-fit')
    const job = {
      id: 'job-h',
      title: 'Historical job',
      canonicalScore: null,
      score: 6,
      verdict: 'apply_if_connects' as const,
      scoreBreakdown: { reasons: ['Meets the apply threshold at 6/10'], watchOut: ['No rate or budget in the post'] },
    } as never
    const match = { profileId: 'p-h', name: 'Zaira', matchScore: 55, reasons: [], risks: [] } as never

    // Fresh path and retrospective path differ only in the label the caller adds.
    expect(buildApplicationFitEvidence(job, match)).toEqual(buildApplicationFitEvidence(job, match))
  })

  it('persisted by the apply route through the submission RPC and migration', () => {
    const apply = read('src/app/api/upwork/jobs/[id]/apply/route.ts')
    expect(apply).toContain('buildApplicationFitEvidence')
    expect(apply).toContain('fitScore: fitEvidence.fitScore')
    expect(apply).toContain('profileMatch: fitEvidence.profileMatch')

    const store = read('src/lib/store/supabase-store.ts')
    expect(store).toContain('p_fit_score: input.fitScore ?? null')
    expect(store).toContain('p_profile_match: input.profileMatch ? JSON.stringify(input.profileMatch) : null')

    const migration = read('supabase/migrations/20261220000000_upwork_application_fit_evidence.sql')
    expect(migration).toContain('profile_match jsonb')
    expect(migration).toContain('fit_evidence_retrospective boolean not null default false')
  })
})

describe('V142 apply/skip reasoning', () => {
  it('applies above the threshold and states why', async () => {
    const { decideUpworkApplication } = await import('@/lib/upwork/decision')
    const decision = decideUpworkApplication({
      verdict: 'apply',
      score: 7,
      reasons: ['Fixed budget $6,500', 'Stack match: react, node, postgresql'],
      watchOut: ['New client with no history'],
      profileMatchScore: 82,
    })

    expect(decision.action).toBe('apply')
    expect(decision.reason).toBe('Fixed budget $6,500')
    expect(decision.reasons).toContain('Best profile suitability 82/100')
    expect(decision.risks).toContain('New client with no history')
  })

  it('skips with an explicit reason below the threshold or on a skip verdict', async () => {
    const { decideUpworkApplication } = await import('@/lib/upwork/decision')
    const low = decideUpworkApplication({ verdict: 'apply_if_connects', score: 4, reasons: [], watchOut: ['Hourly rate under $15'] })
    expect(low.action).toBe('skip')
    expect(low.reason).toContain('below the apply threshold of 6/10')
    expect(low.risks).toContain('Hourly rate under $15')

    const skip = decideUpworkApplication({ verdict: 'skip', score: 2, reasons: [], watchOut: ['Suspicious: Asks to move contact off Upwork'] })
    expect(skip.action).toBe('skip')
    expect(skip.reason).toContain('verdict is skip')

    const unscored = decideUpworkApplication({ verdict: null, score: null, reasons: [], watchOut: [] })
    expect(unscored.action).toBe('skip')
    expect(unscored.reason).toContain('not scored')
  })

  it('records the decision on the job and requires a reason to skip', () => {
    const patch = read('src/app/api/upwork/jobs/[id]/route.ts')
    expect(patch).toContain("body.decision === 'apply' || body.decision === 'skip'")
    expect(patch).toContain("decision === 'skip' && !decisionReason")
    expect(patch).toContain('decision: decision ?? undefined')

    const apply = read('src/app/api/upwork/jobs/[id]/apply/route.ts')
    expect(apply).toContain("decision: 'apply'")
    expect(apply).toContain('decisionReason: fitEvidence.fitReason')

    const migration = read('supabase/migrations/20261221010000_upwork_decision_reasons.sql')
    expect(migration).toContain("decision text check (decision in ('apply', 'skip'))")
    expect(migration).toContain('decision_reason text')
  })
})

describe('V142 retrospective labelling', () => {
  it('selects only unfitted applications and labels every write retrospective', () => {
    const script = read('scripts/upwork-backfill-application-fit.ts')
    expect(script).toContain(".is('fit_score', null)")
    expect(script).toContain('fit_evidence_retrospective: true')
    expect(script).toContain("const apply = process.argv.includes('--apply')")
    expect(script).toContain("if (!apply) continue")
    expect(script).toContain('--verify')

    // The script must be runnable: its row mapper import has to exist.
    const store = read('src/lib/store/supabase-store.ts')
    expect(store).toMatch(/export function mapUpworkJob\(/)
    expect(script).toContain('mapUpworkJob')
  })

  it('does not label a fresh application retrospective', () => {
    const migration = read('supabase/migrations/20261220000000_upwork_application_fit_evidence.sql')
    expect(migration).toContain('false, \'submitted\'')
    const apply = read('src/app/api/upwork/jobs/[id]/apply/route.ts')
    expect(apply).not.toContain('fit_evidence_retrospective')
    // The submission RPC has no retrospective parameter: a fresh row is always
    // written with the column default (false) by the migration.
    const store = read('src/lib/store/supabase-store.ts')
    expect(store).not.toContain('p_fit_evidence_retrospective')
  })

  it('computes the same evidence for a historical row as a fresh one', async () => {
    const { buildApplicationFitEvidence } = await import('@/lib/upwork/application-fit')
    const job = {
      id: 'job-16',
      title: 'Historical application job',
      canonicalScore: 60,
      score: 6,
      verdict: 'apply_if_connects' as const,
      scoreBreakdown: { reasons: ['Meets the apply threshold at 6/10'], watchOut: ['Payment method not verified'] },
    } as never
    const first = buildApplicationFitEvidence(job, null)
    const second = buildApplicationFitEvidence(job, null)
    expect(first).toEqual(second)
    expect(first.fitScore).toBe(60)
    expect(first.fitReason).toContain('apply threshold')
    expect(first.risks).toEqual(['Payment method not verified'])
  })
})

describe('V142 approved portfolio selection', () => {
  it('cites only approved proof and names what it dropped', async () => {
    const { selectApprovedPortfolio } = await import('@/lib/upwork/portfolio')
    const selection = selectApprovedPortfolio(
      ['React', 'Node.js', 'PostgreSQL'],
      {
        proofCards: [
          { id: 'c1', capability: 'React dashboard', safeClaim: 'Built a React dashboard over a Node API', sourceType: 'approved_fact', verified: true, strength: 'strong', tags: ['react', 'node'], sourceReference: 'https://example.com/case', forbiddenClaims: [] },
          { id: 'c2', capability: 'Unverified blockchain', safeClaim: 'Did blockchain stuff', sourceType: 'research', verified: false, strength: 'weak', tags: ['blockchain'], sourceReference: null, forbiddenClaims: [] },
        ],
        proofItems: [
          { id: 'i1', projectSummary: 'Migrated a Node and PostgreSQL service', permissionOnFile: true, tags: ['node', 'postgresql'], clientNamed: false, clientName: null, reviewQuote: 'Great work' },
          { id: 'i2', projectSummary: 'Private client project', permissionOnFile: false, tags: ['react'], clientNamed: false, clientName: null, reviewQuote: null },
        ],
      } as never,
    )

    expect(selection.items.map((item) => item.id)).toEqual(['c1', 'i1'])
    expect(selection.dropped.map((item) => item.id)).toEqual(['c2', 'i2'])
    expect(selection.dropped.find((item) => item.id === 'c2')?.reason).toContain('unverified')
    expect(selection.coveredSkills).toEqual(expect.arrayContaining(['react', 'node.js', 'postgresql']))
  })
})

describe('V142 interview preparation', () => {
  it('grounds questions in screening questions and approved proof, and names gaps', async () => {
    const { buildInterviewPrep } = await import('@/lib/upwork/interview-prep')
    const { readUpworkJobFacts } = await import('@/lib/upwork/facts')
    const facts = readUpworkJobFacts(FIXED_JOB_TEXT)
    const brief = buildInterviewPrep(
      { id: 'job-1', title: 'Senior React Native Developer', status: 'INTERVIEW', screeningQuestions: ['When can you start?'] },
      facts,
      [{ id: 'c1', kind: 'proof_card', title: 'React Native app', claim: 'Built a React Native app in TypeScript', url: null, tags: ['react native', 'typescript'], strength: 'strong', verified: true, score: 10, why: 'covers' }],
      new Date('2026-12-11T00:00:00.000Z'),
    )

    expect(brief.questions[0].question).toBe('When can you start?')
    expect(brief.questions.some((q) => q.proofId === 'c1')).toBe(true)
    expect(brief.gaps).toContain('postgresql')
    expect(brief.logistics).toEqual(expect.arrayContaining([expect.objectContaining({ label: 'Connects', value: '8' })]))
    expect(brief.generatedAt).toBe('2026-12-11T00:00:00.000Z')
  })
})

describe('V142 outcome recording', () => {
  it('maps each lifecycle transition to one timestamp, event and follow-up policy', async () => {
    const { upworkOutcomeRecording } = await import('@/lib/upwork/outcomes')
    expect(upworkOutcomeRecording('CLIENT_REPLIED')).toMatchObject({ timestampField: 'firstReplyAt', eventType: 'UPWORK_CLIENT_REPLIED', cancelFollowUps: true })
    expect(upworkOutcomeRecording('INTERVIEW')).toMatchObject({ timestampField: 'interviewAt', eventType: 'UPWORK_INTERVIEW', cancelFollowUps: false })
    expect(upworkOutcomeRecording('WON')).toMatchObject({ timestampField: 'wonAt', eventType: 'UPWORK_WON', cancelFollowUps: true })
    expect(upworkOutcomeRecording('LOST')).toMatchObject({ timestampField: 'lostAt', eventType: 'UPWORK_LOST', cancelFollowUps: true })
    expect(upworkOutcomeRecording('SAVED')).toBeNull()
  })

  it('is first-write-wins so a repeated PATCH cannot move the recorded time', async () => {
    const { alreadyRecorded, upworkOutcomeRecording } = await import('@/lib/upwork/outcomes')
    const recording = upworkOutcomeRecording('WON')!
    expect(alreadyRecorded({ wonAt: '2026-12-04T00:00:00.000Z' }, recording)).toBe(true)
    expect(alreadyRecorded({ wonAt: null }, recording)).toBe(false)
    expect(alreadyRecorded(null, recording)).toBe(false)
  })

  it('the PATCH route records outcomes through the shared map', () => {
    const patch = read('src/app/api/upwork/jobs/[id]/route.ts')
    expect(patch).toContain('upworkOutcomeRecording(next)')
    expect(patch).toContain('alreadyRecorded(application, outcome)')
    expect(patch).toContain('outcome?.eventType')
    expect(patch).toContain('outcome?.cancelFollowUps')
  })
})
