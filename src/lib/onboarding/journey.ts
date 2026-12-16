import type { DbClient } from '@/lib/db/types'
import { TRAINING_CURRICULUM } from '@/lib/training/curriculum'

/**
 * Onboarding journey — the one description of "what setup still has to happen".
 *
 * This module holds no duplicate writers: every step links to the canonical
 * surface that performs it, and completion is read from the canonical tables
 * (assignments, target plans, schedules, training progress, Upwork dossiers).
 * The only state written here is the rep's explicit per-step mark.
 */

export const ONBOARDING_JOURNEYS = {
  employee: ['invitation', 'responsibility', 'channels', 'targets', 'schedule', 'training'],
  profile: ['identity', 'experience', 'projects', 'capabilities', 'channels', 'review'],
} as const

export type OnboardingJourney = keyof typeof ONBOARDING_JOURNEYS
export type OnboardingStepKey = (typeof ONBOARDING_JOURNEYS)[OnboardingJourney][number]

export const ONBOARDING_STEP_STATUSES = ['pending', 'in_progress', 'complete', 'skipped'] as const
export type OnboardingStepStatus = (typeof ONBOARDING_STEP_STATUSES)[number]

export interface JourneyStepDefinition {
  key: OnboardingStepKey
  label: string
  description: string
  cta: string
}

export const JOURNEY_STEP_DEFINITIONS: Record<OnboardingJourney, JourneyStepDefinition[]> = {
  employee: [
    {
      key: 'invitation',
      label: 'Invitation & role',
      description: 'Confirm how Relay addresses you and that your organization role matches your remit.',
      cta: 'Open People',
    },
    {
      key: 'responsibility',
      label: 'Profile responsibility',
      description: 'Take primary ownership of at least one revenue identity so routing has an accountable seat.',
      cta: 'Open Profiles',
    },
    {
      key: 'channels',
      label: 'Channels',
      description: 'Enable the channels this profile actually sells through — LinkedIn, email or Upwork.',
      cta: 'Open Profiles',
    },
    {
      key: 'targets',
      label: 'Targets',
      description: 'Set daily target lanes for your accounts so expected work is explicit.',
      cta: 'Open Work Setup',
    },
    {
      key: 'schedule',
      label: 'Schedule',
      description: 'Record your working shifts so follow-ups land inside real availability.',
      cta: 'Open Schedule',
    },
    {
      key: 'training',
      label: 'Training',
      description: 'Complete the BD onboarding exercises and submit them for manager review.',
      cta: 'Open Training',
    },
  ],
  profile: [
    {
      key: 'identity',
      label: 'Identity',
      description: 'Install the Upwork dossier for the professional behind this profile.',
      cta: 'Open Profile Intelligence',
    },
    {
      key: 'experience',
      label: 'Experience',
      description: 'Build employment history with evidence you personally delivered.',
      cta: 'Build Experience',
    },
    {
      key: 'projects',
      label: 'Projects',
      description: 'Add permitted portfolio projects with your actual contribution.',
      cta: 'Add Projects',
    },
    {
      key: 'capabilities',
      label: 'Capabilities',
      description: 'Confirm skills and service capabilities backed by proof.',
      cta: 'Confirm Capabilities',
    },
    {
      key: 'channels',
      label: 'Channels',
      description: 'Set channel and communication preferences so proposals sound like the person.',
      cta: 'Set Preferences',
    },
    {
      key: 'review',
      label: 'Review',
      description: 'Submit the dossier for approval; approved means installable.',
      cta: 'Review Dossier',
    },
  ],
}

export const JOURNEY_LABELS: Record<OnboardingJourney, string> = {
  employee: 'Employee setup',
  profile: 'Upwork profile install',
}

const TRAINING_TOTAL = TRAINING_CURRICULUM.reduce((sum, day) => sum + day.exercises.length, 0)

interface StoredStepRow {
  journey: string
  step_key: string
  status: string
}

export interface JourneyStepState {
  key: OnboardingStepKey
  position: number
  label: string
  description: string
  status: OnboardingStepStatus
  /** Canonical state line, always read live from the owning table. */
  state: string
  canonicalComplete: boolean
  action: { href: string; cta: string }
  hint: string | null
}

export interface JourneyState {
  key: OnboardingJourney
  label: string
  steps: JourneyStepState[]
  complete: number
  total: number
  nextStepKey: OnboardingStepKey | null
}

export interface OnboardingJourneyPayload {
  repId: string
  journeys: JourneyState[]
  complete: number
  total: number
}

export function isOnboardingJourney(value: unknown): value is OnboardingJourney {
  return value === 'employee' || value === 'profile'
}

export function isOnboardingStep(journey: OnboardingJourney, value: unknown): value is OnboardingStepKey {
  return typeof value === 'string' && (ONBOARDING_JOURNEYS[journey] as readonly string[]).includes(value)
}

export function isOnboardingStatus(value: unknown): value is OnboardingStepStatus {
  return typeof value === 'string' && (ONBOARDING_STEP_STATUSES as readonly string[]).includes(value)
}

export type ParsedJourneyWrite =
  | { ok: true; journey: OnboardingJourney; stepKey: OnboardingStepKey; status: OnboardingStepStatus; repId?: string }
  | { ok: false; error: string; status: number }

/** Validate a POST body. Unknown journeys, steps and statuses are rejected. */
export function parseJourneyWrite(body: unknown): ParsedJourneyWrite {
  if (!body || typeof body !== 'object') {
    return { ok: false, error: 'Invalid JSON body.', status: 400 }
  }
  const input = body as Record<string, unknown>
  if (!isOnboardingJourney(input.journey)) {
    return { ok: false, error: 'Unknown journey.', status: 400 }
  }
  if (!isOnboardingStep(input.journey, input.stepKey)) {
    return { ok: false, error: 'Unknown onboarding step.', status: 400 }
  }
  if (!isOnboardingStatus(input.status)) {
    return { ok: false, error: 'Unknown onboarding status.', status: 400 }
  }
  const repId = typeof input.repId === 'string' && input.repId.trim() ? input.repId.trim() : undefined
  return {
    ok: true,
    journey: input.journey,
    stepKey: input.stepKey,
    status: input.status,
    repId,
  }
}

export type JourneyWriteAuth =
  | { ok: true; repId: string }
  | { ok: false; error: string; status: number }

/** A rep writes their own steps; an admin may write any rep in the org. */
export function authorizeJourneyWrite(input: {
  actorRepId: string
  actorIsAdmin: boolean
  requestedRepId?: string
}): JourneyWriteAuth {
  if (!input.requestedRepId || input.requestedRepId === input.actorRepId) {
    return { ok: true, repId: input.actorRepId }
  }
  if (input.actorIsAdmin) return { ok: true, repId: input.requestedRepId }
  return { ok: false, error: 'You can only update your own onboarding steps.', status: 403 }
}

export interface StoredOnboardingStep {
  journey: OnboardingJourney
  stepKey: OnboardingStepKey
  position: number
  status: OnboardingStepStatus
  completedAt: string | null
  updatedAt: string | null
}

/**
 * Upsert one step mark and return every stored row for the rep. The caller is
 * responsible for authorization and for confirming the rep belongs to the org.
 */
export async function writeOnboardingStep(
  client: DbClient,
  input: { orgId: string; repId: string; journey: OnboardingJourney; stepKey: OnboardingStepKey; status: OnboardingStepStatus },
): Promise<{ ok: true; steps: StoredOnboardingStep[] } | { ok: false; error: string }> {
  const position = (ONBOARDING_JOURNEYS[input.journey] as readonly string[]).indexOf(input.stepKey) + 1
  const now = new Date().toISOString()
  const { error: writeError } = await client
    .from('onboarding_steps')
    .upsert(
      {
        organization_id: input.orgId,
        rep_id: input.repId,
        journey: input.journey,
        step_key: input.stepKey,
        position,
        status: input.status,
        completed_at: input.status === 'complete' ? now : null,
        updated_at: now,
      },
      { onConflict: 'organization_id,rep_id,journey,step_key' },
    )
  if (writeError) return { ok: false, error: writeError.message }

  const { data, error } = await client
    .from('onboarding_steps')
    .select('journey, step_key, position, status, completed_at, updated_at')
    .eq('organization_id', input.orgId)
    .eq('rep_id', input.repId)
    .limit(200)
  if (error) return { ok: false, error: error.message }

  const order: Record<OnboardingJourney, number> = { employee: 0, profile: 1 }
  const steps = ((data ?? []) as Array<Record<string, unknown>>)
    .map((row) => ({
      journey: row.journey as OnboardingJourney,
      stepKey: row.step_key as OnboardingStepKey,
      position: Number(row.position),
      status: row.status as OnboardingStepStatus,
      completedAt: (row.completed_at as string | null) ?? null,
      updatedAt: (row.updated_at as string | null) ?? null,
    }))
    .sort((a, b) => order[a.journey] - order[b.journey] || a.position - b.position)

  return { ok: true, steps }
}

interface DossierFact {
  profile_id: string
  version: number
  review_status: string
  title: string | null
  overview: string | null
  skills: unknown[]
  employment: unknown[]
  portfolio: unknown[]
  communication: Record<string, unknown>
}

interface CanonicalFacts {
  role: string | null
  assignmentCount: number
  channels: string[]
  targetLaneCount: number
  scheduleCount: number
  trainingPassed: number
  ownProfileId: string | null
  profileIds: string[]
  dossier: DossierFact | null
}

/**
 * Load both journeys for one rep. Stored marks win over the canonical-derived
 * default, so "mark incomplete" survives a reload while an untouched step
 * still reflects reality.
 */
export async function loadOnboardingJourneys(
  client: DbClient,
  input: { orgId: string; repId: string; isAdmin: boolean },
): Promise<OnboardingJourneyPayload> {
  const [storedRes, repRes, orgRoleRes, assignmentRes, scheduleRes, trainingRes, ownProfilesRes] = await Promise.all([
    client.from('onboarding_steps').select('journey, step_key, status').eq('organization_id', input.orgId).eq('rep_id', input.repId).limit(200),
    client.from('reps').select('role').eq('id', input.repId).eq('organization_id', input.orgId).maybeSingle(),
    client.from('organization_roles').select('role').eq('person_id', input.repId).eq('organization_id', input.orgId).maybeSingle(),
    client.from('identity_assignments').select('revenue_identity_id, role').eq('organization_id', input.orgId).eq('rep_id', input.repId).limit(500),
    client.from('responsibility_schedules').select('profile_id').eq('organization_id', input.orgId).eq('rep_id', input.repId).eq('active', true).limit(500),
    client.from('training_progress').select('status').eq('organization_id', input.orgId).eq('rep_id', input.repId).limit(500),
    client.from('profiles').select('id, platform').eq('organization_id', input.orgId).eq('rep_id', input.repId).limit(100),
  ])
  for (const result of [storedRes, repRes, orgRoleRes, assignmentRes, scheduleRes, trainingRes, ownProfilesRes]) {
    if (result.error) throw new Error(result.error.message)
  }

  const stored = new Map<string, string>()
  for (const row of ((storedRes.data ?? []) as StoredStepRow[])) {
    stored.set(`${row.journey}:${row.step_key}`, row.status)
  }

  const assignedIdentityIds = [
    ...new Set(((assignmentRes.data ?? []) as Array<{ revenue_identity_id: string }>).map((row) => row.revenue_identity_id)),
  ]

  let identityRows: Array<{ id: string; channel: string | null; profile_id: string | null }> = []
  let targetLaneCount = 0
  if (assignedIdentityIds.length > 0) {
    const [identityRes, planRes] = await Promise.all([
      client.from('revenue_identities').select('id, channel, profile_id').eq('organization_id', input.orgId).in('id', assignedIdentityIds).limit(500),
      client.from('daily_target_plans').select('revenue_identity_id').eq('organization_id', input.orgId).in('revenue_identity_id', assignedIdentityIds).eq('active', true).limit(1000),
    ])
    if (identityRes.error) throw new Error(identityRes.error.message)
    if (planRes.error) throw new Error(planRes.error.message)
    identityRows = (identityRes.data ?? []) as Array<{ id: string; channel: string | null; profile_id: string | null }>
    targetLaneCount = ((planRes.data ?? []) as unknown[]).length
  }

  const ownProfiles = ((ownProfilesRes.data ?? []) as Array<{ id: string; platform: string | null }>)
  const profileIds = [
    ...new Set([
      ...ownProfiles.map((row) => row.id),
      ...identityRows.map((row) => row.profile_id).filter((id): id is string => Boolean(id)),
    ]),
  ]

  let dossier: DossierFact | null = null
  if (profileIds.length > 0) {
    const dossierRes = await client
      .from('upwork_os_profile_dossiers')
      .select('profile_id, version, review_status, title, overview, skills, employment, portfolio, communication, superseded_at')
      .eq('organization_id', input.orgId)
      .in('profile_id', profileIds)
      .order('version', { ascending: false })
      .limit(100)
    if (dossierRes.error) throw new Error(dossierRes.error.message)
    // Rows are newest-first; the first non-superseded row is the current dossier.
    dossier = ((dossierRes.data ?? []) as Array<DossierFact & { superseded_at?: string | null }>)
      .find((row) => row.superseded_at == null) ?? null
  }

  const facts: CanonicalFacts = {
    role: (orgRoleRes.data as { role: string } | null)?.role ?? (repRes.data as { role: string } | null)?.role ?? null,
    assignmentCount: assignedIdentityIds.length,
    channels: [...new Set(identityRows.map((row) => row.channel).filter((channel): channel is string => Boolean(channel)))],
    targetLaneCount,
    scheduleCount: ((scheduleRes.data ?? []) as unknown[]).length,
    trainingPassed: ((trainingRes.data ?? []) as Array<{ status: string }>).filter((row) => row.status === 'passed').length,
    ownProfileId: ownProfiles[0]?.id ?? null,
    profileIds,
    dossier,
  }

  const journeys: JourneyState[] = (Object.keys(ONBOARDING_JOURNEYS) as OnboardingJourney[]).map((journey) => {
    const steps = buildSteps(journey, input, facts, stored)
    return {
      key: journey,
      label: JOURNEY_LABELS[journey],
      complete: steps.filter((step) => step.status === 'complete').length,
      total: steps.length,
      nextStepKey: steps.find((step) => step.status !== 'complete' && step.status !== 'skipped')?.key ?? null,
      steps,
    }
  })

  return {
    repId: input.repId,
    journeys,
    complete: journeys.reduce((sum, journey) => sum + journey.complete, 0),
    total: journeys.reduce((sum, journey) => sum + journey.total, 0),
  }
}

function buildSteps(
  journey: OnboardingJourney,
  input: { isAdmin: boolean },
  facts: CanonicalFacts,
  stored: Map<string, string>,
): JourneyStepState[] {
  return JOURNEY_STEP_DEFINITIONS[journey].map((definition, index) => {
    const derived = deriveStep(journey, definition.key, input, facts)
    const storedStatus = stored.get(`${journey}:${definition.key}`)
    const status: OnboardingStepStatus = storedStatus && isOnboardingStatus(storedStatus) ? storedStatus : derived.canonicalComplete ? 'complete' : 'pending'
    return {
      key: definition.key,
      position: index + 1,
      label: definition.label,
      description: definition.description,
      status,
      state: derived.state,
      canonicalComplete: derived.canonicalComplete,
      action: { href: derived.action.href, cta: definition.cta },
      hint: derived.hint,
    }
  })
}

function plural(count: number, singular: string, pluralForm?: string): string {
  return count === 1 ? singular : (pluralForm ?? `${singular}s`)
}

function deriveStep(
  journey: OnboardingJourney,
  stepKey: OnboardingStepKey,
  input: { isAdmin: boolean },
  facts: CanonicalFacts,
): { state: string; canonicalComplete: boolean; action: { href: string; cta: string }; hint: string | null } {
  const dossier = facts.dossier
  const scheduleHref = facts.ownProfileId ? `/team/profiles/${facts.ownProfileId}?tab=schedule` : '/team/profiles'
  const dossierHref = dossier ? `/upwork/profiles/${dossier.profile_id}` : '/upwork/profiles'
  const noProfileHint = 'Assign a profile in Team → Profiles first.'

  if (journey === 'employee') {
    switch (stepKey) {
      case 'invitation':
        return {
          state: facts.role ? `Role: ${facts.role.toUpperCase()}` : 'Role not recorded yet.',
          canonicalComplete: Boolean(facts.role),
          action: { href: '/team?tab=people', cta: 'Open People' },
          hint: null,
        }
      case 'responsibility':
        return {
          state: facts.assignmentCount > 0
            ? `${facts.assignmentCount} ${plural(facts.assignmentCount, 'account')} with a seat.`
            : 'No accountable seat yet.',
          canonicalComplete: facts.assignmentCount > 0,
          action: { href: '/team/profiles', cta: 'Open Profiles' },
          hint: null,
        }
      case 'channels':
        return {
          state: facts.channels.length > 0 ? facts.channels.join(' · ') : 'No active channels yet.',
          canonicalComplete: facts.channels.length > 0,
          action: { href: '/team/profiles', cta: 'Open Profiles' },
          hint: null,
        }
      case 'targets':
        return {
          state: facts.targetLaneCount > 0
            ? `${facts.targetLaneCount} active ${plural(facts.targetLaneCount, 'lane')}.`
            : 'No daily target lanes yet.',
          canonicalComplete: facts.targetLaneCount > 0,
          action: input.isAdmin
            ? { href: '/admin/targets', cta: 'Open Work Setup' }
            : { href: '/dashboard', cta: 'View Dashboard' },
          hint: input.isAdmin ? null : 'An admin sets daily targets in Work Setup.',
        }
      case 'schedule':
        return {
          state: facts.scheduleCount > 0
            ? `${facts.scheduleCount} active ${plural(facts.scheduleCount, 'shift')}.`
            : 'No shifts recorded yet.',
          canonicalComplete: facts.scheduleCount > 0,
          action: { href: scheduleHref, cta: 'Open Schedule' },
          hint: facts.ownProfileId ? null : noProfileHint,
        }
      case 'training': {
        const passed = facts.trainingPassed
        const total = TRAINING_TOTAL
        return {
          state: `${passed}/${total} exercises passed.`,
          canonicalComplete: total > 0 && passed >= total,
          action: { href: '/training', cta: 'Open Training' },
          hint: null,
        }
      }
    }
  }

  switch (stepKey) {
    case 'identity':
      return {
        state: facts.profileIds.length > 0
          ? `${facts.profileIds.length} ${plural(facts.profileIds.length, 'profile')} linked.`
          : 'No profile linked yet.',
        canonicalComplete: facts.profileIds.length > 0,
        action: { href: '/upwork/profiles', cta: 'Open Profile Intelligence' },
        hint: facts.profileIds.length > 0 ? null : noProfileHint,
      }
    case 'experience': {
      const count = dossier?.employment?.length ?? 0
      return {
        state: dossier ? `${count} ${plural(count, 'role')} recorded.` : 'No dossier installed yet.',
        canonicalComplete: count >= 1,
        action: { href: dossierHref, cta: 'Build Experience' },
        hint: dossier ? null : noProfileHint,
      }
    }
    case 'projects': {
      const count = dossier?.portfolio?.length ?? 0
      return {
        state: dossier ? `${count} ${plural(count, 'portfolio item')}.` : 'No portfolio evidence yet.',
        canonicalComplete: count >= 2,
        action: { href: dossierHref, cta: 'Add Projects' },
        hint: dossier ? null : noProfileHint,
      }
    }
    case 'capabilities': {
      const count = dossier?.skills?.length ?? 0
      return {
        state: dossier ? `${count} ${plural(count, 'skill')} recorded.` : 'No capabilities recorded yet.',
        canonicalComplete: count >= 4,
        action: { href: dossierHref, cta: 'Confirm Capabilities' },
        hint: dossier ? null : noProfileHint,
      }
    }
    case 'channels': {
      const communication = dossier?.communication ?? {}
      const filled = ['greeting', 'technicalDepth', 'messageLength', 'terminology'].filter((key) => Boolean(communication[key])).length
      return {
        state: dossier ? `${filled}/4 communication preferences set.` : 'No communication preferences yet.',
        canonicalComplete: filled >= 1,
        action: { href: dossierHref, cta: 'Set Preferences' },
        hint: dossier ? null : noProfileHint,
      }
    }
    case 'review':
      return {
        state: dossier ? `Review status: ${dossier.review_status}.` : 'No dossier submitted for review.',
        canonicalComplete: dossier?.review_status === 'approved',
        action: { href: dossierHref, cta: 'Review Dossier' },
        hint: dossier
          ? dossier.review_status === 'approved' ? null : 'A manager must approve the dossier.'
          : noProfileHint,
      }
  }

  throw new Error(`Unknown onboarding step: ${journey}:${stepKey}`)
}
