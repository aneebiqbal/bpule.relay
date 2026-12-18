/**
 * Loads the canonical profile evidence for the generation context.
 *
 * One batched read of every proof-bearing table for a profile: verified proof
 * cards, legacy proof items, portfolio projects, role history, client reviews
 * and approved claims. Nothing is inferred and nothing is invented — a missing
 * table yields an empty list, so a partial profile still generates.
 */
import type { DbClient } from '@/lib/db/types'
import type {
  GenerationClaimRow,
  GenerationExperience,
  GenerationPortfolioProject,
  GenerationReview,
  ProfileEvidence,
} from '@/lib/generation/sales-context'

const LIMIT = 50

/**
 * The approved AI context only while it still describes the current dossier.
 * A missing context, a revision mismatch, or a profile edit after generation
 * makes it stale. Discovery, matching and proposals read this instead of the
 * raw `profiles.ai_context` column, so a stale synthesis can never be presented
 * as current.
 */
export function approvedAiContext(profile: {
  ai_context?: unknown
  revision?: number | null
  ai_context_revision?: number | null
  ai_context_generated_at?: string | null
  ai_context_freshness?: string | null
  ai_context_updated_at?: string | null
  updated_at?: string | null
} | null | undefined): Record<string, unknown> | null {
  if (!profile) return null
  const context = profile.ai_context
  if (!context || typeof context !== 'object' || Array.isArray(context)) return null
  if (Object.keys(context as Record<string, unknown>).length === 0) return null
  // The canonical lifecycle stamps freshness. `stale`/`empty` is authoritative:
  // the context must never outlive the dossier it describes.
  if (typeof profile.ai_context_freshness === 'string') {
    if (profile.ai_context_freshness !== 'fresh') return null
    return context as Record<string, unknown>
  }
  // Legacy rows predate the freshness stamp: fall back to the revision and
  // generation-time checks.
  const revision = Number(profile.revision ?? 1)
  const generatedRevision = profile.ai_context_revision == null ? null : Number(profile.ai_context_revision)
  if (generatedRevision != null && generatedRevision !== revision) return null
  const generatedAt = profile.ai_context_generated_at ? Date.parse(profile.ai_context_generated_at) : null
  const updatedAt = profile.updated_at ? Date.parse(profile.updated_at) : null
  if (generatedAt != null && updatedAt != null && updatedAt > generatedAt) return null
  return context as Record<string, unknown>
}

export async function loadProfileEvidence(
  client: DbClient,
  profileId: string,
): Promise<ProfileEvidence> {
  const [proofCards, proofItems, portfolioProjects, experience, reviews, claims, profileRow] = await Promise.all([
    client.from('proof_cards').select('*').eq('profile_id', profileId).limit(LIMIT),
    client.from('proof_items').select('*').eq('profile_id', profileId).limit(LIMIT),
    client.from('portfolio_projects').select('*').eq('profile_id', profileId).limit(LIMIT),
    client.from('profile_experience').select('*').eq('profile_id', profileId).limit(LIMIT),
    client.from('profile_reviews').select('*').eq('profile_id', profileId).limit(LIMIT),
    client.from('profile_claims').select('*').eq('profile_id', profileId).limit(LIMIT),
    client.from('profiles').select('ai_context, positioning, positioning_by_channel, revision, ai_context_revision, ai_context_generated_at, ai_context_freshness, ai_context_updated_at, updated_at')
      .eq('id', profileId).maybeSingle(),
  ])


  return {
    proofCards: (proofCards.data ?? []).map(
      (row): ProfileEvidence['proofCards'][number] => ({
        id: String(row.id),
        organizationId: String(row.organization_id),
        profileId: String(row.profile_id),
        capability: String(row.capability),
        strength: (row.strength as 'strong' | 'moderate' | 'weak') ?? 'moderate',
        safeClaim: String(row.safe_claim ?? ''),
        sourceType: (row.source_type as ProfileEvidence['proofCards'][number]['sourceType']) ?? 'approved_fact',
        sourceReference: (row.source_reference as string | null) ?? null,
        tags: Array.isArray(row.tags) ? (row.tags as string[]) : [],
        verified: Boolean(row.verified),
        forbiddenClaims: Array.isArray(row.forbidden_claims) ? (row.forbidden_claims as string[]) : [],
        createdAt: String(row.created_at),
        updatedAt: String(row.updated_at),
      }),
    ),
    proofItems: (proofItems.data ?? []).map(
      (row): ProfileEvidence['proofItems'][number] => ({
        id: String(row.id),
        organizationId: String(row.organization_id),
        profileId: String(row.profile_id),
        clientNamed: Boolean(row.client_named),
        clientName: (row.client_name as string | null) ?? null,
        permissionOnFile: Boolean(row.permission_on_file),
        projectSummary: String(row.project_summary ?? ''),
        reviewQuote: (row.review_quote as string | null) ?? null,
        tags: Array.isArray(row.tags) ? (row.tags as string[]) : [],
        createdAt: String(row.created_at),
      }),
    ),
    portfolioProjects: (portfolioProjects.data ?? []).map(
      (row): GenerationPortfolioProject => ({
        id: String(row.id),
        title: String(row.project_title ?? 'Project'),
        role: (row.my_role as string | null) ?? null,
        description: (row.description as string | null) ?? null,
        technologies: Array.isArray(row.technologies) ? (row.technologies as string[]) : [],
        clientCompany: (row.client_company as string | null) ?? null,
        outcome: (row.outcome as string | null) ?? null,
        startDate: (row.start_date as string | null) ?? null,
        endDate: (row.end_date as string | null) ?? null,
      }),
    ),
    experience: (experience.data ?? []).map(
      (row): GenerationExperience => ({
        id: String(row.id),
        role: (row.role as string | null) ?? null,
        company: (row.company as string | null) ?? null,
        startDate: (row.start_date as string | null) ?? null,
        endDate: (row.end_date as string | null) ?? null,
        isCurrent: Boolean(row.is_current),
      }),
    ),
    reviews: (reviews.data ?? []).map(
      (row): GenerationReview => ({
        id: String(row.id),
        text: String(row.review_text ?? ''),
        reviewerName: (row.reviewer_name as string | null) ?? null,
        reviewerCompany: (row.reviewer_company as string | null) ?? null,
        projectContext: (row.project_context as string | null) ?? null,
        safeForOutreach: Boolean(row.safe_for_outreach),
      }),
    ),
    claims: (claims.data ?? []).map(
      (row): GenerationClaimRow => ({
        id: String(row.id),
        key: String(row.claim_key ?? ''),
        value: String(row.claim_value ?? ''),
        inferred: Boolean(row.is_inferred),
        userCorrected: Boolean(row.user_corrected),
        userRejected: Boolean(row.user_rejected),
      }),
    ),
    aiContext: approvedAiContext(profileRow.data as Record<string, unknown> | null),
    positioning: (profileRow.data?.positioning as string | null) ?? null,
    positioningByChannel: (profileRow.data?.positioning_by_channel as Record<string, unknown> | null) ?? null,
  }
}
