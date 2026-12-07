/**
 * Executive brief ↔ opportunity dossier wiring.
 *
 * Open dossiers are qualified opportunities in their own right: they must count,
 * appear in the top list with drilldown hrefs, and surface a decision until
 * converted. Converted dossiers must not double-count as pipeline.
 */
import { describe, expect, it } from 'vitest'
import { buildExecutiveBrief, type ExecutiveBriefInput, type ExecutiveDossierRow } from '@/lib/executive/brief'

const baseInput: ExecutiveBriefInput = {
  windowDays: 30,
  leads: [],
  conversations: [],
  upworkJobs: [],
  upworkApplications: [],
  tasks: [],
  reps: [{ id: 'r1', name: 'Rep One' }],
  trainingRows: [],
  researchRuns: null,
  scoringFeedbackCount: 0,
}

const dossier = (overrides: Partial<ExecutiveDossierRow>) => ({
  id: 'd1',
  company: 'Acme',
  title: 'Checkout rebuild',
  urgency: 'URGENT' as const,
  status: 'OPEN' as const,
  valueBasis: 'ESTIMATE' as const,
  convertedLeadId: null,
  ...overrides,
})

describe('executive brief dossier wiring', () => {
  it('counts and surfaces open dossiers as qualified opportunities', () => {
    const brief = buildExecutiveBrief({
      ...baseInput,
      dossiers: [dossier({ id: 'd1' }), dossier({ id: 'd2', urgency: 'WEAK', company: 'Beta' })],
      brainFeedbackCount: 4,
    }, Date.parse('2026-12-10T12:00:00Z'))

    expect(brief.qualifiedOpportunities.count).toBe(2)
    expect(brief.qualifiedOpportunities.byUrgency.critical).toBe(1)
    expect(brief.qualifiedOpportunities.byUrgency.normal).toBe(1)
    expect(brief.qualifiedOpportunities.top[0]).toMatchObject({
      id: 'd1',
      company: 'Acme',
      href: '/opportunities/d1',
      urgency: 'critical',
    })
    expect(brief.decisionsNeeded.some((d) => d.kind === 'QUALIFIED_DOSSIER' && d.href === '/opportunities/d1')).toBe(true)
    expect(brief.decisionsNeeded.some((d) => d.kind === 'BRAIN_FEEDBACK')).toBe(true)
  })

  it('excludes converted dossiers from opportunities and decisions', () => {
    const brief = buildExecutiveBrief({
      ...baseInput,
      dossiers: [dossier({ id: 'd1', convertedLeadId: 'lead-1', status: 'CONVERTED' })],
    }, Date.parse('2026-12-10T12:00:00Z'))

    expect(brief.qualifiedOpportunities.count).toBe(0)
    expect(brief.qualifiedOpportunities.top).toEqual([])
    expect(brief.decisionsNeeded.some((d) => d.kind === 'QUALIFIED_DOSSIER')).toBe(false)
  })
})
