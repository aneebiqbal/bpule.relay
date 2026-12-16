import type { DbClient } from '@/lib/db/types'
/**
 * Business performance — the Reports commercial-intelligence workspace.
 *
 * Composition only: every figure comes from an existing authority and no
 * metric is derived twice. Revenue/contracts come from
 * `lib/revenue/service.ts` (`client_contracts`), applications from
 * `upwork_applications`, confirmed Connects from `upwork_os_connects_ledger`,
 * AI spend from `ai_traces`, progression from `action_events`, and dossier
 * conversion from `opportunity_dossiers`.
 *
 * Missing and estimated values stay `null` / labelled; they are never shown as
 * zero. A failed section degrades to `null`, never takes the page down.
 */
import { revenueSummary, type CommercialSummary, type RevenueSummaryFilter } from '@/lib/revenue/service'
import { MEETING_EVENT } from '@/lib/sales/meetings'

export interface TimeWindow {
  start: string
  end: string
}

export interface BusinessPerformanceWindow extends TimeWindow {
  days: number
}

export interface BusinessPerformanceScope {
  orgId: string
  /** null = whole organization; [] = nobody. */
  repIds: string[] | null
  profileId?: string | null
  source?: 'linkedin' | 'upwork' | 'other' | null
}

const ACTION_TYPES = [
  MEETING_EVENT,
  'MEETING_COMPLETED',
  'PROPOSAL_SENT',
  'NEGOTIATION_STARTED',
  'OPPORTUNITY_CREATED',
  'CLIENT_WON',
  'UPWORK_APPLICATION_SUBMITTED',
  'UPWORK_CLIENT_REPLIED',
  'UPWORK_INTERVIEW',
  'UPWORK_WON',
  'CONTRACT_INVOICED',
  'REVENUE_COLLECTED',
] as const

const CAP = 5000

function inWindow(value: string | null | undefined, window: TimeWindow): boolean {
  if (!value) return false
  const t = Date.parse(value)
  if (!Number.isFinite(t)) return false
  return t >= Date.parse(window.start) && t < Date.parse(window.end)
}

function num(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const n = typeof value === 'string' ? Number(value) : (value as number)
  return Number.isFinite(n) ? Math.round((n as number) * 100) / 100 : null
}

async function read<T>(query: PromiseLike<{ data?: unknown; error?: unknown }>): Promise<T[] | null> {
  try {
    const { data, error } = await query
    if (error) throw error
    return (data ?? []) as T[]
  } catch (err) {
    console.error('[business-performance] read failed', err instanceof Error ? err.message : err)
    return null
  }
}

interface ApplicationRow {
  id: string
  rep_id: string | null
  person_profile_id: string | null
  status: string | null
  submitted_at: string | null
  first_reply_at: string | null
  interview_at: string | null
  won_at: string | null
  connects_spent: number | null
  boost_connects: number | null
}

export interface FunnelMetric {
  count: number | null
  previous: number | null
}

export interface BusinessPerformance {
  window: BusinessPerformanceWindow
  previous: TimeWindow
  revenue: CommercialSummary | null
  previousRevenue: CommercialSummary | null
  goal: { amount: number | null; currency: string | null }
  /** Upwork application funnel. Connects on applications can be backfilled estimates. */
  applications: {
    submitted: FunnelMetric
    replies: FunnelMetric
    interviews: FunnelMetric
    won: FunnelMetric
    connectsOnApplications: number | null
    connectsConfirmed: number | null
  } | null
  /** Commercial events across channels (distinct leads per event type). */
  events: {
    qualifiedOpportunities: FunnelMetric
    meetingsBooked: FunnelMetric
    meetingsCompleted: FunnelMetric
    proposalsSent: FunnelMetric
    negotiations: FunnelMetric
    contractsWon: FunnelMetric
  }
  ai: {
    cost: number | null
    calls: number | null
    coverage: number | null
    basis: 'RECORDED_ESTIMATE' | 'PARTIAL_ESTIMATE' | 'MISSING'
  }
  dossiers: {
    total: number | null
    qualified: number | null
    converted: number | null
    conversionRate: number | null
  } | null
  byRep: Array<{ repId: string; repName: string | null; contractValue: number; invoicedValue: number; collectedValue: number; wonCount: number }>
}

function emptyFunnel(): BusinessPerformance['events'] {
  const metric = (): FunnelMetric => ({ count: null, previous: null })
  return {
    qualifiedOpportunities: metric(),
    meetingsBooked: metric(),
    meetingsCompleted: metric(),
    proposalsSent: metric(),
    negotiations: metric(),
    contractsWon: metric(),
  }
}

/** Counts of distinct leads for one action type in each window. */
function distinctLeads(rows: Array<{ lead_id?: string | null; action_type?: string | null; execution_status?: string | null; occurred_at?: string | null }>, type: string, window: TimeWindow): number {
  const leads = new Set<string>()
  for (const row of rows) {
    if (row.execution_status === 'failed') continue
    if (row.action_type !== type) continue
    if (!inWindow(String(row.occurred_at ?? ''), window)) continue
    if (row.lead_id) leads.add(row.lead_id)
  }
  return leads.size
}

export async function loadBusinessPerformance(
  client: DbClient,
  scope: BusinessPerformanceScope,
  window: BusinessPerformanceWindow,
): Promise<BusinessPerformance> {
  const prevStart = new Date(Date.parse(window.start) - (Date.parse(window.end) - Date.parse(window.start))).toISOString()
  const previous = { start: prevStart, end: window.start }
  const filter: RevenueSummaryFilter = {
    window,
    repIds: scope.repIds,
    profileId: scope.profileId ?? null,
    sourceBucket: scope.source ?? undefined,
  }
  const previousFilter: RevenueSummaryFilter = { ...filter, window: previous }

  const repFilter = (q: ReturnType<DbClient['from']>) => (scope.repIds ? q.in('rep_id', scope.repIds) : q)
  const scopedByRep = <T extends ReturnType<DbClient['from']>>(q: T, column: string): T | ReturnType<DbClient['from']> =>
    (scope.repIds ? q.in(column, scope.repIds) : q) as ReturnType<DbClient['from']>

  const aiQuery = scopedByRep(
    client.from('ai_traces').select('estimated_cost_usd').eq('organization_id', scope.orgId),
    'rep_id',
  )
    .gte('created_at', window.start)
    .lt('created_at', window.end)
    .limit(CAP)
  const eventQuery = (start: string, end: string) =>
    scopedByRep(
      client.from('action_events').select('lead_id, action_type, execution_status, occurred_at').eq('organization_id', scope.orgId),
      'actor_id',
    )
      .gte('occurred_at', start)
      .lt('occurred_at', end)
      .in('action_type', [...ACTION_TYPES])
      .limit(CAP)
  const ledgerQuery = scopedByRep(
    client.from('upwork_os_connects_ledger').select('connects, boost, recorded_at').eq('organization_id', scope.orgId).eq('source', 'confirmed'),
    'rep_id',
  )
    .gte('recorded_at', window.start)
    .lt('recorded_at', window.end)
    .limit(CAP)

  const [
    revenue,
    previousRevenue,
    orgRow,
    applicationRows,
    ledgerRows,
    aiRows,
    currentEvents,
    previousEvents,
    dossierRows,
    repRows,
  ] = await Promise.all([
    revenueSummary(client, scope.orgId, null, Date.now(), filter).catch(() => null),
    revenueSummary(client, scope.orgId, null, Date.now(), previousFilter).catch(() => null),
    Promise.resolve(client.from('organizations').select('settings').eq('id', scope.orgId).maybeSingle())
      .then((r) => r.data)
      .catch(() => null),
    read<ApplicationRow>(
      repFilter(
        client
          .from('upwork_applications')
          .select('id, rep_id, person_profile_id, status, submitted_at, first_reply_at, interview_at, won_at, connects_spent, boost_connects')
          .eq('organization_id', scope.orgId)
          .neq('status', 'archived')
          .limit(CAP),
      ),
    ),
    read<{ connects: number; boost: number; recorded_at: string }>(ledgerQuery),
    read<{ estimated_cost_usd: number | null }>(aiQuery),
    read<{ lead_id: string | null; action_type: string | null; execution_status: string | null; occurred_at: string | null }>(
      eventQuery(window.start, window.end),
    ),
    read<{ lead_id: string | null; action_type: string | null; execution_status: string | null; occurred_at: string | null }>(
      eventQuery(previous.start, previous.end),
    ),
    read<{ id: string; status: string | null; converted_lead_id: string | null; source: string | null; created_at: string | null }>(
      client
        .from('opportunity_dossiers')
        .select('id, status, converted_lead_id, source, created_at')
        .eq('organization_id', scope.orgId)
        .limit(CAP),
    ),
    read<{ id: string; name: string | null }>(
      scope.repIds
        ? client.from('reps').select('id, name').eq('organization_id', scope.orgId).in('id', scope.repIds).limit(200)
        : client.from('reps').select('id, name').eq('organization_id', scope.orgId).limit(200),
    ),
  ])

  // Applications: replies/interviews/won are counted when they occur in the
  // window, so a slow reply is attributed to the period it landed in.
  const appMetric = (pick: (row: ApplicationRow) => string | null): FunnelMetric => {
    if (!applicationRows) return { count: null, previous: null }
    return {
      count: applicationRows.filter((row: ApplicationRow) => inWindow(pick(row), window)).length,
      previous: applicationRows.filter((row: ApplicationRow) => inWindow(pick(row), previous)).length,
    }
  }

  const events = currentEvents && previousEvents
    ? {
        qualifiedOpportunities: {
          count: distinctLeads(currentEvents, 'OPPORTUNITY_CREATED', window),
          previous: distinctLeads(previousEvents, 'OPPORTUNITY_CREATED', previous),
        },
        meetingsBooked: {
          count: distinctLeads(currentEvents, MEETING_EVENT, window),
          previous: distinctLeads(previousEvents, MEETING_EVENT, previous),
        },
        meetingsCompleted: {
          count: distinctLeads(currentEvents, 'MEETING_COMPLETED', window),
          previous: distinctLeads(previousEvents, 'MEETING_COMPLETED', previous),
        },
        proposalsSent: {
          count: distinctLeads(currentEvents, 'PROPOSAL_SENT', window),
          previous: distinctLeads(previousEvents, 'PROPOSAL_SENT', previous),
        },
        negotiations: {
          count: distinctLeads(currentEvents, 'NEGOTIATION_STARTED', window),
          previous: distinctLeads(previousEvents, 'NEGOTIATION_STARTED', previous),
        },
        contractsWon: {
          count: distinctLeads(currentEvents, 'CLIENT_WON', window),
          previous: distinctLeads(previousEvents, 'CLIENT_WON', previous),
        },
      }
    : emptyFunnel()

  const aiCost = aiRows
    ? aiRows.reduce((sum: number, row: { estimated_cost_usd: number | null }) => sum + (num(row.estimated_cost_usd) ?? 0), 0)
    : null
  const aiCalls = aiRows ? aiRows.length : null
  const aiWithCost = aiRows
    ? aiRows.filter((row: { estimated_cost_usd: number | null }) => num(row.estimated_cost_usd) !== null).length
    : 0
  const coverage = aiCalls && aiCalls > 0 ? aiWithCost / aiCalls : null
  const aiBasis: BusinessPerformance['ai']['basis'] =
    aiCalls === null || aiCalls === 0 || !coverage
      ? 'MISSING'
      : coverage < 0.95
        ? 'PARTIAL_ESTIMATE'
        : 'RECORDED_ESTIMATE'

  const confirmed = ledgerRows
    ? ledgerRows.reduce(
        (sum: number, row: { connects: number; boost: number }) => sum + (Number(row.connects) || 0) + (Number(row.boost) || 0),
        0,
      )
    : null
  const connectsOnApplications = applicationRows
    ? applicationRows
        .filter((row: ApplicationRow) => inWindow(row.submitted_at, window))
        .reduce((sum: number, row: ApplicationRow) => sum + (Number(row.connects_spent) || 0), 0)
    : null

  const settings = (orgRow?.settings ?? {}) as Record<string, unknown>
  const goalAmount = num(settings.revenueGoalAmount)
  const goalCurrency = typeof settings.revenueGoalCurrency === 'string' && settings.revenueGoalCurrency ? settings.revenueGoalCurrency : null

  const repNames = new Map(
    (repRows ?? []).map((row: { id: string; name: string | null }) => [row.id, row.name ?? null]),
  )
  const byRep = (revenue?.byRep ?? []).map((row) => ({
    repId: row.repId,
    repName: repNames.get(row.repId) ?? null,
    contractValue: row.contractValue,
    invoicedValue: row.invoicedValue,
    collectedValue: row.collectedValue,
    wonCount: row.wonCount,
  }))

  type DossierRow = { id: string; status: string | null; converted_lead_id: string | null; source: string | null; created_at: string | null }
  const dossiersInWindow = dossierRows
    ? dossierRows.filter((row: DossierRow) => inWindow(row.created_at, window))
    : null
  const dossiers = dossiersInWindow
    ? {
        total: dossiersInWindow.length,
        qualified: dossiersInWindow.filter((row: DossierRow) => row.status === 'QUALIFIED').length,
        converted: dossiersInWindow.filter((row: DossierRow) => row.converted_lead_id).length,
        conversionRate: null as number | null,
      }
    : null
  if (dossiers) {
    dossiers.conversionRate = dossiers.total > 0 ? Math.round((dossiers.converted / dossiers.total) * 100) / 100 : null
  }

  return {
    window,
    previous,
    revenue,
    previousRevenue,
    goal: { amount: goalAmount, currency: goalCurrency },
    applications: applicationRows
      ? {
          submitted: appMetric((row) => row.submitted_at),
          replies: appMetric((row) => row.first_reply_at),
          interviews: appMetric((row) => row.interview_at),
          won: appMetric((row) => row.won_at),
          connectsOnApplications,
          connectsConfirmed: confirmed,
        }
      : null,
    events,
    ai: { cost: aiCost === null ? null : Math.round(aiCost * 100) / 100, calls: aiCalls, coverage, basis: aiBasis },
    dossiers,
    byRep,
  }
}
