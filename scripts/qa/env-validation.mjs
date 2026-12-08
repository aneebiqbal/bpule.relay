#!/usr/bin/env node
/**
 * Validate the Relay environment without printing secret values.
 *
 *   node scripts/qa/env-validation.mjs [--mode=local|staging|production] \
 *     [--env-file=.env.production]
 *
 * Prints one `KEY present|missing|invalid` line per key plus a boolean result;
 * values are never read into the report. Exits 1 when a required key is absent
 * or has an unsupported provider value.
 */
import { readFileSync, realpathSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const MODES = ['local', 'staging', 'production']

/** Required in every mode. */
export const CORE_KEYS = [
  'RELAY_DB_PROVIDER',
  'RELAY_AUTH_PROVIDER',
  'DATABASE_URL',
  'SERVICE_DATABASE_URL',
  'CRON_SECRET',
]

/** Schema changes need an owner-level DDL connection in production. */
export const PRODUCTION_KEYS = ['RELAY_DDL_DATABASE_URL']

/**
 * Caps are deployment policy with conservative code defaults, so they are
 * required in staging/production but optional locally.
 */
export const AI_BUDGET_KEYS = [
  'RELAY_AI_DAILY_CALLS',
  'RELAY_AI_MONTHLY_CALLS',
  'RELAY_AI_DAILY_CENTS',
  'RELAY_AI_MONTHLY_CENTS',
]

export const DB_PROVIDERS = ['postgres', 'supabase', 'neon']
export const AUTH_PROVIDERS = ['aiven', 'supabase', 'neon']

// The caps are read with Number(); a non-numeric value would silently fall back
// to the code default, so validation rejects it rather than reporting "present".
const NON_NEGATIVE_INTEGER = /^\d+$/

export function requiredKeysForMode(mode) {
  const required = [...CORE_KEYS]
  if (mode !== 'local') required.push(...AI_BUDGET_KEYS)
  if (mode === 'production') required.push(...PRODUCTION_KEYS)
  return required
}

function present(env, key) {
  return typeof env[key] === 'string' && env[key].trim() !== ''
}

/**
 * Build a secret-free report. Each entry carries only the key name, booleans,
 * and a short hint; the caller's value is never copied into the result.
 */
export function validateEnv(env = process.env, mode = 'production') {
  const resolvedMode = MODES.includes(mode) ? mode : 'production'
  const report = []

  for (const key of requiredKeysForMode(resolvedMode)) {
    const isPresent = present(env, key)
    let valid = isPresent
    let hint = isPresent ? '' : 'required'
    if (isPresent && key === 'RELAY_DB_PROVIDER' && !DB_PROVIDERS.includes(env[key])) {
      valid = false
      hint = `unsupported provider; expected ${DB_PROVIDERS.join('|')}`
    }
    if (isPresent && key === 'RELAY_AUTH_PROVIDER' && !AUTH_PROVIDERS.includes(env[key])) {
      valid = false
      hint = `unsupported provider; expected ${AUTH_PROVIDERS.join('|')}`
    }
    if (isPresent && AI_BUDGET_KEYS.includes(key) && !NON_NEGATIVE_INTEGER.test(env[key].trim())) {
      valid = false
      hint = 'must be a non-negative integer'
    }
    report.push({ key, present: isPresent, valid, required: true, hint })
  }

  if (resolvedMode === 'local') {
    for (const key of AI_BUDGET_KEYS) {
      report.push({
        key,
        present: present(env, key),
        valid: true,
        required: false,
        hint: present(env, key) ? '' : 'optional locally: the code default applies',
      })
    }
  }

  return {
    mode: resolvedMode,
    ok: report.filter((entry) => entry.required).every((entry) => entry.valid),
    issues: report.filter((entry) => entry.required && !entry.valid).map((entry) => entry.key),
    report,
  }
}

export function formatReport(result) {
  const lines = result.report.map((entry) => {
    const state = !entry.present ? 'missing' : entry.valid ? 'present' : 'invalid'
    const suffix = entry.hint ? ` (${entry.hint})` : ''
    return `  ${entry.key} ${state}${suffix}`
  })
  const verdict = result.ok
    ? 'RESULT: PASS'
    : `RESULT: FAIL (missing/invalid: ${result.issues.join(', ') || 'none'})`
  return [`Relay environment validation (mode: ${result.mode})`, ...lines, verdict].join('\n')
}

/** Minimal .env loader: no expansion, existing process env wins. */
function loadEnvFile(file) {
  let text
  try {
    text = readFileSync(file, 'utf8')
  } catch {
    return
  }
  for (const line of text.split('\n')) {
    const match = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/)
    if (!match) continue
    const value = match[2].trim().replace(/^["']|["']$/g, '')
    if (!(match[1] in process.env)) process.env[match[1]] = value
  }
}

function main() {
  const args = process.argv.slice(2)
  const mode = args.find((arg) => arg.startsWith('--mode='))?.split('=')[1] ?? 'production'
  const envFile = args.find((arg) => arg.startsWith('--env-file='))?.split('=')[1]
  if (!MODES.includes(mode)) {
    console.error(`Unsupported mode "${mode}". Use --mode=${MODES.join('|')}.`)
    process.exit(2)
  }
  if (envFile) loadEnvFile(envFile)

  const result = validateEnv(process.env, mode)
  console.log(formatReport(result))
  process.exitCode = result.ok ? 0 : 1
}

const isCliEntry = (() => {
  const entry = process.argv[1]
  if (!entry) return false
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url))
  } catch {
    return import.meta.url === pathToFileURL(entry).href
  }
})()

if (isCliEntry) main()
