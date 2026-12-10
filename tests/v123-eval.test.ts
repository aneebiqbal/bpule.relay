/**
 * V12.3 held-out fixture, cross-judge selection and paired A/B deltas.
 * Deterministic: no live model calls.
 *
 * The V12.1 and V12.2 sets stay frozen for regression; this file only adds the
 * V12.3 set and the harness plumbing that makes a judge independent of the
 * writer. See docs/RELAY_V12.3_EVAL.md.
 */
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  meanByCase,
  pairedDeltas,
  readFixture,
  resolveJudgeModel,
  selectBenchmarkCases,
  selectPairedCaseIds,
  type CaseMean,
  type FixtureCase,
} from './v12-live-communication-benchmark.test'

const V123_FIXTURE = path.resolve(process.cwd(), 'tests/fixtures/v123-live-heldout-cases.json')
const DEV_FIXTURE = path.resolve(process.cwd(), 'tests/fixtures/v12-live-communication-cases.json')
const HELDOUT_FIXTURE = path.resolve(process.cwd(), 'tests/fixtures/v12-live-heldout-cases.json')
const V122_FIXTURE = path.resolve(process.cwd(), 'tests/fixtures/v122-live-heldout-cases.json')
const V134_FIXTURE = path.resolve(process.cwd(), 'tests/fixtures/v134-identity-cases.json')
const V141_FIXTURE = path.resolve(process.cwd(), 'tests/fixtures/v141-conversion-cases.json')

const CHANNELS = ['connection', 'dm', 'reply', 'followup', 'upwork'] as const

describe('V12.3 held-out fixture', () => {
  const v123 = readFixture(V123_FIXTURE) as { version: string; seed?: string; cases: FixtureCase[] }
  const dev = readFixture(DEV_FIXTURE)
  const heldout = readFixture(HELDOUT_FIXTURE)
  const v122 = readFixture(V122_FIXTURE)

  it('is a new, non-overlapping set of at least 30 unseen scenarios', () => {
    expect(v123.version).toBeTruthy()
    expect(v123.seed).toBeTruthy()
    expect(v123.cases.length).toBeGreaterThanOrEqual(30)

    const ids = v123.cases.map((c) => c.id)
    expect(new Set(ids).size).toBe(ids.length)

    const taken = new Set([...dev.cases, ...heldout.cases, ...v122.cases].map((c) => c.id))
    for (const id of ids) {
      expect(taken.has(id), `v12.3 id ${id} collides with an existing fixture`).toBe(false)
    }
    expect(ids.every((id) => id.startsWith('v123-'))).toBe(true)
  })

  it('every case matches the FixtureCase shape', () => {
    for (const c of v123.cases) {
      expect(typeof c.id).toBe('string')
      expect(typeof c.category).toBe('string')
      expect(CHANNELS).toContain(c.channel)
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

  it('covers every stage and the same mandatory scenario families as V12.2', () => {
    const channels = new Set(v123.cases.map((c) => c.channel))
    for (const ch of CHANNELS) {
      expect(channels.has(ch), `missing stage ${ch}`).toBe(true)
    }

    const categories = new Set(v123.cases.map((c) => c.category))
    const required = [
      'connection', // initial LinkedIn message
      'authenticity_objection', // authenticity objection
      'short_answer', // short factual answer
      'humor', // humor
      'technical', // technical peer
      'commercial', // genuine buyer
      'product_relevance', // product discussion
      'partnership', // agency partnership
      'referral', // referral
      'decline', // decline
      'deferral', // deferral
      'closed_thread', // closed conversation
      'opt_out', // explicit opt-out
      'upwork', // Upwork proposal
      'unsupported_claim', // unsupported claim
      'identity_integrity', // wrong-company reference
      'ambiguous_identity', // ambiguous identity
      'media_context', // media-supported context
      'followup', // follow-up
      'recruiter', // recruiter / incumbent
      'existing_provider', // recruiter / incumbent
    ]
    for (const cat of required) {
      expect(categories.has(cat), `missing scenario category ${cat}`).toBe(true)
    }
  })

  it('covers founder, technical, financial, marketing and recruiter prospects', () => {
    const text = v123.cases.map((c) => `${c.recipient.role} ${c.recipient.company} ${c.signal}`.toLowerCase())
    expect(text.some((t) => /founder|ceo|co-founder|managing partner/.test(t)), 'no founder prospect').toBe(true)
    expect(text.some((t) => /cto|staff engineer|platform engineer|principal engineer|engineering manager|head of platform/.test(t)), 'no technical prospect').toBe(true)
    expect(text.some((t) => /cfo|finance|financial|controller|account/.test(t)), 'no financial prospect').toBe(true)
    expect(text.some((t) => /marketing|growth|brand|demand/.test(t)), 'no marketing prospect').toBe(true)
    expect(text.some((t) => /recruit|talent|hiring/.test(t)), 'no recruiter prospect').toBe(true)
  })

  it('uses a different scenario mix from V12.2', () => {
    const v122Companies = new Set(v122.cases.map((c) => c.recipient.company))
    const overlap = v123.cases.filter((c) => v122Companies.has(c.recipient.company))
    expect(overlap.length, 'v12.3 reuses a v12.2 recipient company').toBe(0)
  })
})

describe('V12.3 benchmark set selection', () => {
  it('selects the v12.3 held-out fixture', () => {
    const s = selectBenchmarkCases({ RELAY_LIVE_BENCH_SET: 'v123heldout' })
    expect(s.set).toBe('v123heldout')
    expect(s.sources).toEqual(['v123heldout'])
    expect(s.cases).toEqual(readFixture(V123_FIXTURE).cases)
    expect(s.cases.length).toBeGreaterThanOrEqual(30)
  })

  it('adds v12.3 and v13.4 to the all concatenation', () => {
    const s = selectBenchmarkCases({ RELAY_LIVE_BENCH_SET: 'all' })
    expect(s.sources).toEqual(['dev', 'heldout', 'v122heldout', 'v123heldout', 'v134identity', 'v141conversion'])
    expect(s.cases.length).toBe(
      readFixture(DEV_FIXTURE).cases.length
      + readFixture(HELDOUT_FIXTURE).cases.length
      + readFixture(V122_FIXTURE).cases.length
      + readFixture(V123_FIXTURE).cases.length
      + readFixture(V134_FIXTURE).cases.length
      + readFixture(V141_FIXTURE).cases.length,
    )
  })

  it('still falls back to dev for an unknown set value', () => {
    expect(selectBenchmarkCases({ RELAY_LIVE_BENCH_SET: 'prod' }).set).toBe('dev')
  })
})

describe('cross-judge model selection', () => {
  it('defaults to the runtime provider when unset', () => {
    expect(resolveJudgeModel(undefined)).toEqual({ provider: null, model: null, tier: null })
    expect(resolveJudgeModel('')).toEqual({ provider: null, model: null, tier: null })
  })

  it('maps a requested OpenAI model to its intelligence tier', () => {
    expect(resolveJudgeModel('openai/gpt-4o-mini')).toEqual({ provider: 'openai', model: 'gpt-4o-mini', tier: 'luna' })
    expect(resolveJudgeModel('openai/gpt-4o')).toEqual({ provider: 'openai', model: 'gpt-4o', tier: 'terra' })
    expect(resolveJudgeModel('openai/gpt-4.1')).toEqual({ provider: 'openai', model: 'gpt-4.1', tier: 'sol' })
  })

  it('selects a non-OpenAI provider/model without a tier', () => {
    expect(resolveJudgeModel('opencode/glm-5.3-flash')).toEqual({ provider: 'opencode', model: 'glm-5.3-flash', tier: null })
    expect(resolveJudgeModel('groq/gpt-oss-120b')).toEqual({ provider: 'groq', model: 'gpt-oss-120b', tier: null })
    expect(resolveJudgeModel('longcat/LongCat-2.0')).toEqual({ provider: 'longcat', model: 'LongCat-2.0', tier: null })
  })

  it('guesses the provider from a bare model id', () => {
    expect(resolveJudgeModel('gpt-4o')).toEqual({ provider: 'openai', model: 'gpt-4o', tier: 'terra' })
    expect(resolveJudgeModel('glm-5.3-flash')).toEqual({ provider: 'opencode', model: 'glm-5.3-flash', tier: null })
  })

  it('falls back to the runtime default for an unknown provider', () => {
    expect(resolveJudgeModel('anthropic/claude')).toEqual({ provider: null, model: null, tier: null })
    expect(resolveJudgeModel('openai/not-a-model')).toEqual({ provider: 'openai', model: 'not-a-model', tier: null })
  })
})

describe('paired A/B deltas', () => {
  const ALL_FIELDS = ['relevant', 'grounded', 'strategic', 'natural', 'specific', 'commercially_useful'] as const

  function mean(id: string, scores: Record<string, number | null>, samples = 1): CaseMean {
    return {
      id,
      category: 'technical',
      channel: 'reply',
      samples,
      scoredSamples: samples,
      scores: Object.fromEntries(ALL_FIELDS.map((f) => [f, scores[f] ?? null])),
    }
  }

  const fields = ['relevant', 'grounded', 'specific'] as const

  it('keeps only shared ids and reports one-sided ids', () => {
    const { shared, onlyA, onlyB } = selectPairedCaseIds(
      [{ id: 'a' }, { id: 'b' }, { id: 'a' }],
      [{ id: 'b' }, { id: 'c' }],
    )
    expect(shared).toEqual(['b'])
    expect(onlyA).toEqual(['a'])
    expect(onlyB).toEqual(['c'])
  })

  it('averages repeated samples per case and counts scored samples', () => {
    const runs = [
      { id: 'x', category: 'technical', channel: 'reply', judge: { relevant: 4, grounded: 3, specific: 5 } },
      { id: 'x', category: 'technical', channel: 'reply', judge: { relevant: 2, grounded: 3, specific: 1 } },
      { id: 'x', category: 'technical', channel: 'reply', judge: null },
    ]
    const [agg] = meanByCase(runs, fields)
    expect(agg.samples).toBe(3)
    expect(agg.scoredSamples).toBe(2)
    expect(agg.scores.relevant).toBe(3)
    expect(agg.scores.grounded).toBe(3)
    expect(agg.scores.specific).toBe(3)
  })

  it('emits per-case deltas, sample sizes and aggregate deltas', () => {
    const a = [
      mean('x', { relevant: 4, grounded: 3, specific: 5 }, 2),
      mean('y', { relevant: 2, grounded: 2, specific: 2 }, 1),
    ]
    const b = [
      mean('x', { relevant: 5, grounded: 2, specific: 4 }, 3),
      mean('y', { relevant: 2, grounded: 2, specific: 2 }, 1),
      mean('z', { relevant: 5, grounded: 5, specific: 5 }, 1),
    ]
    const out = pairedDeltas(a, b)
    expect(out.shared).toEqual(['x', 'y'])
    expect(out.onlyA).toEqual([])
    expect(out.onlyB).toEqual(['z'])

    const x = out.cases.find((c) => c.id === 'x')!
    expect(x.samplesA).toBe(2)
    expect(x.samplesB).toBe(3)
    expect(x.a).toEqual({ relevant: 4, grounded: 3, strategic: null, natural: null, specific: 5, commercially_useful: null })
    expect(x.b).toEqual({ relevant: 5, grounded: 2, strategic: null, natural: null, specific: 4, commercially_useful: null })
    expect(x.delta).toEqual({ relevant: 1, grounded: -1, strategic: null, natural: null, specific: -1, commercially_useful: null })

    expect(out.aggregate.n).toBe(2)
    expect(out.aggregate.samplesA).toBe(3)
    expect(out.aggregate.samplesB).toBe(4)
    expect(out.aggregate.delta.relevant).toBe(0.5)
    expect(out.aggregate.delta.grounded).toBe(-0.5)
  })

  it('reports null deltas when one arm has no score', () => {
    const a = [mean('x', { relevant: 4, grounded: 3, specific: 5 })]
    const b = [mean('x', { relevant: null, grounded: 2, specific: null })]
    const out = pairedDeltas(a, b)
    expect(out.cases[0].delta).toEqual({ relevant: null, grounded: -1, strategic: null, natural: null, specific: null, commercially_useful: null })
    expect(out.aggregate.delta.relevant).toBeNull()
  })
})
