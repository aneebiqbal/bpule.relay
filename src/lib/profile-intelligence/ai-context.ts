/**
 * Deterministic professional AI context.
 *
 * `profiles.ai_context` is derived, never approved. It is assembled from the
 * approved professional dossier (positioning, services, industries, different
 * proof) and stamped with the profile revision it came from. When the dossier
 * changes, `markProfileAiContextStale` invalidates the derived context and the
 * next refresh rebuilds it — stale context can never silently outlive the
 * positioning it describes.
 */
import type { DbClient } from '@/lib/db/types'
import type { Profile } from '@/lib/domain/types'
import type { ProfileEvidence } from '@/lib/generation/sales-context'

export interface AiContextInput {
  profile: Profile
  evidence: Pick<ProfileEvidence, 'proofCards' | 'portfolioProjects'> & Partial<ProfileEvidence>
}

export interface AssembledAiContext {
  voice: string
  industries: string[]
  safeClaims: string[]
  capabilities: string[]
  technologies: string[]
  strongestProof: string[]
  differentiators: string[]
  identitySummary: string
  prohibitedClaims: string[]
}

function unique(values: Array<string | null | undefined>): string[] {
  return [...new Set(values.filter((value): value is string => Boolean(value && value.trim())))]
}

/** Deterministic assembly. No model call, no invention. */
export function assembleAiContext(input: AiContextInput): AssembledAiContext {
  const { profile, evidence } = input
  const services = unique([
    ...(profile.serviceCapabilities ?? []),
    ...(profile.primarySkills ?? []),
  ])
  const differentiators = unique(profile.differentiators ?? [])
  const safeClaims = unique([
    ...services,
    ...differentiators,
  ]).slice(0, 8)
  const verifiedProof = unique(
    (evidence.proofCards ?? [])
      .filter((card) => card.verified)
      .map((card) => card.safeClaim),
  )
  const provenProof = unique(
    (evidence.proofCards ?? [])
      .filter((card) => !card.verified && card.strength !== 'weak')
      .map((card) => card.safeClaim),
  )
  const name = profile.displayName ?? profile.fullName ?? profile.label ?? 'This professional'
  const role = profile.currentRole ?? profile.headline ?? 'Independent professional'
  const summary = profile.professionalSummary
    ?? (profile.positioning || `${name} is a ${role} focused on ${services.slice(0, 3).join(', ') || 'their clients'}.`)
  const voice = typeof profile.aiContext?.voice === 'string' && profile.aiContext.voice
    ? profile.aiContext.voice
    : `Professional, outcome-focused ${role}.`

  return {
    voice,
    industries: unique(profile.industries ?? []),
    safeClaims,
    capabilities: services,
    technologies: unique(profile.technologies ?? []),
    strongestProof: verifiedProof.length > 0 ? verifiedProof : provenProof,
    differentiators,
    identitySummary: summary,
    prohibitedClaims: unique([
      'Do not claim experience, results, clients or certifications not present in the approved profile',
      'Do not claim guaranteed rankings, traffic or revenue outcomes',
      'Do not claim excluded services',
    ]),
  }
}

/** A stable revision stamp for the approved dossier the context was built from. */
export function profileSourceRevision(profile: Profile): string {
  const row = profile as unknown as { updatedAt?: string | null; createdAt?: string | null }
  return String(row.updatedAt ?? row.createdAt ?? '')
}

/**
 * Rebuild the derived context for one profile and record its version. This is
 * the only writer of `profiles.ai_context` outside the AI enrichment pipeline.
 */
export async function refreshProfileAiContext(client: DbClient, profileId: string): Promise<void> {
  const { data: profileRow, error } = await client.from('profiles').select('*').eq('id', profileId).maybeSingle()
  if (error) throw new Error(error.message)
  if (!profileRow) return
  const row = profileRow as unknown as Record<string, unknown>
  const profile = {
    id: row.id,
    organizationId: row.organization_id,
    repId: row.rep_id,
    platform: row.platform,
    fullName: row.full_name,
    displayName: row.display_name,
    currentRole: row.current_role,
    headline: row.headline,
    professionalSummary: row.professional_summary,
    primarySkills: row.primary_skills,
    secondarySkills: row.secondary_skills,
    technologies: row.technologies,
    industries: row.industries,
    serviceCapabilities: row.service_capabilities,
    specialties: row.specialties,
    differentiators: row.differentiators,
    languages: row.languages,
    yearsExperience: row.years_experience,
    seniority: row.seniority,
    aiContext: row.ai_context,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  } as unknown as Profile
  const { data: proofCards } = await client.from('proof_cards').select('safe_claim, strength, verified').eq('profile_id', profileId).limit(50)
  const { data: portfolioProjects } = await client.from('portfolio_projects').select('project_title, description').eq('profile_id', profileId).limit(50)
  const context = assembleAiContext({
    profile,
    evidence: {
      proofCards: (proofCards ?? []).map((row) => ({
        id: '', organizationId: '', profileId, capability: '', strength: (row.strength ?? 'moderate') as 'strong' | 'moderate' | 'weak',
        safeClaim: String(row.safe_claim ?? ''), sourceType: 'approved_fact' as const, sourceReference: null,
        tags: [], verified: Boolean(row.verified), forbiddenClaims: [], createdAt: '', updatedAt: '',
      })),
      portfolioProjects: (portfolioProjects ?? []).map((row) => ({
        id: '', title: String(row.project_title ?? ''), role: null, description: String(row.description ?? ''),
        technologies: [], clientCompany: null, outcome: null, startDate: null, endDate: null,
      })),
    },
  })
  const sourceRevision = profileSourceRevision(profile)
  const currentRevision = (row.ai_context_revision as number | null) ?? 0
  const nextRevision = currentRevision + 1

  const { error: updateError } = await client.from('profiles').update({
    ai_context: context,
    ai_context_revision: nextRevision,
    ai_context_freshness: 'fresh',
    ai_context_updated_at: new Date().toISOString(),
    ai_context_source_revision: sourceRevision,
  }).eq('id', profileId)
  if (updateError) throw new Error(updateError.message)

  const organizationId = (row.organization_id as string | null) ?? null
  const { error: versionError } = await client.from('profile_ai_context_versions').insert({
    organization_id: organizationId,
    profile_id: profileId,
    revision: nextRevision,
    context,
    source_profile_revision: sourceRevision,
    source_evidence: { services: context.capabilities, industries: context.industries },
    freshness: 'fresh',
    approval_status: 'approved',
    generated_at: new Date().toISOString(),
  })
  if (versionError) throw new Error(versionError.message)
}

/** Invalidate derived context after any approved dossier change. */
export async function markProfileAiContextStale(client: DbClient, profileId: string): Promise<void> {
  const { data, error: readError } = await client.from('profiles').select('ai_context_revision').eq('id', profileId).maybeSingle()
  if (readError) throw new Error(readError.message)
  const next = ((data?.ai_context_revision as number | null) ?? 0) + 1
  const { error } = await client.from('profiles').update({
    ai_context_freshness: 'stale',
    ai_context_revision: next,
    ai_context_updated_at: new Date().toISOString(),
  }).eq('id', profileId)
  if (error) throw new Error(error.message)
}
