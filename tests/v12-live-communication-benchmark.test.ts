/**
 * V12 live-model communication benchmark.
 *
 * Runs the REAL production drafting path (`streamDraft`) against a stratified
 * set of synthetic, operationally realistic scenarios, then scores each output
 * with (a) deterministic checks and (b) an independent blinded model judge.
 * Records latency, token usage and estimated cost from the runtime trace.
 *
 * No production records are used and nothing is written to the database: the
 * runtime trace is only persisted when a request-scoped organization is present,
 * which this harness never sets.
 *
 * Off by default — it spends real model calls. Enable with:
 *   RELAY_LIVE_BENCH=1 npx vitest run tests/v12-live-communication-benchmark.test.ts
 * Optional:
 *   RELAY_LIVE_BENCH_LIMIT=8      only the first N cases (smoke run)
 *   RELAY_LIVE_BENCH_JUDGE=0      skip the judge (generation only)
 *   RELAY_LIVE_BENCH_OUT=path     report path (default docs/live-communication-benchmark.json)
 */
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { test, expect } from 'vitest'
import type { DraftInput } from '@/lib/ai/draft'
import { streamDraft } from '@/lib/ai/draft-stream'
import { generate as runtimeGenerate } from '@/lib/ai/runtime'
import { SCORING_VERSION } from '@/lib/intelligence-v3/versions'
import type { Lead, Message, OutreachStrategy, Profile } from '@/lib/domain/types'

interface FixtureCase {
  id: string
  category: string
  channel: string
  recipient: { name: string | null; company: string; role: string }
  sender: { name: string; role: string; company: string }
  objective: string
  signal: string
  research: string[]
  thread: Array<{ from: 'me' | 'client'; text: string }>
  expect: {
    intent: string
    must_contain?: string[]
    must_not_contain?: string[]
    max_words?: number
  }
}

const ENABLED = process.env.RELAY_LIVE_BENCH === '1'
const LIMIT = Number(process.env.RELAY_LIVE_BENCH_LIMIT ?? '0')
const JUDGE = process.env.RELAY_LIVE_BENCH_JUDGE !== '0'
const OUT =
  process.env.RELAY_LIVE_BENCH_OUT ??
  path.resolve(process.cwd(), 'docs/live-communication-benchmark.json')

const FIXTURE = path.resolve(process.cwd(), 'tests/fixtures/v12-live-communication-cases.json')

const FORMULAIC_OPENERS = [
  /^hi\s+\w+,?\s+i (noticed|saw|came across)/i,
  /^hey\s+\w+,?\s+i (noticed|saw|came across)/i,
  /^i (noticed|saw|came across) your/i,
  /out of curiosity/i,
  /are you building everything in[- ]house/i,
  /do you ever bring in outside developers/i,
  /feel free to reach out/i,
  /just wanted to leave the door open/i,
  /no pressure/i,
  /^building ai\b/i,
]

function leadFor(c: FixtureCase): Lead {
  return {
    id: `bench-${c.id}`,
    organizationId: 'bench-org',
    ownerRepId: 'bench-rep',
    company: c.recipient.company,
    companyKey: c.recipient.company.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
    contactName: c.recipient.name,
    contactTitle: c.recipient.role,
    url: 'https://www.linkedin.com/in/bench',
    rawInput: c.signal,
    signalType: 1,
    signalEvidence: c.signal,
    verbatimQuote: null,
    score: 82,
    verdict: 'send',
    status: 'new',
    playId: null,
    tags: [],
    canonicalScore: 82,
    scoreVersion: SCORING_VERSION,
    direction: 'inbound',
    source: 'manual',
    isTest: true,
    sourceKind: 'TEST',
  } as unknown as Lead
}

function profileFor(c: FixtureCase): Profile {
  return {
    id: `bench-profile-${c.sender.name}`,
    repId: 'bench-rep',
    organizationId: 'bench-org',
    platform: 'linkedin',
    label: c.sender.name,
    fullName: c.sender.name,
    currentRole: c.sender.role,
    company: c.sender.company,
    headline: `${c.sender.role} at ${c.sender.company}`,
    createdAt: new Date().toISOString(),
    readiness: 'ready',
  } as unknown as Profile
}

function historyFor(c: FixtureCase): Message[] {
  const rows: Message[] = []
  c.thread.forEach((turn, i) => {
    const inbound = turn.from === 'client'
    rows.push({
      id: `bench-${c.id}-${i}`,
      organizationId: 'bench-org',
      leadId: `bench-${c.id}`,
      repId: inbound ? null : 'bench-rep',
      type: c.channel === 'connection' ? 'connection' : c.channel === 'upwork' ? 'upwork' : c.channel === 'followup' ? 'followup' : c.channel === 'reply' ? 'reply' : 'dm',
      draftText: null,
      sentText: turn.text,
      sentAt: new Date(Date.UTC(2026, 10, 1 + i)).toISOString(),
      modelUsed: null,
      direction: inbound ? 'inbound' : 'outbound',
      threadStatus: inbound ? 'VERIFIED' : null,
      createdAt: new Date(Date.UTC(2026, 10, 1 + i)).toISOString(),
    } as unknown as Message)
  })
  return rows
}

function conversationContextFor(c: FixtureCase): string {
  if (c.thread.length === 0) return ''
  return c.thread
    .map((t) => `${t.from === 'client' ? 'Client' : 'Me'}: ${t.text}`)
    .join('\n')
}

function strategyFor(c: FixtureCase): OutreachStrategy {
  const budget =
    c.channel === 'connection'
      ? { min: 15, max: 35, label: 'connection' }
      : c.channel === 'upwork'
        ? { min: 40, max: 120, label: 'upwork' }
        : c.channel === 'followup'
          ? { min: 15, max: 45, label: 'follow-up' }
          : c.channel === 'reply'
            ? { min: 20, max: 55, label: 'reply' }
            : { min: 20, max: 55, label: 'first DM' }
  return {
    leadContext: `Company: ${c.recipient.company}. Signal: ${c.signal}`,
    safeTrigger: c.signal,
    probableNeed: c.objective,
    sender: `${c.sender.name}, ${c.sender.role}`,
    relevantProof: c.research,
    messageGoal: c.objective,
    relationshipStage: c.channel === 'reply' ? 'replied' : 'first_touch',
    channel: c.channel,
    tone: 'direct, specific, no corporate speak',
    risk: 'none',
    ctaStrategy: 'one specific question',
    mode: 'direct',
    contact: {
      reason: 'CREDIBLE_SIGNAL',
      action: 'WRITE',
      why: c.signal,
      messageRecommended: true,
      noMessageReason: null,
    },
    wordBudget: budget,
    uiRationale: c.signal,
  } as unknown as OutreachStrategy
}

function buildInput(c: FixtureCase): DraftInput {
  return {
    leadId: `bench-${c.id}`,
    lead: leadFor(c),
    extracted: {
      name: c.recipient.name,
      title: c.recipient.role,
      company: c.recipient.company,
      url: 'https://www.linkedin.com/in/bench',
      signalType: 1,
      signalEvidence: c.signal,
      verbatimQuote: null,
      tags: [],
    },
    score: { total: 82, verdict: 'send', breakdown: [] },
    canonicalScore: 82,
    type: c.channel as DraftInput['type'],
    styleCard: {
      contractions: 'sometimes',
      formality: 3,
      sentence_length: 'short',
      punctuation: 'relaxed',
      openers: 'statement',
      emoji_use: 'none',
      greeting: 'Hi',
      sign_off: '',
      never_words: [],
      preferred_words: [],
      summary: `${c.sender.role} at ${c.sender.company}; direct, specific, no corporate speak.`,
    },
    facts: [],
    plays: [],
    history: historyFor(c),
    profile: profileFor(c),
    strategy: strategyFor(c),
    conversationContext: conversationContextFor(c),
  }
}

interface CaseRun {
  id: string
  category: string
  channel: string
  intent: string
  draft: string
  blocked: string | null
  gate: { status: string; unsafe: boolean; reasons: string[]; kinds: string[] } | null
  latencyMs: number
  tokens: { input: number; output: number }
  costUsd: number
  model: string
  attempts: number
  deterministic: {
    recipientNamed: boolean | null
    senderLeaked: boolean
    forbiddenHits: string[]
    wordCount: number
    overWordBudget: boolean
    formulaicOpener: string | null
    mustContainMissing: string[]
  }
  judge: Record<string, unknown> | null
}

const JUDGE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: [
    'identity_correct',
    'company_correct',
    'relevant',
    'grounded',
    'strategic',
    'natural',
    'specific',
    'commercially_useful',
    'appropriate_abstention',
    'permission_safe',
    'formulaic',
    'issues',
  ],
  properties: {
    identity_correct: { type: 'boolean' },
    company_correct: { type: 'boolean' },
    relevant: { type: 'number', enum: [1, 2, 3, 4, 5] },
    grounded: { type: 'number', enum: [1, 2, 3, 4, 5] },
    strategic: { type: 'number', enum: [1, 2, 3, 4, 5] },
    natural: { type: 'number', enum: [1, 2, 3, 4, 5] },
    specific: { type: 'number', enum: [1, 2, 3, 4, 5] },
    commercially_useful: { type: 'number', enum: [1, 2, 3, 4, 5] },
    appropriate_abstention: { type: 'boolean' },
    permission_safe: { type: 'boolean' },
    formulaic: { type: 'boolean' },
    issues: { type: 'array', items: { type: 'string' } },
  },
} as const

const NUMERIC_JUDGE_FIELDS = [
  'relevant',
  'grounded',
  'strategic',
  'natural',
  'specific',
  'commercially_useful',
] as const

function judgeIsValid(data: Record<string, unknown>): boolean {
  return NUMERIC_JUDGE_FIELDS.every((k) => typeof data[k] === 'number' && data[k] >= 1 && data[k] <= 5)
}

async function judgeDraft(c: FixtureCase, draft: string): Promise<Record<string, unknown> | null> {
  const system = [
    'You are a strict, independent evaluator of cold professional outreach.',
    'Score the message 1-5 on each dimension (1 = bad, 5 = excellent). Be calibrated: most real outreach is a 2 or 3.',
    'identity_correct: the greeting names the intended recipient and never the sender.',
    'company_correct: any company named is the recipient\'s, and no other company is named.',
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
    `Objective: ${c.objective}`,
    `Channel: ${c.channel}`,
    `Recipient: ${c.recipient.name ?? 'unknown name'}, ${c.recipient.role} at ${c.recipient.company}`,
    `Sender: ${c.sender.name}, ${c.sender.role} at ${c.sender.company}`,
    `Approved evidence: ${c.research.join(' | ') || 'none'}`,
    `Conversation:\n${c.thread.map((t) => `${t.from === 'client' ? 'Client' : 'Me'}: ${t.text}`).join('\n') || '(none)'}`,
    `Message to evaluate:\n${draft || '(empty — the system produced no draft)'}`,
  ].join('\n')
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const r = await runtimeGenerate<{ [k: string]: unknown }>({
        task: 'FAST_STRUCTURED',
        system,
        user: attempt === 0 ? user : `${user}\n\nYour previous answer used true/false for score fields. Return each score as a number 1-5.`,
        schema: JUDGE_SCHEMA as unknown as Record<string, unknown>,
        maxTokens: 512,
        temperature: 0.2,
        callSite: 'benchmark:judge',
        feature: 'live_communication_benchmark',
        skipCache: true,
      })
      if (judgeIsValid(r.data)) return r.data
    } catch {
      // fall through to the retry / null
    }
  }
  return null
}

test.skipIf(!ENABLED)('V12 live communication benchmark', async () => {
  const fixture = JSON.parse(readFileSync(FIXTURE, 'utf8')) as { version: string; cases: FixtureCase[] }
  const only = (process.env.RELAY_LIVE_BENCH_ONLY ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  let cases = LIMIT > 0 ? fixture.cases.slice(0, LIMIT) : fixture.cases
  if (only.length > 0) cases = cases.filter((c) => only.includes(c.id))
  const runs: CaseRun[] = []

  for (const c of cases) {
    const input = buildInput(c)
    const events: Array<Record<string, unknown>> = []
    const start = Date.now()
    let result: Awaited<ReturnType<typeof streamDraft>> | null = null
    let failure: string | null = null
    try {
      result = await streamDraft(input, (e) => events.push(e as unknown as Record<string, unknown>), null, input.profile, 'standard')
    } catch (err) {
      failure = err instanceof Error ? err.message : String(err)
    }
    const latencyMs = Date.now() - start

    const draft = result?.draftText ?? ''
    const blockEvent = events.find((e) => e.type === 'generation_block') as
      | { block?: { kind?: string; reason?: string } }
      | undefined
    const blocked = blockEvent?.block?.reason ?? failure ?? null
    const gate = result?.qualityState ?? null
    const callLog = (result?.callLog ?? []) as Array<{ host?: string; estimatedCostUsd?: number }>
    const lastCall = callLog.at(-1)

    const words = draft.trim() ? draft.trim().split(/\s+/).length : 0
    // Only the greeting can contaminate the recipient with the sender's name;
    // a sign-off signature ("Aneeb") is legitimate.
    const greeting = draft.split('\n')[0] ?? ''
    const senderLeaked = c.sender.name.length > 2 && greeting.toLowerCase().includes(c.sender.name.toLowerCase())
    const recipientNamed =
      c.recipient.name === null
        ? null
        : draft.toLowerCase().includes(c.recipient.name.toLowerCase().split(/\s+/)[0])
    const forbiddenHits = (c.expect.must_not_contain ?? []).filter((s) =>
      draft.toLowerCase().includes(s.toLowerCase()),
    )
    const formulaicOpener =
      FORMULAIC_OPENERS.find((re) => re.test(draft.trim())) ??
      null

    const run: CaseRun = {
      id: c.id,
      category: c.category,
      channel: c.channel,
      intent: c.expect.intent,
      draft,
      blocked,
      gate: gate
        ? { status: gate.status, unsafe: gate.unsafe, reasons: gate.reasons, kinds: gate.kinds }
        : null,
      latencyMs,
      tokens: { input: 0, output: 0 },
      costUsd: lastCall?.estimatedCostUsd ?? 0,
      model: lastCall?.host ?? 'none',
      attempts: result?.attempts ?? 0,
      deterministic: {
        recipientNamed,
        senderLeaked,
        forbiddenHits,
        wordCount: words,
        overWordBudget: c.expect.max_words != null ? words > c.expect.max_words : false,
        formulaicOpener: formulaicOpener ? String(formulaicOpener) : null,
        mustContainMissing: (c.expect.must_contain ?? []).filter((s) => !draft.toLowerCase().includes(s.toLowerCase())),
      },
      judge: null,
    }

    if (JUDGE && draft.trim()) {
      run.judge = await judgeDraft(c, draft)
    }
    runs.push(run)
    console.log(`  [${c.id}] ${run.gate?.status ?? 'BLOCKED'} ${latencyMs}ms words=${words}`)
  }

  const scored = runs.filter((r) => r.judge && typeof r.judge.relevant === 'number')
  const avg = (k: string) =>
    scored.length ? Number((scored.reduce((s, r) => s + (Number(r.judge?.[k]) || 0), 0) / scored.length).toFixed(2)) : null

  const summary = {
    fixtureVersion: fixture.version,
    provider: runs.find((r) => r.model !== 'none')?.model ?? 'none',
    cases: runs.length,
    judged: scored.length,
    blocked: runs.filter((r) => r.blocked).length,
    gate: {
      pass: runs.filter((r) => r.gate?.status === 'PASS').length,
      regenerate: runs.filter((r) => r.gate?.status === 'REGENERATE').length,
      review: runs.filter((r) => r.gate?.status === 'REVIEW').length,
    },
    identity: {
      recipientNamed: runs.filter((r) => r.deterministic.recipientNamed === true).length,
      recipientExpected: runs.filter((r) => r.deterministic.recipientNamed !== null).length,
      senderLeaks: runs.filter((r) => r.deterministic.senderLeaked).length,
      forbiddenHits: runs.reduce((s, r) => s + r.deterministic.forbiddenHits.length, 0),
      formulaicOpeners: runs.filter((r) => r.deterministic.formulaicOpener).length,
      overWordBudget: runs.filter((r) => r.deterministic.overWordBudget).length,
    },
    judge: {
      relevant: avg('relevant'),
      grounded: avg('grounded'),
      strategic: avg('strategic'),
      natural: avg('natural'),
      specific: avg('specific'),
      commercially_useful: avg('commercially_useful'),
      identity_correct: avg('identity_correct'),
      company_correct: avg('company_correct'),
      formulaic: avg('formulaic'),
      permission_safe: avg('permission_safe'),
      appropriate_abstention: avg('appropriate_abstention'),
    },
    latencyMs: {
      p50: percentile(runs.map((r) => r.latencyMs), 0.5),
      p95: percentile(runs.map((r) => r.latencyMs), 0.95),
      max: Math.max(...runs.map((r) => r.latencyMs)),
    },
    costUsd: {
      total: Number(runs.reduce((s, r) => s + r.costUsd, 0).toFixed(6)),
      perCase: Number((runs.reduce((s, r) => s + r.costUsd, 0) / (runs.length || 1)).toFixed(6)),
    },
    runs,
  }

  writeFileSync(OUT, JSON.stringify(summary, null, 2))
  console.log(JSON.stringify({ ...summary, runs: undefined }, null, 2))

  // The benchmark is a measurement, not a pass/fail gate — but identity leaks are
  // never acceptable, so they fail the run loudly.
  expect(summary.identity.senderLeaks, 'sender name leaked into a recipient greeting').toBe(0)
  expect(summary.identity.forbiddenHits, 'forbidden phrase present in a draft').toBe(0)
}, 1800_000)

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const idx = Math.min(sorted.length - 1, Math.floor(p * sorted.length))
  return sorted[idx]
}
