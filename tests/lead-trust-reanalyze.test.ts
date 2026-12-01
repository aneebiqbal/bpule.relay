/**
 * Lead trust strip — the re-analysis control must call the canonical refresh
 * endpoint, and the strip must not carry inert buttons that promise an action
 * with no backend.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()
const read = (rel: string) => readFileSync(path.join(ROOT, rel), 'utf8')

describe('LeadTrustAndThesis re-analysis', () => {
  const src = read('src/components/leads/lead-trust-and-thesis.tsx')

  it('posts to the canonical refresh endpoint with force-refresh', () => {
    expect(src).toContain('/api/leads/${lead.id}/refresh-intelligence')
    expect(src).toContain("'x-force-refresh': 'true'")
    expect(src).toContain('router.refresh()')
  })

  it('announces the outcome to assistive technology', () => {
    expect(src).toContain('role="status"')
  })

  it('has no handler-less buttons left (no fake Confirm/Dismiss)', () => {
    const buttons = src.match(/<button\b/g) ?? []
    // Exactly one button component, rendered via ReanalyzeButton.
    expect(buttons.length).toBe(1)
    expect(src).toContain('function ReanalyzeButton')
    expect(src).not.toMatch(/>Confirm<\/button>/)
    expect(src).not.toMatch(/>Dismiss<\/button>/)
  })
})
