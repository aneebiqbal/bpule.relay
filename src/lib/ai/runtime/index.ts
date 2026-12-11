
import type {
  TaskClass,
  TaskProfile,
  ProviderResult,
  JsonCallParams,
  TextCallParams,
  AiTrace,
} from './types'
import { classifyAiFailure } from './types'
import { getTraceContext } from '@/lib/observability/trace-context'
import { isAvailable, recordFailure } from './health'
import { resolveModel as resolveGroqModel, callJson as groqJson, callText as groqText, hasGroq, GROQ_MODELS } from './providers/groq'
import { resolveModel as resolveOpenCodeModel, callJson as openCodeJson, callText as openCodeText, hasOpenCode, OPENCODE_MODELS } from './providers/opencode'
import { resolveModel as resolveOpenAiModel, resolveModelForTier, callJson as openAiJson, callText as openAiText, hasOpenAi, OPENAI_MODELS } from './providers/openai'
import { resolveModel as resolveLongCatModel, callJson as longcatJson, callText as longcatText, hasLongCat, LONGCAT_MODELS } from './providers/longcat'
import { persistTrace } from './telemetry'
import { validateShape, type ShapeSchema, schemaAsPromptInstruction } from './schemas'
import {
  defaultTierForTask,
  resolveTier,
  shouldEscalateTier,
  getTierConfig,
  orderProviders,
  paidProviderApproved,
  routingMode,
  type IntelligenceTier,
  type RoutingMode,
  type RoutableProvider,
} from './model-router'
import { ContentCache } from '@/lib/ai/cache'
import type { DbClient } from '@/lib/db/types'
import { isBudgetExceeded, recordCost, reserveBudget, releaseReservation, settleReservation, type BudgetReservation, type CostRecord } from '@/lib/ai/budget'
import { lookupModelPricing, costFromPricing, estimateCallCostUsd, type ModelPricing } from '@/lib/ai/cost'
import { partialStreamUsage } from '@/lib/ai/streaming-usage'
import { startPhases, markPhase, finishPhases, setLastPhaseTiming, type PhaseTiming } from './phase-timing'
import type { ProviderModel } from './types'


const TASK_PROFILES: Record<TaskClass, TaskProfile> = {
  FAST_STRUCTURED: {
    taskClass: 'FAST_STRUCTURED',
    outputMode: 'json_object',
    reasoningLevel: 'NONE',
    maxTokens: 1024,
    timeoutMs: 8_000,
    stream: false,
    allowDeterministicFallback: true,
  },
  INTERACTIVE_WRITING: {
    taskClass: 'INTERACTIVE_WRITING',
    outputMode: 'text',
    reasoningLevel: 'LOW',
    maxTokens: 2048,
    timeoutMs: 15_000,
    stream: true,
    allowDeterministicFallback: true,
  },
  DEEP_WRITING: {
    taskClass: 'DEEP_WRITING',
    outputMode: 'text',
    reasoningLevel: 'MEDIUM',
    maxTokens: 4096,
    timeoutMs: 30_000,
    stream: true,
    allowDeterministicFallback: false,
  },
  BACKGROUND_INTELLIGENCE: {
    taskClass: 'BACKGROUND_INTELLIGENCE',
    outputMode: 'json_object',
    reasoningLevel: 'HIGH',
    maxTokens: 4096,
    timeoutMs: 60_000,
    stream: false,
    allowDeterministicFallback: true,
  },
}

//
// Routing modes (RELAY_AI_ROUTING) pick the provider order. The default,
// free-first, keeps the historical behaviour: the free subscription providers
// lead and paid providers only run as an approved last resort.
//
// Legacy override: SCOUT_AI_PREFERRED_PROVIDER still chooses which configured
// provider leads within the mode's ordering.

type ProviderName = RoutableProvider

interface ChainEntry {
  provider: ProviderName
  modelResolver: (modelId?: string) => ProviderModel
  credentialId: string
}

/** Fine-grained failure reasons surfaced in the trace (see AiTrace extension below). */
export type ProviderFailureReason =
  | 'missing_credentials'
  | 'unhealthy'
  | 'rate_limit'
  | 'malformed'
  | 'pricing_unknown'
  | 'budget_exceeded'
  | 'paid_not_approved'

/** Trace fields this workstream adds without widening the persisted schema. */
type MeteredTrace = AiTrace & {
  cacheReadTokens?: number
  pricingUnknown?: boolean
  /** Whether the cost came from provider usage or a character estimate. */
  costBasis?: 'provider_reported' | 'estimated' | 'mixed'
  /** What we intended to call before any fallback. Never the fallback model. */
  selectedProvider?: string | null
  selectedModel?: string | null
  providerFailure?: string | null
  /** Opt-in phase breakdown (RELAY_AI_PHASE_TIMING=1). Absent when disabled. */
  phases?: PhaseTiming['phases']
  phaseTotalMs?: number
}

function preferredProvider(): ProviderName {
  const override = process.env.SCOUT_AI_PREFERRED_PROVIDER
  if (override === 'opencode' || override === 'groq' || override === 'longcat' || override === 'openai') {
    return override
  }
  return hasGroq() ? 'groq' : hasOpenCode() ? 'opencode' : hasLongCat() ? 'longcat' : 'opencode'
}

function buildChain(providers: ProviderName[]): ChainEntry[] {
  return providers.map((p) => {
    switch (p) {
      case 'opencode': return { provider: 'opencode', modelResolver: resolveOpenCodeModel, credentialId: 'opencode-primary' }
      case 'groq': return { provider: 'groq', modelResolver: resolveGroqModel, credentialId: 'groq-primary' }
      case 'openai': return { provider: 'openai', modelResolver: resolveOpenAiModel, credentialId: 'openai-primary' }
      case 'longcat': return { provider: 'longcat', modelResolver: resolveLongCatModel, credentialId: 'longcat-primary' }
    }
  })
}

const PROVIDER_REGISTRIES: Array<[ProviderName, Record<string, ProviderModel>]> = [
  ['opencode', OPENCODE_MODELS],
  ['groq', GROQ_MODELS],
  ['longcat', LONGCAT_MODELS],
  ['openai', OPENAI_MODELS],
]

/** Find which provider owns a configured model id (alias key or wire name). */
export function findModelProvider(modelId: string): { provider: ProviderName; model: ProviderModel } | null {
  for (const [provider, registry] of PROVIDER_REGISTRIES) {
    const hit = registry[modelId] ?? Object.values(registry).find((m) => m.model === modelId)
    if (hit) return { provider, model: hit }
  }
  return null
}

/**
 * Resolve the chain for a generation. Explicit mode returns one entry for the
 * caller's configured model; other modes order every configured provider.
 */
function resolveChain(options: GenerateOptions): ChainEntry[] {
  const mode: RoutingMode = routingMode()
  if (mode === 'explicit') {
    const modelId = options.modelOverride || process.env.RELAY_AI_MODEL
    if (!modelId) {
      throw new Error('RELAY_AI_ROUTING=explicit requires RELAY_AI_MODEL or a modelOverride')
    }
    const hit = findModelProvider(modelId)
    if (hit) {
      return [{ provider: hit.provider, modelResolver: () => hit.model, credentialId: `${hit.provider}-primary` }]
    }
    // Unknown explicit model: route to the requested provider (or openai) and
    // let pricing_unknown fail closed rather than guessing a different model.
    const raw = process.env.RELAY_AI_PROVIDER
    const provider: ProviderName = raw === 'groq' || raw === 'opencode' || raw === 'longcat' || raw === 'openai' ? raw : 'openai'
    return [{
      provider,
      modelResolver: () => ({
        provider,
        model: modelId,
        baseUrl: '',
        costPerInputToken: 0,
        costPerOutputToken: 0,
        supportsStreaming: true,
        supportsJsonSchema: false,
        maxContextTokens: 128_000,
      }),
      credentialId: `${provider}-primary`,
    }]
  }

  const configured = (['opencode', 'groq', 'longcat', 'openai'] as ProviderName[])
    .filter((p) => providerHasCredentials(p))
  const ordered = orderProviders(mode, configured, preferredProvider())
  return buildChain(ordered)
}

/** Classify a failed/skipped provider step into a stable, dashboard-safe reason. */
export function classifyProviderFailure(error: string | null | undefined): ProviderFailureReason | null {
  const text = (error ?? '').toLowerCase()
  if (!text) return null
  if (/json_validate_failed|invalid.?schema|unable to normalize|invalid json|malformed|empty content|schema_valid/.test(text)) return 'malformed'
  if (/rate.?limit|429|too many requests/.test(text)) return 'rate_limit'
  if (/missing_credentials|no .* api key configured/.test(text)) return 'missing_credentials'
  if (/skipped_unhealthy|unhealthy/.test(text)) return 'unhealthy'
  if (/pricing_unknown|unknown pricing/.test(text)) return 'pricing_unknown'
  if (/budget exceeded|budget_exceeded/.test(text)) return 'budget_exceeded'
  if (/paid_not_approved|approval required/.test(text)) return 'paid_not_approved'
  return null
}


export interface GenerateOptions {
  task: TaskClass
  system: string
  user: string
  schema?: Record<string, unknown>
  schemaName?: string
  maxTokens?: number
  /** Per-call timeout override (ms). Defaults to the task profile's timeout. */
  timeoutMs?: number
  temperature?: number
  stream?: boolean
  onChunk?: (delta: string) => void
  onStatus?: (msg: string) => void
  signal?: AbortSignal
  modelOverride?: string
  /** Intelligence tier: luna | terra | sol — defaults by task */
  tier?: IntelligenceTier
  /** Prompt version for cache key + trace (e.g. 'conversation-understand-v1') */
  promptVersion?: string
  /**
   * Optional content fingerprint for the cache key. Callers that truncate their
   * prompt for cost must pass a salt over the FULL input, or two different long
   * inputs sharing a prefix would collide and serve a stale result (BUG-64).
   */
  cacheSalt?: string
  /** Schema definition for output validation (ShapeSchema format) */
  outputSchema?: ShapeSchema
  /** Skip cache (force fresh generation) */
  skipCache?: boolean
  /** Organization ID for telemetry persistence. Filled from the signed-in rep when omitted. */
  organizationId?: string
  /** Signed-in auth user id. Cron/service callers pass this to make the durable budget ledger reachable. */
  authUserId?: string
  /** SQL-capable client for the durable budget ledger. Cron/service callers pass their service client. */
  budgetClient?: DbClient | null
  /** Rep who triggered the call. */
  repId?: string
  /** Lead this call is about, when there is one. */
  leadId?: string
  /** Upwork job this call is about, when there is one. */
  jobId?: string
  /** Correlates every trace for one user request. */
  requestId?: string
  /** Links this call to the decision run that produced it. */
  decisionRunId?: string
  /** Where in the code this call originated (e.g. 'extraction-pipeline:runPassA') */
  callSite?: string
  /** Feature that initiated this call (e.g. 'prospect_analysis', 'connection_note') */
  feature?: string
  /**
   * Opt-in retry of the whole provider chain when every provider failed for a
   * transient reason (rate limit, timeout, overload, circuit-breaker cooldown).
   * Waits with exponential backoff and never sleeps past `deadline` (epoch ms).
   * Off by default, so existing callers behave exactly as before.
   */
  retry?: AiRetryOptions
}

export interface AiRetryOptions {
  /** Extra attempts after the first (0 = no retry). */
  attempts: number
  /** First wait; doubles each attempt (with jitter). Default 2s. */
  baseDelayMs?: number
  /** Longest single wait. Default 20s. */
  maxDelayMs?: number
  /** Give up instead of waiting past this time (epoch ms). */
  deadline?: number
}

// Rate limits, timeouts, overload and provider cooldowns clear with time;
// missing credentials, budget blocks and bad requests do not.
const RETRYABLE_AI_ERROR = /\b(?:429|rate[ _-]?limit|too many requests|quota|timeout|timed out|aborted|abort|overloaded|unavailable|503|502|500|504|econnreset|etimedout|socket hang up|fetch failed|network|skipped_unhealthy|empty_output|unable to normalize|malformed|json_validate_failed|invalid_schema)\b/i
const NON_RETRYABLE_AI_ERROR = /\b(?:budget exceeded|missing_credentials|invalid api key|unauthorized|401|403)\b/i

export function isRetryableAiError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err)
  if (NON_RETRYABLE_AI_ERROR.test(msg)) return false
  // Every provider skipped for missing credentials: nothing will change by waiting.
  if (/All providers failed: $/.test(msg)) return false
  return RETRYABLE_AI_ERROR.test(msg)
}

/** Backoff delay for a retry attempt (1-based), with up to 25% jitter. */
export function aiRetryDelay(attempt: number, opts: AiRetryOptions, random: () => number = Math.random): number {
  const base = opts.baseDelayMs ?? 2_000
  const max = opts.maxDelayMs ?? 20_000
  const raw = Math.min(max, base * 2 ** (attempt - 1))
  return Math.round(raw * (1 + random() * 0.25))
}

/**
 * Run `fn`, retrying transient AI failures with exponential backoff. Pure
 * apart from `sleep`/`now`, which tests replace.
 */
export async function withAiRetry<T>(
  fn: () => Promise<T>,
  opts: AiRetryOptions | undefined,
  deps: { sleep?: (ms: number) => Promise<void>; now?: () => number; random?: () => number } = {},
): Promise<T> {
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  const now = deps.now ?? Date.now
  const attempts = Math.max(0, opts?.attempts ?? 0)
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn()
    } catch (err) {
      if (!opts || attempt >= attempts || !isRetryableAiError(err)) throw err
      const wait = aiRetryDelay(attempt + 1, opts, deps.random)
      if (opts.deadline && now() + wait >= opts.deadline) throw err
      await sleep(wait)
    }
  }
}

export interface GenerateResult<T> {
  data: T
  trace: AiTrace
  cacheHit?: boolean
  /** Model that actually produced `data` (never the fallback's model labeled as selected). */
  actualModel: string
  /** Model we intended before any fallback; null when nothing was attempted. */
  selectedModel: string | null
  /** True when the resolved model has no published price in any registry. */
  pricingUnknown: boolean
}


const resultCache = new ContentCache<unknown>({ maxSize: 500, ttlMs: 15 * 60 * 1000, version: 'ai-runtime-v3' })

/** Cache key for a generation. Exported so the org scope is testable. */
export function cacheKey(opts: Pick<GenerateOptions, 'task' | 'system' | 'user' | 'promptVersion' | 'schemaName' | 'organizationId' | 'cacheSalt'>): string {
  const parts = [opts.task, opts.promptVersion || 'unversioned', opts.schemaName || 'none', opts.organizationId || 'no-org', opts.system, opts.user]
  // Only present when the caller supplies one, so existing keys are unchanged.
  if (opts.cacheSalt) parts.push(`salt:${opts.cacheSalt}`)
  return parts.join('::')
}


async function resolveTraceScope(options: GenerateOptions): Promise<{ organizationId?: string; repId?: string; authUserId?: string }> {
  let organizationId = options.organizationId
  let repId = options.repId
  let authUserId: string | undefined = options.authUserId
  try {
    const { getAuthContext } = await import('@/lib/auth/organization')
    const auth = await getAuthContext()
    if (auth) {
      organizationId = organizationId ?? auth.orgId
      repId = repId ?? auth.repId
      // The durable budget guard binds `p_org` to the signed-in rep's org via
      // this id; without it the call falls back to the per-process guard.
      authUserId = authUserId ?? auth.authUserId
    }
  } catch {
    // Scripts and tests have no request. The call still runs; the trace is skipped.
  }
  return { organizationId, repId, authUserId }
}

/**
 * The durable budget ledger needs a SQL-capable client carrying the caller's
 * RLS identity, so the database can bind `p_org` to the signed-in rep's
 * organization. Production requests resolve the auth user id; without one
 * (scripts, ad-hoc calls) the budget falls back to the per-process guard inside
 * `budget.ts`. A resolved client that cannot reach the ledger fails closed
 * there, so this never turns into permission to spend.
 */
async function resolveBudgetClient(scope: { authUserId?: string }): Promise<DbClient | null> {
  try {
    const { getDbClient } = await import('@/lib/db/provider')
    return scope.authUserId ? await getDbClient(scope.authUserId) : await getDbClient()
  } catch {
    return null
  }
}

export async function generate<T = Record<string, unknown>>(
  options: GenerateOptions,
): Promise<GenerateResult<T>> {
  if (!options.retry || options.retry.attempts <= 0) return generateOnce<T>(options)
  return withAiRetry(() => generateOnce<T>(options), options.retry)
}

async function generateOnce<T>(
  options: GenerateOptions,
): Promise<GenerateResult<T>> {
  const profile = TASK_PROFILES[options.task]
  const maxTokens = options.maxTokens || profile.maxTokens
  const temperature = options.temperature ?? defaultTemperature(options.task)
  const timeoutMs = options.timeoutMs ?? profile.timeoutMs
  const taskId = generateTaskId()
  const phases = startPhases()
  const scope = await resolveTraceScope(options)
  const budgetClient = options.budgetClient ?? await resolveBudgetClient(scope)
  markPhase(phases, 'context')
  const ambient = getTraceContext()
  const traceBase = {
    taskId,
    taskClass: options.task,
    inputChars: options.system.length + options.user.length,
    timestamp: Date.now(),
    leadId: options.leadId ?? ambient?.leadId ?? null,
    jobId: options.jobId ?? ambient?.jobId ?? null,
    repId: scope.repId ?? ambient?.repId ?? null,
    requestId: options.requestId ?? ambient?.requestId ?? null,
    decisionRunId: options.decisionRunId ?? ambient?.decisionRunId ?? null,
  }

  const mode = routingMode()
  const chain = resolveChain(options)
  markPhase(phases, 'routing')
  const errors: Array<{ provider: string; model: string; error: string }> = []
  const skippedProviders: Array<{ provider: string; model: string; reason: string }> = []
  const RUNTIME_VERSION = 'runtime-v3'
  const tier = resolveTier(options.tier, options.task)
  const orgId = scope.organizationId ?? null
  const feature = options.feature ?? 'unknown'
  const allowUnknownPricing = process.env.RELAY_AI_ALLOW_UNKNOWN_PRICING === '1'

  // Schema injection: append shape instruction to user prompt if schema provided
  let user = options.user
  if (options.outputSchema) {
    user = `${options.user}\n\n${schemaAsPromptInstruction(options.outputSchema)}\n\nRespond with a single JSON object only.`
  } else if (options.schema && !/\bjson\b/i.test(options.user)) {
    user = `${options.user}\n\nRespond with a single JSON object only.`
  }
  const useJson = Boolean(options.schema || options.outputSchema) && !options.onChunk && !options.stream

  const resolveStepModel = (step: ChainEntry, currentTier: IntelligenceTier): ProviderModel => {
    if (mode === 'explicit') return step.modelResolver(options.modelOverride)
    return step.provider === 'openai'
      ? resolveModelForTier(currentTier)
      : step.modelResolver(options.modelOverride)
  }

  // What we intended to call first — recorded separately from the actual model
  // so a fallback is never labelled as the selection.
  const firstStep = chain[0]
  const selectedResolved = firstStep ? resolveStepModel(firstStep, tier) : null
  const selectedModel = selectedResolved?.model ?? null

  markPhase(phases, 'cache')
  if (!options.skipCache) {
    const key = cacheKey({ task: options.task, system: options.system, user: options.user, promptVersion: options.promptVersion, schemaName: options.schemaName, organizationId: options.organizationId ?? scope.organizationId })
    const cached = resultCache.get(key)
    if (cached !== null) {
      const phaseTiming = finishPhases(phases)
      setLastPhaseTiming(phaseTiming)
      const trace: MeteredTrace = {
        ...traceBase,
        provider: 'cache',
        model: 'cache',
        credentialId: 'cache',
        costTier: 'cache',
        attempt: 0,
        inputTokens: 0,
        outputTokens: 0,
        ttfbMs: 0,
        latencyMs: phaseTiming?.totalMs ?? 0,
        estimatedCostUsd: 0,
        schemaValid: true,
        quality: 'UNASSESSED',
        fallback: false,
        fallbackReason: null,
        error: null,
        runtimeVersion: RUNTIME_VERSION,
        callSite: options.callSite ?? 'unknown',
        feature,
        modelTier: tier,
        promptVersion: options.promptVersion,
        cacheHit: true,
        selectedProvider: selectedResolved?.provider ?? null,
        selectedModel,
        ...(phaseTiming ? { phases: phaseTiming.phases, phaseTotalMs: phaseTiming.totalMs } : {}),
      }
      logTrace(trace)
      if (scope.organizationId) void persistTrace(trace, scope.organizationId)
      return { data: cached as T, trace, cacheHit: true, actualModel: 'cache', selectedModel, pricingUnknown: false }
    }
  }

  const tierConfig = getTierConfig(tier)
  if (tierConfig.budgetClass === 'expensive' && isBudgetExceeded(orgId)) {
    throw new Error('AI budget exceeded — expensive tier blocked')
  }

  let currentTier: IntelligenceTier = tier

  for (let i = 0; i < chain.length; i++) {
    const step = chain[i]

    const resolved = resolveStepModel(step, currentTier)

    if (!providerHasCredentials(step.provider)) {
      skippedProviders.push({ provider: resolved.provider, model: resolved.model, reason: 'missing_credentials' })
      errors.push({ provider: resolved.provider, model: resolved.model, error: 'missing_credentials' })
      continue
    }

    if (paidProviderApproved() === false && step.provider === 'openai') {
      skippedProviders.push({ provider: resolved.provider, model: resolved.model, reason: 'paid_not_approved' })
      errors.push({ provider: resolved.provider, model: resolved.model, error: 'paid_not_approved: set RELAY_AI_PAID_APPROVED=1 to enable paid providers' })
      continue
    }

    const pricingLookup = lookupModelPricing(step.provider, resolved.model)
    if (pricingLookup.pricingUnknown && !allowUnknownPricing) {
      skippedProviders.push({ provider: resolved.provider, model: resolved.model, reason: 'pricing_unknown' })
      errors.push({ provider: resolved.provider, model: resolved.model, error: `pricing_unknown: no published rate for ${resolved.model}` })
      continue
    }
    const pricing: ModelPricing = pricingLookup.pricingUnknown
      ? { inputPerMillion: 0, outputPerMillion: 0, cacheReadPerMillion: 0 }
      : pricingLookup.pricing

    const providerModel: ProviderModel = {
      ...resolved,
      costPerInputToken: pricing.inputPerMillion,
      costPerOutputToken: pricing.outputPerMillion,
    }

    // Hold funds before the call; settled/released on every exit path below.
    const reservation = await reserveBudget({
      estimatedCostUsd: estimateCallCostUsd(pricing, options.system.length + user.length, maxTokens),
      organizationId: orgId,
      feature,
      client: budgetClient,
      isGpt: step.provider === 'openai',
      ttlSeconds: Math.ceil(timeoutMs / 1000) * 2 + 60,
    })
    if (!reservation) {
      const reason = 'budget_exceeded'
      skippedProviders.push({ provider: resolved.provider, model: resolved.model, reason })
      errors.push({ provider: resolved.provider, model: resolved.model, error: 'budget_exceeded: AI budget exceeded' })
      continue
    }

    const stepStartedAt = Date.now()
    try {
      let result: ProviderResult<unknown>

      const callJson = () => {
        const params: JsonCallParams = {
          system: options.system,
          user,
          schema: options.schema,
          schemaName: options.schemaName,
          maxTokens,
          temperature,
          onStatus: options.onStatus,
          signal: options.signal,
        }
        return callJsonByProvider(step.provider, providerModel, params, timeoutMs)
      }
      const callText = () => {
        const params: TextCallParams = {
          system: options.system,
          user,
          maxTokens,
          temperature,
          onChunk: options.onChunk,
          onStatus: options.onStatus,
          signal: options.signal,
        }
        return callTextByProvider(step.provider, providerModel, params, timeoutMs)
      }

      if (useJson || (profile.outputMode === 'json_object' && !options.stream && !options.onChunk)) {
        result = await callJson()
      } else {
        result = await callText()
      }
      markPhase(phases, 'provider')

      const usage = () => {
        const r = result as ProviderResult<unknown> & { cacheReadTokens?: number; usageReported?: boolean }
        const reported = r.usageReported === true
        return {
          inputTokens: reported ? r.inputTokens : Math.ceil((options.system.length + user.length) / 4),
          outputTokens: reported ? r.outputTokens : Math.ceil(JSON.stringify(result.data ?? '').length / 4),
          cacheReadTokens: reported ? (r.cacheReadTokens ?? 0) : 0,
          reported,
        }
      }

      let schemaValid = true
      let validationRetries = 0
      let totalUsage = usage()
      if (options.outputSchema && useJson && typeof result.data === 'object' && result.data !== null) {
        const validation = validateShape(result.data as Record<string, unknown>, options.outputSchema)
        if (!validation.valid && validationRetries < 1) {
          validationRetries++
          // The corrective call costs real money too — reserve and settle it.
          const retryReservation = await reserveBudget({
            estimatedCostUsd: estimateCallCostUsd(pricing, options.system.length + user.length, maxTokens),
            organizationId: orgId,
            feature,
            client: budgetClient,
            isGpt: step.provider === 'openai',
            ttlSeconds: Math.ceil(timeoutMs / 1000) * 2 + 60,
          })
          if (retryReservation) {
            try {
              const correctiveUser = `${user}\n\nPREVIOUS OUTPUT INVALID. Missing: ${validation.missing.join(', ') || 'none'}. Type errors: ${validation.typeErrors.join(', ') || 'none'}. Fix and return valid JSON.`
              const retryResult = await callJsonByProvider(step.provider, providerModel, {
                system: options.system,
                user: correctiveUser,
                schema: options.schema,
                schemaName: options.schemaName,
                maxTokens,
                temperature,
                onStatus: options.onStatus,
                signal: options.signal,
              }, timeoutMs)
              const u = (() => {
                const rr = retryResult as ProviderResult<unknown> & { cacheReadTokens?: number; usageReported?: boolean }
                const rep = rr.usageReported === true
                return {
                  inputTokens: rep ? rr.inputTokens : Math.ceil((options.system.length + correctiveUser.length) / 4),
                  outputTokens: rep ? rr.outputTokens : Math.ceil(JSON.stringify(retryResult.data ?? '').length / 4),
                  cacheReadTokens: rep ? (rr.cacheReadTokens ?? 0) : 0,
                  reported: rep,
                }
              })()
              totalUsage = {
                inputTokens: totalUsage.inputTokens + u.inputTokens,
                outputTokens: totalUsage.outputTokens + u.outputTokens,
                cacheReadTokens: totalUsage.cacheReadTokens + u.cacheReadTokens,
                reported: totalUsage.reported || u.reported,
              }
              const retryValidation = validateShape(retryResult.data as Record<string, unknown>, options.outputSchema)
              if (retryValidation.valid) {
                result = retryResult
                schemaValid = true
              } else {
                schemaValid = false
                recordFailure(resolved.provider, resolved.model, step.credentialId, 'malformed', result.latencyMs)
              }
            } finally {
              await releaseReservation(retryReservation)
            }
          } else {
            schemaValid = false
          }
        } else if (!validation.valid) {
          schemaValid = false
        }
      }
      markPhase(phases, 'validate')

      // Model returned near-empty content (output_tokens=1 or empty string).
      // Treat as a transient failure and fall back to next provider.
      const isEmptyOutput = !result.data ||
        (typeof result.data === 'string' && result.data.trim().length < 5) ||
        (typeof result.data === 'object' && JSON.stringify(result.data) === '{}')

      if (isEmptyOutput && !options.stream) {
        // The provider still billed for the prompt. Account for it as a failed
        // attempt instead of releasing the hold for free.
        const emptyCostUsd = costFromPricing(pricing, totalUsage.inputTokens, totalUsage.outputTokens, totalUsage.cacheReadTokens)
        errors.push({ provider: resolved.provider, model: resolved.model, error: 'empty_output' })
        skippedProviders.push({ provider: resolved.provider, model: resolved.model, reason: 'malformed' })
        recordFailure(resolved.provider, resolved.model, step.credentialId, 'malformed')
        recordCost({
          feature,
          operation: options.task,
          provider: resolved.provider,
          model: resolved.model,
          inputTokens: totalUsage.inputTokens,
          outputTokens: totalUsage.outputTokens,
          latencyMs: result.latencyMs,
          cacheHit: false,
          retryCount: validationRetries,
          fallback: i > 0,
          estimatedCostUsd: emptyCostUsd,
          costTier: step.provider === 'openai' ? 'tier4' : 'tier1',
          organizationId: orgId ?? undefined,
        })
        await settleReservation(reservation, { costUsd: emptyCostUsd, status: 'failed' })
        continue
      }

      const costTier = step.provider === 'openai' ? 'tier4' : 'tier1'
      const costUsd = costFromPricing(pricing, totalUsage.inputTokens, totalUsage.outputTokens, totalUsage.cacheReadTokens)
      const costBasis = totalUsage.reported
        ? (validationRetries > 0 ? 'mixed' : 'provider_reported')
        : 'estimated'
      const trace: MeteredTrace = {
        ...traceBase,
        provider: result.provider,
        model: result.model,
        credentialId: result.credentialId,
        costTier,
        attempt: i + 1,
        inputTokens: totalUsage.inputTokens,
        outputTokens: totalUsage.outputTokens,
        cacheReadTokens: totalUsage.cacheReadTokens,
        ttfbMs: result.ttfbMs,
        latencyMs: result.latencyMs,
        estimatedCostUsd: costUsd,
        costBasis,
        pricingUnknown: pricingLookup.pricingUnknown,
        schemaValid,
        quality: 'UNASSESSED',
        fallback: i > 0,
        fallbackReason: i > 0 ? errors[errors.length - 1]?.error ?? null : null,
        error: null,
        runtimeVersion: RUNTIME_VERSION,
        callSite: options.callSite ?? 'unknown',
        skippedProviders: skippedProviders.length > 0 ? skippedProviders : undefined,
        feature,
        modelTier: tier,
        promptVersion: options.promptVersion,
        selectedProvider: selectedResolved?.provider ?? null,
        selectedModel,
      }

      recordCost({
        feature,
        operation: options.task,
        provider: result.provider,
        model: result.model,
        inputTokens: totalUsage.inputTokens,
        outputTokens: totalUsage.outputTokens,
        latencyMs: result.latencyMs,
        cacheHit: false,
        retryCount: validationRetries,
        fallback: i > 0,
        estimatedCostUsd: costUsd,
        costTier,
        organizationId: orgId ?? undefined,
      })

      if (!options.skipCache && schemaValid) {
        const key = cacheKey({ task: options.task, system: options.system, user: options.user, promptVersion: options.promptVersion, schemaName: options.schemaName, organizationId: options.organizationId ?? scope.organizationId })
        resultCache.set(key, result.data)
      }
      markPhase(phases, 'settle')

      await settleReservation(reservation, { costUsd, status: 'settled' })
      logTrace(trace)
      if (scope.organizationId) void persistTrace(trace, scope.organizationId)
      markPhase(phases, 'persist')
      const phaseTiming = finishPhases(phases)
      setLastPhaseTiming(phaseTiming)
      return {
        data: result.data as T,
        trace: { ...trace, ...(phaseTiming ? { phases: phaseTiming.phases, phaseTotalMs: phaseTiming.totalMs } : {}) },
        actualModel: result.model,
        selectedModel,
        pricingUnknown: pricingLookup.pricingUnknown,
      }
    } catch (err) {
      // A stream that died after emitting content still cost the provider real
      // tokens. Settle the hold against a labelled partial estimate instead of
      // releasing it for free; a call that failed before producing usage is
      // still accounted as a failed attempt.
      const errorMsg = err instanceof Error ? err.message : String(err)
      const partial = partialStreamUsage(err)
      if (partial) {
        const partialCost = costFromPricing(pricing, partial.usage.inputTokens, partial.usage.outputTokens, partial.usage.cacheReadTokens)
        recordCost({
          feature,
          operation: options.task,
          provider: resolved.provider,
          model: resolved.model,
          inputTokens: partial.usage.inputTokens,
          outputTokens: partial.usage.outputTokens,
          latencyMs: Date.now() - stepStartedAt,
          cacheHit: false,
          retryCount: 0,
          fallback: i > 0,
          estimatedCostUsd: partialCost,
          costTier: step.provider === 'openai' ? 'tier4' : 'tier1',
          organizationId: orgId ?? undefined,
        })
        await settleReservation(reservation, { costUsd: partialCost, status: 'partial', error: errorMsg })
      } else {
        await settleReservation(reservation, { costUsd: 0, status: 'failed', error: errorMsg })
      }
      errors.push({ provider: resolved.provider, model: resolved.model, error: errorMsg })
      // Surface the classified reason in the trace, not just the free-text log.
      skippedProviders.push({
        provider: resolved.provider,
        model: resolved.model,
        reason: classifyProviderFailure(errorMsg) ?? 'unhealthy',
      })
      recordFailure(resolved.provider, resolved.model, step.credentialId, 'error')

      // Tier escalation check for OpenAI path
      if (step.provider === 'openai') {
        const esc = shouldEscalateTier({
          taskClass: options.task,
          primaryTier: currentTier,
          attemptCount: errors.length,
          malformedOutput: errorMsg.includes('malformed') || errorMsg.includes('INVALID') || errorMsg.includes('json_validate_failed'),
          isHighValue: options.feature === 'high_value_lead',
          qualityFailed: false,
        })
        if (esc.escalate && esc.toTier !== currentTier) {
          currentTier = esc.toTier
        }
      }

      continue
    }
  }

  // All providers failed
  const joinedErrors = errors.map((e) => `${e.provider}/${e.model}: ${e.error}`).join('; ')
  const trace: MeteredTrace = {
    ...traceBase,
    provider: 'none',
    model: 'none',
    credentialId: 'none',
    attempt: errors.length,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    ttfbMs: null,
    latencyMs: 0,
    estimatedCostUsd: 0,
    schemaValid: false,
    quality: 'UNASSESSED',
    fallback: errors.length > 1,
    fallbackReason: null,
    error: joinedErrors,
    failureCategory: classifyAiFailure(errors.map((e) => e.error).join('; ')),
    providerFailure: classifyProviderFailure(errors.map((e) => e.error).join('; ')),
    runtimeVersion: RUNTIME_VERSION,
    callSite: options.callSite ?? 'unknown',
    skippedProviders: skippedProviders.length > 0 ? skippedProviders : undefined,
    feature,
    modelTier: tier,
    promptVersion: options.promptVersion,
    selectedProvider: selectedResolved?.provider ?? null,
    selectedModel,
  }
  logTrace(trace)
  if (scope.organizationId) void persistTrace(trace, scope.organizationId)
  throw new Error(`All providers failed: ${joinedErrors || 'no provider available'}`)
}


async function callJsonByProvider(
  provider: string,
  model: ProviderModel,
  params: JsonCallParams,
  timeoutMs: number,
): Promise<ProviderResult<unknown>> {
  switch (provider) {
    case 'groq': return groqJson(model as any, params, timeoutMs)
    case 'opencode': return openCodeJson(model as any, params, timeoutMs)
    case 'openai': return openAiJson(model as any, params, timeoutMs)
    case 'longcat': return longcatJson(model as any, params, timeoutMs)
    default: throw new Error(`Unknown provider: ${provider}`)
  }
}

async function callTextByProvider(
  provider: string,
  model: ProviderModel,
  params: TextCallParams,
  timeoutMs: number,
): Promise<ProviderResult<string>> {
  switch (provider) {
    case 'groq': return groqText(model as any, params, timeoutMs)
    case 'opencode': return openCodeText(model as any, params, timeoutMs)
    case 'openai': return openAiText(model as any, params, timeoutMs)
    case 'longcat': return longcatText(model as any, params, timeoutMs)
    default: throw new Error(`Unknown provider: ${provider}`)
  }
}


function providerHasCredentials(provider: string): boolean {
  switch (provider) {
    case 'opencode': return hasOpenCode()
    case 'groq': return hasGroq()
    case 'openai': return hasOpenAi()
    case 'longcat': return hasLongCat()
    default: return false
  }
}

function defaultTemperature(task: TaskClass): number {
  switch (task) {
    case 'FAST_STRUCTURED': return 0.1
    case 'INTERACTIVE_WRITING': return 0.7
    case 'DEEP_WRITING': return 0.6
    case 'BACKGROUND_INTELLIGENCE': return 0.3
  }
}

function generateTaskId(): string {
  return `ai-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

function logTrace(trace: AiTrace): void {
  const fallback = trace.fallback ? ` (fallback: ${trace.fallbackReason})` : ''
  const error = trace.error ? ` ERROR: ${trace.error}` : ''
  const skipped = trace.skippedProviders?.length
    ? ` skipped=[${trace.skippedProviders.map((s) => `${s.provider}:${s.reason}`).join(',')}]`
    : ''
  const schema = trace.schemaValid === false ? ' schema=INVALID' : ''
  const cache = trace.cacheHit ? ' cache=hit' : ''
  const mTier = trace.modelTier ? ` tier=${trace.modelTier}` : ''
  const pVer = trace.promptVersion ? ` prompt=${trace.promptVersion}` : ''
  // Correlation ids only — never raw source text, messages, emails or phones.
  const req = trace.requestId ? ` req=${trace.requestId}` : ''
  const lead = trace.leadId ? ` lead=${trace.leadId}` : ''
  const failure = trace.failureCategory ? ` failure=${trace.failureCategory}` : ''
  const metered = trace as MeteredTrace
  const cacheRead = metered.cacheReadTokens ? ` cache_read_tokens=${metered.cacheReadTokens}` : ''
  const basis = metered.costBasis ? ` cost_basis=${metered.costBasis}` : ''
  const pricing = metered.pricingUnknown ? ' pricing=unknown' : ''
  const selected = metered.selectedModel && metered.selectedModel !== trace.model
    ? ` selected=${metered.selectedProvider}/${metered.selectedModel}`
    : ''
  const providerFailure = metered.providerFailure ? ` provider_failure=${metered.providerFailure}` : ''
  console.info(
    `[relay-ai] task=${trace.taskClass} provider=${trace.provider} model=${trace.model} ` +
    `attempt=${trace.attempt} input_tokens=${trace.inputTokens} output_tokens=${trace.outputTokens} ` +
    `ttfb=${trace.ttfbMs}ms latency=${trace.latencyMs}ms cost=$${trace.estimatedCostUsd.toFixed(6)} ` +
    `runtime=${trace.runtimeVersion} site=${trace.callSite} feature=${trace.feature}` +
    `${req}${lead}${mTier}${pVer}${cache}${fallback}${skipped}${schema}${failure}${cacheRead}${basis}${pricing}${selected}${providerFailure}${error}`,
  )
}


export { TASK_PROFILES }
export type { TaskProfile } from './types'
export { isAvailable, getAllHealth, getHealth, getCooldownRemaining, resetHealth } from './health'
export { hasGroq } from './providers/groq'
export { hasOpenCode } from './providers/opencode'
export { hasOpenAi } from './providers/openai'
export { hasLongCat } from './providers/longcat'
export { defaultTierForTask, resolveTier, shouldEscalateTier, getTierConfig, TIER_REGISTRY, orderProviders, routingMode, paidProviderApproved } from './model-router'
export { validateShape, type ShapeSchema, type FieldSpec } from './schemas'
export { getLastPhaseTiming } from './phase-timing'
export type { PhaseTiming } from './phase-timing'
export function clearResultCache(): void { resultCache.clear() }
export function getResultCacheSize(): number { return resultCache.size }
