/**
 * Onboarding journey contracts.
 *
 * The journey is a reader of canonical setup state plus an explicit per-step
 * mark. These pin the two safety properties: unknown steps are rejected, and a
 * rep can never write another rep's step.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import type { DbClient } from '@/lib/db/types'
import { createFakeSupabase } from './helpers/fake-supabase'
import {
  authorizeJourneyWrite,
  loadOnboardingJourneys,
  parseJourneyWrite,
  writeOnboardingStep,
} from '@/lib/onboarding/journey'

const ROOT = process.cwd()
const MIGRATION = path.join(ROOT, 'supabase', 'migrations', '20261229010000_onboarding_journey.sql')

describe('ONBOARDING_JOURNEY_MIGRATION_CONTRACT', () => {
  const source = readFileSync(MIGRATION, 'utf8')

  it('creates the additive, idempotent table with the required constraints', () => {
    expect(source).toContain('create table if not exists onboarding_steps')
    expect(source).toContain("check (journey in ('employee', 'profile'))")
    expect(source).toContain("check (status in ('pending', 'in_progress', 'complete', 'skipped'))")
    expect(source).toContain('unique (organization_id, rep_id, journey, step_key)')
    expect(source).toContain('references organizations(id) on delete cascade')
    expect(source).toContain('references reps(id) on delete cascade')
  })

  it('scopes RLS to the organization and to the owning rep or an admin', () => {
    expect(source).toContain('enable row level security')
    expect(source).toContain('organization_id = current_org_id()')
    expect(source).toContain('rep_id = public.current_rep_id() or public.is_admin()')
    // No delete policy: a reset is a status update, never a row removal.
    expect(source).not.toContain('for delete')
  })
})

describe('ONBOARDING_JOURNEY_STEP_VALIDATION', () => {
  it('rejects an unknown step', () => {
    const result = parseJourneyWrite({ journey: 'employee', stepKey: 'not-a-step', status: 'complete' })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.status).toBe(400)
  })

  it('rejects a step that belongs to the other journey', () => {
    expect(parseJourneyWrite({ journey: 'profile', stepKey: 'training', status: 'complete' }).ok).toBe(false)
    expect(parseJourneyWrite({ journey: 'employee', stepKey: 'review', status: 'complete' }).ok).toBe(false)
  })

  it('rejects an unknown journey or status', () => {
    expect(parseJourneyWrite({ journey: 'wizard', stepKey: 'invitation', status: 'complete' }).ok).toBe(false)
    expect(parseJourneyWrite({ journey: 'employee', stepKey: 'invitation', status: 'done' }).ok).toBe(false)
  })

  it('accepts a valid write', () => {
    const result = parseJourneyWrite({ journey: 'employee', stepKey: 'schedule', status: 'in_progress' })
    expect(result.ok).toBe(true)
  })
})

describe('ONBOARDING_JOURNEY_WRITE_AUTHORIZATION', () => {
  it('a rep cannot write another rep’s step', () => {
    const result = authorizeJourneyWrite({ actorRepId: 'rep-1', actorIsAdmin: false, requestedRepId: 'rep-2' })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.status).toBe(403)
  })

  it('a rep can write their own step and an admin can write any rep in the org', () => {
    expect(authorizeJourneyWrite({ actorRepId: 'rep-1', actorIsAdmin: false })).toEqual({ ok: true, repId: 'rep-1' })
    expect(authorizeJourneyWrite({ actorRepId: 'rep-1', actorIsAdmin: false, requestedRepId: 'rep-1' })).toEqual({ ok: true, repId: 'rep-1' })
    expect(authorizeJourneyWrite({ actorRepId: 'rep-1', actorIsAdmin: true, requestedRepId: 'rep-2' })).toEqual({ ok: true, repId: 'rep-2' })
  })
})

describe('ONBOARDING_JOURNEY_STATUS_TRANSITIONS_PERSIST', () => {
  it('persists complete -> pending -> skipped and keeps one row per step', async () => {
    const fake = createFakeSupabase()
    const client = fake.client as unknown as DbClient
    const base = { orgId: 'org-1', repId: 'rep-1', journey: 'employee' as const, stepKey: 'targets' as const }

    const first = await writeOnboardingStep(client, { ...base, status: 'complete' })
    expect(first.ok).toBe(true)
    const completeRow = (first.ok ? first.steps : []).find((row) => row.journey === 'employee' && row.stepKey === 'targets')
    expect(completeRow?.status).toBe('complete')
    expect(completeRow?.completedAt).toBeTruthy()

    const second = await writeOnboardingStep(client, { ...base, status: 'pending' })
    expect(second.ok).toBe(true)
    const pendingRow = (second.ok ? second.steps : []).find((row) => row.journey === 'employee' && row.stepKey === 'targets')
    expect(pendingRow?.status).toBe('pending')
    expect(pendingRow?.completedAt).toBeNull()

    const third = await writeOnboardingStep(client, { ...base, status: 'skipped' })
    expect(third.ok).toBe(true)

    expect(fake.tables.onboarding_steps).toHaveLength(1)
    expect(fake.tables.onboarding_steps[0].status).toBe('skipped')
  })
})

describe('ONBOARDING_JOURNEY_LOAD_MERGES_STORED_AND_CANONICAL', () => {
  it('stored incomplete wins over canonical completion; untouched steps reflect canonical state', async () => {
    const fake = createFakeSupabase({
      reps: [{ id: 'rep-1', organization_id: 'org-1', role: 'admin' }],
      onboarding_steps: [
        { organization_id: 'org-1', rep_id: 'rep-1', journey: 'employee', step_key: 'invitation', position: 1, status: 'pending' },
      ],
    })
    const payload = await loadOnboardingJourneys(fake.client as unknown as DbClient, {
      orgId: 'org-1',
      repId: 'rep-1',
      isAdmin: true,
    })
    const employee = payload.journeys.find((entry) => entry.key === 'employee')!
    const invitation = employee.steps.find((step) => step.key === 'invitation')!
    expect(invitation.canonicalComplete).toBe(true)
    expect(invitation.status).toBe('pending')
    expect(invitation.state).toContain('ADMIN')
    expect(employee.complete).toBe(0)
    expect(employee.nextStepKey).toBe('invitation')
  })

  it('derives the profile review step from the installed dossier', async () => {
    const fake = createFakeSupabase({
      reps: [{ id: 'rep-1', organization_id: 'org-1', role: 'member' }],
      profiles: [{ id: 'profile-1', organization_id: 'org-1', rep_id: 'rep-1', platform: 'upwork' }],
      upwork_os_profile_dossiers: [
        {
          organization_id: 'org-1',
          profile_id: 'profile-1',
          version: 1,
          review_status: 'approved',
          title: 'Senior Engineer',
          overview: 'Overview',
          skills: ['React', 'Node', 'Postgres', 'TypeScript'],
          employment: [{ role: 'Engineer' }],
          portfolio: [{ name: 'Project A' }, { name: 'Project B' }],
          communication: { greeting: 'Hi' },
        },
      ],
    })
    const payload = await loadOnboardingJourneys(fake.client as unknown as DbClient, {
      orgId: 'org-1',
      repId: 'rep-1',
      isAdmin: false,
    })
    const profile = payload.journeys.find((entry) => entry.key === 'profile')!
    const review = profile.steps.find((step) => step.key === 'review')!
    expect(review.status).toBe('complete')
    expect(review.canonicalComplete).toBe(true)
    const capabilities = profile.steps.find((step) => step.key === 'capabilities')!
    expect(capabilities.status).toBe('complete')
  })
})
