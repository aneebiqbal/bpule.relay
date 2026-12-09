/**
 * V12.2 held-out + ablation checks. Deterministic: no live model calls.
 *
 * The v12.2 fixture is frozen before the generation changes; the ablation
 * transforms are the pure helpers the live benchmark applies to the prompt.
 */
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  ablateInput,
  ablatePrompt,
  buildInput,
  promptFor,
  readFixture,
  resolveAblation,
  type FixtureCase,
} from './v12-live-communication-benchmark.test'

const V122_FIXTURE = path.resolve(process.cwd(), 'tests/fixtures/v122-live-heldout-cases.json')
const DEV_FIXTURE = path.resolve(process.cwd(), 'tests/fixtures/v12-live-communication-cases.json')
const HELDOUT_FIXTURE = path.resolve(process.cwd(), 'tests/fixtures/v12-live-heldout-cases.json')

const CHANNELS = ['connection', 'dm', 'reply', 'followup', 'upwork'] as const

describe('V12.2 held-out fixture', () => {
  const v122 = readFixture(V122_FIXTURE)
  const dev = readFixture(DEV_FIXTURE)
  const heldout = readFixture(HELDOUT_FIXTURE)

  it('is a new, non-overlapping set of at least 30 unseen scenarios', () => {
    expect(v122.version).toBeTruthy()
    expect(v122.cases.length).toBeGreaterThanOrEqual(30)

    const ids = v122.cases.map((c) => c.id)
    expect(new Set(ids).size).toBe(ids.length)

    const taken = new Set([...dev.cases, ...heldout.cases].map((c) => c.id))
    for (const id of ids) {
      expect(taken.has(id), `v12.2 id ${id} collides with an existing fixture`).toBe(false)
    }
  })

  it('every case matches the FixtureCase shape', () => {
    for (const c of v122.cases) {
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

  it('covers every stage and the required scenario families', () => {
    const channels = new Set(v122.cases.map((c) => c.channel))
    for (const ch of CHANNELS) {
      expect(channels.has(ch), `missing stage ${ch}`).toBe(true)
    }

    const categories = new Set(v122.cases.map((c) => c.category))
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
    ]
    for (const cat of required) {
      expect(categories.has(cat), `missing scenario category ${cat}`).toBe(true)
    }
  })

  it('covers founder, technical, financial, marketing and recruiter prospects', () => {
    const text = v122.cases.map((c) => `${c.recipient.role} ${c.recipient.company} ${c.signal}`.toLowerCase())
    expect(text.some((t) => /founder|ceo|co-founder|managing director/.test(t)), 'no founder prospect').toBe(true)
    expect(text.some((t) => /cto|staff engineer|platform engineer|principal engineer|engineering manager|head of platform/.test(t)), 'no technical prospect').toBe(true)
    expect(text.some((t) => /cfo|finance|financial|controller|account/.test(t)), 'no financial prospect').toBe(true)
    expect(text.some((t) => /marketing|growth|brand|demand/.test(t)), 'no marketing prospect').toBe(true)
    expect(text.some((t) => /recruit|talent|hiring/.test(t)), 'no recruiter prospect').toBe(true)
  })
})

describe('V12.2 ablation transforms', () => {
  const c: FixtureCase = readFixture(V122_FIXTURE).cases.find((x) => x.id === 'v122-buyer-budget')!
  const full = promptFor(buildInput(c))

  it('resolves known modes and falls back to none', () => {
    expect(resolveAblation('brief')).toBe('brief')
    expect(resolveAblation('evidence')).toBe('evidence')
    expect(resolveAblation('prompt')).toBe('prompt')
    expect(resolveAblation('none')).toBe('none')
    expect(resolveAblation(undefined)).toBe('none')
    expect(resolveAblation('bogus')).toBe('none')
  })

  it('none is the identity transform', () => {
    expect(ablatePrompt(full, 'none')).toBe(full)
  })

  it('evidence removes only the recipient-evidence block', () => {
    expect(full).toContain('## RECIPIENT EVIDENCE')
    const out = ablatePrompt(full, 'evidence')
    expect(out).not.toBe(full)
    expect(out).not.toContain('## RECIPIENT EVIDENCE')
    expect(out).toContain('## Outreach Strategy')
    expect(out).toContain('## COMMUNICATION BRIEF')
  })

  it('brief removes only the outreach-strategy block', () => {
    expect(full).toContain('## Outreach Strategy')
    const out = ablatePrompt(full, 'brief')
    expect(out).not.toBe(full)
    expect(out).not.toContain('## Outreach Strategy')
    expect(out).toContain('## RECIPIENT EVIDENCE')
    expect(out).toContain('## COMMUNICATION BRIEF')
  })

  it('prompt strips strategy, evidence, proof, history, identity, play and role', () => {
    const out = ablatePrompt(full, 'prompt')
    expect(out).not.toBe(full)
    expect(out.length).toBeLessThan(full.length)
    expect(out).not.toContain('## COMMUNICATION BRIEF')
    expect(out).not.toContain('## Outreach Strategy')
    expect(out).not.toContain('## RECIPIENT EVIDENCE')
    expect(out).not.toContain('MATCHED PAST PROJECT')
    expect(out).not.toContain('Conversation so far')
    expect(out).not.toContain('THE SENDER IDENTITY')
    expect(out).not.toContain('CONTACT ROLE')
    expect(out).toContain('Message kind:')
    expect(out).toContain('Return the JSON object')
  })

  it('ablateInput reproduces the omissions on the live input', () => {
    expect(promptFor(buildInput(c, 'none'))).toContain('## RECIPIENT EVIDENCE')
    expect(promptFor(buildInput(c, 'none'))).toContain('## Outreach Strategy')

    const evidence = promptFor(buildInput(c, 'evidence'))
    expect(evidence).not.toContain('## RECIPIENT EVIDENCE')
    expect(evidence).toContain('## Outreach Strategy')

    const brief = promptFor(buildInput(c, 'brief'))
    expect(brief).not.toContain('## Outreach Strategy')
    expect(brief).toContain('## RECIPIENT EVIDENCE')

    const stripped = promptFor(buildInput(c, 'prompt'))
    expect(stripped).not.toContain('## RECIPIENT EVIDENCE')
    expect(stripped).not.toContain('## Outreach Strategy')
    expect(stripped).not.toContain('Conversation so far')
    expect(stripped).not.toContain('MATCHED PAST PROJECT')
    // The sender identity stays inside the brief: streamDraft hard-blocks a
    // draft with no profile, so the input-level strip cannot remove it (see docs).
    expect(stripped).toContain('## COMMUNICATION BRIEF')
  })

  it('keeps the sender profile in the stripped input so the draft is not identity-blocked', () => {
    const input = buildInput(c, 'prompt')
    expect(input.profile).toBeTruthy()
    expect(input.strategy).toBeNull()
    expect(input.lead.canonicalIntelligence).toBeNull()
    expect(input.history).toEqual([])
  })
})
