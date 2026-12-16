/**
 * V10.2-4 — blocking-state audit for this slice's surfaces.
 *
 * One structural contract per fixed defect (stale data dependency, conflicting
 * status label, mis-scoped read, dropped task kind) plus a guard that the
 * canonical training status labels are used. These assert wiring, not
 * rendering.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { assignedKindToUnified } from '@/lib/tasks/task-priority-policy'

const ROOT = process.cwd()
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8')

describe('TRAINING_REVIEW_DATA', () => {
  it('the manager review endpoint returns progress merged into the days it renders', () => {
    const route = read('src/app/api/team/training/[repId]/route.ts')
    expect(route).toMatch(/curriculumWithProgress\(progress, days, events\)/)
    expect(route).toMatch(/days: withProgress\.map/)
    expect(route).toMatch(/status: row\?\.status \?\? 'not_started'/)
    expect(route).toMatch(/score: row\?\.score \?\? null/)
    expect(route).toMatch(/answer: row\?\.answer \?\? null/)
    // The bare curriculum mapping carried no status/score/answer at all, so the
    // review couldn't show the trainee's work and defaulted every row to submitted.
    expect(route).not.toMatch(/days: days\.map/)
  })

  it('the review surface reads status, score and the trainee answer from those days', () => {
    const source = read('src/components/training/team-training-review.tsx')
    expect(source).toMatch(/data\.days\.map/)
    expect(source).toMatch(/exercise\.status/)
    expect(source).toMatch(/exercise\.score/)
    expect(source).toMatch(/exercise\.answer/)
  })
})

describe('CANONICAL_STATUS_LABELS', () => {
  it('the manager review renders the shared label, not the raw stored value', () => {
    const source = read('src/components/training/team-training-review.tsx')
    expect(source).toMatch(/STATUS_LABEL: Record<TrainingStatus, string>/)
    expect(source).toMatch(/\{STATUS_LABEL\[exercise\.status\]/)
    expect(source).not.toMatch(/>\{exercise\.status\}</)
  })

  it('the review status control starts from the stored status, not a submitted default', () => {
    const source = read('src/components/training/team-training-review.tsx')
    expect(source).toMatch(/useState<TrainingStatus>\(exercise\.status\)/)
    expect(source).not.toMatch(/exercise\.status === 'passed' \|\| exercise\.status === 'needs_coaching'/)
    expect(source).toMatch(/Object\.entries\(STATUS_LABEL\)/)
  })

  it('both training surfaces label the same five statuses the same way', () => {
    const review = read('src/components/training/team-training-review.tsx')
    const workspace = read('src/components/training/training-workspace.tsx')
    for (const status of ['not_started', 'in_progress', 'submitted', 'passed', 'needs_coaching']) {
      expect(review).toContain(`${status}:`)
      expect(workspace).toContain(`${status}:`)
    }
    expect(review).toContain("needs_coaching: 'Needs coaching'")
    expect(workspace).toContain("needs_coaching: 'Needs coaching'")
  })
})

describe('UPWORK_DASHBOARD_SCOPE', () => {
  it('jobs and applications share one rep scope so follow-up state is readable', () => {
    const source = read('src/lib/upwork/dashboard.ts')
    expect(source).toMatch(/const repScope = /)
    expect(source).toMatch(/listUpworkJobs\(\{ includeArchived: true, repIds: repScope/)
    expect(source).toMatch(/listUpworkApplications\(\{ repIds: repScope/)
    // The old line scoped jobs to the team but applications to the viewer, so a
    // teammate's applied job never showed a follow-up or archive state.
    expect(source).not.toMatch(/listUpworkApplications\(\{ repIds: isAdmin \? \[\] : \[authCtx\.repId\]/)
  })
})

describe('ASSIGNED_TASK_KIND', () => {
  it('an assigned follow-up keeps the FOLLOW_UP kind', () => {
    expect(assignedKindToUnified('FOLLOW_UP')).toBe('FOLLOW_UP')
    expect(assignedKindToUnified('FOLLOW_UP')).not.toBe('CUSTOM')
  })

  it('the other assigned kinds keep their canonical mapping', () => {
    expect(assignedKindToUnified('REQUEST_UPDATE')).toBe('REVIEW')
    expect(assignedKindToUnified('PREPARE_PROPOSAL')).toBe('PROPOSAL')
    expect(assignedKindToUnified('RESEARCH')).toBe('RESEARCH')
  })
})
