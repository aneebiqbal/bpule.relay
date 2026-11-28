import { NextRequest, NextResponse } from 'next/server'
import { getCurrentUser } from '@/lib/auth/current'
import { createScoutStore } from '@/lib/store'
import type { ContentPersona, ContentProfile } from '@/lib/domain/types'
import { normalizeOnboardingPayload } from '@/lib/content/onboarding-normalize'
import {
  applyEvidenceApprovals,
  isEvidenceApprovals,
  normalizeTopicsToAvoid,
  type EvidenceApprovals,
} from '@/lib/content/onboarding-evidence'

export const dynamic = 'force-dynamic'

interface CompleteOnboardingBody {
  displayName: string
  platforms: string[]
  personaRole: string
  personaCompany: string
  personaLocation: string
  contentComfort: string[]
  sourceText: string
  sourceType: string
  selectedGoals: string[]
  selectedAudiences: string[]
  selectedInterests: string[]
  selectedTerritories: string[]
  voiceSelection: string
  humorStyle: string
  identity?: {
    role: string
    seniority: string
    industries: string[]
    expertise: ContentProfile['expertise']
    opinions: ContentProfile['opinions']
    projects: ContentProfile['projects']
    experiences: ContentProfile['experiences']
    technologies: string[]
    audiences: string[]
    territories: string[]
    contentGoals: string[]
  } | null
  /** Per-fact approve/correct/reject rulings from the confirmation step. */
  evidenceApprovals?: EvidenceApprovals
  topicsToAvoid?: string[]
}

/**
 * POST /api/content/onboarding/complete
 * Creates a full persona with Content Identity from confirmed onboarding data
 */
export async function POST(req: NextRequest) {
  const user = await getCurrentUser()
  if (!user) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })

  // Voice profile (Relay onboarding) is a prerequisite. Without it, the redirect
  // target (/content/:id/today) is inside the (app) shell which requires
  // user.profile — creating an infinite redirect loop.
  if (!user.profile) {
    return NextResponse.json(
      { error: 'Relay onboarding required', redirectTo: '/onboarding' },
      { status: 422 },
    )
  }

  const body: CompleteOnboardingBody | null = await req.json().catch(() => null)
  if (!body) {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 })
  }

  // Evidence gate: without a ruling, an extracted fact is rejected. Applied
  // here as well as in the wizard so the rule holds even off the happy path.
  const approvals = isEvidenceApprovals(body.evidenceApprovals) ? body.evidenceApprovals : {}
  const gated = applyEvidenceApprovals(body.identity ?? {}, approvals)

  const normalized = normalizeOnboardingPayload({ ...body, identity: gated.identity })
  if (!normalized.displayName) {
    return NextResponse.json({ error: 'displayName required' }, { status: 400 })
  }
  if (normalized.selectedTerritories.length < 2) {
    return NextResponse.json({ error: 'Select at least 2 territories to complete onboarding' }, { status: 422 })
  }

  const store = await createScoutStore()
  const now = new Date().toISOString()

  try {
    const persona = await store.createContentPersona({
      repId: user.rep.id,
      displayName: normalized.displayName,
      platforms: normalized.platforms as ContentPersona['platforms'],
      humorStyle: normalized.humorStyle,
      valuesAndOpinions: normalized.identity.opinions.map((o) => o.belief),
    })

    const profile = await store.createContentProfile({
      personaId: persona.id,
      role: normalized.identity.role,
      seniority: normalized.identity.seniority,
      industries: normalized.identity.industries,
      audience: normalized.selectedAudiences[0] ?? normalized.identity.audiences[0] ?? '',
    })

    const territories = normalized.selectedTerritories
     const audiences = normalized.selectedAudiences
     const goals = normalized.selectedGoals
     const interests = normalized.selectedInterests
     const topicsToAvoid = normalizeTopicsToAvoid(body.topicsToAvoid)

     await store.updateContentProfile(profile.id, {
       expertise: normalized.identity.expertise,
       opinions: normalized.identity.opinions,
       projects: normalized.identity.projects,
       experiences: normalized.identity.experiences,
       technologies: normalized.identity.technologies.map((name) => ({
         name,
         proficiency: 'proficient' as const,
         context: '',
       })),
       goals: goals.map((description) => ({
         description,
         type: 'authority' as const,
         updatedAt: now,
       })),
       topicsCared: [...territories, ...interests].map((topic) => ({
         topic,
         intensity: 'interested' as const,
         source: 'onboarding' as const,
       })),
       audiences,
       territories: [...territories, ...interests],
       voiceSelection: normalized.voiceSelection,
       topicsAvoided: topicsToAvoid.map((topic) => ({ topic, intensity: 'casual' as const, source: 'onboarding' as const })),
     })

    for (const territory of territories.slice(0, 6)) {
      await store.createTopicCluster({
        personaId: persona.id,
        clusterName: territory,
        description: '',
        sourceType: 'profile',
      })
    }

    for (const exp of normalized.identity.experiences.slice(0, 4)) {
      await store.createContentJourneyEntry({
        personaId: persona.id,
        eventType: exp.type === 'success' ? 'milestone' : exp.type === 'mistake' ? 'learned' : 'project',
        title: exp.description.slice(0, 80),
        description: exp.lesson || exp.description,
        eventDate: null,
        source: 'imported',
      })
    }

    await store.updateContentPersona({
      personaId: persona.id,
      personaRole: normalized.personaRole || normalized.identity.role,
      personaCompany: normalized.personaCompany,
      personaLocation: normalized.personaLocation,
      contentComfort: normalized.contentComfort,
      onboardingStep: 'complete',
      onboardingCompleted: true,
    })

    const updatedPersona = await store.getContentPersona(persona.id)

    // The approval ledger (including private-but-true facts) is returned for
    // the coordinator to persist; private facts are never written to the
    // profile that feeds research and generation.
    return NextResponse.json({
      persona: updatedPersona,
      profile: await store.getContentProfile(profile.id),
      redirectTo: `/content?persona=${persona.id}`,
      evidenceApprovals: approvals,
      heldPrivateFacts: gated.privateFacts.map((f) => ({ id: f.id, kind: f.kind, value: f.value })),
      topicsAvoided: topicsToAvoid,
    })
  } catch (err) {
    const detail = err instanceof Error ? err.message : (err && typeof err === 'object' ? JSON.stringify(err) : String(err))
    console.error('[onboarding/complete] Failed:', detail, err instanceof Error ? err.stack : '')
    return NextResponse.json(
      { error: 'Failed to complete onboarding', detail },
      { status: 500 },
    )
  }
}
