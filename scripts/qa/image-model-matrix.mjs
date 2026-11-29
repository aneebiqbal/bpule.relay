#!/usr/bin/env node
/**
 * READ-ONLY: enumerate the image-capable models the configured key can use.
 *
 * Writes the machine-readable matrix to stdout (JSON) so the findings can be
 * pasted into src/lib/content/image-provider-model-matrix.md. Never mutates
 * anything; never prints the key.
 *
 * Usage:
 *   node scripts/qa/image-model-matrix.mjs [--key-env OPENAI_API_KEY_IMAGE]
 */
import { readFileSync } from 'node:fs'

function loadEnv(path) {
  try {
    const text = readFileSync(path, 'utf8')
    const env = {}
    for (const line of text.split('\n')) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/)
      if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '')
    }
    return env
  } catch {
    return {}
  }
}

const args = process.argv.slice(2)
const keyEnvArg = args.includes('--key-env') ? args[args.indexOf('--key-env') + 1] : 'OPENAI_API_KEY_IMAGE'
const env = { ...loadEnv('.env.local'), ...process.env }
const key = env[keyEnvArg] || env.OPENAI_API_KEY

if (!key) {
  console.error(`No API key in ${keyEnvArg} or OPENAI_API_KEY`)
  process.exit(2)
}

const res = await fetch('https://api.openai.com/v1/models', {
  headers: { Authorization: `Bearer ${key}` },
})
const status = res.status
if (!res.ok) {
  const body = await res.text().catch(() => '')
  console.log(JSON.stringify({ status, error: body.slice(0, 500) }, null, 2))
  process.exit(1)
}

const body = await res.json()
const models = (body.data ?? []).map((m) => ({
  id: m.id,
  created: m.created,
  shutdown_date: m.shutdown_date ?? null,
  owned_by: m.owned_by ?? null,
}))
const imageish = models.filter((m) => /image|dall|gpt-image|flux|imagen|seedream| Aurora/i.test(m.id))

console.log(JSON.stringify({
  keyEnv: keyEnvArg,
  keyPrefix: `${key.slice(0, 8)}…${key.slice(-4)}`,
  status,
  totalModels: models.length,
  imageModels: imageish,
}, null, 2))
