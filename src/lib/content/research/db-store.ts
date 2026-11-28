import type { DbClient } from '@/lib/db/types'
import type { ResearchRun, ResearchStore } from './run'

/**
 * PostgreSQL-backed `ResearchStore`.
 *
 * The driver's `upsert` does not emit `ON CONFLICT`, so this writes with
 * update-then-insert. A run row is always written by the same organization
 * that created it, and RLS scopes every read.
 */
export function createDbResearchStore(client: DbClient): ResearchStore {
  return {
    async append(_organizationId: string, run: ResearchRun): Promise<void> {
      const payload = {
        id: run.id,
        organization_id: run.organizationId,
        persona_id: run.personaId,
        profession: run.profession,
        query: run.query,
        status: run.status,
        stages: run.stages,
        sources: run.sources,
        findings: run.findings,
        error: run.error,
        cancel_requested: run.cancelRequested,
        updated_at: run.updatedAt,
        completed_at: run.completedAt,
      }

      const { data, error } = await client
        .from('content_research_runs')
        .update(payload)
        .eq('id', run.id)
        .select('id')
      if (error) throw error
      if ((data ?? []).length > 0) return

      const { error: insertError } = await client.from('content_research_runs').insert(payload)
      if (insertError) throw insertError
    },

    async list(organizationId: string): Promise<ResearchRun[]> {
      const { data, error } = await client
        .from('content_research_runs')
        .select('*')
        .eq('organization_id', organizationId)
        .order('created_at', { ascending: false })
        .limit(100)
      if (error) throw error
      return (data ?? []).map((row) => ({
        id: row.id as string,
        organizationId: row.organization_id as string,
        personaId: row.persona_id as string,
        profession: row.profession as string,
        query: row.query as string,
        status: row.status as ResearchRun['status'],
        stages: row.stages as ResearchRun['stages'],
        sources: row.sources as ResearchRun['sources'],
        findings: row.findings as ResearchRun['findings'],
        error: (row.error as string) ?? null,
        cancelRequested: Boolean(row.cancel_requested),
        createdAt: row.created_at as string,
        updatedAt: row.updated_at as string,
        completedAt: (row.completed_at as string) ?? null,
      }))
    },
  }
}
