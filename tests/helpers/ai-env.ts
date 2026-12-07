/**
 * Deterministic AI-provider environment for tests.
 *
 * The real `.env.local` contains production provider keys (including the second
 * Groq key and OpenCode). Tests that assert "no providers" or "Groq absent"
 * must clear ALL of them, not just the one they happen to know about; otherwise
 * the suite passes on a clean machine and fails on a developer laptop.
 */

export const AI_PROVIDER_ENV_KEYS = [
  'OPENAI_API_KEY',
  'GROQ_API_KEY',
  'GROQ_API_KEY_2',
  'LONGCAT_API_KEY',
  'DEEPSEEK_API_KEY',
  'FIREWORKS_API_KEY',
  'OPENCODE_API_KEY',
  'SCOUT_DEEPSEEK_ENABLED',
  'SCOUT_AI_PREFERRED_PROVIDER',
] as const

export type AiEnvSnapshot = Record<string, string | undefined>

export function snapshotAiProviderEnv(): AiEnvSnapshot {
  const out: AiEnvSnapshot = {}
  for (const key of AI_PROVIDER_ENV_KEYS) out[key] = process.env[key]
  return out
}

export function clearAiProviderEnv(): void {
  for (const key of AI_PROVIDER_ENV_KEYS) delete process.env[key]
}

export function restoreAiProviderEnv(snapshot: AiEnvSnapshot): void {
  for (const key of AI_PROVIDER_ENV_KEYS) {
    if (snapshot[key] === undefined) delete process.env[key]
    else process.env[key] = snapshot[key]
  }
}
