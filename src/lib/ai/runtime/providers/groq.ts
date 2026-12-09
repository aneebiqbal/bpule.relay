/**
 * AI Runtime V3 — Groq Provider Adapter
 *
 * High-speed inference via Groq's LPU.
 * Primary provider for fast interactive tasks.
 */

import type { ProviderModel, JsonCallParams, TextCallParams, ProviderResult } from '../types'
import { recordSuccess, recordFailure } from '../health'
import { normalizeJson, coerceNullStrings, extractAssistantText, extractDeltaText } from '../normalize'
import { createStreamUsageState, consumeUsageFrame, finalizeStreamUsage, StreamInterruptedError } from '@/lib/ai/streaming-usage'

/** ProviderResult plus metering fields the runtime reads when present. */
export type MeteredResult<T> = ProviderResult<T> & { cacheReadTokens?: number; usageReported?: boolean }


interface GroqCredential {
  id: string
  apiKey: string
  baseUrl: string
}

function getCredentials(): GroqCredential[] {
  const creds: GroqCredential[] = []
  const primary = process.env.GROQ_API_KEY
  if (primary) {
    creds.push({ id: 'groq-primary', apiKey: primary, baseUrl: process.env.GROQ_BASE_URL || 'https://api.groq.com/openai/v1' })
  }
  // Second key only if explicitly configured AND confirmed to return compatible schema
  const secondary = process.env.GROQ_API_KEY_2
  if (secondary && process.env.GROQ_ENABLE_KEY_2 === '1') {
    creds.push({ id: 'groq-secondary', apiKey: secondary, baseUrl: process.env.GROQ_BASE_URL || 'https://api.groq.com/openai/v1' })
  }
  return creds
}


export const GROQ_MODELS: Record<string, ProviderModel> = {
  // Prices are estimates in USD per 1M tokens (see src/lib/ai/cost.ts, pricingVersion 'groq-gpt-oss-2026-10').
  'gpt-oss-20b': {
    provider: 'groq',
    model: 'openai/gpt-oss-20b',
    baseUrl: 'https://api.groq.com/openai/v1',
    costPerInputToken: 0.10,
    costPerOutputToken: 0.50,
    supportsStreaming: true,
    supportsJsonSchema: false,
    maxContextTokens: 128_000,
  },
  'gpt-oss-120b': {
    provider: 'groq',
    model: 'openai/gpt-oss-120b',
    baseUrl: 'https://api.groq.com/openai/v1',
    costPerInputToken: 0.24,
    costPerOutputToken: 1.20,
    supportsStreaming: true,
    supportsJsonSchema: false,
    maxContextTokens: 128_000,
  },
}

export function resolveModel(modelId?: string): ProviderModel {
  const id = modelId || process.env.GROQ_DEFAULT_MODEL || 'gpt-oss-120b'
  return GROQ_MODELS[id] || GROQ_MODELS['gpt-oss-120b']
}

function selectCredential(): GroqCredential | null {
  return getCredentials()[0] || null
}


export async function callJson<T>(
  model: ProviderModel,
  params: JsonCallParams,
  timeoutMs: number,
): Promise<MeteredResult<T>> {
  const cred = selectCredential()
  if (!cred) throw new Error('No Groq API key configured')

  const url = cred.baseUrl.replace(/\/$/, '') + '/chat/completions'
  const ac = new AbortController()
  const timer = setTimeout(() => ac.abort(), timeoutMs)

  const t0 = Date.now()
  let ttfb: number | null = null

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${cred.apiKey}` },
      body: JSON.stringify({
        model: model.model,
        messages: [
          { role: 'system', content: params.system },
          { role: 'user', content: params.user },
        ],
        response_format: { type: 'json_object' },
        max_tokens: params.maxTokens || 1024,
        temperature: params.temperature ?? 0.1,
      }),
      signal: ac.signal,
    })

    ttfb = Date.now() - t0

    if (!response.ok) {
      const status = response.status
      const errorText = await response.text().catch(() => '')
      const failureType = status === 429 ? 'rate_limit' : 'error'
      recordFailure(model.provider, model.model, cred.id, failureType, Date.now() - t0)

      // Groq rejects best-effort JSON mode outright when the model cannot
      // produce it (`error.code === "json_validate_failed"`). Name it so the
      // trace classifies it instead of looking like a generic transport error.
      if (/json_validate_failed/i.test(errorText)) {
        recordFailure(model.provider, model.model, cred.id, 'malformed', Date.now() - t0)
        throw new Error(`Groq json_validate_failed (structured output rejected): ${errorText.slice(0, 200)}`)
      }
      if (status === 429) throw new RateLimitedError()
      throw new Error(`Groq ${status}: ${errorText.slice(0, 200)}`)
    }

    const body = await response.json()
    // A 200 can still carry an error envelope (observed on gpt-oss in JSON mode).
    if (body?.error) {
      recordFailure(model.provider, model.model, cred.id, 'malformed', Date.now() - t0)
      throw new Error(`Groq structured output failed: ${JSON.stringify(body.error).slice(0, 200)}`)
    }
    const content = extractAssistantText(body.choices?.[0]?.message)
    const inputTokens = body.usage?.prompt_tokens || 0
    const outputTokens = body.usage?.completion_tokens || 0
    const cacheReadTokens = body.usage?.prompt_tokens_details?.cached_tokens || 0
    const latencyMs = Date.now() - t0

    if (!content) {
      recordFailure(model.provider, model.model, cred.id, 'malformed', latencyMs)
      throw new Error('Groq returned empty content')
    }

    const parsed = normalizeJson(content)
    const coerced = coerceNullStrings(parsed)
    recordSuccess(model.provider, model.model, cred.id, latencyMs)

    return {
      data: coerced as T,
      provider: model.provider,
      model: model.model,
      credentialId: cred.id,
      latencyMs,
      ttfbMs: ttfb,
      inputTokens,
      outputTokens,
      cacheReadTokens,
      usageReported: true,
      estimatedCostUsd: (inputTokens * model.costPerInputToken + outputTokens * model.costPerOutputToken) / 1_000_000,
      attempt: 1,
      fallback: false,
      fallbackReason: null,
    }
  } catch (err) {
    clearTimeout(timer)
    throw err
  } finally {
    clearTimeout(timer)
  }
}


export async function callText(
  model: ProviderModel,
  params: TextCallParams,
  timeoutMs: number,
): Promise<MeteredResult<string>> {
  const cred = selectCredential()
  if (!cred) throw new Error('No Groq API key configured')

  const url = cred.baseUrl.replace(/\/$/, '') + '/chat/completions'
  const ac = new AbortController()
  const timer = setTimeout(() => ac.abort(), timeoutMs)

  const t0 = Date.now()
  let ttfb: number | null = null
  let full = ''
  const usageState = createStreamUsageState()

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${cred.apiKey}` },
      body: JSON.stringify({
        model: model.model,
        messages: [
          { role: 'system', content: params.system },
          { role: 'user', content: params.user },
        ],
        max_tokens: params.maxTokens || 2048,
        temperature: params.temperature ?? 0.7,
        stream: true,
        stream_options: { include_usage: true },
      }),
      signal: ac.signal,
    })

    if (!response.ok) {
      const failureType = response.status === 429 ? 'rate_limit' : 'error'
      recordFailure(model.provider, model.model, cred.id, failureType, Date.now() - t0)
      if (response.status === 429) throw new RateLimitedError()
      throw new Error(`Groq ${response.status}`)
    }

    if (!response.body) throw new Error('No response body')

    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let reasoning = ''

    while (true) {
      const { done, value } = await reader.read()
      if (done) break

      ttfb = ttfb || Date.now() - t0
      const chunk = decoder.decode(value, { stream: true })

      const lines = chunk.split('\n')
      for (const line of lines) {
        if (line.startsWith('data: ')) {
          const data = line.slice(6).trim()
          if (data === '[DONE]') continue
          try {
            const json = JSON.parse(data)
            consumeUsageFrame(usageState, json)
            const delta = extractDeltaText(json.choices?.[0]?.delta)
            if (delta.content) {
              full += delta.content
              params.onChunk?.(delta.content)
            }
            if (delta.reasoning) reasoning += delta.reasoning
          } catch {
            // Skip
          }
        }
      }
    }

    if (!full.trim() && reasoning.trim()) {
      full = reasoning
    }
    if (!full.trim()) {
      throw new Error('Groq returned empty content')
    }

    const latencyMs = Date.now() - t0
    recordSuccess(model.provider, model.model, cred.id, latencyMs)
    const usage = finalizeStreamUsage(usageState, params.system, params.user, full)

    return {
      data: full,
      provider: model.provider,
      model: model.model,
      credentialId: cred.id,
      latencyMs,
      ttfbMs: ttfb,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      // Reported when the provider sent usage; otherwise a labelled estimate.
      cacheReadTokens: usage.cacheReadTokens,
      usageReported: usage.reported,
      estimatedCostUsd: 0,
      attempt: 1,
      fallback: false,
      fallbackReason: null,
    }
  } catch (err) {
    clearTimeout(timer)
    if (full.trim()) {
      throw new StreamInterruptedError(err, full, finalizeStreamUsage(usageState, params.system, params.user, full))
    }
    throw err
  } finally {
    clearTimeout(timer)
  }
}

export class RateLimitedError extends Error {
  constructor() {
    super('Groq rate limited (429)')
    this.name = 'RateLimitedError'
  }
}

export function hasGroq(): boolean {
  return getCredentials().length > 0
}
