/**
 * V12.3 (Workstream 8) — preparation Details disclosure + draft context wiring.
 *
 * The Details disclosure is a native <details>/<summary>, so it toggles in the
 * browser; the deterministic assertions here cover its presence, the rows it
 * reveals, and the pure cost/attribution helpers. No DOM, no AI.
 */
import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import type { LeadDetail } from '@/lib/store/types'
import type { ProofItem } from '@/lib/domain/types'
import { LeadWorkspace, draftCostSummary, evidenceAttribution } from '@/components/lead-workspace-simple'

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))

const NOW = Date.parse('2026-02-01T12:00:00Z')

function makeLead(overrides: Partial<LeadDetail> = {}): LeadDetail {
  return {
    id: 'lead-1',
    organizationId: 'org-1',
    ownerRepId: 'rep-1',
    company: 'Acme',
    companyKey: 'acme',
    contactName: 'Sarah',
    contactTitle: 'CTO',
    url: null,
    rawInput: null,
    signalType: 7,
    signalEvidence: 'Hiring a delivery team',
    verbatimQuote: null,
    score: 8,
    verdict: 'worth_pursuing',
    status: 'new',
    playId: null,
    tags: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    messages: [],
    outcomes: [],
    followupCount: 0,
    ...overrides,
  } as LeadDetail
}

function render() {
  return renderToStaticMarkup(
    createElement(LeadWorkspace, {
      lead: makeLead(),
      dailyLimit: 30,
      todaySends: 0,
      now: NOW,
    }),
  )
}

describe('preparation Details disclosure', () => {
  it('is a native details/summary toggle inside the preparation panel', () => {
    const html = render()
    expect(html).toContain('aria-label="Conversation preparation"')
    expect(html).toMatch(/<details[^>]*>\s*<summary[^>]*>Details<\/summary>/)
  })

  it('reveals evidence attribution, routing mode/model and the context form', () => {
    const html = render()
    expect(html).toContain('Evidence: none matched.')
    expect(html).toContain('Routing:')
    expect(html).toContain('mode · model')
    expect(html).toContain('Transcript / document context')
    expect(html).toContain('Approve as evidence')
  })

  it('keeps the default preparation view concise (no cost row before a draft)', () => {
    const html = render()
    expect(html).not.toContain('Generation cost:')
  })
})

describe('draft cost + evidence attribution helpers', () => {
  it('returns null when the API returned no call log', () => {
    expect(draftCostSummary(undefined)).toBeNull()
    expect(draftCostSummary([])).toBeNull()
  })

  it('sums the call log and names the host', () => {
    const summary = draftCostSummary([
      { host: 'groq', costTier: 'cheap', estimatedCostUsd: 0.0002 },
      { host: 'openai', costTier: 'strong', estimatedCostUsd: 0.0018 },
    ])
    expect(summary).toBe('$0.0020 · groq, openai')
  })

  it('attributes an evidence row to the sending profile and proof', () => {
    const item = {
      id: 'proof-9',
      clientName: 'Acme Corp',
      permissionOnFile: true,
      projectSummary: 'Built a payments dashboard',
    } as ProofItem
    expect(evidenceAttribution(item, 'Relay Sales')).toBe(
      'Source: Relay Sales · proof proof-9 · client Acme Corp',
    )
    expect(evidenceAttribution({ ...item, clientName: null }, 'Relay Sales')).toContain('client not nameable')
  })
})

describe('draft route context wiring', () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..')
  const source = readFileSync(join(root, 'src/app/api/leads/[id]/draft/route.ts'), 'utf8')

  it('reads the stored context and injects it as labelled context', () => {
    expect(source).toContain('readTranscriptContext(detail)')
    expect(source).toContain('formatTranscriptContextForDraft(storedTranscriptContext)')
    expect(source).toContain('userContext: storedTranscriptContext')
  })

  it('never feeds user context into the approved-evidence set', () => {
    // safeFacts stays the deterministic lead fact; matchedProof stays the tag match.
    expect(source).toContain('safeFacts = [classifyLeadFact(')
    expect(source).toContain('matchedProof: matched[0] ?? null')
    expect(source).not.toMatch(/safeFacts[^\n]*storedTranscriptContext/)
    expect(source).not.toMatch(/matchedProof[^\n]*storedTranscriptContext/)
  })
})
