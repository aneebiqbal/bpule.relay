/**
 * V11 communication quality benchmark.
 *
 * Runs the deterministic gate (`evaluateCommunication`) and the identity /
 * permission checks over the approved fixture. No model call, no database.
 *
 * Headline invariant: a draft that should send must never be flagged as an
 * identity or permission problem — those are the failures that silently leak a
 * message to the wrong person or after a stop request.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import {
  runCommunicationBenchmark,
  type CommunicationBenchmarkCase,
} from '@/lib/ai/eval'

const fixture = JSON.parse(
  readFileSync(path.resolve(process.cwd(), 'tests/fixtures/v11-communication-cases.json'), 'utf8'),
) as { version: string; cases: CommunicationBenchmarkCase[] }

const result = runCommunicationBenchmark(fixture.cases, fixture.version)

describe('V11 communication quality benchmark', () => {
  it('is compact and diverse: 30-50 unique cases including regression A-J', () => {
    expect(fixture.cases.length).toBeGreaterThanOrEqual(30)
    expect(fixture.cases.length).toBeLessThanOrEqual(50)
    const ids = fixture.cases.map((c) => c.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const letter of ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J']) {
      expect(
        fixture.cases.some((c) => c.id.startsWith(`${letter}-`)),
        `missing regression case ${letter}`,
      ).toBe(true)
    }
  })

  it('every case produces exactly its expected gate status', () => {
    expect(result.mismatches).toEqual([])
  })

  it('identity/permission failures are ZERO on cases expected to pass', () => {
    expect(result.identityOrPermissionFalsePositives).toBe(0)
    // Stronger: no case that is not an expected review may carry an identity or
    // permission failure at all — those are never correctable quality issues.
    const unexpected = result.cases.filter(
      (c) => c.expect !== 'REVIEW' && (c.kinds.includes('identity') || c.kinds.includes('permission')),
    )
    expect(unexpected.map((c) => c.id)).toEqual([])
  })

  it('a wrong recipient name is a hard block, not a pass', () => {
    const wrongName = result.cases.find((c) => c.id === 'AF-wrong-name')
    expect(wrongName?.status).not.toBe('PASS')
    expect(wrongName?.kinds).toContain('name')
  })

  it('cross-lead name/company leaks are hard blocks', () => {
    for (const id of ['H-two-leads-same-bd', 'AG-cross-lead-company']) {
      const c = result.cases.find((r) => r.id === id)
      expect(c?.status, id).toBe('REVIEW')
      expect(c?.kinds, id).toContain('identity')
    }
  })

  it('permission states are hard blocks', () => {
    for (const id of ['C-explicit-decline', 'E-opt-out', 'F-unverified-inbound', 'J-closed-conversation']) {
      const c = result.cases.find((r) => r.id === id)
      expect(c?.status, id).toBe('REVIEW')
      expect(c?.kinds.includes('permission') || c?.kinds.includes('identity'), id).toBe(true)
    }
  })

  it('correctable quality failures are offered one regeneration, not a review', () => {
    for (const id of ['K-generic', 'L-ai-tell', 'M-too-long-dm', 'Q-missing-company', 'AF-wrong-name']) {
      const c = result.cases.find((r) => r.id === id)
      expect(c?.status, id).toBe('REGENERATE')
      expect(c?.blocking, id).toEqual([])
    }
  })
})
