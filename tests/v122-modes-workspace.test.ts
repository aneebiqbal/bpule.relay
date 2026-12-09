/**
 * V12.2 — objective + communication-mode selector in the lead composer.
 *
 * The selector lives inside the existing preparation/composer panel: it lists
 * every CommercialObjective plus Automatic, defaults to Automatic, and is
 * disabled when contact is blocked (suppression/opt-out/closed). Deterministic
 * server-render assertions — no DOM, no AI.
 */
import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import type { LeadDetail } from '@/lib/store/types'
import { COMMERCIAL_OBJECTIVE_LABEL, type CommercialObjective } from '@/lib/sales/relationship-intelligence'
import { LeadWorkspace } from '@/components/lead-workspace-simple'

// The workspace reads the Next router; a static render has no app context.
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

function render(overrides: Partial<LeadDetail> & { suppressed?: boolean | null } = {}) {
  const { suppressed, ...leadOverrides } = overrides
  return renderToStaticMarkup(
    createElement(LeadWorkspace, {
      lead: makeLead(leadOverrides),
      dailyLimit: 30,
      todaySends: 0,
      now: NOW,
      suppressed,
    }),
  )
}

describe('V12.2 — composer objective/mode selector', () => {
  it('lists every existing CommercialObjective plus Automatic', () => {
    const html = render()
    const objectives = Object.keys(COMMERCIAL_OBJECTIVE_LABEL) as CommercialObjective[]
    expect(objectives.length).toBeGreaterThan(1)
    for (const key of objectives) {
      expect(html, key).toContain(`value="${key}"`)
      expect(html, COMMERCIAL_OBJECTIVE_LABEL[key]).toContain(COMMERCIAL_OBJECTIVE_LABEL[key])
    }
    expect(html).toContain('value="automatic"')
  })

  it('defaults the objective to Automatic', () => {
    const html = render()
    // React SSR marks the selected option; Automatic is the initial value.
    expect(html).toMatch(/<option[^>]*value="automatic"[^>]*selected[^>]*>Automatic<\/option>/)
  })

  it('defaults the mode to Automatic and offers Personal / Marketing / Automatic', () => {
    const html = render()
    for (const label of ['Personal', 'Marketing', 'Automatic']) {
      expect(html).toContain(label)
    }
    expect(html).toMatch(/aria-pressed="true"[^>]*>Automatic<\/button>/)
  })

  it('disables both controls when the lead is suppressed (contact blocked)', () => {
    const html = render({ suppressed: true })
    // The select and all three mode buttons carry the disabled attribute.
    expect(html).toMatch(/<select[^>]*disabled[^>]*>/)
    expect(html.match(/<button[^>]*aria-pressed[^>]*disabled[^>]*>/g) ?? []).toHaveLength(3)
  })

  it('sends the selected objective/mode in the draft POST body', () => {
    const root = join(dirname(fileURLToPath(import.meta.url)), '..')
    const source = readFileSync(join(root, 'src/components/lead-workspace-simple.tsx'), 'utf8')
    expect(source).toContain('objective: objective === \'automatic\' ? undefined : objective')
    expect(source).toContain('mode: commMode')
  })
})
