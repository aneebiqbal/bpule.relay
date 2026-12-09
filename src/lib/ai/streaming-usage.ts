/**
 * Streaming token usage capture.
 *
 * OpenAI-compatible providers only send `usage` on a streamed response when the
 * request asks for it (`stream_options.include_usage`), and some gateways omit
 * it entirely. This module reads usage when the provider sends it and otherwise
 * returns a clearly-labelled character estimate, so cost metering never mistakes
 * an estimate for a provider-reported number.
 */
export interface StreamUsage {
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  /** True only when the provider reported these counts. */
  reported: boolean
}

export interface StreamUsageState {
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  reported: boolean
}

export function createStreamUsageState(): StreamUsageState {
  return { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, reported: false }
}

function num(value: unknown): number | null {
  const n = Number(value)
  return Number.isFinite(n) && n >= 0 ? n : null
}

/**
 * Merge one SSE frame's usage into the accumulator. Handles OpenAI chat
 * (`usage`), Anthropic messages (`message_start.message.usage`,
 * `message_delta.usage`) and OpenAI responses (`response.usage`). Unknown
 * shapes are ignored so a malformed frame never breaks the stream.
 */
export function consumeUsageFrame(state: StreamUsageState, frame: unknown): void {
  if (!frame || typeof frame !== 'object') return
  const f = frame as Record<string, any>
  const usage = f.usage ?? f.message?.usage ?? f.response?.usage
  if (!usage || typeof usage !== 'object') return
  const input = num(usage.prompt_tokens ?? usage.input_tokens)
  const output = num(usage.completion_tokens ?? usage.output_tokens)
  const cached = num(usage.prompt_tokens_details?.cached_tokens ?? usage.cache_read_input_tokens)
  if (input != null) state.inputTokens = input
  if (output != null) state.outputTokens = output
  if (cached != null) state.cacheReadTokens = cached
  if (input != null || output != null) state.reported = true
}

/** Real usage when the provider sent it; a labelled estimate when it did not. */
export function finalizeStreamUsage(
  state: StreamUsageState,
  system: string,
  user: string,
  outputText: string,
): StreamUsage {
  if (state.reported) {
    return {
      inputTokens: state.inputTokens,
      outputTokens: state.outputTokens,
      cacheReadTokens: state.cacheReadTokens,
      reported: true,
    }
  }
  return {
    inputTokens: Math.ceil((system.length + user.length) / 4),
    outputTokens: Math.ceil(outputText.length / 4),
    cacheReadTokens: 0,
    reported: false,
  }
}

/** Raised when a stream dies after emitting content; carries the billable partial. */
export class StreamInterruptedError extends Error {
  constructor(cause: unknown, readonly partialText: string, readonly usage: StreamUsage) {
    super(`Stream interrupted after ${partialText.length} chars: ${cause instanceof Error ? cause.message : String(cause)}`)
    this.name = 'StreamInterruptedError'
  }
}

export function partialStreamUsage(err: unknown): { text: string; usage: StreamUsage } | null {
  if (err instanceof StreamInterruptedError) return { text: err.partialText, usage: err.usage }
  return null
}
