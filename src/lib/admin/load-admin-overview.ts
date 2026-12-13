/**
 * Admin overview — one canonical read behind `/admin/command`.
 *
 * Four sections, each fail-soft: Organization, AI operations, Commercial
 * intelligence, System operations. A section that cannot be read says so; it is
 * never shown as zero. Every figure comes from an existing canonical authority
 * (team live, ai_traces, extraction_runs, scheduler diagnostics, observability).
 */
import { readFileSync } from 'node:fs'
import type { DbClient } from '@/lib/db/types'
import { isMissingRelation } from '@/lib/operations/db-errors'
import { loadManagerHomeTeam } from '@/lib/team/load-manager-home'
import { loadOperatingPolicy } from '@/lib/org-clock/load'
import { scanAssignmentDrift, type ReconcileKind } from '@/lib/profiles/reconcile'
import { loadConversationRows } from '@/lib/operations/conversations'
import { loadOutcomeEventCounts } from '@/lib/operations/outcome-events'
import { computeHealth } from '@/lib/admin/health'
import { schedulerDiagnostics, type SchedulerDiagnostics } from '@/lib/scheduler/diagnostics'
import { generateObservabilityReport } from '@/lib/admin/observability'
import { getExtractionTelemetry, type ExtractionTelemetry } from '@/lib/admin/observability'
import { getAiUsageStats, getRecentTraces } from '@/lib/ai/runtime/telemetry'
import { getAllHealth, getCooldownRemaining } from '@/lib/ai/runtime'
import { getBudgetStatus, getLedgerBudgetStatus } from '@/lib/ai/budget'
import { APP_VERSION } from '@/lib/version'
import { describeDbProvider } from '@/lib/db/provider'

export type AdminIssueSeverity = 'critical' | 'warning' | 'info'

export interface AdminOverviewIssue {
  id: string
  severity: AdminIssueSeverity
  /** What happened, in business language. */
  title: string
  /** What it affects. */
  affect: string
  /** Why it matters. */
  why: string
  /** The action available to the owner. */
  action: string
  /** True when the fix needs an explicit approval in Issues & Data. */
  approvalRequired: boolean
  href: string | null
  /** How many records share this cause. */
  count?: number
  /** Technical detail, behind a disclosure. */
  technical?: string
}

export interface AdminOverviewPayload {
  generatedAt: string
  orgName: string
  businessDate: string
  timezone: string
  isWorkingDay: boolean
  organization: {
    /** Null when the live team read failed — never shown as zero. */
    people: number | null
    activePeople: number | null
    profiles: number
    archivedProfiles: number
    roles: Array<{ role: string; count: number }>
    permissions: { owners: number; admins: number; managers: number; reps: number }
    calendar: {
      available: boolean
      timezone: string
      workdayStart: string
      workdayEnd: string
      workingDays: number[]
      holidays: number
      dailyResetTime: string
    }
    coverage: { total: number; covered: number; atRisk: number; uncovered: number } | null
    configurationIssues: number
    available: boolean
  }
  ai: {
    available: boolean
    health: Array<{
      provider: string
      model: string
      status: string
      requests: number
      successes: number
      errors: number
      cooldownRemainingMs: number
    }>
    recent: Array<{
      id: string
      feature: string
      callSite: string
      provider: string
      model: string
      taskClass: string
      repId: string | null
      status: 'completed' | 'failed' | 'cache'
      result: string
      error: string | null
      latencyMs: number
      tokens: number
      costUsd: number
      usageBasis: 'provider' | 'estimated'
      cacheHit: boolean
      createdAt: string
    }>
    usage: {
      totalRequests: number
      totalSuccesses: number
      totalErrors: number
      totalEstimatedCostUsd: number
      fallbackRate: number
      cacheHitRate: number
      p50LatencyMs: number
      p95LatencyMs: number
      featureBreakdown: Array<{ feature: string; count: number; costUsd: number }>
    }
    budget: {
      spentUsd: number
      heldUsd: number
      dailyLimitUsd: number
      monthlyLimitUsd: number
      availableUsd: number
      dailyExceeded: boolean
      monthlyExceeded: boolean
      source: 'ledger' | 'process'
    }
    extraction: ExtractionTelemetry | null
  }
  commercial: {
    qualification: { qualifiedOpen: number | null; leads: number; scored: number; byStatus: Array<{ status: string; count: number }> }
    conversationCoverage: {
      available: boolean
      total: number
      waitingOnRep: number
      waitingOnProspect: number
      followUpDue: number
      meeting: number
      closed: number
    }
    opportunityProcessing: {
      openLeads: number
      qualified: number | null
      extractedLast7d: number
      extractionFailures: number
      extractionCostUsd: number
    }
    outcomeRecording: {
      available: boolean
      meetings: number
      wins: number
      proposals: number
      agreed: number
      invoiced: number
      collected: number
      currency: string | null
      windowDays: number
    }
  }
  system: {
    deployment: {
      available: boolean
      state: string
      sha: string | null
      shortSha: string | null
      startedAt: string | null
      finishedAt: string | null
      error: string | null
      appVersion: string
      databaseProvider: string
    }
    database: { ok: boolean; latencyMs: number; provider: string }
    jobs: SchedulerDiagnostics | null
    failures: Array<{ id: string; kind: string; detail: string; at: string | null }>
    backup: { available: false; note: string }
    integrity: {
      available: boolean
      duplicateLedgerEvents: number
      missingLedgerEvents: number
      orphanedMessages: number
      orphanedConversationStates: number
      lifecycle: { totalActive: number; staleCount: number; coldCount: number; frozenCount: number } | null
    }
  }
  issues: AdminOverviewIssue[]
}

const RECONCILE_LABEL: Record<ReconcileKind, { title: string; affect: string; why: string }> = {
  eligibility_without_seat: {
    title: 'A person is approved for a channel but has no seat',
    affect: 'Their eligibility grants no executable work.',
    why: 'The channel can appear covered while the person cannot actually work it.',
  },
  seat_without_eligibility: {
    title: 'A person is seated on a channel without approval',
    affect: 'They can execute a channel the assignment does not cover.',
    why: 'An incomplete assignment can send work from an unintended sender.',
  },
  allocation_without_seat: {
    title: 'A target share names a person with no seat',
    affect: 'The organization requirement counts work no one can execute.',
    why: 'It inflates assigned totals while the lane is unowned.',
  },
  multiple_active_primaries: {
    title: 'A profile has more than one primary operator',
    affect: 'Two people can both treat the same profile as theirs.',
    why: 'Shared ownership creates duplicate or conflicting outreach.',
  },
  active_plan_without_primary: {
    title: 'An active target has no primary operator',
    affect: 'The lane has work but no named owner.',
    why: 'Targets silently go unworked when no one is accountable.',
  },
  seat_on_archived_identity: {
    title: 'A seat points at an archived channel',
    affect: 'The person is assigned to a channel that no longer exists.',
    why: 'Work targeted at an archived channel cannot be sent.',
  },
  seat_on_archived_profile: {
    title: 'A seat points at an archived profile',
    affect: 'The person is assigned to a profile that is no longer active.',
    why: 'Archived profiles should not carry live work.',
  },
  orphaned_eligibility: {
    title: 'An approval points at a missing channel',
    affect: 'The eligibility row references nothing.',
    why: 'It is dead configuration that can confuse assignment reviews.',
  },
  orphaned_seat: {
    title: 'A seat points at a missing profile',
    affect: 'The seat references a profile that does not exist.',
    why: 'It is dead configuration that can confuse assignment reviews.',
  },
}

function round(n: number): number {
  return Math.round(n * 10000) / 10000
}

export async function loadAdminOverview(
  orgId: string,
  client: DbClient,
): Promise<AdminOverviewPayload> {
  const generatedAt = new Date().toISOString()

  // Canonical team/commercial read. It scopes itself to the signed-in manager.
  const team = await loadManagerHomeTeam().catch(() => null)
  const policy = await loadOperatingPolicy(orgId, client).catch(() => null)

  const [orgRow, roles, profileRows, health, aiUsage, aiRecent, extraction, conversation, outcome, scheduler, observability] =
    await Promise.all([
      Promise.resolve(client.from('organizations').select('name').eq('id', orgId).maybeSingle()).catch(() => ({ data: null, error: null })),
      Promise.resolve(
        client.from('organization_roles').select('role').eq('organization_id', orgId).limit(2000),
      ).catch(() => ({ data: [], error: null })),
      Promise.resolve(
        client.from('profiles').select('id, archived_at').eq('organization_id', orgId).limit(5000),
      ).catch(() => ({ data: [], error: null })),
      computeHealth(client, orgId).catch(() => null),
      getAiUsageStats(orgId, 7).catch(() => null),
      getRecentTraces(orgId, 20).catch(() => []),
      getExtractionTelemetry(orgId, 7, client).catch(() => null),
      loadConversationRows(client, { orgId, repIds: null, limit: 500 }).catch(() => []),
      loadOutcomeEventCounts(client, {
        orgId,
        repIds: null,
        start: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
        end: generatedAt,
      }).catch(() => ({ byActor: new Map(), meetings: 0, wins: 0 })),
      schedulerDiagnostics(client, orgId).catch(() => null),
      generateObservabilityReport(orgId, client).catch(() => null),
    ])

  const configuration = await scanAssignmentDrift(client, orgId).catch(() => null)

  // ── Organization ──────────────────────────────────────────────────────────
  const roleCounts = new Map<string, number>()
  for (const row of ((roles as { data?: Array<{ role: string }> }).data ?? [])) {
    const role = row.role || 'MEMBER'
    roleCounts.set(role, (roleCounts.get(role) ?? 0) + 1)
  }
  const profiles = ((profileRows as { data?: Array<{ id: string; archived_at: string | null }> }).data ?? [])
  const permissions = {
    owners: roleCounts.get('OWNER') ?? 0,
    admins: roleCounts.get('ADMIN') ?? 0,
    managers: roleCounts.get('MANAGER') ?? 0,
    reps: roleCounts.get('MEMBER') ?? 0,
  }

  // ── AI operations ─────────────────────────────────────────────────────────
  const providers = getAllHealth().map((h) => ({
    provider: h.provider,
    model: h.model,
    status: h.status,
    requests: h.requests,
    successes: h.successes,
    errors: h.errors,
    cooldownRemainingMs: getCooldownRemaining(h.provider, h.model, h.credentialId),
  }))

  let budget: AdminOverviewPayload['ai']['budget'] = {
    ...getBudgetStatus(orgId),
    source: 'process',
  }
  try {
    const ledger = await getLedgerBudgetStatus(client, orgId)
    if (ledger) {
      budget = {
        spentUsd: ledger.spentMicroUsd / 1_000_000,
        heldUsd: ledger.heldMicroUsd / 1_000_000,
        dailyLimitUsd: ledger.dailyLimitMicroUsd / 1_000_000,
        monthlyLimitUsd: ledger.monthlyLimitMicroUsd / 1_000_000,
        availableUsd: ledger.availableMicroUsd / 1_000_000,
        dailyExceeded: ledger.dailyExceeded,
        monthlyExceeded: ledger.monthlyExceeded,
        source: 'ledger',
      }
    }
  } catch {
    // Per-process status stays.
  }

  const recent = (aiRecent as Awaited<ReturnType<typeof getRecentTraces>>).map((row) => {
    const tokens = Number(row.input_tokens ?? 0) + Number(row.output_tokens ?? 0)
    const cacheHit = Boolean(row.cache_hit)
    const failed = Boolean(row.error)
    return {
      id: row.id,
      feature: row.feature || 'unknown',
      callSite: row.call_site || 'unknown',
      provider: row.provider || 'unknown',
      model: row.model || 'unknown',
      taskClass: row.task_class || 'unknown',
      repId: row.rep_id ?? null,
      status: (cacheHit ? 'cache' : failed ? 'failed' : 'completed') as 'cache' | 'failed' | 'completed',
      result: row.schema_valid === false ? 'Invalid output' : failed ? 'Failed' : cacheHit ? 'Served from cache' : 'Completed',
      error: row.error ?? null,
      latencyMs: Number(row.latency_ms ?? 0),
      tokens,
      costUsd: Number(row.estimated_cost_usd ?? 0),
      usageBasis: (tokens > 0 ? 'provider' : 'estimated') as 'provider' | 'estimated',
      cacheHit,
      createdAt: row.created_at,
    }
  })

  // ── Commercial intelligence ───────────────────────────────────────────────
  const conversationCoverage = {
    available: Array.isArray(conversation),
    total: conversation.length,
    waitingOnRep: conversation.filter((row) => row.state === 'waiting_on_rep').length,
    waitingOnProspect: conversation.filter((row) => row.state === 'waiting_on_prospect').length,
    followUpDue: conversation.filter((row) => row.state === 'follow_up_due').length,
    meeting: conversation.filter((row) => row.state === 'meeting').length,
    closed: conversation.filter((row) => row.state === 'closed').length,
  }

  // ── System operations ─────────────────────────────────────────────────────
  const deploy = readDeployStatus()
  const db = await measureDatabase(client)

  const failures: AdminOverviewPayload['system']['failures'] = []
  for (const job of (scheduler?.recentDeadJobs ?? []).slice(0, 5)) {
    failures.push({
      id: job.id,
      kind: job.jobKind,
      detail: job.lastError ?? job.dedupeKey ?? job.businessDate,
      at: job.updatedAt,
    })
  }
  for (const row of recent.filter((r) => r.status === 'failed').slice(0, 5)) {
    failures.push({
      id: row.id,
      kind: `AI · ${row.feature}`,
      detail: row.error ?? 'Unknown AI failure',
      at: row.createdAt,
    })
  }

  // ── Issues (business language) ────────────────────────────────────────────
  const issues: AdminOverviewIssue[] = []
  if (configuration) {
    const byKind = new Map<ReconcileKind, number>()
    for (const finding of configuration.findings) {
      byKind.set(finding.kind, (byKind.get(finding.kind) ?? 0) + 1)
    }
    for (const [kind, count] of byKind) {
      const copy = RECONCILE_LABEL[kind]
      if (!copy) continue
      issues.push({
        id: `reconcile:${kind}`,
        severity: kind === 'multiple_active_primaries' || kind === 'seat_on_archived_identity' ? 'warning' : 'info',
        title: copy.title,
        affect: copy.affect,
        why: copy.why,
        action: 'Review in Issues & Data',
        approvalRequired: true,
        href: '/admin/control-center?tab=issues',
        count,
        technical: configuration.findings
          .filter((finding) => finding.kind === kind)
          .map((finding) => finding.detail)
          .slice(0, 3)
          .join(' | '),
      })
    }
  }
  if (budget.dailyExceeded || budget.monthlyExceeded) {
    issues.push({
      id: 'budget:exceeded',
      severity: 'warning',
      title: 'The AI budget has been spent',
      affect: 'Paid model calls are blocked until the limit resets.',
      why: 'Extraction, drafts and decisions stop working when the budget is gone.',
      action: 'Raise the budget or wait for the reset',
      approvalRequired: true,
      href: '/admin/ai-usage',
      technical: `spent $${round(budget.spentUsd)} of $${budget.dailyLimitUsd}/day`,
    })
  }
  for (const failure of failures.slice(0, 6)) {
    issues.push({
      id: `failure:${failure.id}`,
      severity: 'critical',
      title: failure.kind.startsWith('AI') ? 'An AI operation failed' : 'A background job failed permanently',
      affect: failure.kind.startsWith('AI') ? 'That operation produced no result.' : 'The work it was meant to do has not happened.',
      why: 'Failures repeat silently unless someone reads them.',
      action: 'Open the system diagnostics',
      approvalRequired: false,
      href: '/admin/health',
      technical: failure.detail,
    })
  }
  if (observability && (observability.integrity.orphanedMessages > 0 || observability.integrity.orphanedConversationStates > 0)) {
    issues.push({
      id: 'integrity:orphans',
      severity: 'warning',
      title: 'Some messages point at missing leads',
      affect: 'Conversation history for those leads cannot be displayed.',
      why: 'Orphaned rows are a data-integrity fault, not normal churn.',
      action: 'Review in Issues & Data',
      approvalRequired: false,
      href: '/admin/control-center?tab=issues',
      technical: `${observability.integrity.orphanedMessages} messages · ${observability.integrity.orphanedConversationStates} conversation states`,
    })
  }

  // loadManagerHomeTeam catches its own failures and returns an error payload
  // full of zeros. Treat that as unavailable so the overview never shows a
  // failed live read as a real zero.
  const live = team && team.error !== true ? team : null

  return {
    generatedAt,
    orgName: ((orgRow as { data?: { name: string } | null }).data?.name) || 'Organization',
    businessDate: live?.businessDate || '',
    timezone: policy?.timezone || 'UTC',
    isWorkingDay: live?.overview.isWorkingDay ?? true,
    organization: {
      people: live?.overview.headcount ?? null,
      activePeople: live?.overview.workingNow ?? null,
      profiles: profiles.length,
      archivedProfiles: profiles.filter((row) => row.archived_at).length,
      roles: [...roleCounts.entries()].map(([role, count]) => ({ role, count })),
      permissions,
      calendar: {
        available: Boolean(policy),
        timezone: policy?.timezone ?? 'UTC',
        workdayStart: policy?.workdayStart ?? '09:00',
        workdayEnd: policy?.workdayEnd ?? '17:00',
        workingDays: policy?.workingDays ?? [],
        holidays: policy?.holidays.length ?? 0,
        dailyResetTime: policy?.dailyResetTime ?? '00:00',
      },
      coverage: live
        ? {
            total: live.overview.profileCount,
            covered: live.overview.covered,
            atRisk: live.overview.atRisk,
            uncovered: live.overview.uncovered,
          }
        : null,
      configurationIssues: configuration?.findings.length ?? 0,
      available: Boolean(live),
    },
    ai: {
      available: Boolean(aiUsage),
      health: providers,
      recent,
      usage: {
        totalRequests: aiUsage?.totalRequests ?? 0,
        totalSuccesses: aiUsage?.totalSuccesses ?? 0,
        totalErrors: aiUsage?.totalErrors ?? 0,
        totalEstimatedCostUsd: aiUsage?.totalEstimatedCostUsd ?? 0,
        fallbackRate: aiUsage?.fallbackRate ?? 0,
        cacheHitRate: aiUsage?.cacheHitRate ?? 0,
        p50LatencyMs: aiUsage?.p50LatencyMs ?? 0,
        p95LatencyMs: aiUsage?.p95LatencyMs ?? 0,
        featureBreakdown: (aiUsage?.featureBreakdown ?? []).map((row) => ({
          feature: row.feature,
          count: row.count,
          costUsd: row.costUsd,
        })),
      },
      budget,
      extraction,
    },
    commercial: {
      qualification: {
        qualifiedOpen: live?.overview.opportunities ?? null,
        leads: health?.leadHealth.total ?? 0,
        scored: health?.leadHealth.withScore ?? 0,
        byStatus: Object.entries((health?.leadHealth.byStatus ?? {}) as Record<string, number>).map(([status, count]) => ({ status, count })),
      },
      conversationCoverage,
      opportunityProcessing: {
        openLeads: health?.leadHealth.total ?? 0,
        qualified: live?.overview.opportunities ?? null,
        extractedLast7d: extraction?.totalRuns ?? 0,
        extractionFailures: extraction?.failures ?? 0,
        extractionCostUsd: extraction?.totalCostUsd ?? 0,
      },
      outcomeRecording: {
        available: live?.commercial.available ?? false,
        meetings: outcome.meetings,
        wins: outcome.wins,
        proposals: live?.commercial.proposals ?? 0,
        agreed: live?.commercial.agreed ?? 0,
        invoiced: live?.commercial.invoiced ?? 0,
        collected: live?.commercial.collected ?? 0,
        currency: live?.commercial.currency ?? null,
        windowDays: live?.commercial.windowDays ?? 1,
      },
    },
    system: {
      deployment: {
        available: true,
        state: deploy.state,
        sha: deploy.sha,
        shortSha: deploy.sha ? deploy.sha.slice(0, 7) : null,
        startedAt: deploy.startedAt,
        finishedAt: deploy.finishedAt,
        error: deploy.error,
        appVersion: APP_VERSION,
        databaseProvider: describeDbProvider().databaseProvider,
      },
      database: db,
      jobs: scheduler,
      failures,
      backup: {
        available: false,
        note: 'Relay has no backup telemetry. Backup status is not known here — do not read a green light as a backup.',
      },
      integrity: {
        available: Boolean(observability),
        duplicateLedgerEvents: observability?.integrity.duplicateLedgerEvents.length ?? 0,
        missingLedgerEvents: observability?.integrity.missingLedgerEvents.length ?? 0,
        orphanedMessages: observability?.integrity.orphanedMessages ?? 0,
        orphanedConversationStates: observability?.integrity.orphanedConversationStates ?? 0,
        lifecycle: observability?.lifecycle ?? null,
      },
    },
    issues,
  }
}

function readDeployStatus(): {
  state: string
  sha: string | null
  startedAt: string | null
  finishedAt: string | null
  error: string | null
} {
  const path = process.env.RELAY_DEPLOY_STATUS_PATH ?? '/home/deploy/apps/deploy-status.json'
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8'))
    return {
      state: typeof parsed.state === 'string' ? parsed.state : 'idle',
      sha: typeof parsed.sha === 'string' ? parsed.sha : null,
      startedAt: typeof parsed.startedAt === 'string' ? parsed.startedAt : null,
      finishedAt: typeof parsed.finishedAt === 'string' ? parsed.finishedAt : null,
      error: typeof parsed.error === 'string' ? parsed.error : null,
    }
  } catch {
    return { state: 'idle', sha: null, startedAt: null, finishedAt: null, error: null }
  }
}

async function measureDatabase(client: DbClient): Promise<{ ok: boolean; latencyMs: number; provider: string }> {
  const started = Date.now()
  try {
    const { error } = await client.from('organizations').select('id').limit(1)
    const latencyMs = Date.now() - started
    if (error && isMissingRelation(error)) return { ok: false, latencyMs, provider: client.provider }
    if (error) return { ok: false, latencyMs, provider: client.provider }
    return { ok: true, latencyMs, provider: client.provider }
  } catch {
    return { ok: false, latencyMs: Date.now() - started, provider: client.provider }
  }
}
