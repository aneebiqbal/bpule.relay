import type { ScoutStore } from '@/lib/store/types'

/**
 * Competitor research persistence.
 *
 * One canonical table, one writer. A capture is always a dated human record of
 * PUBLIC facts with its evidence; nothing here scrapes, copies a competitor's
 * description or invents an equivalent engagement.
 */

export interface CompetitorResearchRow {
  id: string
  organizationId: string
  profileId: string | null
  competitorName: string
  profileUrl: string | null
  positioning: string | null
  services: string[]
  publicPricing: string[]
  portfolioObservations: string | null
  catalogObservations: string | null
  evidence: string | null
  researchDate: string
  createdAt: string
  updatedAt: string
}

export interface CompetitorCaptureInput {
  profileId?: string | null
  competitorName: string
  profileUrl?: string | null
  positioning?: string | null
  services?: unknown[]
  publicPricing?: unknown[]
  portfolioObservations?: string | null
  catalogObservations?: string | null
  evidence?: string | null
  researchDate?: string
}

function textList(values: unknown): string[] {
  if (!Array.isArray(values)) return []
  return values.filter((value): value is string => typeof value === 'string' && value.trim().length > 0)
}

function mapRow(row: Record<string, unknown>): CompetitorResearchRow {
  return {
    id: row.id as string,
    organizationId: row.organization_id as string,
    profileId: (row.profile_id as string) ?? null,
    competitorName: row.competitor_name as string,
    profileUrl: (row.profile_url as string) ?? null,
    positioning: (row.positioning as string) ?? null,
    services: textList(row.services),
    publicPricing: textList(row.public_pricing),
    portfolioObservations: (row.portfolio_observations as string) ?? null,
    catalogObservations: (row.catalog_observations as string) ?? null,
    evidence: (row.evidence as string) ?? null,
    researchDate: (row.research_date as string) ?? (row.created_at as string),
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
  }
}

export async function listCompetitorResearch(
  store: ScoutStore,
  organizationId: string,
  profileId?: string | null,
): Promise<CompetitorResearchRow[]> {
  let query = store
    .getSupabaseClient()
    .from('upwork_os_competitor_research')
    .select('*')
    .eq('organization_id', organizationId)
    .order('research_date', { ascending: false })
    .limit(200)
  if (profileId) query = query.eq('profile_id', profileId)
  const result = await query
  if (result.error) throw new Error(result.error.message)
  return (result.data as Record<string, unknown>[] | null ?? []).map(mapRow)
}

export async function captureCompetitorResearch(
  store: ScoutStore,
  organizationId: string,
  repId: string,
  input: CompetitorCaptureInput,
): Promise<CompetitorResearchRow> {
  const competitorName = input.competitorName.trim()
  if (!competitorName) throw new Error('Competitor name is required.')
  const result = await store
    .getSupabaseClient()
    .from('upwork_os_competitor_research')
    .insert({
      organization_id: organizationId,
      profile_id: input.profileId ?? null,
      competitor_name: competitorName,
      profile_url: input.profileUrl?.trim() || null,
      positioning: input.positioning?.trim() || null,
      services: textList(input.services),
      public_pricing: textList(input.publicPricing),
      portfolio_observations: input.portfolioObservations?.trim() || null,
      catalog_observations: input.catalogObservations?.trim() || null,
      evidence: input.evidence?.trim() || null,
      research_date: input.researchDate ?? new Date().toISOString(),
      created_by: repId,
    })
    .select('*')
    .single()
  if (result.error) throw new Error(result.error.message)
  return mapRow(result.data as Record<string, unknown>)
}
