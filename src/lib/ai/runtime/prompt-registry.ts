/**
 * AI Runtime V3 — Prompt registry
 *
 * A prompt is defined once, in code, with an explicit version. The version is
 * part of the result-cache key and is written to every trace, so a prompt
 * change is visible in telemetry and never served from a stale cache entry.
 *
 * No database table: prompts are reviewed and shipped like any other code.
 */

export interface PromptDefinition<TInput> {
  /** Stable identifier, e.g. 'studio.research.plan'. */
  id: string
  /** Bump on every change to `system` or `buildUser` (e.g. 'v1', '2026-11-28'). */
  version: string
  /** System prompt, or a builder when it depends on the input. */
  system: string | ((input: TInput) => string)
  buildUser: (input: TInput) => string
}

export interface DefinedPrompt<TInput> {
  readonly id: string
  readonly version: string
  /** `${id}@${version}` — pass as `promptVersion` to generate(). */
  readonly promptVersion: string
  system(input: TInput): string
  buildUser(input: TInput): string
  /** `{ system, user, promptVersion }`, ready to spread into generate() options. */
  render(input: TInput): { system: string; user: string; promptVersion: string }
}

const registry = new Map<string, DefinedPrompt<any>>()

const ID_PATTERN = /^[a-z0-9][a-z0-9._-]*$/i

/**
 * Define a versioned prompt. Re-defining an id replaces the entry (module
 * reload in development); the returned object is what callers should hold.
 */
export function definePrompt<TInput = void>(definition: PromptDefinition<TInput>): DefinedPrompt<TInput> {
  const { id, version } = definition
  if (!ID_PATTERN.test(id)) throw new Error(`definePrompt: invalid prompt id "${id}"`)
  if (!version || /[@\s]/.test(version)) throw new Error(`definePrompt: invalid version for "${id}"`)

  const promptVersion = `${id}@${version}`
  const system = (input: TInput) => (typeof definition.system === 'function' ? definition.system(input) : definition.system)
  const prompt: DefinedPrompt<TInput> = Object.freeze({
    id,
    version,
    promptVersion,
    system,
    buildUser: definition.buildUser,
    render: (input: TInput) => ({ system: system(input), user: definition.buildUser(input), promptVersion }),
  })
  registry.set(id, prompt)
  return prompt
}

export function getPrompt(id: string): DefinedPrompt<any> | undefined {
  return registry.get(id)
}

/** Every registered prompt version, for diagnostics. */
export function listPrompts(): Array<{ id: string; version: string; promptVersion: string }> {
  return [...registry.values()].map(({ id, version, promptVersion }) => ({ id, version, promptVersion }))
}

/** Test helper. */
export function clearPromptRegistry(): void {
  registry.clear()
}
