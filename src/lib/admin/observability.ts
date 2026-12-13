/**
 * Observability Engine — production health, integrity, and drift detection.
 *
 * Answers: "Is the system healthy? Are there duplicates, gaps, or drift?"
 */


function getClient() {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { createServiceSupabase } = require('@/lib/supabase/service')
  return createServiceSupabase()
}


export interface ObservabilityReport {
  generatedAt: string
  integrity: IntegrityReport
  drift: DriftReport
  fallbacks: FallbackReport
  lifecycle: LifecycleReport
}

export interface IntegrityReport {
  duplicateLedgerEvents: DuplicateLedgerEvent[]
  missingLedgerEvents: MissingLedgerEvent[]
  orphanedMessages: number
  orphanedConversationStates: number
}

export interface DuplicateLedgerEvent {
  organizationId: string
  actionType: string
  leadId: string | null
  jobId: string | null
  count: number
  ids: string[]
}

export interface MissingLedgerEvent {
  description: string
  leadId: string
  expectedAction: string
}

export interface DriftReport {
  scoreChanges: ScoreChange[]
  lifecycleInconsistencies: LifecycleInconsistency[]
}

export interface ScoreChange {
  leadId: string
  company: string
  previousScore: number
  currentScore: number
  delta: number
}

export interface LifecycleInconsistency {
  leadId: string
  company: string
  status: string
  lifecycleState: string
  issue: string
}

export interface FallbackReport {
  totalExtractions: number
  fallbackExtractions: number
  fallbackRate: number
  avgExtractionMs: number
}

export interface LifecycleReport {
  totalActive: number
  staleCount: number
  coldCount: number
  frozenCount: number
  byStage: Record<string, number>
}


export async function checkIntegrity(orgId: string, client = getClient()): Promise<IntegrityReport> {

  // Duplicate ledger events (same action on same lead within 5 minutes)
  const { data: dupes } = await client.rpc('check_duplicate_ledger_events', {
    p_org_id: orgId,
    p_window_minutes: 5,
  }).catch(() => ({ data: null }))

  // Orphans are rows whose lead_id has no matching lead. Counted by paginating
  // the candidate rows against the org's lead ids, not by counting every row.
  const { data: leadRows } = await client
    .from('leads')
    .select('id')
    .eq('organization_id', orgId)
    .limit(20000)
  const leadIds = new Set((leadRows ?? []).map((r: { id: string }) => r.id))

  const countOrphans = async (table: 'messages' | 'conversation_states'): Promise<number> => {
    let orphan = 0
    let from = 0
    for (;;) {
      const { data: batch } = await client
        .from(table)
        .select('lead_id')
        .eq('organization_id', orgId)
        .not('lead_id', 'is', null)
        .range(from, from + 999)
      if (!batch || batch.length === 0) break
      for (const row of batch) {
        if (row.lead_id && !leadIds.has(row.lead_id)) orphan++
      }
      if (batch.length < 1000) break
      from += 1000
    }
    return orphan
  }

  const [orphanedMessages, orphanedConvStates] = await Promise.all([
    countOrphans('messages'),
    countOrphans('conversation_states'),
  ])

  // Leads that should have ledger events but don't
  const { data: contactedLeads } = await client
    .from('leads')
    .select('id, status')
    .eq('organization_id', orgId)
    .in('status', ['contacted', 'followed_up'])
    .limit(100)

  const missingEvents: MissingLedgerEvent[] = []
  if (contactedLeads) {
    for (const lead of contactedLeads) {
      const { data: events } = await client
        .from('action_events')
        .select('id')
        .eq('organization_id', orgId)
        .eq('lead_id', lead.id)
        .in('action_type', ['CONNECTION_SENT', 'DM_SENT', 'FOLLOWUP_SENT'])
        .limit(1)
      if (!events || events.length === 0) {
        missingEvents.push({
          description: `Lead status "${lead.status}" but no outbound send event`,
          leadId: lead.id,
          expectedAction: 'CONNECTION_SENT or DM_SENT',
        })
      }
    }
  }

  return {
    duplicateLedgerEvents: (dupes as DuplicateLedgerEvent[]) || [],
    missingLedgerEvents: missingEvents,
    orphanedMessages,
    orphanedConversationStates: orphanedConvStates,
  }
}


export async function getFallbackStats(orgId: string, client = getClient()): Promise<FallbackReport> {

  const { data: runs } = await client
    .from('extraction_runs')
    .select('fallback_used, latency_ms')
    .eq('organization_id', orgId)
    .gte('created_at', new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString())
    .limit(1000)

  if (!runs || runs.length === 0) {
    return { totalExtractions: 0, fallbackExtractions: 0, fallbackRate: 0, avgExtractionMs: 0 }
  }

  const fallbackRuns = runs.filter((r: Record<string, unknown>) => r.fallback_used)
  const totalLatency = runs.reduce((sum: number, r: Record<string, unknown>) => sum + ((r.latency_ms as number) || 0), 0)

  return {
    totalExtractions: runs.length,
    fallbackExtractions: fallbackRuns.length,
    fallbackRate: Math.round((fallbackRuns.length / runs.length) * 100),
    avgExtractionMs: Math.round(totalLatency / runs.length),
  }
}


export interface ExtractionTelemetry {
  windowDays: number
  totalRuns: number
  /** Runs carrying exactly one durable ai_traces row. */
  tracedRuns: number
  /** Runs with no trace — the gap the extraction writer exists to close. */
  untracedRuns: number
  cacheHits: number
  failures: number
  fallbackRuns: number
  /** Traces whose usage came from the provider (tokens reported). */
  providerReportedUsage: number
  /** Traces with no provider usage; cost is an estimate, never a bill. */
  estimatedUsage: number
  totalCostUsd: number
}

/**
 * Extraction-run coverage against the durable trace authority.
 *
 * Answers "does every extraction run have a trace, and is its usage real?".
 * Fail-soft: an unavailable table yields zeros, never a thrown page.
 */
export async function getExtractionTelemetry(
  orgId: string,
  days: number = 7,
  client = getClient(),
): Promise<ExtractionTelemetry> {
  const empty: ExtractionTelemetry = {
    windowDays: days,
    totalRuns: 0,
    tracedRuns: 0,
    untracedRuns: 0,
    cacheHits: 0,
    failures: 0,
    fallbackRuns: 0,
    providerReportedUsage: 0,
    estimatedUsage: 0,
    totalCostUsd: 0,
  }
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString()

  type RunRow = {
    id: string
    rep_id: string | null
    success: boolean | null
    model: string | null
    cost_usd: number | string | null
    created_at: string
  }
  type TraceRow = {
    call_site: string | null
    rep_id: string | null
    created_at: string
    input_tokens: number | null
    output_tokens: number | null
    estimated_cost_usd: number | string | null
    cache_hit: boolean | null
  }

  let runs: RunRow[] = []
  let traces: TraceRow[] = []
  try {
    const [runRes, traceRes] = await Promise.all([
      client
        .from('extraction_runs')
        .select('id, rep_id, success, model, cost_usd, created_at')
        .eq('organization_id', orgId)
        .gte('created_at', since)
        .limit(1000),
      client
        .from('ai_traces')
        .select('call_site, rep_id, created_at, input_tokens, output_tokens, estimated_cost_usd, cache_hit')
        .eq('organization_id', orgId)
        .gte('created_at', since)
        .limit(1000),
    ])
    if (runRes.error || traceRes.error) return empty
    runs = (runRes.data ?? []) as RunRow[]
    traces = (traceRes.data ?? []) as TraceRow[]
  } catch {
    return empty
  }

  // A run is traced when it carries its own marker row OR the AI runtime already
  // recorded the provider call. Both are the durable trace authority; counting
  // only markers would report a runtime-traced run as untraced.
  const markerByRun = new Map<string, TraceRow>()
  const runtimeByRep = new Map<string, Array<{ ts: number; tokens: number; cost: number }>>()
  for (const row of traces) {
    const runId = (row.call_site ?? '').replace(/^extraction_run:/, '')
    if (runId) {
      markerByRun.set(runId, row)
      continue
    }
    if (!row.rep_id) continue
    const ts = Date.parse(row.created_at)
    if (Number.isNaN(ts)) continue
    const list = runtimeByRep.get(row.rep_id) ?? []
    list.push({
      ts,
      tokens: Number(row.input_tokens ?? 0) + Number(row.output_tokens ?? 0),
      cost: Number(row.estimated_cost_usd ?? 0),
    })
    runtimeByRep.set(row.rep_id, list)
  }

  let cacheHits = 0
  let failures = 0
  let fallbackRuns = 0
  for (const run of runs) {
    if (run.success === false) failures++
    if (run.model === 'cache') cacheHits++
    if (run.model === 'demo' || run.model === 'fallback') fallbackRuns++
  }

  // shortcut: 60s same-rep correlation between an extraction run and a runtime
  // trace; upgrade when the extraction path can pass the runtime requestId.
  const CORRELATE_MS = 60_000
  let traced = 0
  let providerReported = 0
  let estimated = 0
  let cost = 0
  for (const run of runs) {
    const marker = markerByRun.get(run.id)
    let tokens = Number(marker?.input_tokens ?? 0) + Number(marker?.output_tokens ?? 0)
    let runCost = Number(marker?.estimated_cost_usd ?? 0)
    let matched = Boolean(marker)

    if (!matched) {
      const runTs = Date.parse(run.created_at)
      const candidates = runtimeByRep.get(run.rep_id ?? '') ?? []
      let bestDelta = Infinity
      let nearest: { tokens: number; cost: number } | null = null
      for (const candidate of candidates) {
        const delta = Math.abs(candidate.ts - runTs)
        if (delta <= CORRELATE_MS && delta < bestDelta) {
          bestDelta = delta
          nearest = candidate
        }
      }
      if (nearest) {
        matched = true
        tokens = nearest.tokens
        runCost = nearest.cost
      }
    }

    if (matched) {
      traced++
      if (tokens > 0) providerReported++
      else estimated++
      cost += runCost
    } else {
      // No trace at all: the run's own cost is the only known figure.
      cost += Number(run.cost_usd ?? 0)
    }
  }

  return {
    windowDays: days,
    totalRuns: runs.length,
    tracedRuns: traced,
    untracedRuns: Math.max(0, runs.length - traced),
    cacheHits,
    failures,
    fallbackRuns,
    providerReportedUsage: providerReported,
    estimatedUsage: estimated,
    totalCostUsd: Math.round(cost * 10000) / 10000,
  }
}

export async function getLifecycleDistribution(orgId: string, client = getClient()): Promise<LifecycleReport> {

  const { data: leads } = await client
    .from('leads')
    .select('id, status, created_at, archived')
    .eq('organization_id', orgId)
    .eq('archived', false)
    .limit(1000)

  if (!leads) return { totalActive: 0, staleCount: 0, coldCount: 0, frozenCount: 0, byStage: {} }

  const now = Date.now()
  let stale = 0, cold = 0, frozen = 0
  const byStage: Record<string, number> = {}

  for (const lead of leads) {
    const daysSinceCreated = Math.floor((now - new Date(lead.created_at).getTime()) / (1000 * 60 * 60 * 24))
    const stage = lead.status || 'new'
    byStage[stage] = (byStage[stage] || 0) + 1

    if (lead.status === 'new' && daysSinceCreated >= 14) stale++
    else if (lead.status === 'contacted' && daysSinceCreated >= 21) cold++
    else if (lead.status === 'followed_up' && daysSinceCreated >= 30) frozen++
  }

  return {
    totalActive: leads.length,
    staleCount: stale,
    coldCount: cold,
    frozenCount: frozen,
    byStage,
  }
}


export async function generateObservabilityReport(orgId: string, client = getClient()): Promise<ObservabilityReport> {
  const [integrity, fallbacks, lifecycle] = await Promise.all([
    checkIntegrity(orgId, client),
    getFallbackStats(orgId, client),
    getLifecycleDistribution(orgId, client),
  ])

  return {
    generatedAt: new Date().toISOString(),
    integrity,
    drift: { scoreChanges: [], lifecycleInconsistencies: [] },
    fallbacks,
    lifecycle,
  }
}
