#!/usr/bin/env node
/**
 * READ-ONLY probe: raw chat completions from each configured key, on a
 * Studio-style structured prompt. Prints status, finish_reason, usage and a
 * bounded body excerpt per attempt. Never prints the key.
 *
 * Usage: node scripts/qa/chat-completion-probe.mjs [attempts] [model]
 */
import { readFileSync } from 'node:fs'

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
const args = process.argv.slice(2)
const attempts = Number(args[0] || 5)
const model = args[1] || env.SCOUT_AI_LUNA_MODEL || 'gpt-4o-mini'
const baseUrl = (env.OPENAI_CHAT_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, '')
const arg = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null)
const maxTokens = Number(arg('--max-tokens') || 1024)
const useSchema = !args.includes('--no-schema')

const keys = [
  ['OPENAI_API_KEY', env.OPENAI_API_KEY],
  ['OPENAI_API_KEY_IMAGE', env.OPENAI_API_KEY_IMAGE],
].filter(([, v]) => v)

const system = 'You are a Studio research assistant. Return one JSON object only.'
const user = 'Extract the company and role from: "Alex Rivera\\nRecruiter\\nI work for CometHire as their lead recruiter." Respond as {"company":string,"role":string}.'

for (const [name, key] of keys) {
  for (let i = 1; i <= attempts; i++) {
    const t0 = Date.now()
    let out
    try {
      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
        body: JSON.stringify({
          model,
          messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
          ...(useSchema ? { response_format: { type: 'json_object' } } : {}),
          max_tokens: maxTokens,
          temperature: 0.1,
        }),
      })
      const text = await res.text()
      let parsed = null
      try { parsed = JSON.parse(text) } catch {}
      const choice = parsed?.choices?.[0]
      out = {
        key: name,
        attempt: i,
        status: res.status,
        latencyMs: Date.now() - t0,
        finishReason: choice?.finish_reason ?? null,
        contentChars: typeof choice?.message?.content === 'string' ? choice.message.content.length : null,
        content: typeof choice?.message?.content === 'string' ? choice.message.content.slice(0, 300) : null,
        usage: parsed?.usage ?? null,
        error: parsed?.error ?? text.slice(0, 300),
      }
    } catch (err) {
      out = { key: name, attempt: i, status: 'THROW', error: String(err).slice(0, 300) }
    }
    console.log(JSON.stringify(out))
  }
}
