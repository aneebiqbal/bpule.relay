#!/usr/bin/env node
/**
 * READ-ONLY-ish provider probe: generate one real image and save it, so the
 * recommended OPENAI_IMAGE_MODEL is verified against the live API, not just
 * the model list. Usage/cost is printed; the prompt is never written to the
 * ledger (this bypasses the route on purpose).
 *
 * Usage: node scripts/qa/image-generation-probe.mjs <model> <prompt> [outfile]
 */
import { readFileSync, writeFileSync } from 'node:fs'

function loadEnv(path) {
  try {
    const env = {}
    for (const line of readFileSync(path, 'utf8').split('\n')) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/)
      if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '')
    }
    return env
  } catch { return {} }
}

const env = { ...loadEnv('.env.local'), ...process.env }
const model = process.argv[2] || 'gpt-image-1.5'
const prompt = process.argv[3] || 'A minimal flat illustration of a relay baton passing between two hands, warm cream background'
const outfile = process.argv[4] || `qa-artifacts/image-probe-${model}.png`
const key = env.OPENAI_API_KEY_IMAGE || env.OPENAI_API_KEY
if (!key) { console.error('no image key'); process.exit(2) }

const t0 = Date.now()
const res = await fetch('https://api.openai.com/v1/images/generations', {
  method: 'POST',
  headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ model, prompt, n: 1, size: '1536x1024', quality: 'high' }),
})
const latency = Date.now() - t0
const text = await res.text()
let body = null
try { body = JSON.parse(text) } catch {}

if (!res.ok) {
  console.log(JSON.stringify({ model, status: res.status, latencyMs: latency, error: body?.error ?? text.slice(0, 400) }, null, 2))
  process.exit(1)
}

const item = body?.data?.[0]
const b64 = item?.b64_json
if (b64) writeFileSync(outfile, Buffer.from(b64, 'base64'))
console.log(JSON.stringify({
  model,
  status: res.status,
  latencyMs: latency,
  hasImage: Boolean(item?.b64_json || item?.url),
  url: item?.url ?? null,
  savedTo: b64 ? outfile : null,
  bytes: b64 ? Buffer.from(b64, 'base64').length : 0,
  usage: body?.usage ?? null,
}, null, 2))
