/**
 * Coaching correction lifecycle.
 *
 * Manager assigns a correction -> rep submits it -> manager verifies the
 * improvement. Every transition is preserved in training_progress_events with
 * its actor; the mutable training_progress row holds only current state.
 */
import { describe, expect, it } from 'vitest'
import type { DbClient } from '@/lib/db/types'
import { createFakeSupabase } from './helpers/fake-supabase'
import {
  listTrainingProgressEvents,
  reviewTrainingProgress,
  upsertTrainingProgress,
} from '@/lib/training/service'

const ORG = 'org-coach'
const REP = 'rep-1'
const MANAGER = 'mgr-1'
const EXERCISE = 'd1-e1'

function asClient(fake: ReturnType<typeof createFakeSupabase>): DbClient {
  return fake.client as unknown as DbClient
}

function seed(status: string) {
  return {
    organization_id: ORG,
    rep_id: REP,
    exercise_id: EXERCISE,
    status,
    score: null,
    answer: null,
    feedback: null,
    reviewed_by: null,
    completed_at: null,
    curriculum_version: null,
  }
}

describe('CORRECTION_LIFECYCLE', () => {
  it('preserves assignment, submission, and manager verification with attribution', async () => {
    const fake = createFakeSupabase({ training_progress: [seed('submitted')] })
    const client = asClient(fake)

    // Manager assigns the correction.
    await reviewTrainingProgress(client, ORG, REP, EXERCISE, MANAGER, {
      status: 'needs_coaching',
      score: 35,
      feedback: 'Tighten the opening.',
    })
    // Rep completes the exercise and submits the correction.
    await upsertTrainingProgress(client, ORG, REP, EXERCISE, { status: 'submitted', answer: 'corrected' })

    let events = await listTrainingProgressEvents(client, ORG, REP)
    expect(events.map((event) => event.eventType).sort()).toEqual(['needs_coaching', 'submitted'])
    const submission = events.find((event) => event.eventType === 'submitted')!
    expect(submission).toMatchObject({ fromStatus: 'needs_coaching', toStatus: 'submitted', actorId: REP })

    // Manager verifies the improvement by passing the flagged exercise.
    await reviewTrainingProgress(client, ORG, REP, EXERCISE, MANAGER, {
      status: 'passed',
      score: 90,
      feedback: 'Much clearer — approved.',
    })

    events = await listTrainingProgressEvents(client, ORG, REP)
    expect(events.map((event) => event.eventType).sort()).toEqual(['needs_coaching', 'reviewed', 'submitted', 'verified'])
    const verified = events.find((event) => event.eventType === 'verified')!
    expect(verified).toMatchObject({ actorId: MANAGER, toStatus: 'passed', fromStatus: 'submitted', score: 90 })
    // The manager attribution on the current row is also the verifying manager.
    expect(fake.tables.training_progress[0].reviewed_by).toBe(MANAGER)
  })

  it('records a coaching flag as an attributable assignment event', async () => {
    const fake = createFakeSupabase({ training_progress: [seed('submitted')] })
    const client = asClient(fake)

    await reviewTrainingProgress(client, ORG, REP, EXERCISE, MANAGER, {
      status: 'needs_coaching',
      score: 30,
      feedback: 'Rewrite the objection handling.',
    })

    const events = await listTrainingProgressEvents(client, ORG, REP)
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      eventType: 'needs_coaching',
      actorId: MANAGER,
      fromStatus: 'submitted',
      toStatus: 'needs_coaching',
    })
  })

  it('does not claim a verification when the exercise was never coached', async () => {
    const fake = createFakeSupabase({ training_progress: [seed('submitted')] })
    const client = asClient(fake)

    await reviewTrainingProgress(client, ORG, REP, EXERCISE, MANAGER, { status: 'passed', score: 95 })

    const events = await listTrainingProgressEvents(client, ORG, REP)
    expect(events.map((event) => event.eventType)).toEqual(['reviewed'])
  })

  it('keeps every resubmission across repeated corrections', async () => {
    const fake = createFakeSupabase({ training_progress: [seed('needs_coaching')] })
    const client = asClient(fake)

    await upsertTrainingProgress(client, ORG, REP, EXERCISE, { status: 'submitted', answer: 'v2' })
    await reviewTrainingProgress(client, ORG, REP, EXERCISE, MANAGER, { status: 'needs_coaching', score: 40 })
    await upsertTrainingProgress(client, ORG, REP, EXERCISE, { status: 'submitted', answer: 'v3' })
    await reviewTrainingProgress(client, ORG, REP, EXERCISE, MANAGER, { status: 'passed', score: 88 })

    const events = await listTrainingProgressEvents(client, ORG, REP)
    expect(events.filter((event) => event.eventType === 'submitted')).toHaveLength(2)
    expect(events.filter((event) => event.eventType === 'needs_coaching')).toHaveLength(1)
    expect(events.filter((event) => event.eventType === 'verified')).toHaveLength(1)
    expect(new Set(events.map((event) => event.actorId))).toEqual(new Set([REP, MANAGER]))
  })
})
