import { createServiceSupabase } from '@/lib/supabase/service'

/**
 * AI Operations — the operation record, not a second usage authority.
 *
 * Two canonical sources, read side by side:
 *  - `operational_jobs`: what Relay was asked to do (queued / running / done /
 *    failed), who it belongs to, attempts and errors.
 *  - `ai_traces`: the model calls behind those operations — provider, model,
 *    tokens, latency, estimated cost and errors.
 *
 * Cost is never invented: `estimated_cost_usd` is labelled estimated, and a
 * missing trace reads as "no model call recorded", never as zero cost.
 */

export interface AiOperationJobRow {
  id: string
  jobKind: string
  state: string
  attempt: number
  maxAttempts: number
  repId: string | null
  repName: string | null
  lastError: string | null
  requestId: string | null
  createdAt: string
  lockedAt: string | null
  completedAt: string | null
  nextAttemptAt: string | null
}

export interface AiOperationTraceRow {
  id: string
  taskClass: string
  feature: string
  provider: string
  model: string
  latencyMs: number
  inputTokens: number
  outputTokens: number
  estimatedCostUsd: number
  fallback: boolean
  error: string | null
  callSite: string
  repId: string | null
  leadId: string | null
  createdAt: string
}

export interface AiOperationsData {
  jobs: AiOperationJobRow[]
  traces: AiOperationTraceRow[]
  /** Traces whose provider/model is known, so cost is a real sum. */
  tracesWithCost: number
  repNameById: Record<string, string>
}

const JOB_BATCH = 200
const TRACE_BATCH = 500

export async function loadAiOperations(orgId: string): Promise<AiOperationsData> {
  // Service client with an explicit organization filter — the same pattern the
  // admin health surface uses. RLS on these tables denies the app role.
  const client = createServiceSupabase()
  const [jobsRes, tracesRes, repsRes] = await Promise.all([
    client
      .from('operational_jobs')
      .select('id, job_kind, state, attempt, max_attempts, rep_id, last_error, request_id, created_at, locked_at, completed_at, next_attempt_at')
      .eq('organization_id', orgId)
      .order('updated_at', { ascending: false })
      .limit(JOB_BATCH),
    client
      .from('ai_traces')
      .select('id, task_class, feature, provider, model, latency_ms, input_tokens, output_tokens, estimated_cost_usd, fallback, error, call_site, rep_id, lead_id, created_at')
      .eq('organization_id', orgId)
      .order('created_at', { ascending: false })
      .limit(TRACE_BATCH),
    client.from('reps').select('id, name').eq('organization_id', orgId).limit(500),
  ])

  const repNameById: Record<string, string> = {}
  for (const row of (repsRes.data ?? []) as Array<{ id: string; name: string }>) {
    repNameById[row.id] = row.name
  }

  const jobs = ((jobsRes.data ?? []) as Array<Record<string, unknown>>).map((row) => ({
    id: String(row.id),
    jobKind: String(row.job_kind),
    state: String(row.state),
    attempt: Number(row.attempt ?? 0),
    maxAttempts: Number(row.max_attempts ?? 0),
    repId: (row.rep_id as string | null) ?? null,
    repName: row.rep_id ? repNameById[String(row.rep_id)] ?? null : null,
    lastError: (row.last_error as string | null) ?? null,
    requestId: (row.request_id as string | null) ?? null,
    createdAt: String(row.created_at),
    lockedAt: (row.locked_at as string | null) ?? null,
    completedAt: (row.completed_at as string | null) ?? null,
    nextAttemptAt: (row.next_attempt_at as string | null) ?? null,
  }))

  const traces = ((tracesRes.data ?? []) as Array<Record<string, unknown>>).map((row) => ({
    id: String(row.id),
    taskClass: String(row.task_class ?? 'unknown'),
    feature: String(row.feature ?? 'unknown'),
    provider: String(row.provider ?? 'unknown'),
    model: String(row.model ?? 'unknown'),
    latencyMs: Number(row.latency_ms ?? 0),
    inputTokens: Number(row.input_tokens ?? 0),
    outputTokens: Number(row.output_tokens ?? 0),
    estimatedCostUsd: Number(row.estimated_cost_usd ?? 0),
    fallback: Boolean(row.fallback ?? false),
    error: (row.error as string | null) ?? null,
    callSite: String(row.call_site ?? 'unknown'),
    repId: (row.rep_id as string | null) ?? null,
    leadId: (row.lead_id as string | null) ?? null,
    createdAt: String(row.created_at),
  }))

  return {
    jobs,
    traces,
    tracesWithCost: traces.filter((trace) => trace.estimatedCostUsd > 0).length,
    repNameById,
  }
}
