/**
 * V14.1 — Upwork extraction failure path.
 *
 * The release contract must not depend on a live provider. These tests mock
 * `@/lib/ai/runtime` (keeping the real retry classifier) and assert:
 *   1. an AI failure still yields a deterministic job with real facts,
 *   2. facts the scanners cannot see stay null/empty,
 *   3. the structured-output schema is provider-valid,
 *   4. the fallback and the AI path both carry provider/attempt attribution.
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
- Your availability and preferred working arrangement.

Fixed price: $6500
Proposals: 10
Required Connects to submit a proposal: 8
More than 30 hrs/week
Contract-to-hire opportunity
More than 6 months
Expert
`

const NO_FACTS_TEXT = `Project Coordinator Needed
Posted 1 hour ago
Worldwide

We need someone to coordinate a small project. Must be reliable and communicate clearly.
`

const read = (relative: string) => readFileSync(path.join(process.cwd(), relative), 'utf8')

describe('V141 Upwork deterministic fallback', () => {
  beforeEach(async () => {
    const { generate } = await import('@/lib/ai/runtime')
    vi.mocked(generate).mockReset()
  })

  it('returns a deterministic job with title/budget/skills when the provider fails', async () => {
    const { generate } = await import('@/lib/ai/runtime')
    vi.mocked(generate).mockRejectedValue(
      new Error('All providers failed: groq/openai/gpt-oss-120b: Groq json_validate_failed (structured output rejected)'),
    )

    const { extractUpworkJob } = await import('@/lib/upwork-v2')
    const result = await extractUpworkJob({ rawText: FIXED_JOB_TEXT })

    expect(result.error).toBeNull()
    expect(result.job).not.toBeNull()
    expect(result.degraded).toBe(true)
    expect(result.diagnostics.stage).toBe('deterministic-fallback')
    expect(result.diagnostics.provider).toBe('none')

    const job = result.job!
    expect(job.title).toBe('Senior React Native Developer — Fixed Price Project')
    expect(job.budget).toBe(6500)
    expect(job.budgetType).toBe('fixed')
    expect(job.hourlyRateMin).toBeNull()
    const skills = job.skills.map((s) => s.toLowerCase())
    expect(skills.some((s) => s.includes('react'))).toBe(true)
    expect(skills.some((s) => s.includes('typescript'))).toBe(true)
    expect(skills.some((s) => s.includes('node'))).toBe(true)
    expect(skills.some((s) => s.includes('postgresql'))).toBe(true)
    expect(job.proposalCount).toBe(10)
    expect(job.connectsCost).toBe(8)
  }, 30000)

  it('retries a transient provider failure once and reports the attempt', async () => {
    const { generate } = await import('@/lib/ai/runtime')
    vi.mocked(generate).mockRejectedValue(new Error('Groq rate limited (429)'))

    const { extractUpworkJob } = await import('@/lib/upwork-v2')
    const result = await extractUpworkJob({ rawText: FIXED_JOB_TEXT })

    expect(vi.mocked(generate)).toHaveBeenCalledTimes(2)
    expect(result.degraded).toBe(true)
    expect(result.diagnostics.attempt).toBe(2)
    expect(result.job?.title).toBe('Senior React Native Developer — Fixed Price Project')
  }, 30000)

  it('keeps facts the scanners cannot see as null/empty, never invented', async () => {
    const { generate } = await import('@/lib/ai/runtime')
    vi.mocked(generate).mockRejectedValue(new Error('This operation was aborted'))

    const { extractUpworkJob } = await import('@/lib/upwork-v2')
    const result = await extractUpworkJob({ rawText: NO_FACTS_TEXT })

    const job = result.job!
    expect(job.title).toBe('Project Coordinator Needed')
    expect(job.budget).toBeNull()
    expect(job.budgetType).toBeNull()
    expect(job.hourlyRateMin).toBeNull()
    expect(job.hourlyRateMax).toBeNull()
    expect(job.experienceLevel).toBeNull()
    expect(job.clientName).toBeNull()
    expect(job.locationRestrictions).toEqual([])
    expect(job.proposalCount).toBeNull()
    expect(job.connectsCost).toBeNull()
    expect(job.skills).toEqual([])
  }, 30000)

  it('attributes the provider and attempt when the AI path succeeds', async () => {
    const { generate } = await import('@/lib/ai/runtime')
    vi.mocked(generate).mockResolvedValueOnce({
      data: {
        title: 'Full-Stack Developer',
        description: 'Build a logistics platform in React and Node.',
        skills: ['React', 'Node.js'],
        screeningQuestions: [],
        applicationRequirements: [],
      },
      trace: { provider: 'opencode', attempt: 1, fallback: false },
    } as never)

    const { extractUpworkJob } = await import('@/lib/upwork-v2')
    const result = await extractUpworkJob({ rawText: FIXED_JOB_TEXT })

    expect(result.error).toBeNull()
    expect(result.degraded).toBe(false)
    expect(result.diagnostics.stage).toBe('parsed')
    expect(result.diagnostics.provider).toBe('opencode')
    expect(result.diagnostics.attempt).toBe(1)
    expect(result.job?.title).toBe('Full-Stack Developer')
  })

  it('treats json_validate_failed and aborts as retryable', async () => {
    const { isRetryableAiError } = await import('@/lib/ai/runtime')
    expect(isRetryableAiError('Groq json_validate_failed (structured output rejected)')).toBe(true)
    expect(isRetryableAiError('This operation was aborted')).toBe(true)
    expect(isRetryableAiError('AI budget exceeded — expensive tier blocked')).toBe(false)
  })
})

describe('V141 Upwork extraction schema', () => {
  it('uses provider-valid nullable types and null-free enums', async () => {
    const { UPWORK_EXTRACTION_SCHEMA } = await import('@/lib/upwork-v2')
    const schema = UPWORK_EXTRACTION_SCHEMA as unknown as {
      properties: Record<string, { type?: unknown; enum?: unknown }>
    }
    const props = schema.properties

    expect(props.budget.type).toEqual(['number', 'null'])
    expect(props.budgetType.type).toEqual(['string', 'null'])
    expect(props.budgetType.enum).toEqual(['fixed', 'hourly'])
    expect(props.hourlyRateMin.type).toEqual(['number', 'null'])

    const walk = (node: unknown): void => {
      if (Array.isArray(node)) {
        node.forEach(walk)
        return
      }
      if (typeof node !== 'object' || node === null) return
      const record = node as Record<string, unknown>
      expect(record).not.toHaveProperty('nullable')
      if (Array.isArray(record.enum)) expect(record.enum).not.toContain(null)
      if ('type' in record) {
        expect(typeof record.type === 'string' || Array.isArray(record.type)).toBe(true)
      }
      Object.values(record).forEach(walk)
    }
    walk(schema)
  })
})

describe('V141 application fit evidence', () => {
  it('derives fit score/reason/risks deterministically from the stored job', async () => {
    const { buildApplicationFitEvidence } = await import('@/lib/upwork/application-fit')
    const job = {
      id: 'job-1',
      title: 'Senior React Native Developer',
      canonicalScore: 65,
      score: 7,
      verdict: 'apply' as const,
      scoreBreakdown: { reasons: ['Hourly rate up to $30', 'Low competition'], watchOut: ['Scope is vague'] },
    } as never
    const match = {
      profileId: 'p1',
      name: 'Aneeb',
      matchScore: 82,
      reasons: ['Matches 4 capabilities'],
      risks: [],
    } as never

    const evidence = buildApplicationFitEvidence(job, match)
    expect(evidence.fitScore).toBe(65)
    expect(evidence.fitReason).toBe('Hourly rate up to $30')
    expect(evidence.risks).toEqual(['Scope is vague'])
    expect(evidence.profileMatch).toBe(match)

    // Legacy 0-10 projection is upgraded to the canonical 0-100 scale.
    const legacy = buildApplicationFitEvidence({ ...job, canonicalScore: null } as never, null)
    expect(legacy.fitScore).toBe(70)
    expect(legacy.profileMatch).toBeNull()
  })

  it('persisted by the apply route and labelled retrospective only by the backfill', () => {
    const apply = read('src/app/api/upwork/jobs/[id]/apply/route.ts')
    expect(apply).toContain('buildApplicationFitEvidence')
    expect(apply).toContain('fitScore: fitEvidence.fitScore')

    const backfill = read('scripts/upwork-backfill-application-fit.ts')
    expect(backfill).toContain('fit_evidence_retrospective: true')
    expect(backfill).toContain(".is('fit_score', null)")
  })
})
