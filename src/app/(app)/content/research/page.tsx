import { redirect } from 'next/navigation'
import { getAuthContext } from '@/lib/auth/organization'
import { createServerSupabase } from '@/lib/supabase/server'
import { OpsChip, OpsPanel, OpsPanelHeader, OpsStatStrip, type OpsTone } from '@/components/ops/kit'

export const dynamic = 'force-dynamic'

type RunStatus = 'running' | 'succeeded' | 'failed' | 'cancelled'

const STATUS_META: Record<RunStatus, { label: string; tone: OpsTone }> = {
  running: { label: 'Running', tone: 'cobalt' },
  succeeded: { label: 'Succeeded', tone: 'success' },
  failed: { label: 'Failed', tone: 'danger' },
  cancelled: { label: 'Cancelled', tone: 'warning' },
}

interface ResearchRunRow {
  id: string
  persona_id: string | null
  profession: string
  query: string
  status: string
  sources: unknown
  findings: unknown
  error: string | null
  created_at: string
  updated_at: string
  completed_at: string | null
  subject_type: string | null
  ai_calls: number | null
}

/** Findings live in the run row as a bounded JSON array (see SupabaseResearchStore). */
function arrayLength(value: unknown): number {
  return Array.isArray(value) ? value.length : 0
}

/** Bounded summary: never render the raw JSON payload. */
function findingTitles(findings: unknown): string[] {
  if (!Array.isArray(findings)) return []
  return findings
    .map((finding) =>
      finding && typeof finding === 'object' && typeof (finding as { title?: unknown }).title === 'string'
        ? ((finding as { title: string }).title.trim())
        : '',
    )
    .filter(Boolean)
    .slice(0, 3)
}

/**
 * Content → Research. Read-only record of every durable research run in the
 * organization. The only writer is the research worker; this surface never
 * starts or mutates a run.
 */
export default async function ContentResearchPage() {
  const auth = await getAuthContext()
  if (!auth) redirect('/login')

  const client = await createServerSupabase()

  let rows: ResearchRunRow[] = []
  let loadError = false
  try {
    const { data, error } = await client
      .from('content_research_runs')
      .select(
        'id, persona_id, profession, query, status, sources, findings, error, created_at, updated_at, completed_at, subject_type, ai_calls',
      )
      .eq('organization_id', auth.orgId)
      .order('created_at', { ascending: false })
      .limit(100)
    if (error) throw error
    rows = (data ?? []) as ResearchRunRow[]
  } catch (err) {
    console.error('[content/research] failed:', err instanceof Error ? err.message : String(err))
    loadError = true
  }

  const personaNames = await listPersonaNames(client, rows.map((row) => row.persona_id).filter((id): id is string => Boolean(id)))

  const totalFindings = rows.reduce((sum, row) => sum + arrayLength(row.findings), 0)
  const succeeded = rows.filter((row) => row.status === 'succeeded').length
  const aiCalls = rows.reduce((sum, row) => sum + (Number.isFinite(row.ai_calls) ? Number(row.ai_calls) : 0), 0)

  return (
    <div className="space-y-5">
      <OpsPanelHeader
        eyebrow="Studio"
        title="Research"
        hint="Every durable research run in this organization, newest first. Read-only."
      />

      <OpsStatStrip
        label="Research activity"
        items={[
          { key: 'runs', label: 'Runs', value: rows.length },
          { key: 'succeeded', label: 'Succeeded', value: succeeded, tone: 'success' },
          { key: 'findings', label: 'Verified findings', value: totalFindings, tone: 'cobalt' },
          { key: 'calls', label: 'AI calls', value: aiCalls },
        ]}
      />

      <OpsPanel>
        {loadError ? (
          <p role="alert" className="rounded-xl bg-ops-danger/10 px-4 py-3 text-[13px] text-ops-danger ring-1 ring-ops-danger/20">
            Research runs could not be loaded. Refresh to try again.
          </p>
        ) : rows.length === 0 ? (
          <p className="py-6 text-center text-[13px] text-ops-graphite">
            No research runs recorded yet. Studio generates research when a brief is created.
          </p>
        ) : (
          <>
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-left text-[13px]">
                <caption className="sr-only">Research runs</caption>
                <thead className="text-[11px] uppercase tracking-[0.06em] text-ops-stone">
                  <tr>
                    <th scope="col" className="px-3 py-2 font-medium">Query</th>
                    <th scope="col" className="px-3 py-2 font-medium">Scope</th>
                    <th scope="col" className="px-3 py-2 font-medium">Status</th>
                    <th scope="col" className="px-3 py-2 font-medium">Findings</th>
                    <th scope="col" className="px-3 py-2 font-medium">Started</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => {
                    const status = STATUS_META[row.status as RunStatus] ?? STATUS_META.running
                    const titles = findingTitles(row.findings)
                    return (
                      <tr key={row.id} className="border-t border-ops-line/70 align-top">
                        <td className="max-w-[420px] px-3 py-2.5">
                          <p className="line-clamp-2 font-medium text-ops-ink" title={row.query}>
                            {row.query}
                          </p>
                          <p className="mt-0.5 text-[11px] text-ops-stone">
                            {row.profession}
                            {titles.length > 0 ? ` · ${titles.join(' | ')}` : ''}
                          </p>
                          {row.error && (
                            <p className="mt-1 line-clamp-2 text-[12px] text-ops-danger">{row.error}</p>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-ops-graphite">
                          {row.persona_id ? personaNames.get(row.persona_id) ?? 'Persona' : 'Subject scope'}
                        </td>
                        <td className="px-3 py-2.5">
                          <OpsChip tone={status.tone}>{status.label}</OpsChip>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 tabular-nums text-ops-graphite">
                          {arrayLength(row.findings)} finding{arrayLength(row.findings) === 1 ? '' : 's'}
                          <span className="block text-[11px] text-ops-stone">
                            {arrayLength(row.sources)} source{arrayLength(row.sources) === 1 ? '' : 's'}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 tabular-nums text-ops-graphite">
                          {formatWhen(row.created_at)}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>

            <ul className="space-y-2 md:hidden">
              {rows.map((row) => {
                const status = STATUS_META[row.status as RunStatus] ?? STATUS_META.running
                const titles = findingTitles(row.findings)
                return (
                  <li key={row.id} className="rounded-xl bg-ops-surface-2 px-3 py-3 ring-1 ring-ops-line/70">
                    <div className="flex items-start justify-between gap-3">
                      <p className="min-w-0 line-clamp-2 text-[13px] font-medium text-ops-ink">{row.query}</p>
                      <OpsChip tone={status.tone}>{status.label}</OpsChip>
                    </div>
                    <p className="mt-1 text-[11px] text-ops-stone">
                      {row.profession} · {row.persona_id ? personaNames.get(row.persona_id) ?? 'Persona' : 'Subject scope'}
                    </p>
                    {titles.length > 0 && (
                      <p className="mt-1 line-clamp-2 text-[12px] text-ops-graphite">{titles.join(' | ')}</p>
                    )}
                    {row.error && <p className="mt-1 line-clamp-2 text-[12px] text-ops-danger">{row.error}</p>}
                    <p className="mt-2 text-[11px] tabular-nums text-ops-stone">
                      {arrayLength(row.findings)} findings · {formatWhen(row.created_at)}
                    </p>
                  </li>
                )
              })}
            </ul>
          </>
        )}
      </OpsPanel>
    </div>
  )
}

async function listPersonaNames(
  client: Awaited<ReturnType<typeof createServerSupabase>>,
  personaIds: string[],
): Promise<Map<string, string>> {
  const unique = [...new Set(personaIds)].filter(Boolean)
  if (unique.length === 0) return new Map()
  const { data, error } = await client.from('content_personas').select('id, display_name').in('id', unique)
  if (error) {
    console.warn('[content/research] persona lookup failed:', error.message)
    return new Map()
  }
  return new Map((data ?? []).map((row) => [row.id as string, row.display_name as string]))
}

function formatWhen(iso: string | null): string {
  if (!iso) return '—'
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return '—'
  return new Date(ms).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}
