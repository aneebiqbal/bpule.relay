import type { DbClient } from '@/lib/db/types'
import type { ResearchRun, ResearchStore } from './run'

interface ResearchRunRow {
  id: string
  organization_id: string
  persona_id: string
  profession: string
  query: string
  status: ResearchRun['status']
  stages: ResearchRun['stages']
  sources: ResearchRun['sources']
  findings: ResearchRun['findings']
  error: string | null
  cancel_requested: boolean
  created_at: string
  updated_at: string
  completed_at: string | null
}

/**
 * Durable `ResearchStore` backed by `content_research_runs`.
 *
 * The executor treats the store as an append-only log; here every append is an
 * idempotent upsert keyed by the executor's run id, so a crashed worker can be
 * retried without losing or duplicating progress. The worker is the only
 * writer (service role); the read path is org-scoped for the Studio surface.
 */
export class SupabaseResearchStore implements ResearchStore {
  constructor(private readonly client: DbClient) {}

  async append(organizationId: string, run: ResearchRun): Promise<void> {
    // A cancel requested through the API must reach a run executing in another
    // process; the flag is durable, so honour it on the next stage transition.
    const { data: current } = await this.client
      .from('content_research_runs')
      .select('cancel_requested')
      .eq('id', run.id)
      .maybeSingle()
    if (current?.cancel_requested) run.cancelRequested = true

    const { error } = await this.client
      .from('content_research_runs')
      .upsert(
        {
          id: run.id,
          organization_id: organizationId,
          persona_id: run.personaId,
          profession: run.profession,
          query: run.query,
          status: run.status,
          stages: run.stages,
          sources: run.sources,
          findings: run.findings,
          error: run.error,
          cancel_requested: run.cancelRequested,
          updated_at: new Date().toISOString(),
          completed_at: run.completedAt,
        },
        { onConflict: 'id' },
      )
    if (error) throw new Error(error.message)
  }

  async list(organizationId: string): Promise<ResearchRun[]> {
    const { data, error } = await this.client
      .from('content_research_runs')
      .select('*')
      .eq('organization_id', organizationId)
    if (error) throw new Error(error.message)
    return (data as ResearchRunRow[]).map((row) => ({
      id: row.id,
      organizationId: row.organization_id,
      personaId: row.persona_id,
      profession: row.profession,
      query: row.query,
      status: row.status,
      stages: row.stages,
      sources: row.sources,
      findings: row.findings,
      error: row.error,
      cancelRequested: row.cancel_requested,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      completedAt: row.completed_at,
    }))
  }
}
