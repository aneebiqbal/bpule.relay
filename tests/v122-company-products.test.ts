/**
 * V122 company products.
 *
 * Products ride the canonical versioned knowledge table. These tests pin the
 * two things that make that safe: the structured payload survives the normal
 * draft -> published -> revised -> archived lifecycle, and an approved version
 * is never mutated in place.
 */
import { describe, expect, it } from 'vitest'
import {
  KnowledgeEntryNotFound,
  archiveEntry,
  editProduct,
  getEntry,
  listPublishedProducts,
  normalizeProductProfile,
  projectPublishedProducts,
  publishEntry,
  registerProduct,
  upsertEntry,
  type CompanyKnowledgeEntry,
} from '@/lib/knowledge/service'

type Row = Record<string, unknown>

const NOW = new Date('2026-12-14T00:00:00.000Z')

const RELAY_PROFILE = {
  name: 'Relay',
  description: 'Operational sales platform.',
  website: 'https://relay.example',
  status: 'active',
  targetCustomerProfiles: ['Revenue teams'],
  problemsSolved: ['Scattered pipeline context'],
  verifiedCapabilities: ['AI-assisted drafting'],
  useCases: ['Outbound sequencing'],
  pricing: null,
  supportingEvidence: ['Shipped in this repo'],
  approvedClaims: ['Drafts from verified profile facts.'],
  prohibitedClaims: ['Guaranteed pipeline growth'],
  industries: ['B2B SaaS'],
  commercialObjectives: ['product_collaboration'],
}

function productPayload(overrides: Record<string, unknown> = {}) {
  return { ...RELAY_PROFILE, ...overrides }
}

function entryRow(overrides: Partial<Row> = {}): Row {
  return {
    id: 'entry-1',
    organization_id: 'org-a',
    key: 'product:relay',
    category: 'product',
    title: 'Relay',
    body: 'Operational sales platform.',
    source: 'product:admin',
    status: 'draft',
    supersedes_id: null,
    version: 1,
    approved_by: null,
    approved_at: null,
    expires_at: null,
    created_by: null,
    created_at: '2026-12-14T00:00:00.000Z',
    updated_at: '2026-12-14T00:00:00.000Z',
    product: productPayload(),
    ...overrides,
  }
}

describe('normalizeProductProfile', () => {
  it('keeps scalar text, trims lists and rejects a nameless or descriptionless product', () => {
    const profile = normalizeProductProfile({
      name: '  Relay ',
      description: ' Sales platform. ',
      approvedClaims: [' real claim ', '', 42],
      pricing: null,
    })
    expect(profile.name).toBe('Relay')
    expect(profile.description).toBe('Sales platform.')
    expect(profile.approvedClaims).toEqual(['real claim'])
    expect(profile.prohibitedClaims).toEqual([])
    expect(() => normalizeProductProfile({ description: 'x' })).toThrow('INVALID_PRODUCT_NAME')
    expect(() => normalizeProductProfile({ name: 'x' })).toThrow('INVALID_PRODUCT_DESCRIPTION')
  })
})

describe('projectPublishedProducts', () => {
  const entry = (overrides: Partial<Row> = {}) =>
    ({
      id: 'e1',
      organizationId: 'org-a',
      key: 'product:relay',
      category: 'product',
      title: 'Relay',
      body: 'desc',
      source: null,
      status: 'published',
      supersedesId: null,
      version: 1,
      approvedBy: 'rep-admin',
      approvedAt: '2026-12-14T00:00:00.000Z',
      expiresAt: null,
      createdBy: null,
      createdAt: NOW.toISOString(),
      updatedAt: NOW.toISOString(),
      product: productPayload(),
      ...overrides,
    }) as unknown as CompanyKnowledgeEntry

  it('returns only published, unexpired product rows at the latest version per key', () => {
    const products = projectPublishedProducts(
      [
        entry({ id: 'old', version: 1 }),
        entry({ id: 'new', version: 2, product: productPayload({ pricing: '$10' }) }),
        entry({ id: 'draft', status: 'draft', version: 3 }),
        entry({ id: 'archived', status: 'archived', version: 3 }),
        entry({ id: 'expired', expiresAt: '2026-12-13T23:59:59.000Z' }),
        entry({ id: 'future', expiresAt: '2026-12-15T00:00:00.000Z' }),
        entry({ id: 'other', category: 'capability', product: null }),
      ],
      NOW,
    )

    expect(products.map((p) => p.id)).toEqual(['new'])
    const newest = products.find((p) => p.id === 'new')
    expect(newest?.version).toBe(2)
    expect(newest?.approvedClaims).toEqual(RELAY_PROFILE.approvedClaims)
    expect(newest?.prohibitedClaims).toEqual(RELAY_PROFILE.prohibitedClaims)
  })
})

/** Minimal PostgREST-shaped stateful fake for the knowledge tables. */
function fakeDb(seed: { entries?: Row[]; revisions?: Row[] } = {}) {
  const tables: Record<string, Row[]> = {
    company_knowledge_entries: seed.entries ?? [],
    company_knowledge_revisions: seed.revisions ?? [],
  }
  let sequence = 1

  function builder(table: string) {
    const filters: Array<{ op: string; column: string; value: unknown }> = []
    const orders: Array<{ column: string; ascending: boolean }> = []
    let limitCount: number | null = null
    let returning = false
    let insertPayload: Row | null = null
    let updatePayload: Row | null = null
    let deleteMode = false

    const matches = (row: Row) =>
      filters.every((filter) => {
        if (filter.op === 'eq') return row[filter.column] === filter.value
        if (filter.op === 'in') return (filter.value as unknown[]).includes(row[filter.column])
        return true
      })

    const collect = () => {
      let rows = tables[table].filter(matches)
      rows = [...rows].sort((a, b) => {
        for (const order of orders) {
          const av = a[order.column]
          const bv = b[order.column]
          if (typeof av === 'number' && typeof bv === 'number') {
            if (av !== bv) return order.ascending ? av - bv : bv - av
            continue
          }
          const as = String(av ?? '')
          const bs = String(bv ?? '')
          if (as !== bs) return order.ascending ? as.localeCompare(bs) : bs.localeCompare(as)
        }
        return 0
      })
      return limitCount == null ? rows : rows.slice(0, limitCount)
    }

    const execute = (): { data: Row[]; error: null } => {
      if (insertPayload) {
        const row = {
          id: `fake-${sequence++}`,
          created_at: '2026-12-14T00:00:00.000Z',
          updated_at: '2026-12-14T00:00:00.000Z',
          ...insertPayload,
        }
        tables[table].push(row)
        return { data: returning ? [row] : [], error: null }
      }
      if (updatePayload) {
        const rows = collect().map((row) => ({ ...row, ...updatePayload }))
        for (let index = 0; index < tables[table].length; index += 1) {
          if (matches(tables[table][index])) tables[table][index] = { ...tables[table][index], ...updatePayload }
        }
        return { data: returning ? rows : [], error: null }
      }
      if (deleteMode) {
        tables[table] = tables[table].filter((row) => !matches(row))
        return { data: [], error: null }
      }
      return { data: collect(), error: null }
    }

    const chain: Record<string, unknown> = {}
    for (const method of ['select', 'eq', 'neq', 'in', 'order', 'limit', 'insert', 'update', 'delete']) {
      chain[method] = (...args: unknown[]) => {
        if (method === 'select') returning = true
        else if (method === 'eq') filters.push({ op: 'eq', column: args[0] as string, value: args[1] })
        else if (method === 'neq') filters.push({ op: 'neq', column: args[0] as string, value: args[1] })
        else if (method === 'in') filters.push({ op: 'in', column: args[0] as string, value: args[1] })
        else if (method === 'order') orders.push({ column: args[0] as string, ascending: (args[1] as { ascending?: boolean })?.ascending !== false })
        else if (method === 'limit') limitCount = args[0] as number
        else if (method === 'insert') insertPayload = args[0] as Row
        else if (method === 'update') updatePayload = args[0] as Row
        else if (method === 'delete') deleteMode = true
        return chain
      }
    }
    chain.single = async () => {
      const result = execute()
      if (result.data.length !== 1) return { data: null, error: { message: 'expected one row' } }
      return { data: result.data[0], error: null }
    }
    chain.maybeSingle = async () => {
      const result = execute()
      return { data: result.data[0] ?? null, error: null }
    }
    chain.then = (resolve: (value: unknown) => unknown, reject?: (error: unknown) => unknown) =>
      Promise.resolve(execute()).then(resolve, reject)
    return chain
  }

  return { client: { from: builder } as never, tables }
}

describe('company products lifecycle', () => {
  it('registers draft v1, publishes it, edits a superseding draft v2, archives, and keeps approved history intact', async () => {
    const db = fakeDb()

    const draft = await registerProduct(db.client, {
      orgId: 'org-a',
      actorRepId: 'rep-admin',
      profile: productPayload(),
    })
    expect(draft.category).toBe('product')
    expect(draft.key).toBe('product:relay')
    expect(draft.status).toBe('draft')
    expect(draft.version).toBe(1)

    const published = await publishEntry(db.client, 'org-a', draft.id, 'rep-admin')
    expect(published.status).toBe('published')
    expect(published.version).toBe(1)
    const approvedSnapshot = JSON.stringify(
      db.tables.company_knowledge_entries.find((r) => r.id === draft.id)?.product,
    )

    // Partial edit merges onto the existing profile instead of wiping arrays.
    const revised = await editProduct(
      db.client,
      'org-a',
      draft.id,
      { profile: { pricing: '$10' }, note: 'added pricing' },
      'rep-admin',
    )
    expect(revised.version).toBe(2)
    expect(revised.status).toBe('draft')
    expect(revised.supersedesId).toBe(draft.id)
    expect(revised.product?.pricing).toBe('$10')
    expect(revised.product?.approvedClaims).toEqual(RELAY_PROFILE.approvedClaims)

    // The published version was never rewritten.
    const originalRow = db.tables.company_knowledge_entries.find((r) => r.id === draft.id)
    expect(originalRow?.status).toBe('published')
    expect(JSON.stringify(originalRow?.product)).toBe(approvedSnapshot)

    await publishEntry(db.client, 'org-a', revised.id, 'rep-admin')

    const products = await listPublishedProducts(db.client, 'org-a')
    expect(products).toHaveLength(1)
    expect(products[0]).toMatchObject({
      key: 'product:relay',
      version: 2,
      approvedClaims: RELAY_PROFILE.approvedClaims,
      prohibitedClaims: RELAY_PROFILE.prohibitedClaims,
    })
    expect(products[0].profile.pricing).toBe('$10')

    // Revision ledger carries the full product payload for audit.
    expect(db.tables.company_knowledge_revisions).toHaveLength(2)
    expect(db.tables.company_knowledge_revisions.at(-1)).toMatchObject({
      version: 2,
      change_note: 'added pricing',
    })
    expect(db.tables.company_knowledge_revisions.at(-1)?.product).toMatchObject({ pricing: '$10' })

    // Archiving the current version exposes the previous approved one; archiving
    // every version empties the downstream read.
    await archiveEntry(db.client, 'org-a', revised.id)
    expect(await listPublishedProducts(db.client, 'org-a')).toHaveLength(1)
    await archiveEntry(db.client, 'org-a', draft.id)
    expect(await listPublishedProducts(db.client, 'org-a')).toEqual([])
  })

  it('scopes every read and write by organization', async () => {
    const db = fakeDb({ entries: [entryRow({ status: 'published' })] })
    await expect(getEntry(db.client, 'org-b', 'entry-1')).rejects.toBeInstanceOf(KnowledgeEntryNotFound)
    expect(await listPublishedProducts(db.client, 'org-b')).toEqual([])
    expect(await listPublishedProducts(db.client, 'org-a')).toHaveLength(1)
  })

  it('derives a marketable product from a title/body Knowledge entry (UI create path)', async () => {
    const db = fakeDb()
    const draft = await upsertEntry(db.client, {
      orgId: 'org-a',
      actorRepId: 'rep-admin',
      category: 'product',
      title: 'Relay',
      body: 'Operational sales platform.',
    })
    expect(draft.product).toMatchObject({ name: 'Relay', description: 'Operational sales platform.' })

    await publishEntry(db.client, 'org-a', draft.id, 'rep-admin')
    const products = await listPublishedProducts(db.client, 'org-a')
    expect(products).toHaveLength(1)
    expect(products[0].profile.name).toBe('Relay')
  })

  it('reuses an explicit key as a new version instead of duplicating the product', async () => {
    const db = fakeDb()
    const first = await registerProduct(db.client, {
      orgId: 'org-a',
      actorRepId: 'rep-admin',
      key: 'product:relay',
      profile: productPayload(),
    })
    const second = await registerProduct(db.client, {
      orgId: 'org-a',
      actorRepId: 'rep-admin',
      key: 'product:relay',
      profile: productPayload({ pricing: '$10' }),
    })
    expect(second.version).toBe(2)
    expect(second.supersedesId).toBe(first.id)
    expect(db.tables.company_knowledge_entries).toHaveLength(2)
  })
})
