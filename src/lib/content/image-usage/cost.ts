/**
 * Image cost estimation.
 *
 * The images API returns token usage, not a price, so every figure here is an
 * estimate and is persisted with `estimated = true`. Rates are USD per 1M
 * tokens, matching OpenAI's published gpt-image rates. An unknown model returns
 * null rather than a made-up number.
 */

export interface ImageProviderUsage {
  input_tokens?: number
  input_tokens_details?: { image_tokens?: number; text_tokens?: number }
  output_tokens?: number
  output_tokens_details?: { image_tokens?: number; text_tokens?: number }
}

export interface ImageCostEstimate {
  costUsd: number | null
  estimated: boolean
}

interface ImageRate {
  inputTextPerMillion: number
  inputImagePerMillion: number
  outputTextPerMillion: number
  outputImagePerMillion: number
}

const GPT_IMAGE_1: ImageRate = {
  inputTextPerMillion: 5,
  inputImagePerMillion: 10,
  outputTextPerMillion: 15,
  outputImagePerMillion: 40,
}

const RATES: Array<{ match: (model: string) => boolean; rate: ImageRate }> = [
  { match: (m) => m === 'gpt-image-1', rate: GPT_IMAGE_1 },
  {
    match: (m) => m.includes('gpt-image-1-mini'),
    rate: { inputTextPerMillion: 5, inputImagePerMillion: 2.5, outputTextPerMillion: 15, outputImagePerMillion: 8 },
  },
  {
    match: (m) => m.includes('gpt-image-1.5') || m === 'chatgpt-image-latest',
    rate: { inputTextPerMillion: 5, inputImagePerMillion: 8, outputTextPerMillion: 15, outputImagePerMillion: 32 },
  },
  {
    match: (m) => m.startsWith('gpt-image-2'),
    rate: { inputTextPerMillion: 5, inputImagePerMillion: 8, outputTextPerMillion: 15, outputImagePerMillion: 30 },
  },
]

function rateFor(model: string): ImageRate | null {
  return RATES.find((entry) => entry.match(model))?.rate ?? null
}

/** Estimated USD cost for one image call. Null when the model or usage is unknown. */
export function estimateImageCost(model: string, usage: ImageProviderUsage | null | undefined): ImageCostEstimate {
  const rate = rateFor(model)
  if (!rate || !usage) return { costUsd: null, estimated: false }

  const inputDetails = usage.input_tokens_details
  const inputText = inputDetails?.text_tokens ?? (inputDetails ? 0 : (usage.input_tokens ?? 0))
  const inputImage = inputDetails?.image_tokens ?? 0
  const outputDetails = usage.output_tokens_details
  const outputText = outputDetails?.text_tokens ?? 0
  const outputImage = outputDetails?.image_tokens ?? (outputDetails ? 0 : (usage.output_tokens ?? 0))

  const costUsd =
    (inputText / 1_000_000) * rate.inputTextPerMillion +
    (inputImage / 1_000_000) * rate.inputImagePerMillion +
    (outputText / 1_000_000) * rate.outputTextPerMillion +
    (outputImage / 1_000_000) * rate.outputImagePerMillion

  return { costUsd: Math.round(costUsd * 1_000_000) / 1_000_000, estimated: true }
}
