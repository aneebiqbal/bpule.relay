/**
 * Executive brief contracts.
 *
 * The brief must separate actual revenue from pipeline estimates, keep funnel
 * arithmetic honest, derive team blockers from real task rows, label unknown
 * data explicitly, and sort training readiness deterministically.
 */
import { describe, expect, it } from 'vitest'
import {
  buildExecutiveBrief,
  isQualifiedLead,
  isQualifiedUpworkJob,
  budgetValue,
  upworkJobUrgency,
  type ExecutiveBriefInput,
  type ExecutiveLeadRow,
  type ExecutiveTaskRow,
  type ExecutiveUpworkJobRow,
} from '@/lib/executive/brief'
import { TRAINING_CURRICULUM } from '@/lib/training/curriculum'

const NOW = Date.parse('2026-12-08T12:00:00.000Z')
const IN_WINDOW = '2026-12-01T00:00:00.000Z'

function emptyInput(overrides: Partial<ExecutiveBriefInput> = {}): ExecutiveBriefInput {
  return {
    windowDays: 30,
    leads: [],
    conversations: [],
    upworkJobs: [],
    upworkApplications: [],
    tasks: [],
    reps: [],
    trainingRows: [],
    researchRuns: null,
    scoringFeedbackCount: null,
    ...overrides,
  }
}

function lead(id: string, overrides: Partial<ExecutiveLeadRow> = {}): ExecutiveLeadRow {
  return {
    id,
    company: `Company ${id}`,
    source: 'linkedin',
    canonicalScore: 80,
    createdAt: IN_WINDOW,
    ...overrides,
  }
}

function task(id: string, overrides: Partial<ExecutiveTaskRow> = {}): ExecutiveTaskRow {
  return {
    id,
    assigneeRepId: 'r1',
    kind: 'CALL',
    status: 'OPEN',
    createdAt: '2026-11-20T00:00:00.000Z',
    ...overrides,
  }
}

function job(id: string, overrides: Partial<ExecutiveUpworkJobRow> = {}): ExecutiveUpworkJobRow {
  return { id, title: `Job ${id}`, status: 'SAVED', ...overrides }
}

describe('revenue separation', () => {
  it('reports actual revenue as NOT_TRACKED and labels the pipeline figure as an estimate', () => {
    const brief = buildExecutiveBrief(
      emptyInput({
        leads: [lead('l1'), lead('l2', { source: 'upwork' })],
        conversations: [
          { leadId: 'l1', wonAt: IN_WINDOW },
          { leadId: 'l2', lostAt: '2026-12-02T00:00:00.000Z' },
        ],
        upworkJobs: [job('j1', { clientName: 'Acme', canonicalScore: 80, budgetMin: 1000, budgetMax: 2000 })],
      }),
      NOW,
    )

    expect(brief.revenue.wonCount).toBe(1)
    expect(brief.revenue.lostCount).toBe(1)
    expect(brief.revenue.winRatePct).toBe(50)
    expect(brief.revenue.actualRevenue).toBe('NOT_TRACKED')
    expect(brief.revenue.pipelineEstimatedValue).toBe(1500)
    expect(brief.revenue.pipelineBasis).toBe('ESTIMATE')
    expect(brief.revenue.unknownReasons).toContain('Deal revenue is not stored on leads or Upwork jobs.')
    expect(brief.revenue.unknownReasons.some((reason) => reason.includes('LinkedIn/email'))).toBe(true)
    expect(brief.revenue.wonHref).toBe('/leads?view=won')
    expect(brief.revenue.lostHref).toBe('/leads?view=lost')
  })

  it('uses the stored budget midpoint and never invents a value when none is stored', () => {
    expect(budgetValue(job('j', { budgetMin: 1000, budgetMax: 2000 }))).toBe(1500)
    expect(budgetValue(job('j', { budgetMax: 500 }))).toBe(500)
    expect(budgetValue(job('j', { budgetMin: 300 }))).toBe(300)
    expect(budgetValue(job('j'))).toBeNull()

    const brief = buildExecutiveBrief(emptyInput({ upworkJobs: [job('j1', { canonicalScore: 80 })] }), NOW)
    expect(brief.revenue.pipelineEstimatedValue).toBeNull()
    expect(brief.revenue.pipelineBasis).toBe('UNKNOWN')
    expect(brief.revenue.unknownReasons.some((reason) => reason.includes('no stored budget'))).toBe(true)
  })

  it('marks the estimate as UNKNOWN when there is no data at all', () => {
    const brief = buildExecutiveBrief(emptyInput(), NOW)
    expect(brief.revenue.actualRevenue).toBe('NOT_TRACKED')
    expect(brief.revenue.pipelineEstimatedValue).toBeNull()
    expect(brief.revenue.pipelineBasis).toBe('UNKNOWN')
    expect(brief.revenue.winRatePct).toBeNull()
  })
})

describe('funnel arithmetic', () => {
  it('counts the created-in-window cohort at its furthest stored state, monotonically', () => {
    const brief = buildExecutiveBrief(
      emptyInput({
        leads: [
          lead('a', { canonicalScore: 80 }),
          lead('b', { canonicalScore: 60 }),
          lead('c', { canonicalScore: 10 }),
          lead('d', { canonicalScore: 70 }),
          lead('e', { canonicalScore: 55 }),
        ],
        conversations: [
          { leadId: 'a', lastSentAt: IN_WINDOW, lastReplyAt: IN_WINDOW, wonAt: IN_WINDOW },
          { leadId: 'b', lastSentAt: IN_WINDOW, lastReplyAt: IN_WINDOW },
          { leadId: 'd', lastSentAt: IN_WINDOW },
        ],
      }),
      NOW,
    )

    const f = brief.funnel
    expect(f.extracted).toBe(5)
    expect(f.qualified).toBe(4)
    expect(f.contacted).toBe(3)
    expect(f.replied).toBe(2)
    expect(f.won).toBe(1)
    expect(f.lost).toBe(0)
    expect(f.extracted).toBeGreaterThanOrEqual(f.qualified)
    expect(f.qualified).toBeGreaterThanOrEqual(f.contacted)
    expect(f.contacted).toBeGreaterThanOrEqual(f.replied)
    expect(f.hrefs.won).toBe('/leads?view=won')
    expect(f.hrefs.lost).toBe('/leads?view=lost')
  })

  it('excludes archived and test leads from the cohort', () => {
    const brief = buildExecutiveBrief(
      emptyInput({
        leads: [lead('live'), lead('archived', { archived: true }), lead('test', { isTest: true })],
      }),
      NOW,
    )
    expect(brief.funnel.extracted).toBe(1)
  })
})

describe('team blockers', () => {
  it('derives blockers from overdue, waiting and transfer-requested tasks', () => {
    const brief = buildExecutiveBrief(
      emptyInput({
        reps: [
          { id: 'r1', name: 'Ahmad' },
          { id: 'r2', name: 'Sara' },
        ],
        tasks: [
          task('t1', { dueAt: '2026-12-01T00:00:00.000Z' }),
          task('t2', { kind: 'REVIEW', status: 'WAITING', waitingOn: 'ADMIN' }),
          task('t3', { kind: 'CUSTOM', transferRequestedTo: 'r2' }),
        ],
      }),
      NOW,
    )

    const ahmad = brief.team.find((row) => row.repId === 'r1')!
    const sara = brief.team.find((row) => row.repId === 'r2')!
    expect(ahmad.openTasks).toBe(3)
    expect(ahmad.overdue).toBe(1)
    expect(ahmad.blockers).toContain('1 overdue task')
    expect(ahmad.blockers).toContain('Waiting on admin')
    expect(ahmad.blockers).toContain('1 transfer request pending')
    expect(ahmad.href).toBe('/team/r1')
    expect(sara.openTasks).toBe(0)
    expect(sara.blockers).toEqual([])
  })

  it('surfaces tasks assigned to a rep missing from the directory as a decision', () => {
    const brief = buildExecutiveBrief(
      emptyInput({
        reps: [{ id: 'r1', name: 'Ahmad' }],
        tasks: [task('t1', { assigneeRepId: 'ghost' })],
      }),
      NOW,
    )
    expect(brief.team).toHaveLength(1)
    expect(brief.team[0].openTasks).toBe(0)
    expect(brief.decisionsNeeded).toContainEqual({
      kind: 'TASK_UNASSIGNED',
      subject: '1 unassigned task',
      reason: 'Assigned to a rep missing from the directory',
      href: '/admin/people',
    })
  })
})

describe('unknown labels when data is absent', () => {
  it('returns zeroed metrics and an explicit UNKNOWN pipeline basis', () => {
    const brief = buildExecutiveBrief(emptyInput(), NOW)
    expect(brief.funnel).toMatchObject({ extracted: 0, qualified: 0, contacted: 0, replied: 0, won: 0, lost: 0 })
    expect(brief.team).toEqual([])
    expect(brief.sources).toEqual([])
    expect(brief.upwork).toMatchObject({ spendConnects: 0, jobsSaved: 0, outcomes: { applied: 0, interview: 0, won: 0, lost: 0 } })
    expect(brief.training.totalReps).toBe(0)
    expect(brief.training.weakest).toEqual([])
    expect(brief.decisionsNeeded).toEqual([])
    expect(brief.health.leads).toBe('ok')
  })

  it('passes loader health flags through instead of pretending the data is fine', () => {
    const brief = buildExecutiveBrief(emptyInput({ health: { leads: 'unavailable', training: 'unavailable' } }), NOW)
    expect(brief.health.leads).toBe('unavailable')
    expect(brief.health.training).toBe('unavailable')
    // Training unavailable must not fabricate eight weak days per rep.
    const withRep = buildExecutiveBrief(
      emptyInput({ reps: [{ id: 'r1', name: 'Ahmad' }], health: { training: 'unavailable' } }),
      NOW,
    )
    expect(withRep.team[0].weakTrainingDays).toBe(0)
    expect(withRep.training.readyPcts[0].pct).toBeNull()
  })
})

describe('training readiness sorting', () => {
  const allExercises = TRAINING_CURRICULUM.flatMap((day) => day.exercises)

  function rowsFor(repId: string, passedCount: number) {
    return allExercises.map((exercise, index) => ({
      repId,
      exerciseId: exercise.id,
      status: index < passedCount ? ('passed' as const) : ('not_started' as const),
    }))
  }

  it('sorts weakest readiness ascending and clears fully passed days', () => {
    const brief = buildExecutiveBrief(
      emptyInput({
        reps: [
          { id: 'ready', name: 'Aisha' },
          { id: 'weak', name: 'Bilal' },
          { id: 'mid', name: 'Chloe' },
        ],
        trainingRows: [...rowsFor('ready', allExercises.length), ...rowsFor('weak', 6), ...rowsFor('mid', 12)],
      }),
      NOW,
    )

    expect(brief.training.totalReps).toBe(3)
    expect(brief.training.readyPcts.map((row) => row.pct)).toEqual([100, 50, 25])
    expect(brief.training.weakest.map((row) => row.repId)).toEqual(['weak', 'mid'])
    expect(brief.training.weakest[0]).toMatchObject({ repId: 'weak', pct: 25, weakDays: 6 })
    expect(brief.training.weakest[1]).toMatchObject({ repId: 'mid', pct: 50, weakDays: 4 })
  })
})

describe('qualified opportunities and sources', () => {
  it('counts qualified open jobs by urgency and links each to its record', () => {
    const brief = buildExecutiveBrief(
      emptyInput({
        upworkJobs: [
          job('j1', { title: 'Dashboard', clientName: 'Acme', canonicalScore: 80, urgencySignal: 'starts asap' }),
          job('j2', { title: 'API', canonicalScore: 60 }),
          job('j3', { title: 'Skipped', canonicalScore: 20 }),
          job('j4', { title: 'Closed', canonicalScore: 90, status: 'WON' }),
        ],
      }),
      NOW,
    )

    expect(isQualifiedUpworkJob(job('j', { canonicalScore: 55 }))).toBe(true)
    expect(isQualifiedUpworkJob(job('j', { canonicalScore: 54 }))).toBe(false)
    expect(upworkJobUrgency(job('j', { canonicalScore: 80, urgencySignal: 'asap' }))).toBe('critical')
    expect(upworkJobUrgency(job('j', { canonicalScore: 80 }))).toBe('high')

    expect(brief.qualifiedOpportunities.count).toBe(2)
    expect(brief.qualifiedOpportunities.byUrgency).toMatchObject({ critical: 1, high: 0, normal: 1, low: 0 })
    expect(brief.qualifiedOpportunities.top[0]).toMatchObject({ id: 'j1', company: 'Acme', urgency: 'critical', href: '/upwork/j1' })
  })

  it('only flags qualified jobs that can still be applied to', () => {
    const brief = buildExecutiveBrief(
      emptyInput({
        upworkJobs: [
          job('saved', { canonicalScore: 80 }),
          job('applied', { canonicalScore: 90, status: 'APPLIED' }),
          job('drafted', { canonicalScore: 70, status: 'DRAFT_READY' }),
        ],
      }),
      NOW,
    )
    const flagged = brief.decisionsNeeded.filter((item) => item.kind === 'QUALIFIED_UPWORK')
    expect(flagged.map((item) => item.href)).toEqual(['/upwork/drafted', '/upwork/saved'])
  })

  it('aggregates funnel outcomes by source bucket with drill-down hrefs', () => {
    const brief = buildExecutiveBrief(
      emptyInput({
        leads: [
          lead('l1', { source: 'linkedin' }),
          lead('l2', { source: 'linkedin' }),
          lead('l3', { source: 'upwork' }),
          lead('l4', { source: 'email' }),
        ],
        conversations: [
          { leadId: 'l1', lastSentAt: IN_WINDOW, lastReplyAt: IN_WINDOW, wonAt: IN_WINDOW },
          { leadId: 'l2', lastSentAt: IN_WINDOW },
          { leadId: 'l3', lostAt: IN_WINDOW },
        ],
      }),
      NOW,
    )

    const bySource = Object.fromEntries(brief.sources.map((row) => [row.source, row]))
    expect(bySource.linkedin).toMatchObject({ extracted: 2, contacted: 2, replies: 1, winRatePct: 100 })
    expect(bySource.upwork).toMatchObject({ extracted: 1, winRatePct: 0 })
    expect(bySource.other).toMatchObject({ extracted: 1, label: 'Imported', href: '/leads?source=other' })
  })
})

describe('upwork expenditure and outcomes', () => {
  it('sums connects and in-window outcomes, and excludes out-of-window applications', () => {
    const brief = buildExecutiveBrief(
      emptyInput({
        upworkJobs: [job('j1'), job('j2'), job('j3', { status: 'ARCHIVED' })],
        upworkApplications: [
          { id: 'a1', jobId: 'j1', submittedAt: IN_WINDOW, connectsSpent: 2, boostConnects: 1, interviewAt: IN_WINDOW, wonAt: IN_WINDOW },
          { id: 'a2', jobId: 'j2', submittedAt: '2026-12-02T00:00:00.000Z', connectsSpent: 4, lostAt: '2026-12-03T00:00:00.000Z' },
          { id: 'a3', jobId: 'j3', submittedAt: '2026-10-01T00:00:00.000Z', connectsSpent: 99 },
        ],
      }),
      NOW,
    )

    expect(brief.upwork.spendConnects).toBe(7)
    expect(brief.upwork.outcomes).toEqual({ applied: 2, interview: 1, won: 1, lost: 1 })
    expect(brief.upwork.jobsSaved).toBe(2)
    expect(brief.upwork.href).toBe('/upwork')
  })
})

describe('pure helpers', () => {
  it('qualifies leads only at the canonical band and above', () => {
    expect(isQualifiedLead(55)).toBe(true)
    expect(isQualifiedLead(54)).toBe(false)
    expect(isQualifiedLead(null)).toBe(false)
  })
})
