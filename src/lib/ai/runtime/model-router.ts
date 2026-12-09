
import type { TaskClass, ReasoningLevel } from './types'

export type IntelligenceTier = 'luna' | 'terra' | 'sol'

export interface TierConfig {
  tier: IntelligenceTier
  /** OpenAI model id — env-overridable so spend stays a deployment decision */
  modelId: string
  reasoningLevel: ReasoningLevel
  costPerInputToken: number
  costPerOutputToken: number
  maxContextTokens: number
  /** Per-task budget class for cost governance */
  budgetClass: 'cheap' | 'normal' | 'expensive'
}


// Intelligence tier -> real OpenAI model mapping.
// Tier names (luna/terra/sol) are internal routing labels; the actual model
// IDs point to real, available OpenAI models and are env-overridable.
//
//   luna  = fast/cheap      -> gpt-4o-mini   (classification, extraction, JSON)
//   terra = balanced        -> gpt-4o        (copilot, replies, writing)
//   sol   = deep/reasoning  -> gpt-4.1       (ambiguous, high-value reasoning)
//
// Verified against live API with account key. o1/o1-pro require responses API
// and max_completion_tokens (incompatible with chat completions adapter).
// Override with SCOUT_AI_LUNA_MODEL / SCOUT_AI_TERRA_MODEL / SCOUT_AI_SOL_MODEL.

export const TIER_REGISTRY: Record<IntelligenceTier, TierConfig> = {
  luna: {
    tier: 'luna',
    modelId: process.env.SCOUT_AI_LUNA_MODEL || 'gpt-4o-mini',
    reasoningLevel: 'NONE',
    costPerInputToken: 0.15,
    costPerOutputToken: 0.60,
    maxContextTokens: 128_000,
    budgetClass: 'cheap',
  },
  terra: {
    tier: 'terra',
    modelId: process.env.SCOUT_AI_TERRA_MODEL || 'gpt-4o',
    reasoningLevel: 'MEDIUM',
    costPerInputToken: 2.50,
    costPerOutputToken: 10.00,
    maxContextTokens: 128_000,
    budgetClass: 'normal',
  },
  sol: {
    tier: 'sol',
    modelId: process.env.SCOUT_AI_SOL_MODEL || 'gpt-4.1',
    reasoningLevel: 'HIGH',
    costPerInputToken: 2.0,
    costPerOutputToken: 8.0,
    maxContextTokens: 128_000,
    budgetClass: 'expensive',
  },
}


export function defaultTierForTask(taskClass: TaskClass): IntelligenceTier {
  switch (taskClass) {
    case 'FAST_STRUCTURED':
      return 'luna'
    case 'INTERACTIVE_WRITING':
      return 'terra'
    case 'DEEP_WRITING':
      return 'terra' // sol only via escalation
    case 'BACKGROUND_INTELLIGENCE':
      return 'terra'
  }
}

export function resolveTier(tier: IntelligenceTier | undefined, taskClass: TaskClass): IntelligenceTier {
  return tier || defaultTierForTask(taskClass)
}

export function getTierConfig(tier: IntelligenceTier): TierConfig {
  return TIER_REGISTRY[tier]
}

// ============================================================================
// Routing modes — RELAY_AI_ROUTING selects how the provider chain is ordered.
//
//   free-first (default)  free providers first; paid only as an approved last resort
//   balanced              free first, then approved paid, then remaining free
//   quality-first         approved paid first, free after
//   explicit              one caller-configured model, nothing else
//
// Paid providers never activate without RELAY_AI_PAID_APPROVED=1.
// ============================================================================

export type RoutingMode = 'free-first' | 'balanced' | 'quality-first' | 'explicit'

export type RoutableProvider = 'opencode' | 'groq' | 'longcat' | 'openai'

/** Providers that cost nothing under a subscription/free tier. */
export const FREE_PROVIDERS: readonly RoutableProvider[] = ['opencode', 'groq', 'longcat']

export function isPaidProvider(provider: string): boolean {
  return !FREE_PROVIDERS.includes(provider as RoutableProvider)
}

export function routingMode(): RoutingMode {
  const raw = process.env.RELAY_AI_ROUTING
  if (raw === 'balanced' || raw === 'quality-first' || raw === 'explicit') return raw
  return 'free-first'
}

/** Owner opt-in for paid providers. Off by default — no silent paid spend. */
export function paidProviderApproved(): boolean {
  return process.env.RELAY_AI_PAID_APPROVED === '1'
}

function orderFree(configured: RoutableProvider[], preferred?: RoutableProvider | null): RoutableProvider[] {
  const free = configured.filter((p) => !isPaidProvider(p))
  if (!preferred) return free
  const i = free.indexOf(preferred)
  if (i <= 0) return free
  return [preferred, ...free.slice(0, i), ...free.slice(i + 1)]
}

/**
 * Build the provider order for a mode. `configured` must already be filtered
 * to providers with credentials. Paid entries are appended/inserted only when
 * approved; unapproved paid providers are omitted so they can never fire.
 */
export function orderProviders(
  mode: RoutingMode,
  configured: RoutableProvider[],
  preferred?: RoutableProvider | null,
): RoutableProvider[] {
  const paid = configured.filter((p) => isPaidProvider(p))
  const approvedPaid = paidProviderApproved() ? paid : []
  const free = orderFree(configured, preferred)

  switch (mode) {
    case 'quality-first':
      return [...approvedPaid, ...free]
    case 'balanced': {
      if (approvedPaid.length === 0) return free
      const head = free.slice(0, 1)
      const rest = free.slice(1)
      return [...head, ...approvedPaid, ...rest]
    }
    case 'free-first':
      return [...free, ...approvedPaid]
    case 'explicit':
      // Caller resolves the single explicit model; ordering is not used.
      return []
  }
}

// Terra → Sol only when genuinely warranted. Never automatic for every failure.

export interface EscalationContext {
  taskClass: TaskClass
  primaryTier: IntelligenceTier
  attemptCount: number
  malformedOutput: boolean
  isHighValue: boolean
  qualityFailed: boolean
}

export function shouldEscalateTier(ctx: EscalationContext): { escalate: boolean; toTier: IntelligenceTier; reason: string } {
  const { primaryTier, attemptCount, malformedOutput, isHighValue, qualityFailed } = ctx

  // Sol never escalates further
  if (primaryTier === 'sol') {
    return { escalate: false, toTier: 'sol', reason: '' }
  }

  // Luna → Terra on persistent failure
  if (primaryTier === 'luna' && (malformedOutput || qualityFailed) && attemptCount >= 2) {
    return { escalate: true, toTier: 'terra', reason: 'luna_persistent_failure' }
  }

  // Terra → Sol only for high-value tasks with genuine quality failure
  if (primaryTier === 'terra' && isHighValue && qualityFailed && attemptCount >= 2) {
    return { escalate: true, toTier: 'sol', reason: 'high_value_quality_failure' }
  }

  // Terra → Sol on exhausted attempts for high-value
  if (primaryTier === 'terra' && isHighValue && attemptCount >= 3) {
    return { escalate: true, toTier: 'sol', reason: 'high_value_attempts_exhausted' }
  }

  return { escalate: false, toTier: primaryTier, reason: '' }
}

// Before calling AI, ask: can deterministic code answer this?

export function deterministicCanAnswer(taskClass: TaskClass, hasSchema: boolean): boolean {
  // Structured extraction always benefits from AI interpretation of ambiguity
  if (taskClass === 'FAST_STRUCTURED' && hasSchema) return false
  // Writing tasks always need AI
  if (taskClass === 'INTERACTIVE_WRITING' || taskClass === 'DEEP_WRITING') return false
  // Background intelligence may be deterministic in some call sites
  return false
}
