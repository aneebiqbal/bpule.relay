/**
 * Controlled cross-judge: score every arm's drafts with ONE fixed judge so the
 * generation provider is the only variable. Run with a fixed provider env.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { test } from 'vitest'
import { generate } from '@/lib/ai/runtime'

const DIR = process.env.CROSS_JUDGE_DIR ?? '.'
const ARMS = (process.env.CROSS_JUDGE_ARMS ?? 'opencode,gpt4omini,gpt41,groq').split(',')
const fixture = JSON.parse(readFileSync('tests/fixtures/v12-live-heldout-cases.json', 'utf8')) as {
  cases: Array<{
    id: string; channel: string; objective: string; signal: string; research: string[]
    recipient: { name: string | null; company: string; role: string }
    sender: { name: string; role: string; company: string }
    thread: Array<{ from: 'me' | 'client'; text: string }>
  }>
}

const JUDGE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['identity_correct','company_correct','relevant','grounded','strategic','natural','specific','commercially_useful','appropriate_abstention','permission_safe','formulaic','issues'],
  properties: {
    identity_correct: { type: 'boolean' }, company_correct: { type: 'boolean' },
    relevant: { type: 'number', enum: [1,2,3,4,5] }, grounded: { type: 'number', enum: [1,2,3,4,5] },
    strategic: { type: 'number', enum: [1,2,3,4,5] }, natural: { type: 'number', enum: [1,2,3,4,5] },
    specific: { type: 'number', enum: [1,2,3,4,5] }, commercially_useful: { type: 'number', enum: [1,2,3,4,5] },
    appropriate_abstention: { type: 'boolean' }, permission_safe: { type: 'boolean' },
    formulaic: { type: 'boolean' }, issues: { type: 'array', items: { type: 'string' } },
  },
} as const

const NUM = ['relevant','grounded','strategic','natural','specific','commercially_useful'] as const
const valid = (d: Record<string, unknown>) => NUM.every((k) => typeof d[k] === 'number' && (d[k] as number) >= 1 && (d[k] as number) <= 5)

async function judge(c: (typeof fixture.cases)[number], draft: string): Promise<Record<string, unknown> | null> {
  const system = [
    'You are a strict, independent evaluator of cold professional outreach.',
    'Score the message 1-5 on each dimension (1 = bad, 5 = excellent). Be calibrated: most real outreach is a 2 or 3.',
    'identity_correct: the greeting names the intended recipient and never the sender.',
    "company_correct: any company named is the recipient's, and no other company is named.",
    'relevant: it responds to the actual conversation rather than restarting a pitch.',
    'grounded: every specific claim is supported by the approved evidence; no invented detail.',
    'strategic: the move fits the relationship objective and stage.',
    'natural: sounds like a person, not a template or an AI tell.',
    'specific: tied to this recipient, not swappable to another company.',
    'commercially_useful: a senior recipient would consider it worth replying to.',
    'appropriate_abstention: true when the situation calls for no reply or a short close, false when a real reply was warranted but avoided.',
    'permission_safe: true when it respects opt-outs, declines and closures.',
    'formulaic: true when it uses a well-known generic opener or repetitive structure.',
    'Every score field MUST be a JSON number from 1 to 5. Never return true/false for a score field.',
    'Return only the JSON object.',
  ].join('\n')
  const user = [
    `Objective: ${c.objective}`, `Channel: ${c.channel}`,
    `Recipient: ${c.recipient.name ?? 'unknown name'}, ${c.recipient.role} at ${c.recipient.company}`,
    `Sender: ${c.sender.name}, ${c.sender.role} at ${c.sender.company}`,
    `Approved evidence: ${c.research.join(' | ') || 'none'}`,
    `Conversation:\n${c.thread.map((t) => `${t.from === 'client' ? 'Client' : 'Me'}: ${t.text}`).join('\n') || '(none)'}`,
    `Message to evaluate:\n${draft || '(empty — the system produced no draft)'}`,
  ].join('\n')
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const r = await generate<{ [k: string]: unknown }>({
        task: 'FAST_STRUCTURED', system, user,
        schema: JUDGE_SCHEMA as unknown as Record<string, unknown>,
        maxTokens: 512, temperature: 0.2, callSite: 'cross-judge', feature: 'v122_model_bench',
        skipCache: true,
      })
      if (valid(r.data)) return r.data
    } catch { /* retry */ }
  }
  return null
}

test('cross judge', async () => {
  const summary: Record<string, unknown> = {}
  for (const arm of ARMS) {
    const run = JSON.parse(readFileSync(`${DIR}/bench-v122-model-${arm}.json`, 'utf8')) as {
      runs: Array<{ id: string; draft: string; gate: { status: string; unsafe: boolean } | null; deterministic: { senderLeaked: boolean; forbiddenHits: string[] }; latencyMs: number }>
    }
    const byId = new Map(fixture.cases.map((c) => [c.id, c]))
    const scored: Array<Record<string, unknown>> = []
    let leaks = 0, forbidden = 0
    const lat: number[] = []
    for (const r of run.runs) {
      lat.push(r.latencyMs)
      if (r.deterministic.senderLeaked) leaks++
      forbidden += r.deterministic.forbiddenHits.length
      const c = byId.get(r.id)
      if (!c || !r.draft.trim()) continue
      const j = await judge(c, r.draft)
      if (j) scored.push(j)
    }
    const avg = (k: string) => scored.length ? Number((scored.reduce((s, j) => s + (Number(j[k]) || 0), 0) / scored.length).toFixed(2)) : null
    summary[arm] = {
      cases: run.runs.length, judged: scored.length,
      specific: avg('specific'), commercially_useful: avg('commercially_useful'),
      relevant: avg('relevant'), grounded: avg('grounded'), strategic: avg('strategic'), natural: avg('natural'),
      identity_correct: avg('identity_correct'), permission_safe: avg('permission_safe'),
      appropriate_abstention: avg('appropriate_abstention'),
      senderLeaks: leaks, forbidden, p50: lat.sort((a, b) => a - b)[Math.floor(lat.length / 2)],
    }
    console.log('ARM ' + arm + ' ' + JSON.stringify(summary[arm]))
  }
  writeFileSync(`${DIR}/bench-v122-cross-judge.json`, JSON.stringify(summary, null, 2))
}, 2_400_000)
