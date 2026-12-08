/**
 * V9 — opportunity dossiers.
 *
 * Pure assembly is pinned directly; conversion idempotence is pinned against an
 * in-memory database/store shape so the canonical lead path is exercised without
 * a live database.
 */
import { describe, expect, it, vi } from 'vitest'
import {
  assembleDossier,
  buildDedupeKey,
  classifyFreshness,
  detectContradictions,
  deriveUrgency,
  normalizeCompanyKey,
  recommendedActionFor,
  signalsFromText,
  type DossierEvidence,
  type DossierSignal,
} from '@/lib/opportunities/dossier'
import { convertDossierToLead, upsertDossier, type DossierStore, type OpportunityDossierRow } from '@/lib/opportunities/service'
import type { Lead, LeadDetail } from '@/lib/store/types'

const ORG = '11111111-1111-1111-1111-111111111111'
const ACTOR = '22222222-2222-2222-2222-222222222222'
const NOW = new Date('2026-12-10T12:00:00.000Z')

function daysAgo(days: number): string {
  return new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000).toISOString()
}

function evidence(text: string, overrides: Partial<DossierEvidence> = {}): DossierEvidence {
  return { text, source: 'test', observedAt: daysAgo(1), ...overrides }
}

describe('dedupe key', () => {
  it('is stable and case/whitespace-insensitive', () => {
    expect(buildDedupeKey('Acme Inc', 'lead:ABC')).toBe(buildDedupeKey('  acme   inc! ', 'LEAD:abc'))
  })

  it('collapses legal suffixes so Acme Inc and Acme LLC collide', () => {
    expect(normalizeCompanyKey('Acme Inc')).toBe(normalizeCompanyKey('acme llc'))
    expect(buildDedupeKey('Acme Inc')).toBe(buildDedupeKey('ACME'))
  })

  it('keeps distinct signal keys apart but dedupes on company alone when omitted', () => {
    expect(buildDedupeKey('Acme', 'role-1')).not.toBe(buildDedupeKey('Acme', 'role-2'))
    expect(buildDedupeKey('Acme')).toBe(buildDedupeKey('acme'))
  })
})

describe('urgency derivation', () => {
  it('is URGENT for a strong positive signal on fresh evidence', () => {
    const signals: DossierSignal[] = [{ topic: 'buyer_request', polarity: 'positive', strength: 'strong' }]
    expect(deriveUrgency(signals, [evidence('we need an agency', { observedAt: daysAgo(2) })], NOW)).toBe('URGENT')
  })

  it('is CURRENT for a positive signal within 30 days', () => {
    const signals: DossierSignal[] = [{ topic: 'hiring', polarity: 'positive', strength: 'moderate' }]
    expect(deriveUrgency(signals, [evidence('hiring', { observedAt: daysAgo(20) })], NOW)).toBe('CURRENT')
  })

  it('is WEAK once the evidence ages past 30 days', () => {
    const signals: DossierSignal[] = [{ topic: 'hiring', polarity: 'positive', strength: 'moderate' }]
    expect(deriveUrgency(signals, [evidence('hiring', { observedAt: daysAgo(60) })], NOW)).toBe('WEAK')
  })

  it('is NONE for a strong disqualifier regardless of freshness', () => {
    const signals: DossierSignal[] = [{ topic: 'authority', polarity: 'negative', strength: 'strong' }]
    expect(deriveUrgency(signals, [evidence('recruiter', { observedAt: daysAgo(1) })], NOW)).toBe('NONE')
  })

  it('is UNKNOWN with no signals', () => {
    expect(deriveUrgency([], [evidence('nothing')], NOW)).toBe('UNKNOWN')
  })
})

describe('contradiction detection', () => {
  it('flags opposing polarity on the same topic', () => {
    const found = detectContradictions([
      evidence('budget approved', { topic: 'budget', polarity: 'positive' }),
      evidence('no budget this quarter', { topic: 'budget', polarity: 'negative' }),
    ])
    expect(found).toHaveLength(1)
    expect(found[0].topic).toBe('budget')
    expect(found[0].detail).toContain('budget approved')
    expect(found[0].detail).toContain('no budget this quarter')
  })

  it('ignores agreeing evidence and untagged evidence', () => {
    expect(detectContradictions([
      evidence('budget approved', { topic: 'budget', polarity: 'positive' }),
      evidence('budget confirmed', { topic: 'budget', polarity: 'positive' }),
      evidence('no topic', { polarity: 'negative' }),
    ])).toHaveLength(0)
  })
})

describe('freshness buckets', () => {
  it('classifies by the oldest evidence date', () => {
    expect(classifyFreshness([evidence('a', { observedAt: daysAgo(3) })], NOW).overall).toBe('FRESH')
    expect(classifyFreshness([evidence('a', { observedAt: daysAgo(20) })], NOW).overall).toBe('RECENT')
    expect(classifyFreshness([evidence('a', { observedAt: daysAgo(60) })], NOW).overall).toBe('AGING')
    expect(classifyFreshness([evidence('a', { observedAt: daysAgo(120) })], NOW).overall).toBe('STALE')
  })

  it('treats an undated dossier as STALE, never fresh', () => {
    expect(classifyFreshness([], NOW).overall).toBe('STALE')
    expect(classifyFreshness([evidence('a', { observedAt: 'not-a-date' })], NOW).overall).toBe('STALE')
  })
})

describe('recommended action', () => {
  it('maps urgency deterministically', () => {
    expect(recommendedActionFor({ urgency: 'URGENT', fitScore: 80 })).toContain('Contact this week')
    expect(recommendedActionFor({ urgency: 'URGENT', fitScore: 20 })).toContain('Qualify quickly')
    expect(recommendedActionFor({ urgency: 'CURRENT' })).toContain('outreach queue')
    expect(recommendedActionFor({ urgency: 'WEAK' })).toContain('Monitor')
    expect(recommendedActionFor({ urgency: 'NONE' })).toContain('Do not pursue')
    expect(recommendedActionFor({ urgency: 'UNKNOWN' })).toContain('Research')
  })
})

describe('assembleDossier', () => {
  it('derives every field from the supplied evidence and preserves the value basis', () => {
    const dossier = assembleDossier({
      company: 'Acme Inc',
      title: 'Head of Engineering',
      source: 'discovery',
      sourceRef: 'prospeo:1',
      signals: [{ topic: 'buyer_request', polarity: 'positive', strength: 'strong' }],
      evidence: [
        evidence('we need an agency', { topic: 'budget', polarity: 'positive' }),
        evidence('no budget', { topic: 'budget', polarity: 'negative' }),
      ],
      serviceFit: { score: 80, level: 'STRONG' },
      value: { amount: 12000, basis: 'ESTIMATE', currency: 'USD' },
      now: NOW,
    })

    expect(dossier.dedupeKey).toBe(buildDedupeKey('Acme Inc', 'prospeo:1'))
    expect(dossier.urgency).toBe('URGENT')
    expect(dossier.contradictions).toHaveLength(1)
    expect(dossier.freshness.overall).toBe('FRESH')
    expect(dossier.value.basis).toBe('ESTIMATE')
    expect(dossier.recommendedAction).toContain('Contact this week')
    expect(dossier.uncertainty).toContain('value is an estimate, not verified')
  })

  it('reuses the deterministic signal extractor', () => {
    const signals = signalsFromText('We are hiring a senior React engineer immediately. Budget approved.')
    expect(signals.some((s) => s.topic === 'timeline' && s.strength === 'strong')).toBe(true)
    expect(signals.some((s) => s.topic === 'budget')).toBe(true)
  })
})

// ── Conversion idempotence (in-memory DB + store) ───────────────────────────

type Row = Record<string, unknown>

const JSONB_FIELDS = ['context', 'signals', 'evidence', 'service_fit', 'decision_makers', 'risks', 'contradictions', 'freshness']

function hydrate(row: Row): Row {
  const out: Row = { ...row }
  for (const field of JSONB_FIELDS) {
    if (typeof out[field] === 'string') {
      try {
        out[field] = JSON.parse(out[field] as string)
      } catch {
        // leave as-is; the real driver always returns parsed jsonb
      }
    }
  }
  return out
}

function createFakeDb(initial: Row[]) {
  const rows = [...initial]
  const matches = (row: Row, filters: Array<[string, unknown]>) =>
    filters.every(([column, value]) => row[column] === value)

  const builder = (
    mode: 'select' | 'update' | 'upsert',
    writeValues?: Row,
    onConflict?: { onConflict?: string },
  ) => {
    const filters: Array<[string, unknown]> = []
    const self: Record<string, unknown> = {}
    self.eq = (column: string, value: unknown) => {
      filters.push([column, value])
      return self
    }
    self.select = () => self
    self.maybeSingle = async () => {
      const row = rows.find((candidate) => matches(candidate, filters)) ?? null
      return { data: row ? hydrate(row) : null, error: null }
    }
    self.single = async () => {
      if (mode === 'update') {
        const index = rows.findIndex((row) => matches(row, filters))
        if (index >= 0) rows[index] = { ...rows[index], ...writeValues }
        const row = rows[index] ?? null
        return { data: row ? hydrate(row) : null, error: null }
      }
      if (mode === 'upsert' && writeValues) {
        const conflictColumns = (onConflict?.onConflict ?? 'organization_id,dedupe_key')
          .split(',')
          .map((column) => column.trim())
        const index = rows.findIndex((row) =>
          conflictColumns.every((column) => row[column] === writeValues[column]),
        )
        if (index >= 0) rows[index] = { ...rows[index], ...writeValues }
        else rows.push({ ...writeValues })
        const row = rows[index >= 0 ? index : rows.length - 1]
        return { data: hydrate(row), error: null }
      }
      const row = rows.find((candidate) => matches(candidate, filters)) ?? null
      return { data: row ? hydrate(row) : null, error: null }
    }
    return self
  }

  return {
    rows,
    from: (_table: string) => ({
      select: () => builder('select'),
      update: (values: Row) => builder('update', values),
      upsert: (values: Row, opts?: { onConflict?: string }) => builder('upsert', values, opts),
    }),
  }
}

function dossierRow(overrides: Partial<Row> = {}): OpportunityDossierRow {
  return {
    id: 'dossier-1',
    organization_id: ORG,
    dedupe_key: 'acme::lead:lead-1',
    source: 'import',
    source_ref: 'lead-1',
    company_name: 'Acme Inc',
    domain: 'acme.com',
    title: 'Head of Engineering',
    context: {},
    signals: [],
    evidence: [],
    service_fit: { score: 80, level: 'STRONG', reasons: [], capabilities: [] },
    decision_makers: [],
    risks: [],
    contradictions: [],
    urgency: 'CURRENT',
    potential_value: null,
    potential_value_basis: 'UNKNOWN',
    recommended_action: 'Add to the outreach queue',
    confidence: 'MEDIUM',
    status: 'OPEN',
    converted_lead_id: null,
    freshness: { evidenceMaxAgeDays: 0, overall: 'STALE', checkedAt: NOW.toISOString() },
    created_at: NOW.toISOString(),
    updated_at: NOW.toISOString(),
    ...overrides,
  }
}

const lead = { id: 'lead-1', company: 'Acme Inc', status: 'new' } as Lead
const leadDetail = { id: 'lead-1', company: 'Acme Inc', status: 'new' } as LeadDetail

describe('upsertDossier', () => {
  it('dedupes on the caller signal key and merges evidence into one row', async () => {
    const db = createFakeDb([])
    const base = {
      company: 'Acme Inc',
      source: 'manual' as const,
      sourceRef: 'manual:1',
      signalKey: 'manual:1',
    }
    const first = await upsertDossier(db as never, ORG, {
      ...base,
      evidence: [{ text: 'a', source: 'manual', observedAt: NOW.toISOString() }],
    })
    const second = await upsertDossier(db as never, ORG, {
      ...base,
      evidence: [
        { text: 'a', source: 'manual', observedAt: NOW.toISOString() },
        { text: 'b', source: 'manual', observedAt: NOW.toISOString() },
      ],
    })

    expect(second.id).toBe(first.id)
    expect(db.rows).toHaveLength(1)
    expect(second.evidence).toHaveLength(2)
    expect(second.dedupe_key).toBe(first.dedupe_key)
  })
})

describe('convertDossierToLead', () => {
  it('returns the existing lead without creating a second one when already converted', async () => {
    const db = createFakeDb([dossierRow({ converted_lead_id: 'lead-1', status: 'CONVERTED' })])
    const createLead = vi.fn()
    const store: DossierStore = {
      organizationId: ORG,
      createLead,
      getLead: vi.fn(async () => leadDetail),
    }

    const result = await convertDossierToLead(db as never, {
      orgId: ORG,
      dossierId: 'dossier-1',
      actorRepId: ACTOR,
      store,
    })

    expect(result.alreadyConverted).toBe(true)
    expect(result.converted).toBe(false)
    expect(result.lead?.id).toBe('lead-1')
    expect(createLead).not.toHaveBeenCalled()
  })

  it('creates the lead once, then returns it on a repeat call', async () => {
    const db = createFakeDb([dossierRow()])
    const createLead = vi.fn(async () => ({ blocked: false, lead }))
    const store: DossierStore = {
      organizationId: ORG,
      createLead,
      getLead: vi.fn(async () => leadDetail),
    }

    const first = await convertDossierToLead(db as never, {
      orgId: ORG,
      dossierId: 'dossier-1',
      actorRepId: ACTOR,
      store,
    })
    expect(first.converted).toBe(true)
    expect(first.lead?.id).toBe('lead-1')
    expect(first.dossier.converted_lead_id).toBe('lead-1')
    expect(first.dossier.status).toBe('CONVERTED')
    expect(createLead).toHaveBeenCalledTimes(1)

    const second = await convertDossierToLead(db as never, {
      orgId: ORG,
      dossierId: 'dossier-1',
      actorRepId: ACTOR,
      store,
    })
    expect(second.alreadyConverted).toBe(true)
    expect(createLead).toHaveBeenCalledTimes(1)
  })

  it('uses a canonical duplicate as the conversion target instead of inserting', async () => {
    const db = createFakeDb([dossierRow()])
    const store: DossierStore = {
      organizationId: ORG,
      createLead: vi.fn(async () => ({ blocked: true, lead, duplicateKind: 'hard', reason: 'This company already exists on the board.' })),
      getLead: vi.fn(async () => leadDetail),
    }

    const result = await convertDossierToLead(db as never, {
      orgId: ORG,
      dossierId: 'dossier-1',
      actorRepId: ACTOR,
      store,
    })

    expect(result.converted).toBe(true)
    expect(result.lead?.id).toBe('lead-1')
    expect(result.dossier.converted_lead_id).toBe('lead-1')
  })
})
