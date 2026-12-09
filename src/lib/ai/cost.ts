/**
 * AI cost metering.
 *
 * Source of truth for per-model pricing is the provider model registries
 * (`GROQ_MODELS`, `OPENAI_MODELS`, `LONGCAT_MODELS`, `OPENCODE_MODELS`), which
 * already carry the real per-1M-token rates and are the same objects the router
 * resolves models from. This module indexes them so cost can never drift from
 * routing. The legacy tier rates below stay for callers that only know a cost
 * tier (the direct telemetry path); provider invoices remain the final truth.
 *
 * v2.2: DeepSeek rates kept for reference but unused when disabled.
 */
import { isDeepseekPeakHour } from '@/lib/ai/config'
import type { ProviderModel } from '@/lib/ai/runtime/types'
import { GROQ_MODELS } from '@/lib/ai/runtime/providers/groq'
import { LONGCAT_MODELS } from '@/lib/ai/runtime/providers/longcat'
import { OPENAI_MODELS } from '@/lib/ai/runtime/providers/openai'
import { OPENCODE_MODELS } from '@/lib/ai/runtime/providers/opencode'

export type CostTier = 'tier1' | 'tier2' | 'tier3' | 'tier4'

interface TokenRate {
  inputPerMillion: number
  outputPerMillion: number
}

/** Groq gpt-oss pricing (now tier1 in extraction chain). */
const TIER1_RATE: TokenRate = { inputPerMillion: 0.1, outputPerMillion: 0.5 }
/** DeepSeek Flash — kept for reference when re-enabled. */
const TIER2_OFF_PEAK: TokenRate = { inputPerMillion: 0.22, outputPerMillion: 0.66 }
const TIER2_PEAK: TokenRate = { inputPerMillion: 0.44, outputPerMillion: 1.32 }
/** DeepSeek Pro — kept for reference when re-enabled. */
const TIER3_OFF_PEAK: TokenRate = { inputPerMillion: 0.66, outputPerMillion: 1.98 }
const TIER3_PEAK: TokenRate = { inputPerMillion: 1.32, outputPerMillion: 3.96 }
/** OpenAI gpt-4o-mini. */
const TIER4_RATE: TokenRate = { inputPerMillion: 0.15, outputPerMillion: 0.6 }

function rateFor(tier: CostTier, at: Date): TokenRate {
  const peak = isDeepseekPeakHour(at)
  switch (tier) {
    case 'tier1':
      return TIER1_RATE
    case 'tier2':
      return peak ? TIER2_PEAK : TIER2_OFF_PEAK
    case 'tier3':
      return peak ? TIER3_PEAK : TIER3_OFF_PEAK
    case 'tier4':
      return TIER4_RATE
  }
}

/** Estimated cost in USD for one call. Token counts are approximate (character/4) when the provider doesn't return usage. */
export function estimateCostUsd(
  tier: CostTier,
  inputTokens: number,
  outputTokens: number,
  at: Date = new Date(),
): number {
  const rate = rateFor(tier, at)
  return (
    (inputTokens / 1_000_000) * rate.inputPerMillion +
    (outputTokens / 1_000_000) * rate.outputPerMillion
  )
}

/** Rough token estimate from character count when a provider response has no usage field. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4)
}

// ============================================================================
// Per-model pricing lookup — derived from the provider registries so routing
// and metering share one source of truth.
// ============================================================================

export interface ModelPricing {
  /** USD per 1M input tokens. */
  inputPerMillion: number
  /** USD per 1M output tokens. */
  outputPerMillion: number
  /**
   * USD per 1M cache-read tokens. shortcut: providers here do not publish a
   * cache discount, so cache reads are billed at the input rate (never under-
   * counted); upgrade when a registry exposes a real cache rate.
   */
  cacheReadPerMillion: number
}

export type PricingLookup =
  | { pricingUnknown: false; pricing: ModelPricing }
  | { pricingUnknown: true; pricing: null }

const PRICING_BY_WIRE_MODEL = new Map<string, ModelPricing>()
const PRICING_BY_ALIAS = new Map<string, ModelPricing>()

function indexRegistry(provider: string, models: Record<string, ProviderModel>): void {
  for (const [alias, model] of Object.entries(models)) {
    const pricing: ModelPricing = {
      inputPerMillion: model.costPerInputToken,
      outputPerMillion: model.costPerOutputToken,
      cacheReadPerMillion: model.costPerInputToken,
    }
    // Wire name is the id the provider actually receives; alias is the key
    // callers may use to resolve it (e.g. groq 'gpt-oss-120b').
    PRICING_BY_WIRE_MODEL.set(`${provider}:${model.model}`, pricing)
    if (!PRICING_BY_ALIAS.has(`${provider}:${alias}`)) {
      PRICING_BY_ALIAS.set(`${provider}:${alias}`, pricing)
    }
  }
}

indexRegistry('groq', GROQ_MODELS)
indexRegistry('longcat', LONGCAT_MODELS)
indexRegistry('openai', OPENAI_MODELS)
indexRegistry('opencode', OPENCODE_MODELS)

/**
 * Look up real pricing for a resolved provider + model. Unknown means this
 * model has no published rate in any registry — never treat that as free.
 */
export function lookupModelPricing(provider: string, modelId: string): PricingLookup {
  const pricing = PRICING_BY_WIRE_MODEL.get(`${provider}:${modelId}`)
    ?? PRICING_BY_ALIAS.get(`${provider}:${modelId}`)
  if (!pricing) return { pricingUnknown: true, pricing: null }
  return { pricingUnknown: false, pricing }
}

/** Cost in USD for measured tokens. Cache reads are priced separately so they stay visible. */
export function costFromPricing(
  pricing: ModelPricing,
  inputTokens: number,
  outputTokens: number,
  cacheReadTokens = 0,
): number {
  const billableInput = Math.max(0, inputTokens - cacheReadTokens)
  return (
    (billableInput * pricing.inputPerMillion +
      cacheReadTokens * pricing.cacheReadPerMillion +
      outputTokens * pricing.outputPerMillion) /
    1_000_000
  )
}

/**
 * Conservative pre-call reservation estimate: whole prompt (chars/4) plus the
 * maximum output budget, priced at the selected model's rates.
 */
export function estimateCallCostUsd(
  pricing: ModelPricing,
  inputChars: number,
  maxOutputTokens: number,
): number {
  return costFromPricing(pricing, Math.ceil(inputChars / 4), maxOutputTokens)
}
