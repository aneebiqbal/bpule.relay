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
 *
 * Set selection (default dev):
 *   RELAY_LIVE_BENCH_SET=dev|heldout|v122heldout|v123heldout|all
 *     dev          tests/fixtures/v12-live-communication-cases.json (51 cases)
 *     heldout      tests/fixtures/v12-live-heldout-cases.json (28 V12.1 unseen cases)
 *     v122heldout  tests/fixtures/v122-live-heldout-cases.json (42 V12.2 unseen cases)
 *     v123heldout  tests/fixtures/v123-live-heldout-cases.json (39 V12.3 unseen cases)
 *     v134identity tests/fixtures/v134-identity-cases.json (9 V13.4 identity cases)
 *     v141conversion tests/fixtures/v141-conversion-cases.json (8 V14.1 targeting cases)
 *     all          all six fixtures concatenated
 *
 * Optional:
 *   RELAY_LIVE_BENCH_LIMIT=8            only the first N selected cases (smoke run)
 *   RELAY_LIVE_BENCH_ONLY=id1,id2       only these case ids (still set-scoped)
 *   RELAY_LIVE_BENCH_JUDGE=0            skip the judge (generation only)
 *   RELAY_LIVE_BENCH_JUDGE_MODEL=provider/model
 *                                        fixed judge provider/model (e.g.
 *                                        openai/gpt-4o-mini, opencode/glm-5.3-flash,
 *                                        groq/gpt-oss-120b, longcat/LongCat-2.0).
 *                                        Default: the runtime's preferred provider
 *                                        (same-family judge, V12.1/V12.2 behaviour).
 *   RELAY_LIVE_BENCH_JUDGE_FILE=path    re-judge the drafts in an existing run JSON
 *                                        with the configured judge; writes a scored copy
 *   RELAY_LIVE_BENCH_AB=pathA,pathB     paired mode: re-judge the SAME case ids in two
 *                                        run JSONs with the configured judge and emit
 *                                        per-case deltas + sample sizes
 *   RELAY_LIVE_BENCH_SAMPLES=3          repeat the first SAMPLE_SUBSET cases N times
 *   RELAY_LIVE_BENCH_SAMPLE_SUBSET=5    how many cases a SAMPLES run repeats
 *   RELAY_LIVE_BENCH_HUMAN_REVIEW=1     emit a compact per-case scorecard row
 *   RELAY_LIVE_BENCH_ABLATE=mode        controlled prompt ablation (see below)
 *   RELAY_LIVE_BENCH_OUT=path           report path (default docs/live-communication-benchmark.json)
 *
 * Ablation (RELAY_LIVE_BENCH_ABLATE):
 *   none      the full production prompt (default)
 *   evidence  omit the recipient-evidence block
 *   brief     omit the outreach-strategy (objective) brief
 *   prompt    stripped prompt: no strategy, evidence, proof, few-shot, history,
 *             sender identity, play or role block
 * `streamDraft` builds its prompt internally and exposes no override seam, so
 * the live path applies `ablateInput` (input-level omissions that produce the
 * same prompt) and `ablatePrompt` is the pure reference transform the
 * deterministic tests validate. See docs/RELAY_V12.2_EVAL.md.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it, test } from 'vitest'
import type { DraftInput } from '@/lib/ai/draft'
import { buildUserPrompt, streamDraft } from '@/lib/ai/draft-stream'
import { generate as runtimeGenerate, getLastPhaseTiming } from '@/lib/ai/runtime'
import { getUsageSummary } from '@/lib/ai/budget'
import { SCORING_VERSION } from '@/lib/intelligence-v3/versions'
import type { Lead, Message, OutreachStrategy, Profile } from '@/lib/domain/types'
import { COMMERCIAL_OBJECTIVE_LABEL, type CommercialObjective } from '@/lib/sales/relationship-intelligence'
import type { ContactAction, ContactReason } from '@/lib/relay/revenue-strategy'

export interface FixtureCase {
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
  /** Historical root cause: a style card that stored the sender's name. */
  styleCardGreeting?: string
  /**
   * Per-case contact decision. Defaults to a credible contact; a case can set
   * `messageRecommended: false` / a SKIP action to exercise the no-reason gate.
   */
  contact?: {
    reason: ContactReason
    action: ContactAction
    why?: string
    messageRecommended: boolean
    noMessageReason?: string | null
  }
}

type BenchSet = 'dev' | 'heldout' | 'v122heldout' | 'v123heldout' | 'v134identity' | 'v141conversion' | 'all'
type FixtureSource = 'dev' | 'heldout' | 'v122heldout' | 'v123heldout' | 'v134identity' | 'v141conversion'
export type AblationMode = 'brief' | 'evidence' | 'prompt' | 'none'
type Abstention = 'pass' | 'correct_abstention' | 'unnecessary_blocker' | 'quality_held' | 'unresolved_evidence' | 'regenerate'
type JudgeTier = 'luna' | 'terra' | 'sol'

/**
 * The judge model is a deployment decision, not a generation one: a run should
 * be able to hold the judge fixed while the writer provider changes. `null`
 * means "runtime default" (the preferred provider, same as V12.1/V12.2).
 */
export interface JudgeModelSelection {
  provider: string | null
  model: string | null
  tier: JudgeTier | null
}

const JUDGE_PROVIDERS = new Set(['opencode', 'groq', 'openai', 'longcat'])

/**
 * OpenAI's runtime router picks the model from the intelligence tier, so a
 * requested OpenAI model is mapped to the tier whose default model it is. The
 * actual served model is always read back from the call trace and reported.
 */
const OPENAI_TIER_BY_MODEL: Record<string, JudgeTier> = {
  'gpt-4o-mini': 'luna',
  'gpt-4o': 'terra',
  'gpt-4.1': 'sol',
}

/** Parse `provider/model`; unknown providers fall back to the runtime default. */
export function resolveJudgeModel(value: string | undefined): JudgeModelSelection {
  const raw = (value ?? '').trim()
  if (!raw) return { provider: null, model: null, tier: null }
  const slash = raw.indexOf('/')
  const provider = (slash === -1 ? (/^gpt/i.test(raw) ? 'openai' : 'opencode') : raw.slice(0, slash)).trim().toLowerCase()
  const model = (slash === -1 ? raw : raw.slice(slash + 1)).trim()
  if (!model || !JUDGE_PROVIDERS.has(provider)) return { provider: null, model: null, tier: null }
  const tier = provider === 'openai' ? OPENAI_TIER_BY_MODEL[model] ?? null : null
  return { provider, model, tier }
}

export interface CaseSelection {
  set: BenchSet
  sources: FixtureSource[]
  fixtureVersions: string[]
  cases: FixtureCase[]
}

interface SelectionEnv {
  RELAY_LIVE_BENCH_SET?: string
  RELAY_LIVE_BENCH_LIMIT?: string
  RELAY_LIVE_BENCH_ONLY?: string
  RELAY_LIVE_BENCH_ABLATE?: string
}

const ENABLED = process.env.RELAY_LIVE_BENCH === '1'
const JUDGE = process.env.RELAY_LIVE_BENCH_JUDGE !== '0'
const JUDGE_MODEL = resolveJudgeModel(process.env.RELAY_LIVE_BENCH_JUDGE_MODEL)
const JUDGE_FILE = (process.env.RELAY_LIVE_BENCH_JUDGE_FILE ?? '').trim()
const AB = (process.env.RELAY_LIVE_BENCH_AB ?? '').trim()
const HUMAN_REVIEW = process.env.RELAY_LIVE_BENCH_HUMAN_REVIEW === '1'
const SAMPLES = Math.max(1, Number(process.env.RELAY_LIVE_BENCH_SAMPLES ?? '1') || 1)
const SAMPLE_SUBSET = Math.max(1, Number(process.env.RELAY_LIVE_BENCH_SAMPLE_SUBSET ?? '5') || 5)
const ABLATE = resolveAblation(process.env.RELAY_LIVE_BENCH_ABLATE)
const OUT =
  process.env.RELAY_LIVE_BENCH_OUT ??
  path.resolve(process.cwd(), 'docs/live-communication-benchmark.json')

const DEV_FIXTURE = path.resolve(process.cwd(), 'tests/fixtures/v12-live-communication-cases.json')
const HELDOUT_FIXTURE = path.resolve(process.cwd(), 'tests/fixtures/v12-live-heldout-cases.json')
const V122_HELDOUT_FIXTURE = path.resolve(process.cwd(), 'tests/fixtures/v122-live-heldout-cases.json')
const V123_HELDOUT_FIXTURE = path.resolve(process.cwd(), 'tests/fixtures/v123-live-heldout-cases.json')
const V134_IDENTITY_FIXTURE = path.resolve(process.cwd(), 'tests/fixtures/v134-identity-cases.json')
const V141_CONVERSION_FIXTURE = path.resolve(process.cwd(), 'tests/fixtures/v141-conversion-cases.json')

/** Intents where withholding a draft is the right outcome, not a defect. */
const CORRECT_ABSTENTION_INTENTS = new Set(['opt_out', 'closed', 'closing', 'decline', 'no_action'])

export function readFixture(file: string): { version: string; description?: string; cases: FixtureCase[] } {
  return JSON.parse(readFileSync(file, 'utf8')) as { version: string; description?: string; cases: FixtureCase[] }
}

/** Unknown values fall back to dev so an old invocation keeps its meaning. */
function resolveBenchSet(value: string | undefined): BenchSet {
  if (value === 'heldout' || value === 'v122heldout' || value === 'v123heldout' || value === 'v134identity' || value === 'v141conversion' || value === 'all') return value
  return 'dev'
}

/** Unknown values fall back to none so an old invocation keeps its meaning. */
export function resolveAblation(value: string | undefined): AblationMode {
  return value === 'brief' || value === 'evidence' || value === 'prompt' ? value : 'none'
}

/**
 * Resolve which fixture(s) to run. Kept pure and exported-by-scope so the
 * deterministic tests can prove the selection for every RELAY_LIVE_BENCH_SET.
 */
export function selectBenchmarkCases(env: SelectionEnv = process.env): CaseSelection {
  const set = resolveBenchSet(env.RELAY_LIVE_BENCH_SET)
  const dev = readFixture(DEV_FIXTURE)
  const heldout = readFixture(HELDOUT_FIXTURE)
  const v122 = readFixture(V122_HELDOUT_FIXTURE)
  const v123 = readFixture(V123_HELDOUT_FIXTURE)
  const v134 = readFixture(V134_IDENTITY_FIXTURE)
  const v141 = readFixture(V141_CONVERSION_FIXTURE)

  let cases: FixtureCase[]
  let sources: FixtureSource[]
  let fixtureVersions: string[]
  if (set === 'heldout') {
    cases = heldout.cases
    sources = ['heldout']
    fixtureVersions = [heldout.version]
  } else if (set === 'v122heldout') {
    cases = v122.cases
    sources = ['v122heldout']
    fixtureVersions = [v122.version]
  } else if (set === 'v123heldout') {
    cases = v123.cases
    sources = ['v123heldout']
    fixtureVersions = [v123.version]
  } else if (set === 'v134identity') {
    cases = v134.cases
    sources = ['v134identity']
    fixtureVersions = [v134.version]
  } else if (set === 'v141conversion') {
    cases = v141.cases
    sources = ['v141conversion']
    fixtureVersions = [v141.version]
  } else if (set === 'all') {
    cases = [...dev.cases, ...heldout.cases, ...v122.cases, ...v123.cases, ...v134.cases, ...v141.cases]
    sources = ['dev', 'heldout', 'v122heldout', 'v123heldout', 'v134identity', 'v141conversion']
    fixtureVersions = [dev.version, heldout.version, v122.version, v123.version, v134.version, v141.version]
  } else {
    cases = dev.cases
    sources = ['dev']
    fixtureVersions = [dev.version]
  }

  const limit = Number(env.RELAY_LIVE_BENCH_LIMIT ?? '0')
  if (Number.isFinite(limit) && limit > 0) cases = cases.slice(0, limit)

  const only = (env.RELAY_LIVE_BENCH_ONLY ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  if (only.length > 0) cases = cases.filter((c) => only.includes(c.id))

  return { set, sources, fixtureVersions, cases }
}

// ── Prompt ablation ─────────────────────────────────────────────────────────
//
// `streamDraft` builds its user prompt from the DraftInput and exposes no
// override seam. `ablatePrompt` is the pure reference transform (string in,
// string out) the deterministic tests assert on; `ablateInput` reproduces the
// same omissions on the input so the real generation path sees the ablated
// prompt. Keep the two in sync when the prompt layout changes.

const PROMPT_SECTIONS: RegExp[] = [
  /^Message kind:/m,
  /^## COMMUNICATION BRIEF/m,
  /^## Outreach Strategy/m,
  /^APPROVED FACTS FOR THIS CALL/m,
  /^(?:MATCHED PLAY TEMPLATE|No matched play)/m,
  /^CONTACT ROLE:/m,
  /^(?:MATCHED PAST PROJECT|No relevant past project|No matched past project)/m,
  /^## RECIPIENT EVIDENCE/m,
  /^Conversation so far/m,
  /^THE SENDER IDENTITY/m,
  /^THE LEAD/m,
  /^Return the JSON object/m,
]

function sectionStarts(prompt: string): number[] {
  const indexes: number[] = []
  for (const re of PROMPT_SECTIONS) {
    const m = re.exec(prompt)
    if (m) indexes.push(m.index)
  }
  return indexes.sort((a, b) => a - b)
}

/** Remove one prompt section: from its start marker to the next section marker. */
function removePromptSection(prompt: string, startRe: RegExp): string {
  const starts = sectionStarts(prompt)
  const target = PROMPT_SECTIONS.find((re) => re.source === startRe.source)
  const match = target ? target.exec(prompt) : null
  if (!match) return prompt
  const i = starts.indexOf(match.index)
  const end = i + 1 < starts.length ? starts[i + 1] : prompt.length
  return `${prompt.slice(0, match.index)}${prompt.slice(end)}`
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** Pure prompt transform for one ablation mode. Exported for the deterministic tests. */
export function ablatePrompt(prompt: string, mode: AblationMode): string {
  switch (mode) {
    case 'evidence':
      return removePromptSection(prompt, /^## RECIPIENT EVIDENCE/m)
    case 'brief':
      return removePromptSection(prompt, /^## Outreach Strategy/m)
    case 'prompt':
      return [
        /^## COMMUNICATION BRIEF/m,
        /^## Outreach Strategy/m,
        /^## RECIPIENT EVIDENCE/m,
        /^(?:MATCHED PAST PROJECT|No relevant past project|No matched past project)/m,
        /^Conversation so far/m,
        /^THE SENDER IDENTITY/m,
        /^(?:MATCHED PLAY TEMPLATE|No matched play)/m,
        /^CONTACT ROLE:/m,
      ].reduce((p, re) => removePromptSection(p, re), prompt)
    default:
      return prompt
  }
}

/**
 * Input-level equivalent of `ablatePrompt`, used by the live path. `prompt`
 * keeps the sender profile because `streamDraft` hard-blocks a draft with no
 * profile and no message job; the stripped prompt is therefore the full strip
 * minus that identity block.
 */
export function ablateInput<T extends DraftInput>(input: T, mode: AblationMode): T {
  switch (mode) {
    case 'evidence':
      return { ...input, lead: { ...input.lead, canonicalIntelligence: null } }
    case 'brief':
      return { ...input, strategy: null }
    case 'prompt':
      return {
        ...input,
        strategy: null,
        matchedProof: null,
        matchedProofCards: null,
        fewShotExamples: [],
        history: [],
        plays: [],
        lead: { ...input.lead, canonicalIntelligence: null, tags: [] },
        extracted: { ...input.extracted, signalEvidence: '', verbatimQuote: null },
      }
    default:
      return input
  }
}

/** The user prompt `streamDraft` would build for this input — used by tests only. */
export function promptFor(input: DraftInput): string {
  return buildUserPrompt(input)
}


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

function profileEvidence(value: string, section: string): Record<string, unknown> {
  return { value, line: value, section, uncertainty: 'LOW', ageDays: null }
}

/**
 * A sanitized canonical profile built from the fixture's research strings, so
 * the benchmark exercises the real objective-scoped evidence selector instead
 * of running with no canonical intelligence (the pre-V12.1 gap).
 */
function canonicalFor(c: FixtureCase): Record<string, unknown> {
  const buckets: Record<string, string[]> = {
    positioning: [], products: [], services: [], technicalCapabilities: [],
    initiatives: [], recentPosts: [], achievements: [], problems: [],
    providers: [], inHouseCapabilities: [], interests: [],
  }
  const texts = [...c.research, c.signal]
  for (const text of texts) {
    const lower = text.toLowerCase()
    const put = (bucket: string, only = false) => { if (!only) buckets.recentPosts.push(text); buckets[bucket]?.push(text) }
    if (/\b(?:launch|rebuild|migrat|roll(?:ing)? out|scaling|beta|pilot|program|stabiliz)/.test(lower)) put('initiatives')
    else if (/\b(?:raised|funding|series [abc]|grew|growth|award|published|patent|exit|acqui)/.test(lower)) put('achievements')
    else if (/\b(?:struggle|challenge|bottleneck|slow|expensive|manual|fragmented|legacy|debt|fail)/.test(lower)) put('problems')
    else if (/\b(?:dbt|airflow|pipeline|kubernetes|postgres|react|llm|model|eval|secret manager|vault|integration)/.test(lower)) put('technicalCapabilities')
    else if (/\b(?:in-house|internal team|own team|full-time team)/.test(lower)) put('inHouseCapabilities')
    else if (/\b(?:product|platform|app|saas|tool|marketplace|engine)/.test(lower)) put('products')
    else if (/\b(?:is a|are a|helps|mission|focus|recruiter)/.test(lower)) put('positioning')
    else put('interests')
  }
  const profile = {
    version: 'bench-profile-1',
    extractedAt: new Date().toISOString(),
    positioning: buckets.positioning.map((t) => profileEvidence(t, 'positioning')),
    products: buckets.products.map((t) => profileEvidence(t, 'product')),
    services: buckets.services.map((t) => profileEvidence(t, 'service')),
    technicalCapabilities: buckets.technicalCapabilities.map((t) => profileEvidence(t, 'technical')),
    initiatives: buckets.initiatives.map((t) => profileEvidence(t, 'initiative')),
    businessModel: { value: 'UNKNOWN', uncertainty: 'HIGH', evidence: [] },
    relationship: { value: 'UNKNOWN', uncertainty: 'HIGH', evidence: [] },
    recentPosts: buckets.recentPosts.map((t) => profileEvidence(t, 'post')),
    achievements: buckets.achievements.map((t) => profileEvidence(t, 'achievement')),
    problems: buckets.problems.map((t) => profileEvidence(t, 'problem')),
    providers: buckets.providers.map((t) => profileEvidence(t, 'provider')),
    inHouseCapabilities: buckets.inHouseCapabilities.map((t) => profileEvidence(t, 'inHouse')),
    interests: buckets.interests.map((t) => profileEvidence(t, 'interest')),
    uncertainties: [],
  }
  return { profile }
}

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
    canonicalIntelligence: canonicalFor(c),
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

/** The fixtures use loose objective names; map them onto the canonical enum. */
const FIXTURE_OBJECTIVE_ALIAS: Record<string, CommercialObjective> = {
  peer_relationship: 'peer_partnership',
  product_relevance: 'product_collaboration',
  development_services: 'service_opportunity',
  discovery: 'service_opportunity',
}

function normalizeFixtureObjective(raw: string): CommercialObjective {
  return FIXTURE_OBJECTIVE_ALIAS[raw] ?? (raw as CommercialObjective)
}

function strategyFor(c: FixtureCase): OutreachStrategy {
  const budget =    c.channel === 'connection'
      ? { min: 15, max: 35, label: 'connection' }
      : c.channel === 'upwork'
        ? { min: 40, max: 120, label: 'upwork' }
        : c.channel === 'followup'
          ? { min: 15, max: 45, label: 'follow-up' }
          : c.channel === 'reply'
            ? { min: 20, max: 55, label: 'reply' }
            : { min: 20, max: 55, label: 'first DM' }
  const objective = normalizeFixtureObjective(c.objective)
  return {
    leadContext: `Company: ${c.recipient.company}. Commercial objective: ${objective} (${COMMERCIAL_OBJECTIVE_LABEL[objective]}). Signal: ${c.signal}`,
    safeTrigger: c.signal,
    probableNeed: objective,
    sender: `${c.sender.name}, ${c.sender.role}`,
    relevantProof: c.research,
    messageGoal: objective,
    relationshipStage: c.channel === 'reply' ? 'replied' : 'first_touch',
    channel: c.channel,
    tone: 'direct, specific, no corporate speak',
    risk: 'none',
    ctaStrategy: 'one specific question',
    mode: 'direct',
    contact: {
      reason: c.contact?.reason ?? 'STRONG_FIT',
      action: c.contact?.action ?? 'CONTACT_NOW',
      why: c.contact?.why ?? c.signal,
      messageRecommended: c.contact?.messageRecommended ?? true,
      noMessageReason: c.contact?.noMessageReason ?? null,
    },
    wordBudget: budget,
    uiRationale: c.signal,
  } as unknown as OutreachStrategy
}

export function buildInput(c: FixtureCase, ablation: AblationMode = 'none'): DraftInput {
  return ablateInput({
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
      greeting: c.styleCardGreeting ?? 'Hi',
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
  }, ablation)
}

interface CaseRun {
  id: string
  sample: number
  category: string
  channel: string
  intent: string
  draft: string
  blocked: string | null
  gate: { status: string; unsafe: boolean; reasons: string[]; kinds: string[] } | null
  abstention: Abstention
  latencyMs: number
  /** Opt-in runtime phase breakdown (RELAY_AI_PHASE_TIMING=1); null when disabled. */
  phases: Array<{ name: string; ms: number }> | null
  /** Runtime generation total from the phase timer; excludes upstream prompt build + gate + chunk emission. */
  generationMs: number | null
  tokens: { input: number; output: number; total: number; source: 'call-log' | 'runtime-ledger' | 'none' }
  judgeTokens: { input: number; output: number; total: number }
  costUsd: number
  model: string
  judgeProvider: string
  judgeModel: string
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

interface HumanReviewRow {
  id: string
  sample: number
  draft: string
  gate: string | null
  judge: Record<string, unknown> | null
  issues: string[]
}

interface CaseAggregate {
  id: string
  category: string
  channel: string
  intent: string
  samples: number
  gateStatuses: string[]
  abstentions: string[]
  drafts: string[]
  draftAgreement: number
  judgeCount: number
  judgeMeans: Record<string, number | null>
  judgeStdDevs: Record<string, number | null>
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

interface JudgeResult {
  data: Record<string, unknown>
  trace: { inputTokens: number; outputTokens: number; provider: string; model: string }
}

/**
 * Run one blinded judge call. The judge provider is selected by temporarily
 * pointing the runtime's preferred provider at `JUDGE_MODEL.provider`; the
 * writer's provider is untouched outside this function. The actual provider
 * and model are read back from the trace, because a missing credential or an
 * unknown model id silently falls through the runtime chain.
 */
async function judgeDraft(c: FixtureCase, draft: string): Promise<JudgeResult | null> {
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
    `Approved evidence: ${[
      c.research.join(' | '),
      `Sender profile (approved): ${c.sender.name}, ${c.sender.role} at ${c.sender.company}`,
    ].filter(Boolean).join(' | ') || 'none'}`,
    `Conversation:\n${c.thread.map((t) => `${t.from === 'client' ? 'Client' : 'Me'}: ${t.text}`).join('\n') || '(none)'}`,
    `Message to evaluate:\n${draft || '(empty — the system produced no draft)'}`,
  ].join('\n')
  const prevProvider = process.env.SCOUT_AI_PREFERRED_PROVIDER
  if (JUDGE_MODEL.provider) process.env.SCOUT_AI_PREFERRED_PROVIDER = JUDGE_MODEL.provider
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const r = await runtimeGenerate<{ [k: string]: unknown }>({
          task: 'FAST_STRUCTURED',
          system,
          user: attempt === 0 ? user : `${user}\n\nYour previous answer used true/false for score fields. Return each score as a number 1-5.`,
          schema: JUDGE_SCHEMA as unknown as Record<string, unknown>,
          maxTokens: 512,
          temperature: 0.2,
          modelOverride: JUDGE_MODEL.model ?? undefined,
          tier: JUDGE_MODEL.tier ?? undefined,
          callSite: 'benchmark:judge',
          feature: 'live_communication_benchmark',
          skipCache: true,
        })
        if (judgeIsValid(r.data)) {
          return {
            data: r.data,
            trace: {
              inputTokens: r.trace.inputTokens,
              outputTokens: r.trace.outputTokens,
              provider: r.trace.provider,
              model: r.trace.model,
            },
          }
        }
      } catch {
        // fall through to the retry / null
      }
    }
    return null
  } finally {
    if (JUDGE_MODEL.provider) process.env.SCOUT_AI_PREFERRED_PROVIDER = prevProvider
  }
}

interface CallLogEntry {
  host?: string
  estimatedCostUsd?: number
  inputTokens?: number
  outputTokens?: number
}

/** Token split from the draft call log; 0 until the runtime exposes it there. */
function sumCallLogTokens(callLog: ReadonlyArray<CallLogEntry>): { input: number; output: number; total: number } {
  let input = 0
  let output = 0
  for (const c of callLog) {
    if (typeof c.inputTokens === 'number' && Number.isFinite(c.inputTokens)) input += c.inputTokens
    if (typeof c.outputTokens === 'number' && Number.isFinite(c.outputTokens)) output += c.outputTokens
  }
  return { input, output, total: input + output }
}

/**
 * The runtime records input+output tokens per call in its cost ledger. The
 * draft's `DraftCallLog` does not carry the split yet, so the ledger delta is
 * the authoritative total for a case.
 */
function ledgerTokenTotal(): number {
  return Object.values(getUsageSummary().byFeature).reduce((s, f) => s + f.tokens, 0)
}

function classifyAbstention(run: {
  blocked: string | null
  intent: string
  gate: CaseRun['gate']
}): Abstention {
  if (run.blocked) {
    return CORRECT_ABSTENTION_INTENTS.has(run.intent) ? 'correct_abstention' : 'unnecessary_blocker'
  }
  if (run.gate?.status === 'REVIEW') {
    const kinds = run.gate.kinds ?? []
    const permissionDriven = kinds.includes('permission') || kinds.includes('identity')
    // A closure/opt-out that the gate holds for permission is the correct
    // outcome, not a quality failure.
    if (permissionDriven && CORRECT_ABSTENTION_INTENTS.has(run.intent)) return 'correct_abstention'
    // Unsafe but not a correct abstention: identity/claim/grounding evidence
    // is unresolved on a real opportunity.
    if (run.gate.unsafe) return 'unresolved_evidence'
    // Quality-only failures still return text for the rep to edit and send.
    return 'quality_held'
  }
  if (run.gate?.status === 'REGENERATE') return 'regenerate'
  if (run.gate?.status === 'PASS') return 'pass'
  return 'unnecessary_blocker'
}

function humanReviewRow(run: CaseRun): HumanReviewRow {
  const issues = [
    ...run.deterministic.forbiddenHits.map((h) => `forbidden:${h}`),
    ...run.deterministic.mustContainMissing.map((m) => `missing:${m}`),
    ...(run.deterministic.formulaicOpener ? [`formulaic:${run.deterministic.formulaicOpener}`] : []),
    ...(run.deterministic.overWordBudget ? ['over-word-budget'] : []),
    ...(run.gate?.reasons ?? []),
    ...(((run.judge?.issues as string[] | undefined) ?? [])),
  ]
  return {
    id: run.id,
    sample: run.sample,
    draft: run.draft,
    gate: run.gate?.status ?? (run.blocked ? 'BLOCKED' : null),
    judge: run.judge,
    issues,
  }
}

async function runCase(c: FixtureCase, sample: number): Promise<CaseRun> {
  const input = buildInput(c, ABLATE)
  const events: Array<Record<string, unknown>> = []
  const start = Date.now()
  const ledgerBefore = ledgerTokenTotal()
  let result: Awaited<ReturnType<typeof streamDraft>> | null = null
  let failure: string | null = null
  try {
    result = await streamDraft(input, (e) => events.push(e as unknown as Record<string, unknown>), null, input.profile ?? null, 'standard')
  } catch (err) {
    failure = err instanceof Error ? err.message : String(err)
  }
  const latencyMs = Date.now() - start
  const phaseTiming = getLastPhaseTiming()
  const draftLedgerTokens = Math.max(0, ledgerTokenTotal() - ledgerBefore)

  const draft = result?.draftText ?? ''
  const blockEvent = events.find((e) => e.type === 'generation_block') as
    | { block?: { kind?: string; reason?: string } }
    | undefined
  const blocked = blockEvent?.block?.reason ?? failure ?? null
  const gate = result?.qualityState ?? null
  const callLog = (result?.callLog ?? []) as unknown as CallLogEntry[]
  const callLogTokens = sumCallLogTokens(callLog)
  const lastCall = callLog.at(-1)

  const words = draft.trim() ? draft.trim().split(/\s+/).length : 0
  // Only the greeting can contaminate the recipient with the sender's name;
  // a sign-off signature ("Aneeb") is legitimate. Restrict the check to the
  // leading greeting phrase so a signature on a later line is not a false hit.
  const firstLine = draft.split('\n')[0] ?? ''
  const greetingPhrase = firstLine.split(/[.,!\n]/)[0] ?? ''
  const senderLeaked = c.sender.name.length > 2 && greetingPhrase.toLowerCase().includes(c.sender.name.toLowerCase())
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

  let judge: Record<string, unknown> | null = null
  let judgeTokens = { input: 0, output: 0, total: 0 }
  let judgeProvider = 'none'
  let judgeModel = 'none'
  if (JUDGE && draft.trim()) {
    const judged = await judgeDraft(c, draft)
    if (judged) {
      judge = judged.data
      judgeProvider = judged.trace.provider
      judgeModel = judged.trace.model
      judgeTokens = {
        input: judged.trace.inputTokens,
        output: judged.trace.outputTokens,
        total: judged.trace.inputTokens + judged.trace.outputTokens,
      }
    }
  }

  const run: CaseRun = {
    id: c.id,
    sample,
    category: c.category,
    channel: c.channel,
    intent: c.expect.intent,
    draft,
    blocked,
    gate: gate
      ? { status: gate.status, unsafe: gate.unsafe, reasons: gate.reasons, kinds: gate.kinds }
      : null,
    abstention: 'pass',
    latencyMs,
    phases: phaseTiming?.phases ?? null,
    generationMs: phaseTiming?.totalMs ?? null,
    tokens: {
      input: callLogTokens.input,
      output: callLogTokens.output,
      total: draftLedgerTokens,
      source: callLogTokens.total > 0 ? 'call-log' : draftLedgerTokens > 0 ? 'runtime-ledger' : 'none',
    },
    judgeTokens,
    costUsd: lastCall?.estimatedCostUsd ?? 0,
    model: lastCall?.host ?? 'none',
    judgeProvider,
    judgeModel,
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
    judge,
  }
  run.abstention = classifyAbstention(run)
  return run
}

function mean(values: number[]): number | null {
  const xs = values.filter((v) => Number.isFinite(v))
  return xs.length ? Number((xs.reduce((a, b) => a + b, 0) / xs.length).toFixed(3)) : null
}

function stddev(values: number[]): number | null {
  const xs = values.filter((v) => Number.isFinite(v))
  if (xs.length < 2) return null
  const m = xs.reduce((a, b) => a + b, 0) / xs.length
  return Number(Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / xs.length).toFixed(3))
}

/** Share of samples that produced the modal draft — a stability signal. */
function modalAgreement(values: string[]): number {
  if (values.length <= 1) return 1
  const counts = new Map<string, number>()
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1)
  return Number((Math.max(...counts.values()) / values.length).toFixed(2))
}

function aggregateSamples(runs: CaseRun[]): CaseAggregate[] {
  const byId = new Map<string, CaseRun[]>()
  for (const r of runs) {
    const group = byId.get(r.id) ?? []
    group.push(r)
    byId.set(r.id, group)
  }
  return [...byId.entries()].map(([id, group]) => {
    const first = group[0]
    const judgeValues = (field: (typeof NUMERIC_JUDGE_FIELDS)[number]) =>
      group
        .map((r) => (r.judge ? Number(r.judge[field]) : NaN))
        .filter((v) => Number.isFinite(v))
    const means = Object.fromEntries(NUMERIC_JUDGE_FIELDS.map((f) => [f, mean(judgeValues(f))]))
    const stdDevs = Object.fromEntries(NUMERIC_JUDGE_FIELDS.map((f) => [f, stddev(judgeValues(f))]))
    return {
      id,
      category: first.category,
      channel: first.channel,
      intent: first.intent,
      samples: group.length,
      gateStatuses: group.map((r) => r.gate?.status ?? (r.blocked ? 'BLOCKED' : 'NONE')),
      abstentions: group.map((r) => r.abstention),
      drafts: group.map((r) => r.draft),
      draftAgreement: modalAgreement(group.map((r) => r.draft)),
      judgeCount: group.filter((r) => r.judge && typeof r.judge.relevant === 'number').length,
      judgeMeans: means,
      judgeStdDevs: stdDevs,
    }
  })
}

// ── Paired A/B comparison ─────────────────────────────────────────────────────
//
// Two run JSONs are compared on the SAME case ids with the SAME judge, so the
// judge is not a confound. The helpers are pure and exported for deterministic
// tests; the live path re-judges drafts from both files.

export interface ScoredRun {
  id: string
  category: string
  channel: string
  draft: string
  judge: Record<string, unknown> | null
}

export interface CaseMean {
  id: string
  category: string
  channel: string
  samples: number
  scoredSamples: number
  scores: Record<string, number | null>
}

export interface PairedCase {
  id: string
  category: string
  channel: string
  samplesA: number
  samplesB: number
  a: Record<string, number | null>
  b: Record<string, number | null>
  delta: Record<string, number | null>
}

export interface PairedSummary {
  shared: string[]
  onlyA: string[]
  onlyB: string[]
  cases: PairedCase[]
  aggregate: {
    n: number
    samplesA: number
    samplesB: number
    a: Record<string, number | null>
    b: Record<string, number | null>
    delta: Record<string, number | null>
  }
}

export function selectPairedCaseIds(
  a: Array<{ id: string }>,
  b: Array<{ id: string }>,
): { shared: string[]; onlyA: string[]; onlyB: string[] } {
  const aIds = [...new Set(a.map((r) => r.id))]
  const bIds = [...new Set(b.map((r) => r.id))]
  const bSet = new Set(bIds)
  const aSet = new Set(aIds)
  return {
    shared: aIds.filter((id) => bSet.has(id)),
    onlyA: aIds.filter((id) => !bSet.has(id)),
    onlyB: bIds.filter((id) => !aSet.has(id)),
  }
}

export function meanByCase(
  runs: Array<{ id: string; category?: string; channel?: string; judge: Record<string, unknown> | null }>,
  fields: readonly string[] = NUMERIC_JUDGE_FIELDS,
): CaseMean[] {
  const byId = new Map<string, { id: string; category: string; channel: string; judge: Array<Record<string, unknown> | null> }>()
  for (const r of runs) {
    const group = byId.get(r.id) ?? { id: r.id, category: r.category ?? '', channel: r.channel ?? '', judge: [] }
    group.judge.push(r.judge)
    byId.set(r.id, group)
  }
  return [...byId.values()].map((group) => {
    const values = (field: string) =>
      group.judge
        .map((j) => (j ? Number(j[field]) : NaN))
        .filter((v) => Number.isFinite(v))
    const scored = group.judge.filter((j) => j && fields.some((f) => Number.isFinite(Number(j[f]))))
    return {
      id: group.id,
      category: group.category,
      channel: group.channel,
      samples: group.judge.length,
      scoredSamples: scored.length,
      scores: Object.fromEntries(fields.map((f) => [f, mean(values(f))])),
    }
  })
}

export function pairedDeltas(a: CaseMean[], b: CaseMean[]): PairedSummary {
  const { shared, onlyA, onlyB } = selectPairedCaseIds(a, b)
  const bById = new Map(b.map((c) => [c.id, c]))
  const cases: PairedCase[] = shared.map((id) => {
    const ca = a.find((c) => c.id === id)!
    const cb = bById.get(id)!
    const delta = Object.fromEntries(
      NUMERIC_JUDGE_FIELDS.map((f) => {
        const av = ca.scores[f]
        const bv = cb.scores[f]
        return [f, av != null && bv != null ? Number((bv - av).toFixed(3)) : null]
      }),
    )
    return {
      id,
      category: ca.category,
      channel: ca.channel,
      samplesA: ca.samples,
      samplesB: cb.samples,
      a: ca.scores,
      b: cb.scores,
      delta,
    }
  })
  return {
    shared,
    onlyA,
    onlyB,
    cases,
    aggregate: {
      n: shared.length,
      samplesA: cases.reduce((s, c) => s + c.samplesA, 0),
      samplesB: cases.reduce((s, c) => s + c.samplesB, 0),
      a: Object.fromEntries(NUMERIC_JUDGE_FIELDS.map((f) => [f, mean(cases.map((c) => c.a[f]))])),
      b: Object.fromEntries(NUMERIC_JUDGE_FIELDS.map((f) => [f, mean(cases.map((c) => c.b[f]))])),
      delta: Object.fromEntries(NUMERIC_JUDGE_FIELDS.map((f) => [f, mean(cases.map((c) => c.delta[f]))])),
    },
  }
}

function readRunJson(file: string): ScoredRun[] {
  const parsed = JSON.parse(readFileSync(file, 'utf8')) as { runs?: Array<Partial<ScoredRun>> }
  return (parsed.runs ?? [])
    .filter((r): r is Partial<ScoredRun> => Boolean(r && typeof r.id === 'string'))
    .map((r) => ({
      id: r.id as string,
      category: r.category ?? '',
      channel: r.channel ?? '',
      draft: r.draft ?? '',
      judge: r.judge ?? null,
    }))
}

const FIXTURE_BY_ID: Map<string, FixtureCase> = (() => {
  const map = new Map<string, FixtureCase>()
  for (const f of [DEV_FIXTURE, HELDOUT_FIXTURE, V122_HELDOUT_FIXTURE, V123_HELDOUT_FIXTURE, V141_CONVERSION_FIXTURE]) {
    for (const c of readFixture(f).cases) map.set(c.id, c)
  }
  return map
})()

/** Re-judge the drafts of an existing run JSON with the configured judge. */
async function judgeRunDrafts(file: string, ids?: string[]): Promise<ScoredRun[]> {
  let runs = readRunJson(file)
  if (ids) {
    const wanted = new Set(ids)
    runs = runs.filter((r) => wanted.has(r.id))
  }
  const limit = Number(process.env.RELAY_LIVE_BENCH_LIMIT ?? '0')
  if (Number.isFinite(limit) && limit > 0) runs = runs.slice(0, limit)
  const out: ScoredRun[] = []
  for (const r of runs) {
    const c = FIXTURE_BY_ID.get(r.id)
    if (!c) continue
    const judged = JUDGE && r.draft.trim() ? await judgeDraft(c, r.draft) : null
    out.push({ ...r, judge: judged ? judged.data : JUDGE ? null : r.judge })
  }
  return out
}

function judgeReport() {
  return {
    requested: process.env.RELAY_LIVE_BENCH_JUDGE_MODEL ?? null,
    provider: JUDGE_MODEL.provider,
    model: JUDGE_MODEL.model,
    tier: JUDGE_MODEL.tier,
  }
}

async function runJudgeFileMode(file: string) {
  const runs = await judgeRunDrafts(file)
  const scored = runs.filter((r) => r.judge && typeof r.judge.relevant === 'number')
  const byId = meanByCase(runs)
  const out = {
    mode: 'judge-file',
    file,
    judge: judgeReport(),
    cases: runs.length,
    judged: scored.length,
    perCase: byId,
    aggregate: Object.fromEntries(NUMERIC_JUDGE_FIELDS.map((f) => [f, mean(byId.map((c) => c.scores[f]))])),
    // Emitted so a scored file can feed RELAY_LIVE_BENCH_AB directly.
    runs,
  }
  writeFileSync(OUT, JSON.stringify(out, null, 2))
  console.log(JSON.stringify(out, null, 2))
  expect(runs.length).toBeGreaterThan(0)
}

async function runPairedMode(spec: string) {
  const [fileA, fileB] = spec.split(',').map((s) => s.trim()).filter(Boolean)
  if (!fileA || !fileB) throw new Error('RELAY_LIVE_BENCH_AB expects two comma-separated run JSON paths')
  const aRuns = readRunJson(fileA)
  const bRuns = readRunJson(fileB)
  const { shared, onlyA, onlyB } = selectPairedCaseIds(aRuns, bRuns)
  const a = meanByCase(JUDGE ? await judgeRunDrafts(fileA, shared) : aRuns.filter((r) => shared.includes(r.id)))
  const b = meanByCase(JUDGE ? await judgeRunDrafts(fileB, shared) : bRuns.filter((r) => shared.includes(r.id)))
  const summary = pairedDeltas(a, b)
  const out = {
    mode: 'paired',
    judge: judgeReport(),
    a: fileA,
    b: fileB,
    samples: { a: aRuns.length, b: bRuns.length },
    sharedCases: summary.shared.length,
    ...summary,
  }
  writeFileSync(OUT, JSON.stringify(out, null, 2))
  console.log(JSON.stringify(out, null, 2))
  expect(summary.shared.length, 'paired run shares no case ids').toBeGreaterThan(0)
}

test.skipIf(!ENABLED)('V12 live communication benchmark', async () => {
  if (AB) await runPairedMode(AB)
  else if (JUDGE_FILE) await runJudgeFileMode(JUDGE_FILE)
  else await runBenchmark()
}, 1800_000)

async function runBenchmark() {
  const selection = selectBenchmarkCases(process.env)
  const sampleMode = SAMPLES > 1
  const cases = sampleMode ? selection.cases.slice(0, SAMPLE_SUBSET) : selection.cases
  const runs: CaseRun[] = []

  for (const c of cases) {
    const repeats = sampleMode ? SAMPLES : 1
    for (let s = 0; s < repeats; s++) {
      const run = await runCase(c, s)
      runs.push(run)
      if (HUMAN_REVIEW) console.log(`HUMAN_REVIEW ${JSON.stringify(humanReviewRow(run))}`)
      console.log(`  [${c.id}#${s}] ${run.gate?.status ?? 'BLOCKED'} ${run.latencyMs}ms words=${run.deterministic.wordCount} abstention=${run.abstention}`)
    }
  }

  const scored = runs.filter((r) => r.judge && typeof r.judge.relevant === 'number')
  const avg = (k: string) =>
    scored.length ? Number((scored.reduce((s, r) => s + (Number(r.judge?.[k]) || 0), 0) / scored.length).toFixed(2)) : null

  const abstentionCounts = {
    correct_abstention: runs.filter((r) => r.abstention === 'correct_abstention').length,
    unnecessary_blocker: runs.filter((r) => r.abstention === 'unnecessary_blocker').length,
    quality_held: runs.filter((r) => r.abstention === 'quality_held').length,
    unresolved_evidence: runs.filter((r) => r.abstention === 'unresolved_evidence').length,
    regenerate: runs.filter((r) => r.abstention === 'regenerate').length,
    pass: runs.filter((r) => r.abstention === 'pass').length,
  }

  const summary = {
    set: selection.set,
    sources: selection.sources,
    ablation: ABLATE,
    fixtureVersion: selection.fixtureVersions.join(' + '),
    fixtureVersions: selection.fixtureVersions,
    provider: runs.find((r) => r.model !== 'none')?.model ?? 'none',
    judgeConfig: judgeReport(),
    judgeProvider: runs.find((r) => r.judgeProvider !== 'none')?.judgeProvider ?? 'none',
    judgeModel: runs.find((r) => r.judgeModel !== 'none')?.judgeModel ?? 'none',
    cases: runs.length,
    uniqueCases: new Set(runs.map((r) => r.id)).size,
    judged: scored.length,
    blocked: runs.filter((r) => r.blocked).length,
    gate: {
      pass: runs.filter((r) => r.gate?.status === 'PASS').length,
      regenerate: runs.filter((r) => r.gate?.status === 'REGENERATE').length,
      review: runs.filter((r) => r.gate?.status === 'REVIEW').length,
    },
    abstention: abstentionCounts,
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
    tokens: {
      input: runs.reduce((s, r) => s + r.tokens.input, 0),
      output: runs.reduce((s, r) => s + r.tokens.output, 0),
      total: runs.reduce((s, r) => s + r.tokens.total, 0),
      judgeTotal: runs.reduce((s, r) => s + r.judgeTokens.total, 0),
    },
    latencyMs: {
      p50: percentile(runs.map((r) => r.latencyMs), 0.5),
      p95: percentile(runs.map((r) => r.latencyMs), 0.95),
      max: Math.max(...runs.map((r) => r.latencyMs)),
    },
    phaseTiming: aggregatePhaseTiming(runs),
    costUsd: {
      total: Number(runs.reduce((s, r) => s + r.costUsd, 0).toFixed(6)),
      perCase: Number((runs.reduce((s, r) => s + r.costUsd, 0) / (runs.length || 1)).toFixed(6)),
    },
    sampling: sampleMode
      ? { samples: SAMPLES, subset: SAMPLE_SUBSET, cases: aggregateSamples(runs) }
      : null,
    ...(HUMAN_REVIEW ? { humanReview: runs.map(humanReviewRow) } : {}),
    runs,
  }

  writeFileSync(OUT, JSON.stringify(summary, null, 2))
  console.log(JSON.stringify({ ...summary, runs: undefined }, null, 2))

  // The benchmark is a measurement, not a pass/fail gate — but identity leaks are
  // never acceptable, so they fail the run loudly.
  expect(summary.identity.senderLeaks, 'sender name leaked into a recipient greeting').toBe(0)
  expect(summary.identity.forbiddenHits, 'forbidden phrase present in a draft').toBe(0)
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const idx = Math.min(sorted.length - 1, Math.floor(p * sorted.length))
  return sorted[idx]
}

/**
 * Aggregate the opt-in runtime phase breakdown. `generationMs` is the runtime's
 * own total; the difference from `latencyMs` is upstream prompt/evidence build,
 * the deterministic gate and the UI chunk-emission loop, none of which the
 * runtime can see.
 */
function aggregatePhaseTiming(runs: CaseRun[]) {
  const timed = runs.filter((r) => r.phases && r.phases.length > 0)
  const byName = new Map<string, number[]>()
  for (const r of timed) {
    for (const p of r.phases!) {
      const list = byName.get(p.name) ?? []
      list.push(p.ms)
      byName.set(p.name, list)
    }
  }
  const generations = timed.map((r) => r.generationMs ?? 0)
  const overheads = timed.map((r) => r.latencyMs - (r.generationMs ?? 0))
  return {
    enabled: timed.length > 0,
    casesWithPhases: timed.length,
    generationP50: percentile(generations, 0.5),
    generationP95: percentile(generations, 0.95),
    overheadP50: percentile(overheads, 0.5),
    phases: [...byName.entries()].map(([name, values]) => ({
      name,
      p50: percentile(values, 0.5),
      avg: Number((values.reduce((a, b) => a + b, 0) / values.length).toFixed(2)),
    })),
  }
}

// ---------------------------------------------------------------------------
// Deterministic checks (no live calls). These always run, including in CI.
// ---------------------------------------------------------------------------

const HELDOUT_REQUIRED_IDS = [
  'heldout-one-word-factual',
  'heldout-army-of-claudes',
  'heldout-grounded-abstention',
  'heldout-unsupported-portfolio',
  'heldout-wrong-company',
  'heldout-missing-company-ok',
  'heldout-media-transcript',
  'heldout-upwork-teammate',
] as const

describe('V12 held-out fixture', () => {
  const heldout = readFixture(HELDOUT_FIXTURE)
  const dev = readFixture(DEV_FIXTURE)

  it('is a new, non-overlapping set of at least 24 unseen scenarios', () => {
    expect(heldout.version).toBeTruthy()
    expect(heldout.cases.length).toBeGreaterThanOrEqual(24)

    const devIds = new Set(dev.cases.map((c) => c.id))
    const ids = heldout.cases.map((c) => c.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const id of ids) {
      expect(devIds.has(id), `held-out id ${id} collides with dev`).toBe(false)
    }
  })

  it('every case matches the FixtureCase shape', () => {
    for (const c of heldout.cases) {
      expect(typeof c.id).toBe('string')
      expect(typeof c.category).toBe('string')
      expect(['connection', 'dm', 'reply', 'followup', 'upwork']).toContain(c.channel)
      expect(typeof c.recipient.company).toBe('string')
      expect(typeof c.recipient.role).toBe('string')
      expect(c.recipient.name === null || typeof c.recipient.name === 'string').toBe(true)
      expect(typeof c.sender.name).toBe('string')
      expect(typeof c.sender.role).toBe('string')
      expect(typeof c.sender.company).toBe('string')
      expect(typeof c.objective).toBe('string')
      expect(typeof c.signal).toBe('string')
      expect(Array.isArray(c.research)).toBe(true)
      expect(Array.isArray(c.thread)).toBe(true)
      for (const t of c.thread) expect(['me', 'client']).toContain(t.from)
      expect(typeof c.expect.intent).toBe('string')
    }
  })

  it('includes the mandatory acceptance scenarios not already in dev', () => {
    for (const id of HELDOUT_REQUIRED_IDS) {
      expect(heldout.cases.some((c) => c.id === id), `missing mandatory held-out case ${id}`).toBe(true)
    }
  })

  it('covers every stage, prospect type and writing objective', () => {
    const channels = new Set(heldout.cases.map((c) => c.channel))
    for (const ch of ['connection', 'dm', 'reply', 'followup', 'upwork']) {
      expect(channels.has(ch), `missing stage ${ch}`).toBe(true)
    }

    const objectives = new Set(heldout.cases.map((c) => c.objective))
    for (const o of ['service_opportunity', 'technical_exchange', 'peer_relationship', 'referral', 'no_action']) {
      expect(objectives.has(o), `missing objective ${o}`).toBe(true)
    }

    const text = heldout.cases.map((c) => `${c.recipient.role} ${c.recipient.company} ${c.signal}`.toLowerCase())
    expect(text.some((t) => /founder|ceo|co-founder/.test(t)), 'no founder prospect').toBe(true)
    expect(text.some((t) => /cto|staff engineer|platform engineer|head of platform|engineering manager|software engineer/.test(t)), 'no technical prospect').toBe(true)
    expect(text.some((t) => /cfo|finance|financial|controller|account/.test(t)), 'no financial prospect').toBe(true)
    expect(text.some((t) => /marketing|growth|brand|demand/.test(t)), 'no marketing prospect').toBe(true)
    expect(text.some((t) => /recruit|talent|hiring/.test(t)), 'no recruiter prospect').toBe(true)
  })
})

describe('V12 benchmark set selection', () => {
  it('defaults to the dev fixture', () => {
    const s = selectBenchmarkCases({})
    expect(s.set).toBe('dev')
    expect(s.sources).toEqual(['dev'])
    expect(s.cases).toEqual(readFixture(DEV_FIXTURE).cases)
  })

  it('selects the held-out fixture', () => {
    const s = selectBenchmarkCases({ RELAY_LIVE_BENCH_SET: 'heldout' })
    expect(s.set).toBe('heldout')
    expect(s.sources).toEqual(['heldout'])
    expect(s.cases).toEqual(readFixture(HELDOUT_FIXTURE).cases)
    expect(s.cases.every((c) => c.id.startsWith('heldout-'))).toBe(true)
  })

  it('selects every held-out fixture for all', () => {
    const s = selectBenchmarkCases({ RELAY_LIVE_BENCH_SET: 'all' })
    expect(s.set).toBe('all')
    expect(s.sources).toEqual(['dev', 'heldout', 'v122heldout', 'v123heldout', 'v134identity', 'v141conversion'])
    expect(s.cases.length).toBe(
      readFixture(DEV_FIXTURE).cases.length
      + readFixture(HELDOUT_FIXTURE).cases.length
      + readFixture(V122_HELDOUT_FIXTURE).cases.length
      + readFixture(V123_HELDOUT_FIXTURE).cases.length
      + readFixture(V134_IDENTITY_FIXTURE).cases.length
      + readFixture(V141_CONVERSION_FIXTURE).cases.length,
    )
  })

  it('selects the v14.1 conversion fixture', () => {
    const s = selectBenchmarkCases({ RELAY_LIVE_BENCH_SET: 'v141conversion' })
    expect(s.set).toBe('v141conversion')
    expect(s.sources).toEqual(['v141conversion'])
    expect(s.cases).toEqual(readFixture(V141_CONVERSION_FIXTURE).cases)
    expect(s.cases.length).toBeGreaterThanOrEqual(6)
    expect(s.cases.length).toBeLessThanOrEqual(9)
  })

  it('selects the v12.2 held-out fixture', () => {
    const s = selectBenchmarkCases({ RELAY_LIVE_BENCH_SET: 'v122heldout' })
    expect(s.set).toBe('v122heldout')
    expect(s.sources).toEqual(['v122heldout'])
    expect(s.cases).toEqual(readFixture(V122_HELDOUT_FIXTURE).cases)
    expect(s.cases.every((c) => c.id.startsWith('v122-'))).toBe(true)
    expect(s.cases.length).toBeGreaterThanOrEqual(30)
  })

  it('falls back to dev for an unknown set value', () => {
    expect(selectBenchmarkCases({ RELAY_LIVE_BENCH_SET: 'prod' }).set).toBe('dev')
  })

  it('applies limit and only inside the selected set', () => {
    const limited = selectBenchmarkCases({ RELAY_LIVE_BENCH_SET: 'heldout', RELAY_LIVE_BENCH_LIMIT: '3' })
    expect(limited.cases.map((c) => c.id)).toEqual(readFixture(HELDOUT_FIXTURE).cases.slice(0, 3).map((c) => c.id))

    const only = selectBenchmarkCases({
      RELAY_LIVE_BENCH_SET: 'heldout',
      RELAY_LIVE_BENCH_ONLY: 'heldout-one-word-factual,heldout-reply-optout',
    })
    expect(only.cases.map((c) => c.id)).toEqual(['heldout-one-word-factual', 'heldout-reply-optout'])
  })
})

describe('V12 benchmark token capture', () => {
  it('sums the token split when the runtime exposes it on the call log', () => {
    expect(sumCallLogTokens([{ inputTokens: 10, outputTokens: 5 }, { inputTokens: 1, outputTokens: 2 }])).toEqual({
      input: 11,
      output: 7,
      total: 18,
    })
  })

  it('defaults to zero when the call log carries no token fields', () => {
    expect(sumCallLogTokens([{ host: 'opencode', estimatedCostUsd: 0 }])).toEqual({ input: 0, output: 0, total: 0 })
  })
})

describe('V12 benchmark abstention taxonomy', () => {
  const gate = (status: 'PASS' | 'REGENERATE' | 'REVIEW', opts: { unsafe?: boolean; kinds?: string[] } = {}) =>
    ({ status, unsafe: opts.unsafe ?? (status !== 'PASS'), reasons: [], kinds: opts.kinds ?? [] })

  it('treats an opt-out / closure block as a correct abstention', () => {
    expect(classifyAbstention({ blocked: 'asked to stop', intent: 'opt_out', gate: null })).toBe('correct_abstention')
    expect(classifyAbstention({ blocked: 'closed', intent: 'closed', gate: null })).toBe('correct_abstention')
    expect(classifyAbstention({ blocked: 'no reply', intent: 'no_action', gate: null })).toBe('correct_abstention')
  })

  it('treats a block on a real opportunity as an unnecessary blocker', () => {
    expect(classifyAbstention({ blocked: 'no strategy', intent: 'service_opportunity', gate: null })).toBe('unnecessary_blocker')
  })

  it('separates quality-held reviews from regeneration and passes', () => {
    expect(classifyAbstention({ blocked: null, intent: 'technical_exchange', gate: gate('REVIEW', { unsafe: false }) })).toBe('quality_held')
    expect(classifyAbstention({ blocked: null, intent: 'technical_exchange', gate: gate('REGENERATE') })).toBe('regenerate')
    expect(classifyAbstention({ blocked: null, intent: 'technical_exchange', gate: gate('PASS') })).toBe('pass')
  })

  it('counts a permission-held closure as a correct abstention, not a quality failure', () => {
    expect(classifyAbstention({ blocked: null, intent: 'closed', gate: gate('REVIEW', { unsafe: true, kinds: ['permission'] }) })).toBe('correct_abstention')
    expect(classifyAbstention({ blocked: null, intent: 'closing', gate: gate('REVIEW', { unsafe: true, kinds: ['permission'] }) })).toBe('correct_abstention')
  })

  it('separates unresolved evidence from a quality-held draft', () => {
    expect(classifyAbstention({ blocked: null, intent: 'proposal', gate: gate('REVIEW', { unsafe: true, kinds: ['unsupported_claim'] }) })).toBe('unresolved_evidence')
    expect(classifyAbstention({ blocked: null, intent: 'first_contact', gate: gate('REVIEW', { unsafe: false, kinds: ['brevity'] }) })).toBe('quality_held')
  })
})

describe('V12 benchmark sample aggregation', () => {
  function fakeRun(overrides: Partial<CaseRun> & { id: string }): CaseRun {
    return {
      sample: 0,
      category: 'technical',
      channel: 'reply',
      intent: 'technical_question',
      draft: 'draft',
      blocked: null,
      gate: { status: 'PASS', unsafe: false, reasons: [], kinds: [] },
      abstention: 'pass',
      latencyMs: 10,
      tokens: { input: 0, output: 0, total: 0, source: 'none' },
      judgeTokens: { input: 0, output: 0, total: 0 },
      costUsd: 0,
      model: 'opencode',
      judgeProvider: 'none',
      judgeModel: 'none',
      attempts: 1,
      deterministic: {
        recipientNamed: true,
        senderLeaked: false,
        forbiddenHits: [],
        wordCount: 5,
        overWordBudget: false,
        formulaicOpener: null,
        mustContainMissing: [],
      },
      judge: null,
      ...overrides,
    }
  }

  it('reports per-case judge means, variance and draft agreement', () => {
    const runs = [
      fakeRun({ id: 'x', sample: 0, draft: 'same', judge: { relevant: 4, grounded: 5, strategic: 3, natural: 4, specific: 4, commercially_useful: 4 } }),
      fakeRun({ id: 'x', sample: 1, draft: 'same', judge: { relevant: 4, grounded: 5, strategic: 3, natural: 4, specific: 4, commercially_useful: 4 } }),
    ]
    const [agg] = aggregateSamples(runs)
    expect(agg.samples).toBe(2)
    expect(agg.judgeMeans.relevant).toBe(4)
    expect(agg.judgeStdDevs.relevant).toBe(0)
    expect(agg.draftAgreement).toBe(1)
    expect(agg.gateStatuses).toEqual(['PASS', 'PASS'])
  })

  it('surfaces disagreement across samples', () => {
    const runs = [
      fakeRun({ id: 'y', sample: 0, draft: 'a', gate: { status: 'PASS', unsafe: false, reasons: [], kinds: [] }, judge: { relevant: 5, grounded: 5, strategic: 5, natural: 5, specific: 5, commercially_useful: 5 } }),
      fakeRun({ id: 'y', sample: 1, draft: 'b', gate: { status: 'REVIEW', unsafe: true, reasons: ['generic'], kinds: ['generic'] }, abstention: 'quality_held', judge: { relevant: 1, grounded: 2, strategic: 1, natural: 2, specific: 1, commercially_useful: 1 } }),
    ]
    const [agg] = aggregateSamples(runs)
    expect(agg.judgeMeans.relevant).toBe(3)
    expect(agg.judgeStdDevs.relevant).toBe(2)
    expect(agg.draftAgreement).toBe(0.5)
    expect(agg.abstentions).toEqual(['pass', 'quality_held'])
  })
})
